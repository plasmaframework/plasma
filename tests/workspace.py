"""Replay a generated Folio starter. Use a new database for every browser case."""
from contextlib import contextmanager
import argparse
import gzip
import importlib
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from playwright.sync_api import sync_playwright

from files import script as check_script
from fixture_cache import temporary_project
from server import ROOT, serve

BROWSERS = ('chromium', 'firefox', 'webkit')
FLOWS = ('controls', 'editor', 'gestures', 'tables', 'pages', 'blank', 'sync')


def generate(root):
    cli = ROOT / 'bin/plasma'
    subprocess.run([cli, 'new', 'folio', '--workspace'], cwd=root, env={'PATH': ''}, check=True)
    app = root / 'folio'
    for cmd in (['blood', 'pkg', 'fetch', '--offline'], ['blood', 'check'], ['blood', 'check', '--frozen'],
                ['blood', 'lint', 'app/'], [cli, 'test'], [cli, 'build']):
        subprocess.run(cmd, cwd=app, check=True)
    assert not (app / 'folio.sqlite').exists()
    return app


@contextmanager
def folio_project(app=None):
    """Own the compiler cache across generation and any nested development builds."""
    with temporary_project('generated-folio-') as root:
        yield app.resolve() if app else generate(root)


@contextmanager
def instance(app, *, empty=False):
    with TemporaryDirectory(prefix='folio-smoke-') as tmp:
        database = Path(tmp) / 'workspace.sqlite'
        with patch.dict(os.environ, FOLIO_DB=str(database), FOLIO_EMPTY='1' if empty else '0'):
            with serve(app, app / 'bin/app', name='Folio', clean_path=True, check_exit=True) as origin:
                yield origin
        assert database.exists()


def assets(app):
    with instance(app) as origin:
        def read(path, expected, mime):
            with urlopen(origin + path, timeout=10) as response:
                assert response.status == 200 and response.read() == expected, path
                assert response.headers.get_content_type() == mime, (path, response.headers)
                if mime == 'text/html':
                    policy = response.headers['Content-Security-Policy']
                    assert "script-src 'self'" in policy and "frame-ancestors 'none'" in policy
                    if path == '/tutorial':
                        assert "default-src 'none'" in policy and "font-src data:" in policy
                        assert b'Build Folio in Blood' in expected and b'Open Folio' in expected
                        assert response.headers['Cache-Control'] == 'no-cache'
                    else:
                        assert "script-src 'self';" in policy
        public = app / 'public'
        kinds = {'.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.css': 'text/css',
                 '.js': 'text/javascript', '.txt': 'text/plain'}
        for file in sorted(public.iterdir()):
            if file.name == 'index.html':
                for path in ('/', '/p/home', '/p/missing'):
                    read(path, file.read_bytes(), 'text/html')
            elif file.name == 'tutorial.html':
                read('/tutorial', file.read_bytes(), 'text/html')
            else:
                read('/' + file.name, file.read_bytes(), kinds[file.suffix])
        assert (public / 'tutorial.html').is_file()
        for path, method, status in (('/tutorial', 'DELETE', 405), ('/tutorial/missing', 'GET', 404)):
            try:
                with urlopen(Request(origin + path, method=method), timeout=10):
                    raise AssertionError((method, path))
            except HTTPError as error:
                assert error.code == status, error
                error.close()
        for name in ('menus', 'choices', 'notices'):
            check_script(origin, '/' + name + '.js')
        with urlopen(origin + '/drafts.js', timeout=10) as module:
            data = module.read()
            assert b'createDraft(' in data and b'createDraftJournal(' in data
    print('Folio shell, local files, tutorial, UI controls and drafts passed', flush=True)


def prepared_assets(app):
    """Exercise opt-in file snapshots using a disposable deployment."""
    with TemporaryDirectory(prefix='folio-files-') as tmp:
        root = Path(tmp)
        for folder in ('public', 'data'):
            shutil.copytree(app / folder, root / folder)
        (root / 'bin').mkdir()
        shutil.copy2(app / 'bin/app', root / 'bin/app')
        source = root / 'public/editor-engine.js'
        old = source.read_bytes()
        edited = old + b'\n// saved during a review\n'
        assert 1024 < len(old) < len(edited) < 256 * 1024

        def read(origin, expected):
            with urlopen(Request(origin + '/editor-engine.js', headers={'Accept-Encoding': 'gzip'}),
                         timeout=10) as reply:
                assert reply.status == 200 and reply.headers['Content-Encoding'] == 'gzip'
                assert reply.headers['Cache-Control'] == 'no-cache'
                assert reply.headers['Cross-Origin-Resource-Policy'] == 'same-origin'
                assert reply.headers['Referrer-Policy'] == 'same-origin'
                assert gzip.decompress(reply.read()) == expected
                return reply.headers['ETag']

        for mode in (None, '0', '1'):
            source.write_bytes(old)
            with patch.dict(os.environ):
                os.environ.pop('FOLIO_PRELOAD', None)
                if mode is not None:
                    os.environ['FOLIO_PRELOAD'] = mode
                with instance(root) as origin:
                    tag = read(origin, old)
                    source.write_bytes(edited)
                    selected = old if mode == '1' else edited
                    new_tag = read(origin, selected)
                    assert (new_tag == tag) == (mode == '1')
                    with urlopen(Request(origin + '/editor-engine.js', method='HEAD'), timeout=10) as reply:
                        assert reply.status == 200 and int(reply.headers['Content-Length']) == len(selected)
                        assert reply.read() == b''
                    if mode == '1':
                        book = root / 'public/tutorial.html'
                        book.write_bytes(b'<main>Updated lesson</main>')
                        with urlopen(origin + '/tutorial', timeout=10) as reply:
                            assert reply.read() == book.read_bytes()
                if mode == '1':
                    with instance(root) as origin:
                        assert read(origin, edited) != tag
        # Only explicitly prepared files fail closed at startup.
        for invalid in (b'x' * (256 * 1024 + 1), None):
            if invalid is None:
                source.unlink()
            else:
                source.write_bytes(invalid)
            env = dict(FOLIO_DB=str(root / 'isolated.sqlite'), FOLIO_PRELOAD='1',
                       HOST='127.0.0.1', PORT='0', PATH='')
            failed = subprocess.run([root / 'bin/app'], cwd=root, env=env, capture_output=True, timeout=15)
            assert failed.returncode == 1 and b'Cannot preload /editor-engine.js' in failed.stderr, failed
            assert b'http://' not in failed.stdout
            with patch.dict(os.environ, FOLIO_PRELOAD='0'), instance(root) as origin:
                with urlopen(origin + '/style.css', timeout=10) as reply:
                    assert reply.status == 200
    print('Folio public files, opt-in snapshots, revalidation and restart passed', flush=True)


def development_assets(app):
    """The development build must show edits even if a deployment opts in."""
    with TemporaryDirectory(prefix='folio-dev-') as tmp:
        root = Path(tmp) / 'app'
        shutil.copytree(app, root, ignore=shutil.ignore_patterns('.blood', 'bin', '*.sqlite*'))
        script = root / 'public/editor-engine.js'
        old = script.read_bytes()
        subprocess.run(['blood', 'pkg', 'fetch', '--offline'], cwd=root, check=True)
        with patch.dict(os.environ, FOLIO_DB=str(root / 'dev.sqlite'), FOLIO_PRELOAD='1'):
            with serve(root, ROOT / 'bin/plasma', dev=True, name='Folio') as origin:
                for change in (old, old + b'\n// dev refresh\n'):
                    script.write_bytes(change)
                    with urlopen(origin + '/editor-engine.js', timeout=10) as reply:
                        assert reply.status == 200 and reply.read() == change
    print('Folio development files remain live with preloading enabled', flush=True)


def check(app, suites, engines):
    if 'native' in suites:
        assets(app)
        prepared_assets(app)
        development_assets(app)
        for name in ('store', 'import', 'extras', 'cancellation'):
            importlib.import_module('workspace_' + name).check(app)
    flows = [name for name in FLOWS if name in suites]
    if not flows:
        return
    with sync_playwright() as playwright:
        for engine in engines:
            browser = getattr(playwright, engine).launch()
            try:
                for name in flows:
                    with instance(app, empty=name == 'blank') as origin:
                        print('Checking', engine, browser.version, name, flush=True)
                        importlib.import_module('workspace_' + name).check(browser, origin)
                    assert not browser.contexts, (name, 'unclosed contexts')
                    print('Passed', engine, name, flush=True)
            finally:
                browser.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--app', type=Path, help='Use an existing disposable built Folio project')
    parser.add_argument('--suite', action='append', choices=('native', *FLOWS))
    parser.add_argument('--engine', action='append', choices=BROWSERS)
    args = parser.parse_args()
    with folio_project(args.app) as app:
        check(app, args.suite or ['native', *FLOWS], args.engine or BROWSERS)


if __name__ == '__main__':
    main()
