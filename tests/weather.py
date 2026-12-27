"""Replay all seven Cirrus lessons on temporary loopback servers.

Use --remix for the optional locked Remix comparison. Pass --reference
with a native Cirrus reference executable for a complete document check.
"""

import argparse
import gzip
import json
import os
import re
import shutil
import sqlite3
import subprocess
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from http.client import HTTPConnection
from itertools import batched
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier
from urllib.parse import urlsplit

from lessons import STEPS, checkpoint
from observations import read_history, seed
from responses import issue, main_fragment, verify_note
from server import serve

BLOOD = Path(__file__).resolve().parents[1]
PARITY = BLOOD / 'framework/parity'
FILES = (
    'data/cities.json',
    'data/forecast.json',
    'data/history.csv.gz',
    'public/weather.css',
    'public/weather.js',
    'public/harbour.webp',
    'shared/shell.html',
    'shared/place.html',
)
SAVED_DAY = '2024-02-28'


def client(origin):
    port = urlsplit(origin).port

    def request(path='/', status=200, method='GET', payload=None, raw=False):
        value = issue(port, path, status, method, payload)
        return value.decode() if isinstance(value, bytes) and not raw else value

    return request


def database_check(path):
    """Read the Blood database independently, after stopping the server."""
    with closing(sqlite3.connect(path.as_uri() + '?mode=ro', uri=True)) as db:
        assert db.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
        assert db.execute('PRAGMA foreign_key_check').fetchall() == []
        assert db.execute('PRAGMA journal_mode').fetchone() == ('wal',)
        rows = db.execute('SELECT day,low,high,rain FROM weather ORDER BY day')
        expected = read_history(BLOOD / 'data/history.csv.gz')
        for actual, original in zip(rows, expected, strict=True):
            assert actual == original, (actual, original)


def queries():
    """Compare the default page, validation errors and every group of four cities."""
    cities = json.loads((BLOOD / 'data/cities.json').read_text())
    cases = [
        '',
        '?places=sydney,melbourne,brisbane&from=2024-02-01&to=2024-02-29&day=2024-02-29',
        '?places=unknown',
        '?day=2015-02-29',
        '?places=sydney,sydney',
        '?from=2024-01-01&to=2020-01-01',
    ]
    cases.extend('?places=' + ','.join(c['id'] for c in group) for group in batched(cities, 4))
    assert len(cases) == 11
    return cases


def compare_reference(request, reference, tmp):
    db = tmp / 'reference.sqlite'
    seed(db)
    with serve(BLOOD / 'tests', reference, database=db) as origin:
        rust = client(origin)
        for query in queries():
            model = request('/api/weather' + query)
            assert all(p['source'] == 'snapshot' for p in model['places'])
            assert model == rust('/api/weather' + query), ('JSON differs', query)
            doc = request('/' + query, raw=True)
            expected = rust('/' + query, raw=True)
            if doc != expected:
                at = next(
                    (i for i, (a, b) in enumerate(zip(doc, expected)) if a != b),
                    min(len(doc), len(expected)),
                )
                raise AssertionError((query, at, doc[at : at + 70], expected[at : at + 70]))
    print('Matched 11 JSON models and all 11 complete HTML documents against Rust', flush=True)


def compare_remix(request, tmp):
    """Compare the actual benchmark. Pin the entire difference outside its app markup."""
    for name, version in [('remix', '3.5.0'), ('@remix-run/ui', '0.16.0')]:
        package = PARITY / 'node_modules' / name / 'package.json'
        assert json.loads(package.read_text())['version'] == version, package
    node = shutil.which('node')
    if not node:
        raise RuntimeError('The optional Remix comparison needs Node 24')
    database = tmp / 'remix.sqlite'
    seed(database)
    with serve(PARITY, node, args=['server.mjs'], name='Remix', database=database) as origin:
        port = urlsplit(origin).port
        remix = client(origin)
        for query in queries():
            assert request('/api/weather' + query) == remix('/api/weather' + query), query
            doc = request('/' + query, raw=True)
            reference = remix('/' + query, raw=True)
            assert main_fragment(doc) == main_fragment(reference), query
            # The Remix demo wraps its raw HTML in a div and uses JSX void
            # tags. Keep the exact native document checked separately above.
            expected = doc.replace(b'charset="utf-8">', b'charset="utf-8" />', 1)
            expected = expected.replace(
                b'width=device-width,initial-scale=1">',
                b'width=device-width, initial-scale=1" />',
                1,
            )
            expected = expected.replace(b'href="/weather.css">', b'href="/weather.css" />', 1)
            expected = expected.replace(b'<body><main', b'<body><div><main', 1)
            expected = expected.replace(b'</main>\n<script', b'</main>\n</div><script', 1)
            assert len(reference) == len(doc) + 18 and expected == reference, query
        for asset in ('/weather.css', '/weather.js', '/harbour.webp'):
            assert request(asset, raw=True) == remix(asset, raw=True), asset
        verify_note(port)
    print(
        'Remix 3.5.0 matched 11 models, 11 main elements and three assets. '
        'Verified the 18-byte document wrapper difference and the journal checks.',
        flush=True,
    )


def competing_writers(origin):
    """Race independent HTTP clients against the same revision on a private day."""
    port = urlsplit(origin).port
    request = client(origin)
    day = '2018-03-21'
    original = request('/api/notes?day=' + day)
    assert original['body'] == '' and original['version'] == 0
    ready = Barrier(4, timeout=10)

    def save(index, version):
        text = f'Writer {index} on version {version}'
        data = json.dumps({'day': day, 'body': text, 'version': version})
        with closing(HTTPConnection('127.0.0.1', port, timeout=10)) as connection:
            connection.connect()
            ready.wait()
            connection.request('POST', '/api/notes', data, {'Content-Type': 'application/json'})
            response = connection.getresponse()
            record = json.loads(response.read())
            if response.status == 200:
                assert record == dict(original, body=text, version=version + 1)
                return record
            assert response.status == 409 and record['error'], (response.status, record)
            return None

    with ThreadPoolExecutor(max_workers=ready.parties) as pool:
        for revision in (0, 1):
            jobs = [pool.submit(save, i, revision) for i in range(ready.parties)]
            winners = [result for job in jobs if (result := job.result()) is not None]
            assert winners == [request('/api/notes?day=' + day)], winners
    assert request('/api/notes', 200, 'DELETE', {'day': day, 'version': 2}) == original


def wire_checks(origin):
    port = urlsplit(origin).port
    for method, path, status in [
        ('HEAD', '/', 200),
        ('HEAD', '/api/weather', 200),
        ('HEAD', '/weather.css', 200),
        ('HEAD', '/weather.js', 200),
        ('HEAD', '/harbour.webp', 200),
        ('PUT', '/api/notes', 405),
        ('GET', '/data/history.csv.gz', 404),
        ('GET', '/weather.sqlite', 404),
    ]:
        with closing(HTTPConnection('127.0.0.1', port, timeout=10)) as connection:
            connection.request(method, path)
            response = connection.getresponse()
            data = response.read()
            assert response.status == status, (method, path, response.status, data[:100])
            if path in ('/weather.css', '/weather.js', '/harbour.webp'):
                policy = 'private, max-age=3600' if path.endswith('.webp') else 'no-cache'
                assert response.getheader('Cache-Control') == policy
                assert response.getheader('ETag') and response.getheader('Last-Modified')
                assert response.getheader('X-Content-Type-Options') == 'nosniff'
                tag = response.getheader('ETag')
                connection.request('GET', path, headers={'If-None-Match': tag})
                cached = connection.getresponse()
                assert cached.status == 304 and not cached.read()
                assert cached.getheader('ETag') == tag and cached.getheader('Cache-Control') == policy
                connection.request('GET', path, headers={'Accept-Encoding': 'gzip'})
                selected = connection.getresponse()
                assert selected.status == 200 and selected.getheader('ETag') == tag
                raw = selected.read()
                if path.endswith('.webp'):
                    assert selected.getheader('Content-Encoding') is None
                else:
                    assert selected.getheader('Content-Encoding') == 'gzip'
                    assert selected.getheader('Vary') == 'Accept-Encoding'
                    raw = gzip.decompress(raw)
                assert raw == (BLOOD / 'public' / Path(path).name).read_bytes()
            else:
                assert response.getheader('Cache-Control') == 'no-store'
            if method == 'HEAD':
                assert not data and int(response.getheader('Content-Length')) > 0
            if status == 405:
                assert response.getheader('Allow') == 'GET, HEAD, POST, DELETE'
    # Accept a UTF-8 BOM and exactly 8 KiB. Refuse the next byte without
    # changing the journal, even when the JSON would otherwise be valid.
    headers = {'Content-Type': 'Application/JSON; charset=utf-8'}
    record = {'day': SAVED_DAY, 'body': '☁' * 500, 'version': 0}
    write = b'\xef\xbb\xbf' + json.dumps(record, ensure_ascii=False).encode()
    issue(port, '/api/notes', 413, 'POST', write.ljust(8193), headers)
    assert issue(port, '/api/notes?day=' + SAVED_DAY)['version'] == 0
    saved = issue(port, '/api/notes', 200, 'POST', write.ljust(8192), headers)
    assert saved['body'] == record['body'] and saved['version'] == 1
    cleared = issue(port, '/api/notes', 200, 'DELETE', {'day': SAVED_DAY, 'version': 1})
    assert cleared['body'] == '' and cleared['version'] == 0
    verify_note(port)
    competing_writers(origin)


def deploy(app, binary, tmp, reference, remix):
    """Start an independent release with just the executable and web inputs."""
    target = tmp / 'deploy'
    target.mkdir()
    shutil.copy2(binary, target / 'weather')
    for name in FILES:
        path = target / name
        path.parent.mkdir(exist_ok=True)
        assert (app / name).read_bytes() == (BLOOD / name).read_bytes(), name
        shutil.copyfile(app / name, path)
    guide = app / 'public/tutorial.html'
    if guide.is_file():
        shutil.copyfile(guide, target / 'public/tutorial.html')
    db = tmp / 'deployment.sqlite'
    with serve(target, target / 'weather', database=db, clean_path=True) as origin:
        request = client(origin)
        checkpoint('weather-release', request, origin, {})
        if guide.is_file():
            assert request('/tutorial', raw=True) == guide.read_bytes()
        assert request('/api/notes?day=' + SAVED_DAY)['body'] == ''
        assert '<h1>Melbourne</h1>' in request('/?places=sydney,melbourne')
        for name in FILES:
            if name.startswith('public/'):
                assert request('/' + Path(name).name, raw=True) == (BLOOD / name).read_bytes()
        if reference:
            compare_reference(request, reference, tmp)
        if remix:
            compare_remix(request, tmp)
        wire_checks(origin)
    database_check(db)
    print(
        'Standalone release passed with an empty PATH, fresh SQLite, assets and writes', flush=True
    )


def sources(app):
    files = {}
    for path in app.rglob('*'):
        rel = path.relative_to(app)
        if rel.parts[0] in ('.blood', 'bin', 'out'):
            continue
        assert not path.is_symlink(), rel
        if path.is_file():
            assert path.suffix not in ('.rs', '.py'), rel
            assert path.name not in ('Cargo.toml', 'Cargo.lock', 'hmr-parser.wasm.gz'), rel
            files[rel.as_posix()] = path.read_bytes()
    return files


def generate(cli, cwd, *args, check=True):
    # Both new and lesson must work without external generators.
    return subprocess.run(
        [cli, *args],
        cwd=cwd,
        env=dict(os.environ, PATH=''),
        check=check,
        capture_output=not check,
        timeout=60,
    )


def no_clobber(cli, app, *args):
    before = sources(app)
    result = generate(cli, app, *args, check=False)
    assert result.returncode > 0, (args, result.returncode, result.stderr[:500])
    assert sources(app) == before, f'Failed command {args} changed the project'


def template_edits(app, request):
    place = app / 'shared/place.html'
    saved = place.read_bytes()
    try:
        place.write_bytes(saved.replace(b'@@name@@', b'@@unknown@@', 1))
        request('/', 500)
        place.write_bytes(saved.replace(b'<h1>', b'<h1>Test ', 1))
        assert '<h1>Test Sydney</h1>' in request()
    finally:
        place.write_bytes(saved)
    assert '<h1>Sydney</h1>' in request()


def lesson_example(cli, app, stage):
    # Compile the learner's editable examples from the actual Markdown.
    blocks = re.findall(r'```blood\n(.*?)\n```', (app / 'README.md').read_text(), re.DOTALL)
    assert len(blocks) == 4
    filename, block = {1: ('main', 1), 2: ('forecast_tests', 2), 5: ('archive_tests', 3)}[stage]
    source = app / 'cirrus' / f'{filename}.blood'
    saved = source.read_text()
    if stage == 1:
        assert blocks[0] in saved.replace('\n    ', '\n')
    try:
        source.write_text(saved + '\n' + blocks[block] + '\n')
        subprocess.run([cli, 'test'], cwd=app, check=True, timeout=900)
        if stage == 1:
            no_clobber(cli, app, 'lesson', '2')
    finally:
        source.write_text(saved)


def package_check(files, stage):
    """No lesson uses S3. The first four also omit SQLite. Check every other byte."""
    assert 'LICENSE' not in files
    assert files['AGENTS.md'] == (BLOOD / 'tutorial/AGENTS.md.in').read_bytes()
    skills = {
        file.relative_to(BLOOD).as_posix(): file.read_bytes()
        for file in (BLOOD / '.agents/skills').glob('*/SKILL.md')
    }
    assert len(skills) == 3
    assert {key: data for key, data in files.items() if key.startswith('.agents/')} == skills
    for name in ('.gitattributes', '.gitignore'):
        assert files[name] == (BLOOD / name).read_bytes()
    assert files['licenses/Plasma.txt'] == (BLOOD / 'LICENSE').read_bytes()
    for path in (BLOOD / 'licenses/blood').iterdir():
        assert files[path.relative_to(BLOOD).as_posix()] == path.read_bytes()
    full_lock, xml_pins = re.subn(
        rb'    LockedDep \{\n      name: "xml"\n.*?\n    \}\n', b'', (BLOOD / 'package.lock').read_bytes(), flags=re.S
    )
    assert xml_pins == 1
    assert b'"s3"' not in files['workspace.blood']
    assert b'"plasma.s3"' not in files['cirrus/package.blood']
    assert not any(path.startswith('s3/') for path in files)
    http_lock, count = re.subn(
        rb'    LockedDep \{\n      name: "bsqlite"\n.*?\n    \}\n', b'', full_lock, flags=re.DOTALL
    )
    assert count == 1
    assert files['package.lock'] == (full_lock if stage >= 5 else http_lock)
    manifest = files['cirrus/package.blood'].decode()
    assert 'source: .Blood' not in manifest
    for name, first in [('client', 2), ('sqlite', 5)]:
        expected = stage >= first
        assert (f'"plasma.{name}"' in manifest) == expected
        assert (f'"{name}"' in files['workspace.blood'].decode()) == expected
        package_files = {
            p.relative_to(BLOOD).as_posix(): p.read_bytes() for p in (BLOOD / name).glob('*.blood')
        }
        assert {k: v for k, v in files.items() if k.startswith(name + '/')} == (
            package_files if expected else {}
        )
    for path, data in files.items():
        if path.startswith('cirrus/') and path.endswith('.blood'):
            assert not re.search(rb'\b(?:http|bsqlite)\.', data), path
    assert b'plasma.client.fetch(' in files['public/tutorial.html']
    assert b'plasma.sqlite.Database.open(' in files['public/tutorial.html']
    assert b'8055' in files['public/tutorial.html'] and b'BOSS' in files['public/tutorial.html']
    assert b'plasma.ServerOptions.from_env()' in files['cirrus/main.blood']


def tutorial(cli, tmp, reference, remix):
    # Copy only the executable so the CLI has to carry its own starter inputs.
    command = tmp / 'plasma'
    shutil.copy2(cli, command)
    app = tmp / 'cirrus'
    db = tmp / 'weather.sqlite'
    generate(command, tmp, 'new', app.name, '--weather', '--lesson', '1')
    assert 'pre-alpha' in (app / 'README.md').read_text().lower()
    no_clobber(command, app, 'new', str(app), '--weather')
    no_clobber(command, app, 'bundle')
    no_clobber(command, app, 'lesson', '3')
    no_clobber(command, app, 'lesson', '8')
    for stage, slug in enumerate(STEPS, 1):
        if stage in (2, 5):
            for path in (
                'workspace.blood',
                'cirrus/package.blood',
                *(['package.lock'] if stage == 5 else []),
            ):
                file = app / path
                original = file.read_bytes()
                file.write_bytes(original + b'\n// My change\n')
                no_clobber(command, app, 'lesson', str(stage))
                file.write_bytes(original)
        if stage == 4:
            script = app / 'public/weather.js'
            previous = script.read_bytes()
            script.write_bytes(previous + b'\n// Local change\n')
            no_clobber(command, app, 'lesson', '4')
            script.write_bytes(previous)
        if stage > 1:
            generate(command, app, 'lesson', str(stage))
        if stage in (1, 5):
            subprocess.run(['blood', 'pkg', 'fetch'], cwd=app, check=True, timeout=180)
        files = sources(app)
        package_check(files, stage)
        assert files['README.md'] == (BLOOD / 'tutorial/weather.md').read_bytes()
        assert files['public/tutorial.html'].count(b'<h2 id=') == 8
        assert files['public/tutorial.html'].count(b'data:image/jpeg;base64,') == 5
        assert files['public/tutorial.html'].count(b'data:font/woff;base64,') == 3
        assert (BLOOD / 'site/web/blood.css').read_bytes() in files['public/tutorial.html']
        assert (BLOOD / 'site/web/sections.js').read_bytes() in files['public/tutorial.html']
        assert json.loads(files['plasma.json'])['lesson'] == stage
        assert {'workspace.blood', 'cirrus/package.blood', 'runtime/package.blood'} <= files.keys()
        assert ('data/forecast.json' in files) == (stage >= 2)
        assert ('data/README.md' in files) == (stage >= 2)
        if stage >= 2:
            assert files['data/README.md'] == (BLOOD / 'data/README.md').read_bytes()
        assert ('public/weather.js' in files) == (stage >= 3)
        assert ('data/history.csv.gz' in files) == (stage >= 5)
        assert ('cirrus/notes.blood' in files) == (stage >= 6)
        assert ('cirrus/application_tests.blood' in files) == (stage == 7)
        if stage > 1:
            # Starting at a later lesson must give exactly the same project.
            direct = tmp / f'lesson-{stage}'
            options = [] if stage == 7 else ['--lesson', str(stage)]
            generate(command, tmp, 'new', direct.name, '--weather', *options)
            assert files == sources(direct), f'Fresh lesson {stage} differs from the upgrade'
        if stage <= 5:
            assert not db.exists(), 'Archive created before the history lesson'
        subprocess.run([command, 'test'], cwd=app, check=True, timeout=900)
        if stage in (1, 2, 5):
            lesson_example(command, app, stage)
        if stage == 4:
            assert files['public/weather.js'] != previous
            script.write_bytes(previous)
        if stage == 7:
            for package in ('runtime', 'cirrus'):
                for source in (BLOOD / package).glob('*.blood'):
                    name = source.relative_to(BLOOD).as_posix()
                    assert files[name] == source.read_bytes(), f'Out-of-date starter file {name}'
            subprocess.run([command, 'build'], cwd=app, check=True, timeout=900)
        binary = app / 'bin/weather' if stage == 7 else command
        with serve(app, binary, database=db, dev=stage < 7) as origin:
            request = client(origin)
            if stage == 4:
                assert request('/weather.js', raw=True) == previous
                script.write_bytes(files['public/weather.js'])
                assert request('/weather.js', raw=True) == files['public/weather.js']
            checkpoint(slug, request, origin, files)
            assert request('/tutorial', raw=True) == files['public/tutorial.html']
            if stage == 5:
                assert 'id="note"' not in request()
                assert 'version' not in request('/api/weather')['record']
            if stage == 6:
                template_edits(app, request)
                note = {'day': SAVED_DAY, 'version': 0, 'body': 'Rain at dusk'}
                saved = request('/api/notes', 200, 'POST', note)
                assert saved['version'] == 1 and saved['body'] == note['body']
            if stage == 7:
                assert request('/api/notes?day=' + SAVED_DAY) == saved
        if stage == 5:
            database_check(db)
        assert (app / 'package.lock').read_bytes() == files['package.lock']
        print(f'Lesson {stage} {slug} passed', flush=True)

    deploy(app, binary, tmp, reference, remix)


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--cli', type=Path, default=BLOOD / 'bin/plasma')
    mode.add_argument('--binary', type=Path, help='Check a compiled Cirrus deployment only')
    parser.add_argument('--reference', type=Path, help='Optional Rust benchmark executable')
    parser.add_argument(
        '--remix', action='store_true', help='Also compare the pinned Remix benchmark'
    )
    args = parser.parse_args()
    rust = args.reference.resolve(strict=True) if args.reference else None
    with TemporaryDirectory(prefix='plasma weather ') as temp:
        root = Path(temp).resolve()
        if args.binary:
            deploy(BLOOD, args.binary.resolve(strict=True), root, rust, args.remix)
        else:
            tutorial(args.cli.resolve(strict=True), root, rust, args.remix)
