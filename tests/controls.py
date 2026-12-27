"""Exercise mounted controls against installed @remix-run/ui in separate pages."""
import argparse
import json
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from files import script
from server import ROOT, serve

PARITY = ROOT / 'framework/parity'
LIBRARY = PARITY / 'node_modules/@remix-run'
FIXTURE = PARITY / 'blood-controls.mjs'
HOST = 'https://reference.invalid'
NAMES = ('button', 'toggle', 'tabs', 'accordion')
MOUNT = '<form><main></main></form>'
ENGINES = ('chromium', 'firefox', 'webkit')


def locked():
    for name, expected in (('remix', '3.5.0'), ('@remix-run/ui', '0.16.0')):
        assert json.loads((PARITY / 'node_modules' / name / 'package.json').read_text())['version'] == expected
    exported = json.loads((LIBRARY / 'ui/package.json').read_text())['exports']
    for name in NAMES:
        assert exported['./' + name]['default'] == './dist/' + name + '.js', name


def reference(route, imports):
    url = urlsplit(route.request.url)
    if url.hostname != 'reference.invalid':
        return route.abort()
    if url.path == '/':
        paths = {'@remix-run/component': '/component/index.js',
                 **{'@remix-run/ui/' + name: '/ui/' + name + '.js' for name in NAMES}}
        return route.fulfill(content_type='text/html', body=(
            '<!doctype html><meta charset="utf-8"><script type="importmap">' +
            json.dumps({'imports': paths}) + '</script>' + MOUNT))
    for pkg in ('component', 'ui'):
        prefix = '/' + pkg + '/'
        if url.path.startswith(prefix):
            folder = (LIBRARY / pkg / 'dist').resolve()
            requested = url.path.removeprefix(prefix)
            path = (folder / requested).resolve()
            if path.is_relative_to(folder) and path.is_file() and path.suffix == '.js':
                if pkg == 'ui':
                    imports.add(requested)
                return route.fulfill(content_type='text/javascript', path=path)
    return route.abort()


def cases():
    for tag in ('button', 'span', 'a'):
        yield 'button', tag, {}, ['focus', 'Space', 'Enter', 'click', {'disabled': True}, 'try',
                                  {'focusableWhenDisabled': True}, 'focus', 'Space', 'try',
                                  {'disabled': False}, 'click']
    for tag in ('input', 'button', 'span'):
        yield 'toggle', tag, {'defaultChecked': True, 'name': 'post', 'value': 'yes', 'required': True}, [
            'click', 'Space', {'readOnly': True}, 'click', 'Space', {'readOnly': False, 'disabled': True},
            'try', {'disabled': False}, 'click']
        yield 'toggle', tag, {'checked': False}, ['click', {'checked': True}, 'Space', {'checked': False}]
    yield 'tabs', '', {}, ['focus', 'ArrowRight', 'ArrowRight', 'ArrowLeft', 'Home', 'End', 'ArrowUp',
                           'ArrowDown', 'Space', 'Enter', 'click:0', 'try:1', {'disabled': True}, 'try:2',
                           {'disabled': False}, 'click:2']
    for kind in ('tabs', 'accordion'):
        yield kind, '', {'plainDisabled': True}, [
            'focus', 'ArrowDown', 'ArrowUp', 'try:1', {'disabled': True}, 'try:2',
            {'disabled': False}, 'try:1', 'click:2']
    yield 'tabs', '', {'activeTab': '葉'}, ['click:0', {'activeTab': 'One & two'}, 'click:2']
    yield 'accordion', '', {'type': 'single', 'collapsible': True}, [
        'focus', 'Space', 'ArrowDown', 'Enter', 'Enter', 'ArrowUp', 'End', 'Home', 'click:2', 'try:1']
    yield 'accordion', '', {'type': 'single', 'collapsible': False, 'defaultValue': '葉'}, [
        'click:2', 'click:0', 'click:0', {'disabled': True}, 'try:2', {'disabled': False}, 'click:2']
    yield 'accordion', '', {'type': 'multiple'}, ['click:2', 'click:0', 'click:2', 'click:0']
    yield 'accordion', '', {'type': 'multiple', 'implicit': True}, ['click:2', 'click:0', 'click:2', 'click:0']
    yield 'accordion', '', {'type': 'multiple', 'value': ['葉']}, [
        'click:0', {'value': ['One & two', '葉']}, 'click:2']


def trace(browser, which, origin, case):
    kind, tag, options, steps = case
    page = browser.new_page()
    page.set_default_timeout(4000)
    errors, imports = [], set()
    page.on('pageerror', lambda err: errors.append(str(err)))

    def route(req):
        path = urlsplit(req.request.url).path
        if path == '/probe.mjs':
            return req.fulfill(content_type='text/javascript', path=FIXTURE)
        if which == 'remix':
            return reference(req, imports)
        if req.request.url in (origin + '/', origin + '/controls.js'):
            return req.continue_()
        return req.abort()

    try:
        page.route('**/*', route)
        page.goto((HOST if which == 'remix' else origin) + '/')
        result = [page.evaluate("async args => (await import('/probe.mjs')).open(...args)",
                                [which, kind, tag, options])]
        assert imports == ({name + '.js' for name in NAMES} if which == 'remix' else set())
        targets = page.locator('main ' + (tag or 'button'))
        for step in steps:
            if isinstance(step, dict):
                result.append(page.evaluate('options => test.update(options)', step))
                continue
            action, _, index = step.partition(':')
            element = targets.nth(int(index or 0))
            if action == 'try':
                element.evaluate('node => node.click()')
            elif action == 'focus':
                element.focus()
            elif action == 'click':
                # WebKit can leave a clicked control unfocused. Explicitly focus
                # before the key sequence so we compare the same input.
                element.focus()
                element.click(force=True)
            else:
                page.keyboard.press(action)
            result.append(page.evaluate('test.read()'))
        assert page.evaluate('test.dispose()') == [], case
        assert not errors, errors
        return result
    finally:
        page.close()


def compare(browser, origin):
    total = 0
    for case in cases():
        reference_rows = trace(browser, 'remix', origin, case)
        rows = trace(browser, 'plasma', origin, case)
        for index, (actual, expected) in enumerate(zip(rows, reference_rows, strict=True)):
            assert json.dumps(actual, sort_keys=True) == json.dumps(expected, sort_keys=True), (
                case[:3], index, actual, expected)
            total += 1
    assert total == 158, total
    return total


def lifetime(browser, origin):
    page = browser.new_page()
    problems = []
    page.on('pageerror', lambda err: problems.append(str(err)))
    try:
        page.route('**/probe.mjs', lambda r: r.fulfill(content_type='text/javascript', path=FIXTURE))
        page.goto(origin + '/')
        assert page.evaluate("async () => (await import('/probe.mjs')).lifecycle()")
        assert not problems, problems
    finally:
        page.close()


def check(app, engines):
    locked()
    with serve(app, app / 'bin/app', name='Controls', check_exit=True) as origin, sync_playwright() as playwright:
        script(origin, '/controls.js')
        for engine in engines:
            with getattr(playwright, engine).launch() as browser:
                lifetime(browser, origin)
                count = compare(browser, origin)
                print(engine, f'• {count} control states and event sequences matched @remix-run/ui 0.16.0', flush=True)


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Use normal Python')
    parser = argparse.ArgumentParser()
    parser.add_argument('--engine', choices=ENGINES)
    args = parser.parse_args()
    with TemporaryDirectory(prefix='plasma-controls-') as tmp:
        cli = ROOT / 'bin/plasma'
        app = Path(tmp) / 'app'
        subprocess.run([cli, 'new', 'app'], cwd=tmp, check=True, timeout=90)
        shutil.copyfile(ROOT / 'tests/controls.blood.in', app / 'app/main.blood')
        subprocess.run(['blood', 'pkg', 'fetch', '--offline'], cwd=app, check=True, timeout=180)
        subprocess.run([cli, 'build'], cwd=app, check=True, timeout=600)
        check(app, (args.engine,) if args.engine else ENGINES)
