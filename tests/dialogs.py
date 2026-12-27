"""Compare the opt-in Blood dialog module with the locked UI package in isolated documents."""
import argparse
from contextlib import contextmanager
import json
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from controls import ENGINES, HOST, LIBRARY, MOUNT, PARITY, locked, reference
from files import script
from server import ROOT, serve

FIXTURE = PARITY / 'blood-dialogs.mjs'
TABBABLE = PARITY / 'node_modules/tabbable/dist/index.esm.js'
REASONS = {'trigger', 'close', 'outside-click', 'escape-key', 'focus-out', 'programmatic'}


def cases():
    yield 'triggers', {}, [
        'click:off', 'prevent:show', 'focus:show', 'veto', 'click:show', 'veto', 'click:show',
        'click:ignored', 'prevent:close', 'veto', 'click:icon', 'Escape', 'veto', 'click:icon',
        'focus:other', 'click:other', 'Escape']
    yield 'keyboard', {}, [
        'focus:before', 'show', 'Tab', 'Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab',
        'focus:before', 'repeat', 'composing', 'consumed', 'Escape', 'close']
    yield 'outside', {}, [
        'focus:show', 'click:show', 'insert', 'drag', 'alternate', 'click:live', 'veto',
        'backdrop', 'veto', 'backdrop', 'show:other', 'close']
    yield 'options', {'defaultOpen': True, 'initial': 'target', 'final': 'after',
                      'closeOnEscape': False, 'closeOnOutsideClick': False}, [
        'Escape', 'backdrop', {'closeOnEscape': True}, 'Escape', 'show', 'close', 'show']
    yield 'controlled', {'defaultOpen': True, 'open': False}, [
        'click:show', 'show', {'open': True}, 'show', 'Escape', 'click:close', 'close',
        {'open': False}, 'show:other', {'open': True}, 'close', {'open': False}]
    yield 'nonmodal', {'modal': False}, [
        'focus:show', 'click:show', 'focus:other', 'focus:after', 'click:show', 'backdrop',
        'show', {'closeOnOutsideClick': False}, 'focus:after', 'backdrop', 'click:show',
        'focus:before', 'show', 'close']
    yield 'trap', {'modal': 'trap-focus'}, [
        'focus:show', 'click:show', 'focus:before', 'Shift+Tab', 'Tab', 'insert',
        {'modal': True}, {'modal': False}, {'modal': 'trap-focus'}, 'Escape']
    yield 'manual focus', {'modal': False, 'initial': False, 'final': False}, [
        'focus:before', 'show', 'focus:target', 'close', 'focus:show', 'click:show', 'click:close']
    yield 'removed focus', {'defaultOpen': True}, ['remove:first', 'Tab', 'Escape']
    yield 'touch', {}, ['touch:show', 'Tab', 'Escape', 'empty', 'show', 'Tab', 'Shift+Tab', 'Escape']
    yield 'animations', {}, [
        'click:show', 'pause', 'close', 'show', 'finish', 'pause', 'close', 'cancel',
        'show', 'infinite', 'close', 'cancel']
    yield 'pointer', {}, [
        'focus:show', 'pointer:show', 'reject', 'pointer:icon', 'Escape', 'pointer:backdrop',
        'reject', 'pointer:backdrop', 'pointer:other', 'pointer:icon']
    yield 'disposed open', {}, ['click:show']


def check_pin():
    locked()
    exported = json.loads((LIBRARY / 'ui/package.json').read_text())['exports']
    assert exported['./dialog']['default'] == './dist/dialog.js'
    assert TABBABLE.is_file()


def oracle(route, imports):
    url = urlsplit(route.request.url)
    if url.hostname != 'reference.invalid':
        return route.abort()
    if url.path == '/':
        paths = {'@remix-run/component': '/component/index.js',
                 '@remix-run/component/jsx-runtime': '/component/jsx-runtime.js',
                 '@remix-run/ui/dialog': '/ui/dialog.js', 'tabbable': '/tabbable.js'}
        return route.fulfill(content_type='text/html', body=(
            '<!doctype html><meta charset="utf-8"><script type="importmap">' +
            json.dumps({'imports': paths}) + '</script>' + MOUNT))
    if url.path == '/tabbable.js':
        return route.fulfill(content_type='text/javascript', path=TABBABLE)
    return reference(route, imports)


@contextmanager
def document(browser, which, origin, module):
    page = browser.new_page()
    page.set_default_timeout(5000)
    errors, imports = [], set()
    page.on('pageerror', lambda error: errors.append(str(error)))

    def route(req):
        url = req.request.url
        if url == base + '/probe.mjs':
            return req.fulfill(content_type='text/javascript', path=FIXTURE)
        if which == 'remix':
            return oracle(req, imports)
        if url in (base + '/', base + module):
            return req.continue_()
        return req.abort()

    base = HOST if which == 'remix' else origin
    try:
        page.route('**/*', route)
        page.goto(base + '/')
        yield page
        assert ('dialog.js' in imports) == (which == 'remix'), imports
        assert not errors, errors
    finally:
        page.close()


def trace(browser, origin, which, settings, actions):
    with document(browser, which, origin, '/dialogs.js') as page:
        rows = [page.evaluate("async args => (await import('/probe.mjs')).mount(...args)",
                              [which, settings])]
        for step in actions:
            if step in ('Tab', 'Shift+Tab', 'Escape'):
                page.keyboard.press(step)
                step = 'read'
            elif isinstance(step, str) and step.startswith('pointer:'):
                target = step.removeprefix('pointer:')
                if target == 'backdrop':
                    page.locator('#edit-backdrop').click(position={'x': 5, 'y': 5})
                else:
                    page.locator('#' + target).click()
                step = 'read'
            rows.append(page.evaluate('action => probe.step(action)', step))
        cleanup = page.evaluate('probe.dispose()')
        assert cleanup == [[], True, 0, 'visible', [None, 'false'], ['initial', 'true']], (which, cleanup)
        return rows


def compare(browser, origin):
    reasons = set()
    count = 0
    for name, settings, actions in cases():
        expected = trace(browser, origin, 'remix', settings, actions)
        actual = trace(browser, origin, 'plasma', settings, actions)
        for step, a, b in zip(['initial', *actions], actual, expected, strict=True):
            differences = {key: (a.get(key), b.get(key)) for key in a.keys() | b.keys()
                           if json.dumps(a.get(key)) != json.dumps(b.get(key))}
            assert not differences, (name, step, differences)
            reasons.update(e[2] for e in b['events'] if e[0] == 'request')
            count += 1
    assert count == 140, count
    assert reasons == REASONS, reasons
    with document(browser, 'plasma', origin, '/dialogs.js') as page:
        assert page.evaluate("async () => (await import('/probe.mjs')).lifecycle()")
    return count


def baseline(browser, origin):
    rows = {}
    for which in ('remix', 'plasma'):
        with document(browser, which, origin, '/controls.js') as page:
            initial = page.evaluate("async which => (await import('/probe.mjs')).baseline(which)", which)
            assert initial == [True, 'first'], (which, initial)
            page.keyboard.press('Escape')
            rows[which] = page.evaluate('readBaseline()')
    assert rows == {'remix': [True, ['trigger', 'escape-key']], 'plasma': [False, []]}, rows
    return rows


def check(app, engines, before=False):
    check_pin()
    name, path = ('Controls', '/controls.js') if before else ('Dialogs', '/dialogs.js')
    with serve(app, app / 'bin/app', name=name, check_exit=True) as origin, sync_playwright() as playwright:
        script(origin, path)
        for engine in engines:
            with getattr(playwright, engine).launch() as browser:
                if before:
                    print(engine, '• native dialog and controls before the adapter', baseline(browser, origin), flush=True)
                else:
                    print(engine, '•', compare(browser, origin),
                          'dialog states and all six request reasons matched @remix-run/ui 0.16.0', flush=True)


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Use normal Python')
    parser = argparse.ArgumentParser()
    parser.add_argument('--engine', choices=ENGINES)
    parser.add_argument('--baseline', action='store_true')
    args = parser.parse_args()
    with TemporaryDirectory(prefix='plasma-dialogs-') as tmp:
        cli = ROOT / 'bin/plasma'
        app = Path(tmp) / 'app'
        subprocess.run([cli, 'new', 'app'], cwd=tmp, check=True, timeout=90)
        fixture = 'controls.blood.in' if args.baseline else 'dialogs.blood.in'
        shutil.copyfile(ROOT / 'tests' / fixture, app / 'app/main.blood')
        subprocess.run(['blood', 'pkg', 'fetch', '--offline'], cwd=app, check=True, timeout=180)
        subprocess.run([cli, 'build'], cwd=app, check=True, timeout=600)
        check(app, (args.engine,) if args.engine else ENGINES, args.baseline)
