"""Exercise the full Airspace tutorial and the generated standalone executable.

Build bin/plasma first. No live requests or persistent databases are needed.
"""
import argparse
from contextlib import ExitStack, closing, contextmanager
from hashlib import sha256
from http.client import HTTPConnection
import json
import os
import re
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from unittest.mock import patch
from urllib.parse import urlsplit

from fixture_cache import temporary_project
from server import serve, request, ROOT

TEMPLATE = ROOT / 'tutorial/airspace'
CLI = ROOT / 'bin/plasma'


def run(directory, *args, expect_error=None, clean=False):
    env = dict(os.environ)
    if clean:
        env['PATH'] = ''
    result = subprocess.run([str(arg) for arg in args], cwd=directory, env=env,
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=480, text=True)
    if expect_error:
        assert result.returncode and expect_error in result.stdout, result.stdout
    else:
        assert result.returncode == 0, (args, result.stdout)
        for line in result.stdout.splitlines():
            if line.startswith(('ok ', 'ok: ', 'Airspace · ')):
                print(line, flush=True)


def http(base, path, code=200, method='GET'):
    with closing(HTTPConnection('127.0.0.1', urlsplit(base).port, timeout=20)) as conn:
        conn.request(method, path)
        with conn.getresponse() as reply:
            data = reply.read()
            assert reply.status == code, (method, path, reply.status, code, data[:120])
            return data, {k.lower(): v for k,v in reply.getheaders()}


@contextmanager
def launch(app, binary, *, offline=True):
    with TemporaryDirectory(prefix='airspace-stores-') as store, patch.dict(
        os.environ,
        AIRSPACE_DB=str(Path(store) / 'room.sqlite'),
        AIRSPACE_FEED_DB=str(Path(store) / 'feed.sqlite'),
        AIRSPACE_OFFLINE='1' if offline else '0',
    ):
        with serve(app, binary, name='Airspace', clean_path=True, check_exit=True) as origin:
            yield origin


def files(app):
    return {file.relative_to(app): file.read_bytes() for base in ('airspace','data','public','runtime','client','sqlite')
            for file in (app/base).rglob('*') if file.is_file() and not file.name.startswith('.')}


def guide_code(app):
    # Compare excerpts as tokens, ignoring indentation introduced by a
    # surrounding function. Compile the complete files during the lessons.
    source = (TEMPLATE.parent/'airspace.md').read_text()
    blocks = re.findall(r'```blood\n(.*?)\n```',source,re.S)
    assert len(blocks)==5, len(blocks)
    for name, block in zip(('server','world','feed','feed_store','room'),blocks,strict=True):
        actual = (app/'airspace'/f'{name}.blood').read_text()
        assert ' '.join(block.split()) in ' '.join(actual.split()), (name,block)
    snippets = re.findall(r'```js\n(.*?)\n```',source,re.S)
    assert len(snippets)==2 and snippets[1] in (app/'public/pair.js').read_text()
    print('All five Blood excerpts and the playback write match their compiled project',flush=True)


def metadata(app, n):
    assert json.loads((app / 'plasma.json').read_text()) == dict(entry='airspace.main', binary='airspace', lesson=n)
    assert (app / 'PLASMA_VERSION').read_text().strip() == '0.1.0-alpha.6'
    assert (app / 'client').exists() == (n>=3) and (app / 'sqlite').exists() == (n>=3)
    for name, lesson in [('data/airports.json',2),('public/feed.js',3),('data/tracks-11.gz',4),('public/exposure.js',4),
                         ('public/parts.js',4),
                         ('public/flight.js',5),('public/recordings.js',6),('public/pair.js',7),
                         ('airspace/application_tests.blood',8)]:
        assert (app / name).is_file() == (n >= lesson), (name,n)


def resources(origin, app, n):
    assert request(origin, '/api/lesson') == n
    root, headers = http(origin, '/')
    assert root == (app / 'public/index.html').read_bytes()
    assert "connect-src 'self'" in headers['content-security-policy']
    assert 'unsafe-eval' not in headers['content-security-policy']
    assert headers['x-content-type-options'] == 'nosniff'
    assert headers['referrer-policy'] == 'same-origin'
    tutorial = (app / 'public/tutorial.html').read_bytes()
    assert b'Open Airspace' in tutorial and http(origin, '/tutorial')[0] == tutorial
    assert b'<h2 id="serve-a-globe"' in tutorial
    for path in ('/airspace-room.sqlite', '/airspace-feed.sqlite', '/airspace/main.blood', '/plasma.json',
                 '/data/secret.txt', '/public/missing.jpg', '/package.lock'):
        http(origin, path, 404)
    assert json.loads(http(origin, '/data/../airspace-room.sqlite', 400)[0]) == {'error':'Invalid request target'}
    http(origin, '/api/lesson', 405, 'POST')
    if n >= 2:
        data = request(origin, '/api/world')
        for key in ('airports','links','day'):
            assert data[key] == json.loads((app/'data'/f'{key}.json').read_text()), key
    else:
        http(origin, '/api/world', 404)
    if n >= 3:
        offline = request(origin, '/api/live', 503)
        assert offline['aircraft'] == [] and offline['stale'] and offline['nextRefresh'] is None
        assert 'disabled' in offline['error']
    else:
        http(origin, '/api/live', 404)
    if n >= 6:
        assert request(origin, '/api/recordings') == {'recordings':[]}
        http(origin, '/api/recordings/000', 404)
    else:
        http(origin, '/api/recordings', 404)
    if n >= 7:
        body, fields = http(origin, '/api/room')
        assert int(fields['x-airspace-time']) >= json.loads(body)['state']['stamp']
        assert b'export function createActions' in http(origin,'/plasma-actions.js')[0]
    else:
        http(origin, '/api/room', 404)
        http(origin, '/plasma-actions.js', 404)
    for directory in ('public','data'):
        for path in (app / directory).glob('*'):
            if path.name.startswith('.') or not path.is_file():
                continue
            url = '/'+path.relative_to(app).as_posix()
            raw, meta = http(origin, url)
            assert raw == path.read_bytes(), url
            if path.suffix == '.gz':
                assert meta['content-type'] == 'application/gzip' and 'content-encoding' not in meta
                head, _ = http(origin, url, method='HEAD')
                assert head == b''
    print('All project assets, protected paths, headers and lesson routes passed', n, flush=True)


def standalone(app, binary):
    metadata(app,8)
    with TemporaryDirectory(prefix='airspace-only-') as tmp:
        work = Path(tmp)
        copy = Path(shutil.copy2(binary,work/'airspace'))
        assert list(work.iterdir()) == [copy]
        with launch(work,copy) as origin:
            resources(origin,app,8)
        assert list(work.iterdir()) == [copy]
        print('One executable and an empty PATH passed',flush=True)


def refusal_tests(app, cli):
    """Only touch generated files in a private fixture."""
    output = app/'bin/airspace'
    expected = sha256(output.read_bytes()).digest()
    image = app/'public/day.jpg'
    saved = app/'saved.jpg'
    image.rename(saved)
    try:
        run(app,cli,'build',expect_error='Expected a regular asset')
        image.symlink_to(saved)
        run(app,cli,'build',expect_error='Expected a regular asset')
        image.unlink()
        image.write_bytes(b'x'*4_194_305)
        run(app,cli,'build',expect_error='Expected a regular asset')
    finally:
        if image.exists() or image.is_symlink():
            image.unlink()
        saved.rename(image)
    assert expected == sha256(output.read_bytes()).digest()
    print('A missing, symlinked or oversized asset preserves the prior executable',flush=True)


def build_lesson(app, n, browser=None):
    metadata(app,n)
    if n in (1,3):
        run(app,'blood','pkg','fetch','--offline')
    run(app,'blood','check')
    run(app,'blood','check','--frozen')
    if n in (1,2,3,7,8):
        run(app,'blood','lint','airspace/')
        run(app,CLI,'test')
    if n==8:
        guide_code(app)
        # The disk-backed release and embedded build instantiate different
        # server layers. A test binary alone misses ownership lowering failures.
        run(app, 'blood', 'build', 'airspace.main', '--release', '-o', 'bin/disk')
        with launch(app, app/'bin/disk') as origin:
            resources(origin, app, n)
        before = files(app)
        run(app,CLI,'build')
        assert files(app)==before
        executable=app/'bin/airspace'
        standalone(app,executable)
        refusal_tests(app,CLI)
    else:
        run(app,'blood','build','airspace.main','--dev','-o','bin/lesson')
        executable=app/'bin/lesson'
    with launch(app,executable) as origin:
        resources(origin,app,n)
        if browser:
            check_screen(browser,origin,n)


def check_screen(browser,origin,n):
    from playwright.sync_api import expect
    page=browser.new_page(viewport={'width':1280,'height':800}, reduced_motion='reduce')
    errors=[]
    failed=[]
    try:
        page.on('pageerror',lambda error: errors.append(str(error)))
        page.on('response',lambda r: failed.append((r.status,r.url)) if r.status>=400 and
                r.url != origin+'/api/live' else None)
        page.goto(origin)
        expect(page.locator('#earth[data-renderer]')).to_have_count(1,timeout=15000)
        expect(page.locator('#busy')).to_be_hidden(timeout=15000)
        assert page.locator('#modes').is_visible()==(n>=3)
        assert page.locator('#playback').is_visible()==(n>=4)
        if n in (2,3):
            expect(page.locator('#total')).to_have_text('4,010')
        if n>=4:
            expect(page.locator('#total')).to_have_text('4,745',timeout=15000)
        if n>=5:
            expect(page.locator('#callsign')).to_have_text('UAL2441')
        if n>=3:
            page.locator('#live').click()
            expect(page.locator('#notice')).to_contain_text('disabled')
            assert page.locator('#saved').is_visible()==(n>=6)
            page.locator('#replay').click()
            expect(page.locator('#total')).to_have_text('4,010' if n==3 else '4,745')
            if n==3:
                expect(page.locator('#playback')).to_be_hidden()
                assert not page.evaluate("performance.getEntriesByType('resource').some(e=>e.name.includes('/data/tracks-'))")
            else:
                expect(page.locator('#playback')).to_be_visible()
        assert page.locator('#paths').is_visible()==(n>=4)
        assert page.locator('#share').is_visible()==(n>=7)
        assert not failed and not errors, (failed,errors)
        print('Browser checkpoint passed',n,flush=True)
    finally:
        page.close()


def lessons(screens):
    with temporary_project('plasma-airspace-lessons-') as root, ExitStack() as stack:
        browser = None
        if screens:
            from playwright.sync_api import sync_playwright
            pw = stack.enter_context(sync_playwright())
            browser = stack.enter_context(pw.chromium.launch())
        cli = Path(shutil.copy2(CLI,root/'plasma'))
        app = root/'sky'
        for args in [('--airspace','--lesson','0'),('--airspace','--lesson','9')]:
            run(root,cli,'new','invalid',*args,expect_error='Choose lesson',clean=True)
        assert not (root/'invalid').exists()
        run(root,cli,'new','sky','--airspace','--lesson','1',clean=True)
        run(root,cli,'new','sky','--airspace',expect_error='Cannot create',clean=True)
        run(app,cli,'lesson',3,expect_error='Only the next',clean=True)
        original=(app/'airspace/main.blood').read_bytes()
        (app/'airspace/main.blood').write_text('// learner change')
        run(app,cli,'lesson',2,expect_error='Save your edits',clean=True)
        metadata(app,1)
        assert not (app/'data/links.json').exists()
        assert (app/'airspace/main.blood').read_text()=='// learner change'
        (app/'airspace/main.blood').write_bytes(original)
        (app/'my-notes.txt').write_text('keep me')
        for n in range(1,9):
            if n>1:
                run(app,cli,'lesson',n,clean=True)
            build_lesson(app,n,browser)
            assert (app/'my-notes.txt').read_text()=='keep me'
        run(app,cli,'lesson',8,expect_error='Only the next',clean=True)
        run(root,cli,'new','fresh','--airspace',clean=True)
        fresh=root/'fresh'
        assert files(fresh)==files(app)
        for name in ('workspace.blood','plasma.json','PLASMA_VERSION','README.md','AGENTS.md','package.lock'):
            assert (app/name).read_bytes()==(fresh/name).read_bytes(), name
        assert (fresh/'public/tutorial.html').read_bytes()==(ROOT/'bin/airspace.html').read_bytes()
        for folder in ('public','data'):
            for src in (TEMPLATE/folder).iterdir():
                if src.is_file() and not src.name.startswith('.'):
                    assert src.read_bytes()==(fresh/folder/src.name).read_bytes(),src
        print('Eight lessons and the fresh starter produce identical projects',flush=True)


if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--app',type=Path,help='Check an already built final project')
    parser.add_argument('--screens',action='store_true',help='Check all eight lessons in Chromium')
    opts=parser.parse_args()
    if opts.app:
        final=opts.app.resolve()
        guide_code(final)
        standalone(final,final/'bin/airspace')
    else:
        lessons(opts.screens)
