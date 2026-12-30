"""Compare Remix 3.5.0, Router.fetch, serial HTTP, workers and both Airspace readers."""

import argparse
import base64
from contextlib import closing
import gzip
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory
from unittest.mock import patch

from urllib.parse import urlsplit

from fixture_cache import temporary_project
from server import ROOT, serve, wait_for

CLI = ROOT / 'bin/plasma'
ORACLE = ROOT / 'framework/parity/blood-files.mjs'
POLICY = 'private, max-age=120'
FIELDS = {
    'cache': 'cache-control', 'media': 'content-type', 'range': 'content-range',
    'accept': 'accept-ranges', 'vary': 'vary', 'etag': 'etag', 'date': 'last-modified',
    'encoding': 'content-encoding', 'nosniff': 'x-content-type-options',
}


def exchange(origin, method, path, headers=()):
    with closing(HTTPConnection('127.0.0.1', urlsplit(origin).port, timeout=20)) as conn:
        conn.putrequest(method, path, skip_accept_encoding=True)
        for key, value in headers:
            conn.putheader(key, value)
        conn.endheaders()
        with conn.getresponse() as response:
            data = response.read()
            raw = response.getheaders()
            fields = {k.lower(): v for k, v in raw}
            for key in (*FIELDS.values(), 'content-length'):
                assert sum(k.lower() == key for k, _ in raw) <= 1, (path, key, raw)
            if response.status == 304:
                assert not data and 'content-length' not in fields, (path, raw)
            elif method == 'HEAD':
                assert not data
            else:
                assert len(data) == int(fields['content-length']), (path, len(data), raw)
            return response.status, fields, data


def wire(origin):
    def request(method, path, headers):
        status, fields, body = exchange(origin, method, path, headers.items())
        if method == 'HEAD' and status != 304:
            # A range applies only to GET. Compare the HEAD length to the
            # actual encoded representation that each server sent on GET.
            full = [(k, v) for k, v in headers.items() if k.lower() != 'range']
            expected_status, _, payload = exchange(origin, 'GET', path, full)
            assert status == expected_status and int(fields['content-length']) == len(payload)
        return dict(status=status, body=base64.b64encode(body).decode(),
                    **{k: fields.get(v, '') for k, v in FIELDS.items()})
    return request


def memory(app, binary):
    def request(method, path, headers):
        args = [item for pair in headers.items() for item in pair]
        return json.loads(subprocess.check_output([binary, method, path, *args], cwd=app, timeout=10))
    return request


def compare(request, cases):
    initial = {}
    for case in cases:
        method, path = case['method'], case['path']
        if path not in initial:
            first = request('GET', path, {})
            assert first['etag'].startswith('W/"') and first['etag'].endswith('"') and first['date']
            initial[path] = first['etag'], first['date']
        tag, stamp = initial[path]
        headers = {k: v.replace('@tag', tag).replace('@date', stamp).replace('@opaque', tag[2:])
                   for k, v in case['input'].items()}
        actual = request(method, path, headers)
        expected = {k: v for k, v in case.items() if k not in ('input', 'method', 'path', 'type')}
        expected['media'] = case['type']
        # Both implementations issue opaque weak tags. Compare their use
        # in every condition and ensure the same tag survives a 206/304.
        expected['etag'] = tag if expected['etag'] else ''
        if actual['encoding'] == 'gzip' and method != 'HEAD':
            raw = gzip.decompress(base64.b64decode(actual['body']))
            actual['body'] = base64.b64encode(raw).decode()
        for side in (expected, actual):
            side['media'] = side['media'].lower().replace(' ', '')
        # Documented framework policies are checked explicitly. Keep cache
        # metadata on a 304 and harden every error with no-store and nosniff.
        if case['input'].get('If-Range') == '@date':
            # The versioned route guarantees distinct seconds. The ordinary
            # filesystem route cannot make that guarantee.
            full = next(r for r in cases if r['path'] == path and r['method'] == 'GET' and not r['input'])
            assert case['status'] == 206 and case['range'] == 'bytes 2-4/1536'
            assert base64.b64decode(case['body']) == base64.b64decode(full['body'])[2:5]
            version = request(method, '/version.jpg', headers)
            version['media'] = version['media'].lower().replace(' ', '')
            assert version == expected, (version, expected)
            for stale in ('Tue, 31 Dec 2024 23:59:59 GMT', 'Wed, 01 Jan 2025 00:00:01 GMT',
                          'Mon, 01 Jan 2025 00:00:00 GMT', 'Tue, 31 Dec 2024 24:00:00 GMT', tag, ''):
                received = request(method, '/version.jpg', {**headers, 'If-Range': stale})
                assert received['status'] == 200 and received['body'] == full['body']
            expected.update(status=200, range='', body=full['body'])
        if case['status'] == 304:
            assert not case['cache'] and not case['vary']
            expected['cache'] = POLICY
            expected['vary'] = 'Accept-Encoding' if path == '/large.css' else ''
        if case['status'] >= 400:
            assert not case['cache']
            expected.update(cache='no-store', nosniff='nosniff')
        if case['status'] in (400, 416):
            # These short known-length error bodies never negotiate a coding.
            assert case['vary'] == 'Accept-Encoding'
            expected['vary'] = ''
        diff = {k: (str(expected.get(k))[:100], str(actual.get(k))[:100])
                for k in actual.keys() | expected.keys() if expected.get(k) != actual.get(k)}
        assert not diff, (method, path, headers, diff)
    for path in ('/link', '/huge', '/unknown'):
        missing = request('GET', path, {'Range': 'bytes=0-1'})
        assert missing['status'] == 404 and not missing['etag'] and missing['cache'] == 'no-store'
    assert request('GET', '/', {})['cache'] == 'private, no-store'
    assert request('GET', '/api', {'If-None-Match': '*'})['cache'] == 'no-store'
    refused = request('POST', '/photo.jpg', {})
    assert refused['status'] == 405, refused
    archived = request('GET', '/archive', {'Accept-Encoding': 'gzip'})
    assert archived['status'] == 200 and archived['cache'] == 'no-cache' and not archived['encoding']
    assert archived['body'] == request('GET', '/data.gz', {})['body']


def fixtures(app):
    root = app / 'media'
    root.mkdir()
    for path, data in {
        'photo.jpg': bytes(range(256)) * 6, 'empty.png': b'',
        'small.css': b'a' * 1023, 'large.css': b'b' * 1024,
        'data.gz': gzip.compress(b'rows' * 2048, mtime=0),
    }.items():
        (root / path).write_bytes(data)
        os.utime(root / path, (1735689600, 1735689600))
    (root / 'link').symlink_to('../package.lock')
    with (root / 'huge').open('wb') as large:
        large.truncate(16 * 1024 * 1024 + 1)
    return root


def prepared(app, binary, cases):
    source = app / 'media/photo.jpg'
    original = source.read_bytes()
    for mode in ['prepared-serial', 'prepared']:
        with serve(app, binary, name='Files', clean_path=True, check_exit=True, args=[mode]) as origin:
            compare(wire(origin), cases)
            _, fields, _ = exchange(origin, 'GET', '/photo.jpg')
            source.write_bytes(original[::-1])
            os.utime(source, (1735689602, 1735689602))
            tag = fields['etag']
            assert exchange(origin, 'GET', '/photo.jpg')[2] == original
            assert exchange(origin, 'GET', '/photo.jpg', [('If-None-Match', tag)])[0] == 304
            for path in ('/photo.jpg/', '/%70hoto.jpg', '/photo.jpg/more'):
                received = exchange(origin, 'GET', path)[0]
                assert received == 404, (mode, path, received)
            if mode == 'prepared':
                port = urlsplit(origin).port
                with closing(HTTPConnection('127.0.0.1', port, timeout=5)) as blocked, \
                     closing(HTTPConnection('127.0.0.1', port, timeout=5)) as conn:
                    blocked.request('GET', '/hold')
                    wait_for(app / 'active')
                    try:
                        assert exchange(origin, 'GET', '/api')[0] == 503
                        conn.connect()
                        sock = conn.sock
                        for method, extra, status, body in [
                            ('HEAD', {}, 200, b''), ('GET', {}, 200, original),
                            ('GET', {'If-None-Match': tag}, 304, b''),
                            ('GET', {'Range': 'bytes=2-4'}, 206, original[2:5]),
                        ]:
                            conn.request(method, '/photo.jpg?v=1', headers=extra)
                            with conn.getresponse() as res:
                                assert res.status == status and res.read() == body
                                assert conn.sock is sock
                    finally:
                        (app / 'finish').touch()
                    assert blocked.getresponse().read() == b'dynamic'
        with serve(app, binary, name='Files', clean_path=True, check_exit=True, args=[mode]) as origin:
            status, fields, body = exchange(origin, 'GET', '/photo.jpg', [('If-None-Match', tag)])
            assert status == 200 and body == original[::-1] and fields['etag'] != tag
        source.write_bytes(original)
        os.utime(source, (1735689600, 1735689600))
    with serve(app, binary, name='Files', clean_path=True, check_exit=True, args=['restricted']) as origin:
        for method in ('GET', 'HEAD'):
            assert exchange(origin, method, '/photo.jpg')[0] == 403
        assert exchange(origin, 'GET', '/large.css')[0] == 200
    print(f'{len(cases)} cases on both prepared adapters, reload, overload, reuse and middleware passed')


def verify(app, binary, cases):
    compare(memory(app, binary), cases)
    prepared(app, binary, cases)
    for args in [('serial',), ()]:
        with serve(app, binary, name='Files', clean_path=True, check_exit=True, args=args) as origin:
            compare(wire(origin), cases)
            path = '/photo.jpg'
            _, fields, original = exchange(origin, 'GET', path)
            tag = fields['etag']
            status, _, _ = exchange(origin, 'GET', path, [('If-None-Match', '"x"'), ('If-None-Match', tag)])
            assert status == 304
            status, _, _ = exchange(origin, 'GET', path, [('Range', 'bytes=0-1'), ('Range', 'bytes=5-7')])
            assert status == 400
            # A filesystem timestamp cannot guarantee a strong validator.
            status, _, body = exchange(origin, 'GET', path,
                                       [('Range', 'bytes=1-3'), ('If-Range', fields['last-modified'])])
            assert status == 200 and body == original
            source = app / 'media/photo.jpg'
            source.write_bytes(original[::-1])
            os.utime(source, (1735689602, 1735689602))
            status, changed, body = exchange(origin, 'GET', path, [('If-None-Match', tag)])
            assert status == 200 and changed['etag'] != tag and body == original[::-1]
            source.write_bytes(original)
            os.utime(source, (1735689600, 1735689600))
    print(f'{len(cases)} pinned Remix file cases, including six weight differences, checked through Router.fetch, serial HTTP and workers')


def weight_cases(oracle):
    # Check the complete Remix response for each policy difference. For
    # Plasma use the refusal from the same middleware with both weights zero.
    rows = oracle['weighted']
    weights = ('q=0.123', 'q=0.000', 'q=1.000', 'q=0.', 'Q=0', 'q=1.01', 'q=.5', 'q=0.0001', 'q=1e-3', 'q=+1')
    anchors = {r['input']['Accept-Encoding']: r for r in oracle['cases']
               if r['path'] == '/large.css' and r['method'] == 'GET' and list(r['input']) == ['Accept-Encoding']}
    gzip_row = anchors['gzip']
    refusal = anchors['gzip;q=0, identity;q=0']
    assert gzip_row['status'] == 200 and gzip_row['encoding'] == 'gzip' and refusal['status'] == 406
    for i, (weight, row) in enumerate(zip(weights, rows, strict=True)):
        headers = {'Accept-Encoding': f'gzip;{weight}, identity;q=0'}
        reference = refusal if weight in ('q=0.000', 'q=0.') else gzip_row
        assert row == dict(reference, input=headers), weight
        yield row if i < 4 else dict(refusal, input=headers)


def check(root):
    app = root / 'files'
    subprocess.run([CLI, 'new', app], cwd=root, check=True)
    fixtures(app)
    source = ROOT / 'tests/files.blood.in'
    snippets = re.findall(r'```blood\n(.*?)\n```', (ROOT / 'FILES.md').read_text(), re.S)
    assert len(snippets) == 4
    for snippet in snippets:
        assert ' '.join(snippet.split()) in ' '.join(source.read_text().split())
    oracle = json.loads(subprocess.check_output(['node', ORACLE, app / 'media', '--media'], timeout=30))
    cases, formats = oracle['cases'], oracle['formats']
    assert len(formats) == 53 and len(cases) == 90 + 5 * len(formats)
    entries = []
    for name, media in formats.items():
        assert re.fullmatch(r'[a-z0-9-]+', name) and re.fullmatch(r'[a-z0-9/+.=; -]+', media)
        entries.append(f'("{name}", "{media}"),')
    template = source.read_text().replace('// MEDIA FIXTURES', '\n        '.join(entries))
    (app / 'app/main.blood').write_text(template)
    subprocess.run([CLI, 'build'], cwd=app, check=True, timeout=600)
    verify(app, app / 'bin/app', cases + list(weight_cases(oracle)))


def script(origin, path):
    """Check the request-aware built-in modules over the real HTTP adapter."""
    encoded = [('Accept-Encoding', 'gzip')]
    status, plain, source = exchange(origin, 'GET', path)
    assert status == 200 and plain['content-type'] == 'text/javascript; charset=utf-8'
    assert plain['cache-control'] == 'no-cache' and plain['vary'] == 'Accept-Encoding'
    assert 'content-encoding' not in plain and len(source) > 1024
    tag = plain['etag']
    status, sent, body = exchange(origin, 'GET', path, encoded)
    assert status == 200 and sent['content-encoding'] == 'gzip' and sent['etag'] == tag
    assert len(body) < len(source) and gzip.decompress(body) == source
    status, head, _ = exchange(origin, 'HEAD', path, encoded)
    assert status == 200 and head['etag'] == tag and int(head['content-length']) == len(body)
    status, cached, _ = exchange(origin, 'GET', path, [*encoded, ('If-None-Match', tag)])
    assert status == 304 and cached['vary'] == 'Accept-Encoding' and cached['cache-control'] == 'no-cache'
    print(f'{path} {len(source):,} raw bytes, {len(body):,} gzip, 304 on revalidation', flush=True)


def catalogue(origin, app, embedded):
    script(origin, '/plasma-actions.js')
    for path in ('/api/lesson', '/api/world', '/api/room'):
        status, fields, _ = exchange(origin, 'GET', path, [('If-None-Match', '*')])
        assert status == 200 and fields['cache-control'] == 'no-store' and 'etag' not in fields
    for path in ('/package.lock', '/airspace-room.sqlite', '/airspace-feed.sqlite', '/public/missing.jpg'):
        status, fields, _ = exchange(origin, 'GET', path, [('Range', 'bytes=0-2')])
        assert status == 404 and fields['cache-control'] == 'no-store'
    count = compressed = ranged = 0
    for directory in ('public', 'data'):
        for path in sorted((app / directory).glob('*')):
            if path.name.startswith('.') or not path.is_file():
                continue
            url = '/' + path.relative_to(app).as_posix()
            data = path.read_bytes()
            status, fields, plain = exchange(origin, 'GET', url)
            assert status == 200 and data == plain, url
            binary = path.suffix in ('.jpg', '.gz', '.woff')
            policy = 'private, max-age=3600' if binary else 'no-cache'
            tag = fields['etag']
            assert tag.startswith('W/"') and ('last-modified' in fields) != embedded
            assert fields['cache-control'] == policy and fields['x-content-type-options'] == 'nosniff'
            assert fields['referrer-policy'] == 'same-origin' and 'content-encoding' not in fields
            status, cached, _ = exchange(origin, 'GET', url, [('If-None-Match', tag)])
            assert status == 304 and cached['cache-control'] == policy and cached['etag'] == tag, url
            encoding = [('Accept-Encoding', 'gzip')]
            status, head, _ = exchange(origin, 'HEAD', url, encoding)
            assert status == 200 and head['etag'] == tag
            status, sent, coded = exchange(origin, 'GET', url, encoding)
            assert status == 200 and int(head['content-length']) == len(coded)
            assert head.get('content-encoding') == sent.get('content-encoding')
            if binary:
                assert coded == data and 'content-encoding' not in sent
                assert sent['accept-ranges'] == 'bytes'
                if path.suffix == '.gz':
                    assert fields['content-type'] == 'application/gzip'
                for spec, start, end in [('1-31', 1, 31), ('-17', len(data) - 17, len(data) - 1)]:
                    status, headers, part = exchange(origin, 'GET', url, [*encoding, ('Range', 'bytes=' + spec)])
                    assert status == 206 and headers['content-range'] == f'bytes {start}-{end}/{len(data)}'
                    assert headers['etag'] == tag and part == data[start:end + 1]
                    assert 'content-encoding' not in headers
                status, headers, _ = exchange(origin, 'GET', url, [('Range', f'bytes={len(data)}-')])
                assert status == 416 and headers['content-range'] == f'bytes */{len(data)}'
                assert headers['cache-control'] == 'no-store'
                ranged += 1
            elif len(data) >= 1024:
                assert sent['content-encoding'] == 'gzip' and gzip.decompress(coded) == data
                assert sent['vary'] == cached['vary'] == 'Accept-Encoding'
                compressed += 1
            else:
                assert coded == data and 'content-encoding' not in sent
            count += 1
    assert compressed >= 3 and ranged >= 5
    mode = 'embedded' if embedded else 'disk'
    print(f'Airspace {mode} served {count} assets, {compressed} with gzip and {ranged} with byte ranges')


def airspace(app):
    import airspace

    with TemporaryDirectory(prefix='plasma-files-') as empty:
        with airspace.launch(Path(empty), app / 'bin/airspace') as origin:
            catalogue(origin, app, True)
    with airspace.launch(app, app / 'bin/disk') as origin:
        catalogue(origin, app, False)


def site_refresh(root):
    # Mutate only an isolated copy. Check the same native executable with
    # and without preloading, then restart on the edited build.
    options = dict(name='Plasma', args=['serve'], clean_path=True)
    for preload in (True, False):
        with TemporaryDirectory(prefix='snapshot-site-') as tmp, patch.dict(os.environ):
            if preload:
                os.environ['PLASMA_SITE_PRELOAD'] = '1'
            else:
                os.environ.pop('PLASMA_SITE_PRELOAD', None)
            base = Path(tmp)
            clone = base / 'site/out'
            shutil.copytree(root, clone)
            targets = {
                'index.html': (('/', '/index.html'), True),
                'folio/index.html': (('/folio', '/folio/'), True),
                'assets/effect.wasm': (('/assets/effect.wasm',), True),
                'globe/data/tracks-0.gz': (('/globe/data/tracks-0.gz',), False),
            }
            if (clone / 'tutorial.html').exists():
                targets['tutorial.html'] = (('/tutorial', '/tutorial.html'), False)
            if (clone / 'docs/index.html').exists():
                targets['docs/index.html'] = (('/docs', '/docs/', '/docs.html'), True)
            after = {}
            with serve(base, ROOT / 'bin/showcase', **options) as origin:
                for file, (paths, pinned) in targets.items():
                    before = (clone / file).read_bytes()
                    tags = set()
                    for path in paths:
                        code, fields, body = exchange(origin, 'GET', path)
                        assert code == 200 and body == before, path
                        tags.add(fields['etag'])
                    assert len(tags) == 1
                    tag, = tags
                    new = before + b' changed'
                    (clone / file).write_bytes(new)
                    for path in paths:
                        code, fields, body = exchange(origin, 'GET', path, [('If-None-Match', tag)])
                        if preload and pinned:
                            assert code == 304 and fields['etag'] == tag, (path, code)
                            assert exchange(origin, 'GET', path)[2] == before
                        else:
                            assert code == 200 and fields['etag'] != tag and body == new, (path, code)
                        after[path] = new
            with serve(base, ROOT / 'bin/showcase', **options) as origin:
                for path, expected in after.items():
                    code, fields, body = exchange(origin, 'GET', path)
                    assert code == 200 and body == expected, path
    print(f'{len(after)} site paths checked after edits and restarts, live and preloaded')


def site():
    """Exercise the actual build directory, including a conditional repeat visit."""
    root = ROOT / 'site/out'
    site_refresh(root)
    pages = [('/', 'index.html'), ('/airspace/', 'airspace/index.html'), ('/globe/', 'globe/index.html')]
    assets = [p.relative_to(root).as_posix() for p in (root / 'globe').rglob('*')
              if p.is_file() and p.name != 'index.html']
    assert sum('/data/tracks-' in path for path in assets) == 12
    pages.extend(('/' + name, name) for name in sorted(assets))
    encoded = [('Accept-Encoding', 'gzip')]
    with serve(ROOT, ROOT / 'bin/showcase', name='Plasma', args=['serve'], clean_path=True) as origin:
        total = 0
        for path, name in pages:
            code, fields, payload = exchange(origin, 'GET', path, encoded)
            assert code == 200 and fields['cache-control'] == 'no-cache', (path, fields)
            total += len(payload)
            plain = gzip.decompress(payload) if 'content-encoding' in fields else payload
            assert plain == (root / name).read_bytes(), path
            if name.endswith('.gz'):
                assert 'content-encoding' not in fields and fields['accept-ranges'] == 'bytes'
            if name.endswith('.html') or name.endswith('replay.js'):
                assert fields['content-encoding'] == 'gzip' and fields['vary'] == 'Accept-Encoding'
            tag = fields['etag']
            code, head, _ = exchange(origin, 'HEAD', path, encoded)
            assert code == 200 and int(head['content-length']) == len(payload) and head['etag'] == tag
            code, cached, _ = exchange(origin, 'GET', path, encoded + [('If-None-Match', tag)])
            assert code == 304 and cached['etag'] == tag and cached['cache-control'] == 'no-cache'
        code, missing, _ = exchange(origin, 'GET', '/globe/api/live', encoded)
        assert code == 404 and missing['cache-control'] == 'no-store'
    print(f'{len(pages)} site resources revalidated without a body after {total:,} bytes on the first GETs')


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--airspace', type=Path, help='Check an Airspace app with bin/airspace and bin/disk')
    mode.add_argument('--site', action='store_true', help='Check the built local site with bin/showcase')
    args = parser.parse_args()
    if args.site:
        site()
    elif args.airspace:
        airspace(args.airspace.resolve(strict=True))
    else:
        with temporary_project('plasma-files-') as tmp:
            check(Path(tmp).resolve())
