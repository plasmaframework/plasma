"""Compare browser modules served by a native starter with the installed UI."""
import argparse
from contextlib import contextmanager
import json
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from controls import ENGINES, HOST, PARITY, locked, reference
from differential import browser_inputs, generated
from files import script
from server import serve


@contextmanager
def document(browser, origin, name, pinned, fixture, extras=(), viewport=(640, 480),
             modules=(), aliases=()):
    page = browser.new_page(viewport=dict(zip(('width', 'height'), viewport)), reduced_motion='no-preference')
    page.set_default_timeout(5000)
    errors, imports, assets = [], set(), set()
    page.on('pageerror', lambda error: errors.append(str(error)))
    base = HOST if pinned else origin
    allowed = {base + '/' + asset: PARITY / asset for asset in (fixture, *extras)}
    native = {base + '/modules/' + asset for asset in modules} if modules else {base + '/' + name + '.js'}
    paths = {'@remix-run/component': '/component/index.js',
             '@remix-run/component/jsx-runtime': '/component/jsx-runtime.js',
             '@remix-run/ui/' + name: '/ui/' + name + '.js'}
    if pinned and '/ui' in aliases:
        paths['tabbable'] = '/tabbable.js'
        allowed[base + '/tabbable.js'] = PARITY / 'node_modules/tabbable/dist/index.esm.js'
    directories = {'@remix-run/component': 'component', 'remix': 'remix'}
    directories.update({'@remix-run' + alias: alias[1:] for alias in aliases})
    for package, directory in directories.items():
        folder = PARITY / 'node_modules' / package
        manifest = json.loads((folder / 'package.json').read_text())
        for key, entry in manifest['exports'].items():
            suffix = key[1:]
            if package == 'remix' and not suffix.startswith(('/component', *aliases)):
                continue
            if not isinstance(entry, dict) or not str(entry.get('default', '')).endswith('.js'):
                continue
            path = entry['default'].removeprefix('./dist/')
            paths[package + suffix] = '/' + directory + '/' + path

    def route(req):
        url = req.request.url
        if url in allowed:
            return req.fulfill(content_type='text/javascript', path=allowed[url])
        if pinned:
            if url == HOST + '/':
                return req.fulfill(content_type='text/html', body=(
                    '<!doctype html><meta charset="utf-8"><script type="importmap">' +
                    json.dumps({'imports': paths}) + '</script><main></main>'))
            if url.startswith(HOST + '/remix/') and urlsplit(url).path in paths.values():
                path = urlsplit(url).path.removeprefix('/remix/')
                imports.add('remix/' + path)
                return req.fulfill(content_type='text/javascript', path=PARITY / 'node_modules/remix/dist' / path)
            for alias in aliases:
                if url.startswith(HOST + alias + '/'):
                    directory = (PARITY / 'node_modules/@remix-run' / alias[1:] / 'dist').resolve()
                    path = (directory / url.removeprefix(HOST + alias + '/')).resolve()
                    if path.is_relative_to(directory) and path.is_file() and path.suffix == '.js':
                        imports.add(path.name)
                        return req.fulfill(content_type='text/javascript', path=path)
            return reference(req, imports)
        if url == base + '/' or url in native:
            assets.add(url)
            return req.continue_()
        return req.abort()

    try:
        page.route('**/*', route)
        page.goto(base + '/')
        page.evaluate('async path => {window.probe = await import(path)}', '/' + fixture)
        yield page
        assert not errors, errors
        if pinned:
            entry = name + '.js'
            assert entry in imports and not assets, imports
        else:
            assert not imports and native <= assets, native - assets
    finally:
        page.close()


def run(name, compare, *, script_path=None, setup=None):
    if not __debug__:
        raise SystemExit('Use normal Python')
    parser = argparse.ArgumentParser()
    parser.add_argument('--engine', choices=ENGINES)
    args = parser.parse_args()
    locked()
    modules = browser_inputs() if name == 'browser' else ['runtime/' + name + '.blood']
    with generated(name, modules) as app:
        with serve(app, app / 'bin/app', name=name.capitalize(), check_exit=True) as origin, sync_playwright() as pw:
            script(origin, script_path or '/' + name + '.js')
            if setup:
                setup(origin)
            for engine in (args.engine,) if args.engine else ENGINES:
                with getattr(pw, engine).launch() as browser:
                    compare(browser, origin, engine)
