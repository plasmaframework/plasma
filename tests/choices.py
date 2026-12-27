"""Compare three generated value pickers with independently mounted locked UI modules."""
from contextlib import contextmanager
import argparse
import json
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from controls import ENGINES, HOST, LIBRARY, MOUNT, PARITY, locked, reference
from dialogs import TABBABLE
from files import script
from server import ROOT, serve

KINDS = ('select', 'combobox', 'autocomplete')
PROBE = PARITY / 'blood-choices.mjs'


def cases():
    yield 'select', 'navigation', {}, [
        'focus', 'ArrowDown', 'ArrowDown', 'ArrowUp', 'ArrowDown', 'End', 'ArrowDown', 'Home',
        'ArrowDown', 'Enter', 'ArrowUp', 'ArrowUp', 'Escape']
    yield 'select', 'pointer', {}, [
        'click', ('reject',), ('move', 'adl'), 'pick:adl', 'click', 'pick:adl', 'click', 'blur']
    yield 'select', 'typeahead', {}, ['focus', 'a', 'd', 'Escape', 't', 'o', 'ArrowUp', 'c', 'Space']
    yield 'select', 'current', dict(defaultValue='aus', defaultLabel='Austin'), [
        'focus', 'ArrowUp', 'ArrowDown', 'Enter', 'ArrowDown', 'Escape']
    for portal in (True, False):
        for tab in ('Tab', 'Shift+Tab'):
            yield 'select', ('portal-' if portal else 'local-') + tab, dict(portal=portal), [
                'focus', 'ArrowDown', 'ArrowDown', tab]
    yield 'combobox', 'navigation', {}, [
        'focus', 'ArrowUp', 'ArrowDown', 'ArrowUp', 'ArrowDown', 'Enter',
        'ArrowUp', 'Escape', 'type:aus', 'ArrowDown', 'Enter', 'blur']
    yield 'combobox', 'pointer', {}, [
        'click', ('reject',), ('move', 'adl'), 'pick:adl', 'click', 'pick:adl', 'click',
        'type:can', 'pick:cbr', 'blur']
    yield 'combobox', 'filter', {}, [
        'focus', 'type:a', 'Enter', 'ArrowUp', 'ArrowDown', 'type:Ad', 'ArrowDown', 'Enter',
        'type:Unknown', 'Escape', 'type:Tokyo', 'blur', 'focus', 'type:T', 'blur']
    yield 'combobox', 'clear', {}, [
        'focus', 'type:Adelaide', 'Escape', 'blur', 'focus', 'type:A', 'type:', 'ArrowDown', 'Escape',
        'type:Adelaide closed', 'blur']
    yield 'combobox', 'default', dict(defaultValue='akl'), ['focus', 'click', 'ArrowDown', 'Enter']
    yield 'combobox', 'portal', dict(portal=True), ['click', 'pick:akl', 'click', 'Tab']
    yield 'autocomplete', 'navigation', {}, [
        'click', 'ArrowDown', 'ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowDown',
        'Enter', 'type:apple', 'Enter', 'type:arbitrary', 'Escape', 'blur']
    yield 'autocomplete', 'pointer', dict(openOnInputClick=True), [
        'click', ('reject',), ('move', 'Adelaide'), 'pick:Adelaide', 'clear', 'click', 'blur']
    yield 'autocomplete', 'inline-preview', dict(inlinePreview=True), [
        'focus', 'type:A', 'type:Au', 'ArrowDown', 'ArrowDown', 'Escape', 'ArrowUp', 'Enter', 'clear']
    yield 'autocomplete', 'automatic', dict(autoHighlight=True), [
        'focus', 'type:A', 'Enter', 'type:au', 'ArrowDown', 'Enter', 'type:No match', 'blur']
    yield 'autocomplete', 'bounded', dict(autoHighlight='always', loopHighlight=False), [
        'focus', 'type:A', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'Escape']
    yield 'autocomplete', 'late', dict(autoHighlight=True, empty=True), [
        'focus', 'type:A', ('edit', 'all'), ('edit', 'empty'), 'Escape', ('edit', 'all'),
        'type:query', ('edit', 'empty'), 'blur', ('edit', 'all')]
    yield 'autocomplete', 'form-reset', dict(defaultValue='Katoomba'), [
        'focus', 'type:Other', ('reset',), 'type:Latest', 'clear', 'type:']
    yield 'autocomplete', 'read-only', dict(readOnly=True, defaultValue='Fixed', openOnInputClick=True), [
        'focus', 'click', 'ArrowDown', 'Escape']
    yield 'autocomplete', 'portal', dict(portal=True), ['focus', 'type:Test', 'pick:Auckland', 'type:A', 'Tab']
    for kind in KINDS:
        yield kind, 'outside', {}, ['focus', 'ArrowDown', 'outside']
    yield 'select', 'buttons', {}, ['focus', 'Enter', 'Escape', 'Space', 'End', 'Space']
    yield 'select', 'updates', {}, [
        ('update', dict(disabled=True)), ('click',), ('update', dict(disabled=False)), 'focus', 't']
    yield 'combobox', 'updates', {}, [
        ('update', dict(disabled=True)), ('click',), ('update', dict(disabled=False)), 'focus',
        'type:Adelaide closed', 'ArrowDown', 'Enter', 'blur']
    yield 'autocomplete', 'updates', dict(inlinePreview=True, report=True), [
        'focus', 'type:Ad', 'ArrowUp', ('update', dict(disabled=True)),
        ('update', dict(disabled=False)), ('click',)]
    yield 'autocomplete', 'readonly', dict(report=True, inlinePreview=True), [
        'focus', 'type:Adelaide', 'ArrowDown', ('update', dict(readOnly=True)), ('click',), 'ArrowUp']
    yield 'autocomplete', 'callbacks', dict(report=True, autoHighlight=True), [
        'focus', 'type:Ad', 'ArrowDown', 'Enter', 'type:To', 'Escape',
        'ArrowUp', 'Enter', 'clear', 'type:hey', 'blur']
    yield 'autocomplete', 'modified', {}, [
        'focus', 'Alt+ArrowDown', 'Shift+ArrowUp', 'Control+ArrowDown', 'ArrowUp',
        'Alt+ArrowDown', 'Shift+ArrowUp', 'Escape']
    yield 'autocomplete', 'controlled', dict(report=True, value='Initial', open=False), [
        'focus', 'ArrowDown', 'type:Request', ('update', dict(value='Accepted', open=True)),
        'ArrowUp', 'Enter', ('update', dict(value='Canberra', open=False)), 'clear', 'blur']
    for kind in KINDS:
        yield kind, 'disabled', dict(disabled=True, defaultValue='aus'), [('click',)]
        if kind != 'select':
            yield kind, 'composition', {}, [
                'focus', ('start',), 'type:東', ('ime', 'Enter'), ('ime', 'ArrowDown'),
                ('ime', 'Escape'), ('end',), 'ArrowDown', 'Enter']


@contextmanager
def document(browser, origin, peer):
    page = browser.new_page()
    errors, imports, blocked = [], set(), []
    page.set_default_timeout(5000)
    page.on('pageerror', lambda e: errors.append(str(e)))
    base = HOST if peer == 'remix' else origin

    def route(req):
        url = req.request.url
        if url == base + '/probe.mjs':
            return req.fulfill(content_type='text/javascript', path=PROBE)
        if peer == 'remix' and urlsplit(url).hostname == 'reference.invalid':
            if url == HOST + '/':
                paths = {'@remix-run/component': '/component/index.js',
                         '@remix-run/component/jsx-runtime': '/component/jsx-runtime.js', 'tabbable': '/tabbable.js',
                         **{'@remix-run/ui/' + name: '/ui/' + name + '.js' for name in KINDS}}
                return req.fulfill(content_type='text/html', body=(
                    '<!doctype html><meta charset="utf-8"><script type="importmap">' +
                    json.dumps({'imports': paths}) + '</script>' + MOUNT))
            if url == HOST + '/tabbable.js':
                return req.fulfill(content_type='text/javascript', path=TABBABLE)
            return reference(req, imports)
        if peer == 'plasma' and url in (base + '/', base + '/choices.js'):
            return req.continue_()
        blocked.append(url)
        return req.abort()

    try:
        page.route('**/*', route)
        page.goto(base + '/')
        yield page, imports
        assert not errors and not blocked, (errors, blocked)
    finally:
        page.close()


def step(page, item):
    if isinstance(item, tuple):
        page.evaluate('arg => choiceTrace.call(arg)', item)
    elif item.startswith('type:'):
        page.locator('#prompt').fill(item.split(':', 1)[1])
    elif item.startswith('pick:'):
        page.locator('[data-value="' + item.split(':', 1)[1] + '"] span').click()
    elif item == 'focus':
        page.locator('#prompt').focus()
    elif item == 'blur':
        page.locator('#after').focus()
    elif item == 'click':
        page.locator('#prompt').click()
    elif item == 'outside':
        page.mouse.click(20, 20)
    elif item == 'clear':
        page.locator('#clear').click()
    else:
        page.keyboard.press(item)
    return page.evaluate('choiceTrace.read()')


def trace(browser, origin, peer, kind, config, steps):
    with document(browser, origin, peer) as (page, imports):
        rows = [page.evaluate("async args => (await import('/probe.mjs')).trace(...args)", [peer, kind, config])]
        if peer == 'remix':
            assert {kind + '.js', 'listbox.js', 'popover.js'} <= imports, imports
        else:
            assert not imports
        rows.extend(step(page, item) for item in steps)
        assert page.evaluate('choiceTrace.dispose()')
        return rows


def pins():
    locked()
    assert TABBABLE.is_file()
    exported = json.loads((LIBRARY / 'ui/package.json').read_text())['exports']
    for kind in KINDS:
        assert exported['./' + kind]['default'] == './dist/' + kind + '.js'


def touch_guide(browser, origin):
    snippets = re.findall(r'^```html\n(.*?)^```$', (ROOT / 'CHOICES.md').read_text(), re.M | re.S)
    assert len(snippets) == 1
    page = browser.new_page(viewport={'width': 390, 'height': 844}, has_touch=True, device_scale_factor=2)
    page.set_default_timeout(5000)
    errors, blocked = [], []
    page.on('pageerror', lambda error: errors.append(str(error)))

    def route(req):
        if req.request.url == origin + '/guide':
            return req.fulfill(content_type='text/html', body=snippets[0])
        if req.request.url == origin + '/choices.js':
            return req.continue_()
        blocked.append(req.request.url)
        return req.abort()

    def tap_option(name, disabled=False):
        row = page.get_by_role('option', name=name, exact=True)
        assert row.is_disabled() == disabled
        box = row.bounding_box()
        assert box and box['width'] >= 44 and box['height'] >= 44, box
        assert box['x'] >= 0 and box['x'] + box['width'] <= 390
        assert box['y'] >= 0 and box['y'] + box['height'] <= 844
        page.touchscreen.tap(box['x'] + box['width']/2, box['y'] + box['height']/2)

    try:
        page.route('**/*', route)
        page.goto(origin + '/guide')
        seat = page.get_by_role('button', name='Seat', exact=True)
        port = page.get_by_role('combobox', name='Destination')
        meet = page.get_by_role('combobox', name='Meeting place')
        port.wait_for()
        seat.tap()
        tap_option('Aisle', True)
        assert seat.get_attribute('aria-expanded') == 'true'
        tap_option('Window')
        assert seat.text_content() == 'Window'
        port.tap()
        port.fill('To')
        page.keyboard.press('ArrowDown')
        page.keyboard.press('Enter')
        assert port.input_value() == 'Tokyo'
        meet.tap()
        tap_option('Taxi rank')
        assert meet.input_value() == 'Taxi rank'
        page.get_by_role('button', name='Clear').tap()
        assert meet.input_value() == ''
        meet.fill('Blue café')
        page.get_by_role('button', name='Review').tap()
        assert page.locator('#summary').text_content() == 'window · HND · Blue café'
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        assert not blocked and not errors, (blocked, errors)
    finally:
        page.close()


def expected_state(kind, name, index, ref):
    """Assert the exact locked side of every intentional difference."""
    if kind == 'select':
        if name == 'pointer' and index == 8:
            assert ref['focus'] == 'after' and ref['visible'] and ref['expanded']
            return {**ref, 'visible': False, 'expanded': False}
        if (name == 'current' and index <= 2) or name == 'disabled':
            assert ref['linked'] is None and ref['selected'] == 'aus'
            return {**ref, 'linked': 'aus'}
    if kind == 'combobox' and name == 'clear':
        options = [row.copy() for row in ref['options']]
        if index in (4, 5):
            assert ref['text'] == 'Adelaide' and ref['submitted'] == ['']
            assert options[2][0] == 'adl' and options[2][4] == 'false'
            options[2][4] = 'true'
            return {**ref, 'submitted': ['adl'], 'options': options}
        if index == 7:
            assert not ref['visible'] and ref['text'] == ''
            assert [row[0] for row in options if row[2]] == ['tok', 'cbr']
            for row in options:
                row[2] = False
            return {**ref, 'options': options}
    if kind == 'autocomplete' and name == 'updates' and index in (5, 6):
        assert ref['disabled'] and ref['submitted'] == [] and ref['clear'] == [False, True]
        return {**ref, 'disabled': False, 'submitted': ['Ad'], 'clear': [False, False]}
    return ref


def check(browser, origin):
    counts = dict.fromkeys(KINDS, 0)
    differences = 0
    for kind, name, config, steps in cases():
        refs = trace(browser, origin, 'remix', kind, config, steps)
        rows = trace(browser, origin, 'plasma', kind, config, steps)
        assert len(rows) == len(steps) + 1
        for index, (row, ref) in enumerate(zip(rows, refs, strict=True)):
            expected = expected_state(kind, name, index, ref)
            differences += expected is not ref
            assert json.dumps(row, sort_keys=True) == json.dumps(expected, sort_keys=True), (
                kind, name, index, steps[index-1] if index else 'initial', row, expected)
            assert row['label'] == 'Port' and row['popup'] == 'listbox'
            assert row['expanded'] == row['visible']
            assert row['role'] == (None if kind == 'select' else 'combobox')
            assert all(option[1] == 'option' for option in row['options'])
            assert row['linked'] != 'invalid' and row['selected'] != 'invalid'
            if index and steps[index-1] == ('reject',):
                assert row['expanded'] and not row['events'] and row['submitted'] == ['']
            counts[kind] += 1
        if name == 'navigation':
            selected = next(row for row in rows if row['events'])
            assert selected['submitted'] == (['Adelaide'] if kind == 'autocomplete' else ['adl'])
        if name == 'composition':
            assert all(row['text'] == '東' and not row['events'] for row in rows[4:7])
        if name == 'late':
            assert rows[3]['linked'] == 'Auckland' and not rows[6]['visible'] and not rows[-1]['visible']
    assert counts == {'select': 79, 'combobox': 87, 'autocomplete': 141}, counts
    assert differences == 11, differences
    with document(browser, origin, 'plasma') as (page, imports):
        assert page.evaluate("async () => (await import('/probe.mjs')).local()")
        assert not imports
    touch_guide(browser, origin)
    return sum(counts.values()), differences


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run without -O')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--engine', choices=ENGINES)
    args = parser.parse_args()
    pins()
    with TemporaryDirectory(prefix='plasma-choices-') as tmp:
        cli = ROOT / 'bin/plasma'
        app = Path(tmp) / 'app'
        subprocess.run([cli, 'new', 'app'], cwd=tmp, check=True, timeout=90)
        for filename in ('runtime/choices.blood', 'runtime/choices_tests.blood'):
            assert (app / filename).read_bytes() == (ROOT / filename).read_bytes()
        shutil.copyfile(ROOT / 'tests/choices.blood.in', app / 'app/main.blood')
        subprocess.run(['blood', 'pkg', 'fetch', '--offline'], cwd=app, check=True, timeout=180)
        subprocess.run([cli, 'build'], cwd=app, check=True, timeout=600)
        with serve(app, app / 'bin/app', name='Choices', check_exit=True) as url, sync_playwright() as driver:
            script(url, '/choices.js')
            for engine in (args.engine,) if args.engine else ENGINES:
                with getattr(driver, engine).launch() as browser:
                    count, differing = check(browser, url)
                    print(engine, f'• {count} paired choice states including {differing} differences, '
                          'plus lifecycle, inline pickers and the touch guide', flush=True)
