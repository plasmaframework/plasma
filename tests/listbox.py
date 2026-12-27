"""Compare an independently generated listbox app with the installed @remix-run/ui module."""
import argparse
from contextlib import contextmanager
import json
import re
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from controls import ENGINES, HOST, LIBRARY, MOUNT, PARITY, locked, reference
from files import script
from server import ROOT, serve

GUIDE = Path(__file__).resolve().parents[1] / 'LISTBOX.md'
FIXTURE = PARITY / 'blood-listbox.mjs'


def cases():
    # Keep focus, default prevention, scroll position, both callbacks, option
    # registrations and rendered attributes together at each checkpoint.
    yield 'keys', {}, [
        'focus', 'Enter', 'ArrowUp', 'ArrowDown', 'ArrowUp', 'ArrowDown', 'Enter', 'Enter',
        'Space', 'End', 'ArrowDown', 'Home', 'ArrowUp']
    yield 'pointer', {}, [
        'focus', 'move:p', 'move:p', 'click:p', 'move:off', 'click:off', 'move:a', 'click:a',
        'leave', ('call', 'select', 'off'), ('call', 'select', 'gone')]
    yield 'controlled', dict(hold=True, start='b', selected='p'), [
        'focus', 'ArrowDown', 'Enter', ('change', dict(activeValue='a')), 'Enter',
        ('change', dict(value='a')), 'click:p', ('call', 'select', 'b'),
        ('change', dict(activeValue=None)), 'focus', 'Enter']
    yield 'typing', {}, [
        'focus', 'a', 'p', 'Backspace', 'Escape', 't', 'o', 'Escape', 'c',
        ('modified', 'k', dict(ctrlKey=True)), ('modified', 'a', dict(altKey=True)),
        ('modified', 'a', dict(metaKey=True)), 'Backspace', 'k', 'blur', 'focus', 'a', 'expire', 't']
    yield 'ref', dict(start='z', implicit=True), [
        'focus', ('call', 'navigateFirst'), ('call', 'navigatePrevious'), ('call', 'navigateLast'),
        ('call', 'navigateNext'), ('call', 'highlight', 'off'), ('call', 'selectActive'),
        ('call', 'highlight', 'gone'), ('call', 'scrollActiveOptionIntoView'), ('call', 'selectActive'),
        ('call', 'highlight', 'missing'), ('call', 'highlight', None), ('call', 'select', 'b'),
        ('call', 'highlightSearchMatch', 'co'), ('call', 'selectActive'), ('call', 'scrollActiveOptionIntoView')]
    yield 'lookup', {}, [
        ('match', 'a'), ('match', 'a', 'a'), ('match', 'a', 'b'), ('match', '東京'),
        ('match', 'Caf'), ('match', 'CO'), ('match', ''), ('match', 'z'), ('match', 'missing')]
    yield 'updates', dict(start='p', selected='p'), [
        'focus', ('edit', 'p', dict(disabled=True)), 'ArrowDown', ('edit', 'a', dict(hidden=True)),
        'Enter', 'ArrowDown', ('remove', 'b'), ('insert', dict(value='x', label='Fig')),
        'Home', 'Enter', ('edit', 'x', dict(label='Grape', textValue='Green')),
        ('match', 'gre'), ('empty', None), 'ArrowDown', 'Enter']


@contextmanager
def document(browser, origin, which):
    page = browser.new_page()
    page.set_default_timeout(5000)
    errors, imports = [], set()
    page.on('pageerror', lambda error: errors.append(str(error)))
    base = HOST if which == 'remix' else origin

    def route(req):
        url = req.request.url
        if url == base + '/probe.mjs':
            return req.fulfill(content_type='text/javascript', path=FIXTURE)
        if which == 'remix':
            if urlsplit(url).hostname != 'reference.invalid':
                return req.abort()
            if url == HOST + '/':
                paths = {'@remix-run/component': '/component/index.js', '@remix-run/ui/listbox': '/ui/listbox.js'}
                return req.fulfill(content_type='text/html', body=(
                    '<!doctype html><meta charset="utf-8"><script type="importmap">' +
                    json.dumps({'imports': paths}) + '</script>' + MOUNT))
            return reference(req, imports)
        if url in (base + '/', base + '/listbox.js'):
            return req.continue_()
        return req.abort()

    try:
        page.route('**/*', route)
        page.goto(base + '/')
        yield page
        assert imports == ({'listbox.js', 'lib/typeahead.js'} if which == 'remix' else set()), imports
        assert not errors, errors
    finally:
        page.close()


def step(page, item):
    if isinstance(item, tuple):
        command = dict(zip(('op', 'key', 'arg'), item))
        page.evaluate('arg => probe.command(arg)', command)
    elif item == 'focus':
        page.locator('[role=listbox]').focus()
    elif item == 'blur':
        page.locator('#after').focus()
    elif item == 'leave':
        page.locator('#after').hover()
    elif item == 'expire':
        page.evaluate('() => new Promise(done => setTimeout(done, 850))')
    elif item.startswith(('move:', 'click:')):
        action, value = item.split(':')
        node = page.locator(f'[data-value="{value}"] span')
        if action == 'move':
            node.hover()
        elif value == 'off':
            # Playwright's actionability check normally prevents this input.
            node.click(force=True)
        else:
            node.click()
    else:
        page.keyboard.press(item)
    return page.evaluate('probe.read()')


def trace(browser, origin, which, options, steps):
    with document(browser, origin, which) as page:
        rows = [page.evaluate("async args => (await import('/probe.mjs')).open(...args)", [which, options])]
        rows.extend(step(page, item) for item in steps)
        assert page.evaluate('probe.dispose()')
        return rows


def touch_guide(browser, origin):
    """Load the exact guide markup and the module from the generated server."""
    snippets = re.findall(r'^```html\n(.*?)^```$', GUIDE.read_text(), re.M | re.S)
    assert len(snippets) == 1
    page = browser.new_page(viewport={'width': 390, 'height': 844}, has_touch=True, device_scale_factor=2)
    errors, blocked = [], []
    page.set_default_timeout(5000)
    page.on('pageerror', lambda error: errors.append(str(error)))

    def route(req):
        if req.request.url == origin + '/guide':
            return req.fulfill(content_type='text/html', body=(
                '<!doctype html><meta charset="utf-8"><meta name="viewport" '
                'content="width=device-width,initial-scale=1">' + snippets[0]))
        if req.request.url == origin + '/listbox.js':
            return req.continue_()
        blocked.append(req.request.url)
        return req.abort()

    def selected(label):
        page.wait_for_function('label => document.querySelector("#route").textContent === label', arg=label)
        assert page.get_by_role('option', selected=True).all_text_contents() == [label]
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')

    try:
        page.route('**/*', route)
        page.goto(origin + '/guide')
        ports = page.get_by_role('listbox', name='Destination')
        ports.wait_for()
        selected('Hobart')
        for label, result in [('Melbourne', 'Melbourne'), ('Perth', 'Melbourne'), ('Hobart', 'Hobart')]:
            option = ports.get_by_role('option', name=label)
            assert option.is_disabled() == (label == 'Perth')
            box = option.bounding_box()
            assert box and box['height'] >= 44 and box['width'] >= 44, box
            # Send an actual touch even when the option is disabled.
            page.touchscreen.tap(box['x'] + box['width']/2, box['y'] + box['height']/2)
            selected(result)
        ports.focus()
        page.keyboard.press('Backspace')
        assert page.url == origin + '/guide' and ports.evaluate('el => el === document.activeElement')
        selected('Hobart')
        page.keyboard.press('Home')
        page.keyboard.press('ArrowDown')
        assert ports.get_attribute('aria-activedescendant') == ports.get_by_role(
            'option', name='Melbourne').get_attribute('id')
        selected('Hobart')
        page.keyboard.press('Enter')
        selected('Melbourne')
        assert not errors and not blocked, (errors, blocked)
    finally:
        page.close()


def check(browser, origin):
    total = backspaces = 0
    for name, options, steps in cases():
        reference_rows = trace(browser, origin, 'remix', options, steps)
        rows = trace(browser, origin, 'plasma', options, steps)
        for i, (actual, expected) in enumerate(zip(rows, reference_rows, strict=True)):
            if i and steps[i-1] == 'Backspace':
                assert expected['keys'] == [['Backspace', False]], expected
                assert actual['keys'] == [['Backspace', True]], actual
                assert actual['focus'] == expected['focus'] == 'list'
                expected = {**expected, 'keys': [['Backspace', True]]}
                backspaces += 1
            assert json.dumps(actual, sort_keys=True) == json.dumps(expected, sort_keys=True), (
                name, i, steps[i-1] if i else 'initial', actual, expected)
            assert actual['role'] == 'listbox' and actual['label'] == 'Fruit'
            assert all(o['linked'] for o in actual['options'])
        if name == 'keys':
            assert [row['active']['value'] for row in rows[3:7]] == ['z', 'p', 'p', 'a']
            assert [row['events'][0][:2] for row in rows[7:10]] == [['value', 'a']] * 3
        if name == 'controlled':
            assert rows[2]['active']['value'] == 'b' and rows[3]['selected']['value'] == 'p'
            assert rows[6]['selected']['value'] == 'a'
        if name == 'ref':
            assert rows[1]['scrolled'] and rows[1]['tabIndex'] == -1
        if name == 'lookup':
            assert [r['matches'][0] and r['matches'][0]['value'] for r in rows[1:]] == [
                'a', 'b', 'a', 't', None, 'c', None, 'z', None]
        if name == 'typing':
            assert rows[-1]['active']['value'] == 't'
        if name == 'updates':
            assert rows[10]['selected']['value'] == 'x'
            assert rows[-1]['options'] == [] and not rows[-1]['events']
        total += len(rows)
    assert total == 101 and backspaces == 2, (total, backspaces)

    # The Tab cases also differ in their focus target and active value.
    for key, target in [('Tab', 'after'), ('Shift+Tab', 'before')]:
        expected = trace(browser, origin, 'remix', dict(start='a'), ['focus', key])[-1]
        actual = trace(browser, origin, 'plasma', dict(start='a'), ['focus', key])[-1]
        assert expected['focus'] == 'list' and expected['keys'] == [['Tab', True]]
        assert expected['active']['value'] == 'p' and expected['events'][0][:2] == ['activeValue', 'p']
        assert actual['focus'] == target and actual['keys'] == [['Tab', False]]
        assert actual['active']['value'] == 'a' and not actual['events']
    with document(browser, origin, 'plasma') as page:
        assert page.evaluate("async () => (await import('/probe.mjs')).lifecycle()")
    touch_guide(browser, origin)
    return total


def check_pin():
    locked()
    exported = json.loads((LIBRARY / 'ui/package.json').read_text())['exports']
    assert exported['./listbox']['default'] == './dist/listbox.js'


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run without -O')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--engine', choices=ENGINES)
    args = parser.parse_args()
    check_pin()
    with TemporaryDirectory(prefix='plasma-listbox-') as tmp:
        cli = ROOT / 'bin/plasma'
        app = Path(tmp) / 'app'
        subprocess.run([cli, 'new', 'app'], cwd=tmp, check=True, timeout=90)
        for filename in ('runtime/listbox.blood', 'runtime/listbox_tests.blood'):
            assert (app / filename).read_bytes() == (ROOT / filename).read_bytes()
        shutil.copyfile(ROOT / 'tests/listbox.blood.in', app / 'app/main.blood')
        subprocess.run(['blood', 'pkg', 'fetch', '--offline'], cwd=app, check=True, timeout=180)
        subprocess.run([cli, 'build'], cwd=app, check=True, timeout=600)
        with serve(app, app / 'bin/app', name='Listbox', check_exit=True) as url, sync_playwright() as driver:
            script(url, '/listbox.js')
            for engine in (args.engine,) if args.engine else ENGINES:
                with getattr(driver, engine).launch() as browser:
                    count = check(browser, url)
                    print(engine, f'• {count} paired listbox states including two Backspace differences, two separate Tab cases and local checks including the phone guide', flush=True)
