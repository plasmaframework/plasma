"""Compare menus and popovers with the locked, independently mounted UI package."""
import argparse
from contextlib import contextmanager
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from controls import ENGINES, HOST, LIBRARY, PARITY, locked, reference
from files import script
from server import ROOT, serve

FIXTURE = PARITY / 'blood-menus.mjs'
TABBABLE = PARITY / 'node_modules/tabbable/dist/index.esm.js'
GUIDE = ROOT / 'MENUS.md'


def check_pin():
    locked()
    exported = json.loads((LIBRARY / 'ui/package.json').read_text())['exports']
    for name in ('menu', 'popover'):
        assert exported['./' + name]['default'] == './dist/' + name + '.js', name
    assert TABBABLE.is_file()


def cases():
    yield 'keyboard', {}, [
        'focus:trigger', 'ArrowDown', 'ArrowUp', 'ArrowDown', 'End', 'ArrowDown', 'Home',
        'Enter', 120, 'ArrowUp', 'Enter', 120, 'Space', 'Escape']
    yield 'pointer', dict(portal=True), [
        'click:trigger', 'move:locked', 'click:locked', 'click:hidden', 'move:grid',
        'leave:grid', 'move:sort', 'click:sort', 120, 'click:trigger', 'click:grid', 120]
    yield 'search', {}, [
        'focus:trigger', 'Enter', 's', 'o', 'Backspace', 'h', 810, 'o', 'r',
        'Control+o', 'Alt+o', 'Escape', 'ArrowDown', 'g', 'Enter', 110]
    yield 'separator', {}, [
        'focus:trigger', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown',
        'ArrowDown', 'ArrowDown', 'Home', 'ArrowUp', 'Escape']
    yield 'outside', dict(portal=True), [
        'click:trigger', 'drag:outside', 'right:outside', 'click:live', 'repeat', 'ime',
        'consumed', 'click:outside', 'click:trigger', 'click:trigger']
    yield 'change', dict(label='Tasks'), [
        'focus:trigger', 'ArrowDown', {'unlocked': True, 'extra': True, 'label': 'Options'},
        'ArrowDown', 'End', 'Home', {'unlocked': False, 'extra': False, 'grid': True},
        'ArrowDown', 'ArrowDown', 'Enter', 110]
    yield 'submenu', dict(portal=True), [
        'focus:trigger', 'ArrowUp', 'ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft',
        'ArrowRight', 'Enter', 120, 'ArrowUp', 'ArrowUp', 'ArrowRight', 'Escape']
    yield 'escape branch', dict(portal=True), [
        'click:trigger', 'move:export', 'ArrowRight', 'Escape', 'click:trigger',
        'Home', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'End', 'Escape']
    yield 'branch', {}, [
        'click:trigger', 'move:export', 350, 'move:share', 'move:export', 'leave:export', 330,
        'click:export', 'click:open', 120, {'lockedBranch': True}, 'click:trigger', 'click:export', 350]
    yield 'branch leave', dict(portal=True), [
        'click:trigger', 'move:export', 310, 'ArrowRight', 'ArrowLeft', 325,
        'ArrowRight', 'End', 'click:outside', 'click:trigger', 'Escape']
    yield 'empty', dict(empty=True, label='No actions'), [
        'focus:trigger', 'ArrowDown', 'ArrowUp', 'End', 'Home', 'Enter', 'Space',
        's', 'click:grid', 'click:locked', 'click:export', 350, 'Escape']
    yield 'selection during flash', dict(label='Choices', step_ms=20), [
        'focus:trigger', 'ArrowDown', 'Enter', 'click:sort', 120, 'ArrowDown',
        'ArrowDown', 'ArrowDown', 'Space', 120]
    yield 'context', dict(context=True, label='Choose'), [
        'focus:trigger', 'click:trigger', 'ArrowUp', 'context:trigger', 'ArrowDown', 'Escape',
        'Shift+F10', 'ArrowUp', 'Enter', 120]
    yield 'panel', dict(panel=True), [
        'focus:trigger', 'click:trigger', 'repeat', 'ime', 'consumed', 'ArrowDown', 'click:finish',
        'show', 'Escape', 'show', 'focus:before', 'close', 'show', {'restore': False}, 'close']
    yield 'dismiss', dict(panel=True, portal=True), [
        'click:trigger', 'click:ignore', 'click:live', 'drag:outside', 'right:outside',
        'click:outside', 'click:trigger', {'stop': False}, 'click:outside', 'show', 'Escape']
    yield 'panel initially open', dict(panel=True, portal=True, open=True), [
        'ArrowUp', 'focus:after', 'Escape', 'focus:trigger', 'Enter', 'click:trigger',
        'show', 'focus:before', 'click:outside', 'show', 'Escape']
    yield 'animation', dict(panel=True), [
        'show', 'pause', 'close', 'show', 'finish', 'pause', 'close', 'cancel',
        'show', 'pause', 'close', 'focus:after', 'finish']
    for edge in ['bottom-start', 'top-end', 'left-start', 'right-end']:
        yield edge, dict(panel=True, box=dict(placement=edge, offset=8, offsetX=2, offsetY=-4)), [
            'anchor:middle', 'show', 'anchor:top', 'anchor:bottom', 'anchor:left',
            'anchor:right', 'anchor:middle', 'Escape']
    yield 'inset', dict(panel=True, portal=True, box=dict(placement='right-start', inset=True)), [
        'anchor:middle', 'show', 'anchor:right', 'anchor:left', 'Escape']
    for portal in (False, True):
        for key in ('Tab', 'Shift+Tab'):
            yield f'child {portal} {key}', dict(portal=portal), [
                'click:trigger', 'move:export', 'ArrowRight', key]
            yield f'menu {portal} {key}', dict(portal=portal), [
                'focus:trigger', 'ArrowUp', key]
        yield f'panel {portal} tabs', dict(panel=True, portal=portal), [
            'focus:trigger', 'click:trigger', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab',
            'Shift+Tab', 'Tab', 'Escape']


def oracle(route, imports):
    url = urlsplit(route.request.url)
    if url.hostname != 'reference.invalid':
        return route.abort()
    if url.path == '/':
        paths = {'@remix-run/component': '/component/index.js',
                 '@remix-run/component/jsx-runtime': '/component/jsx-runtime.js',
                 '@remix-run/ui/menu': '/ui/menu.js', '@remix-run/ui/popover': '/ui/popover.js',
                 'tabbable': '/tabbable.js'}
        return route.fulfill(content_type='text/html', body=(
            '<!doctype html><meta charset="utf-8"><script type="importmap">' +
            json.dumps({'imports': paths}) + '</script><main></main>'))
    if url.path == '/tabbable.js':
        return route.fulfill(content_type='text/javascript', path=TABBABLE)
    return reference(route, imports)


@contextmanager
def document(browser, origin, which):
    page = browser.new_page(viewport={'width': 920, 'height': 685})
    page.set_default_timeout(5000)
    errors, imports = [], set()
    page.on('pageerror', lambda error: errors.append(str(error)))
    base = HOST if which == 'remix' else origin

    def route(req):
        url = req.request.url
        if url == base + '/probe.mjs':
            return req.fulfill(content_type='text/javascript', path=FIXTURE)
        if which == 'remix':
            return oracle(req, imports)
        if url in (base + '/', base + '/menus.js'):
            return req.continue_()
        return req.abort()

    try:
        page.route('**/*', route)
        start = datetime(2026, 10, 1, tzinfo=timezone.utc)
        page.clock.install(time=start)
        page.clock.pause_at(start + timedelta(seconds=30))
        # Backspace can be a history shortcut in WebKit. Use one history
        # entry so the pinned handler's unprevented key remains observable.
        page.evaluate("url => location.replace(url)", base + '/')
        page.wait_for_url(base + '/')
        yield page
        assert not errors, errors
        if which == 'remix':
            assert {'menu.js', 'popover.js', 'lib/focus-portal.js', 'lib/typeahead.js'} <= imports
        else:
            assert not imports
    finally:
        page.close()


def trace(browser, origin, which, options, sequence):
    with document(browser, origin, which) as page:
        page.evaluate("async args => (await import('/probe.mjs')).mount(...args)", [which, options])
        records = []
        for action in [None, *sequence]:
            if isinstance(action, str) and (action[0].isupper() or len(action) == 1):
                page.keyboard.press(action)
            elif type(action) not in (int, type(None)):
                page.evaluate('s => probe.command(s)', action)
            page.clock.run_for(action if isinstance(action, int) else options.get('step_ms', 34))
            if action == 'close':
                # On hide the browser can defer removing focus until layout.
                page.wait_for_function("!document.activeElement.closest('[data-popover]:not([data-open])')",
                                       polling=10)
            records.append(page.evaluate('probe.read()'))
        page.evaluate('probe.dispose()')
        page.clock.run_for(50)
        assert page.evaluate("!document.querySelector('[data-open]') && getComputedStyle(document.documentElement).overflow !== 'hidden'")
        return records


def compare(browser, origin):
    total = labelled = reordered = 0
    for name, options, steps in cases():
        expected = trace(browser, origin, 'remix', options, steps)
        actual = trace(browser, origin, 'plasma', options, steps)
        first_open = next(i for i, r in enumerate(expected) if r['root']['shown'])
        inline = not any(options.get(key) for key in ('panel', 'label', 'portal'))
        for i, (left, right) in enumerate(zip(actual, expected, strict=True)):
            if inline and i < first_open:
                # The initial inline reference registers its trigger after the
                # list. The DOM controller can label the closed list at mount.
                assert right['root']['menu'] == ['menu', -1, None, False, True]
                assert left['root']['menu'] == ['menu', -1, None, True, True]
                right = deepcopy(right)
                right['root']['menu'][3] = True
                labelled += 1
            if name == 'submenu' and 10 <= i <= 12:
                # A committed child selection changes the reference registration
                # order. Check both *complete* traces against their first visit.
                previous = deepcopy(expected[3])
                if i > 10:
                    previous['focus'] = 'grid'
                    for row in previous['root']['items']:
                        row[6] = 'true' if row[0] == 'grid' else None
                assert right == previous, (i, right)
                right = expected[i-8]
                reordered += 1
            assert json.dumps(left, sort_keys=True) == json.dumps(right, sort_keys=True), (
                name, i, steps[i-1] if i else 'initial', left, right)
            if options.get('panel'):
                assert left['root']['role'] is None
            else:
                assert left['root']['trigger'][:3] == ['menu', True, True]
                assert left['root']['separators'] == 1
                assert left['root']['menu'][:2] == ['menu', -1]
                assert all(x[2] == -1 for x in left['root']['items'])
        focus = [row['focus'] for row in actual]
        messages = [msg for row in actual for msg in row['messages']]
        if name == 'keyboard':
            assert focus[2:8] == ['open', 'open', 'sort', 'share', 'share', 'open']
            assert focus[-2:] == ['list', 'trigger']
        if name == 'search':
            assert focus[3:10] == ['sort', 'sort', 'grid', 'share', 'share', 'open', 'sort']
        if name == 'empty':
            assert focus[2:-1] == ['list'] * (len(focus)-3) and not messages
            assert all(not row['child']['shown'] for row in actual)
        if name == 'pointer':
            assert [msg[9:13] for msg in messages] == [
                ['sort', 'radio', True, 'asc'], ['grid', 'checkbox', True, 'grid']]
        if name == 'selection during flash':
            assert [msg[1] for msg in messages] == ['open', 'grid']
        if name == 'panel':
            assert focus[2:7] == ['query'] * 5
            assert focus[-1] == 'BODY' and focus[12] == 'before'
        if name == 'dismiss':
            assert actual[6]['messages'] == [['dismiss', 'outside-click', 'outside']]
            assert actual[9]['messages'] == [*actual[6]['messages'], ['bubbled', 'outside']]
        if name == 'animation':
            assert actual[3]['root']['visible'] and actual[3]['root']['state'] == 'closed'
            assert actual[5]['root']['shown'] and not actual[8]['root']['shown']
            assert focus[-1] == 'after'
        if name.startswith(('child ', 'menu ')):
            assert not actual[-1]['root']['shown'] and not actual[-1]['child']['shown']
        if options.get('box'):
            assert len({r['root']['anchorSide'] for r in actual if r['root']['shown']}) == 2
        total += len(expected)
    assert (total, labelled, reordered) == (321, 13, 3), (total, labelled, reordered)
    return total


def lifecycle(browser, origin):
    with document(browser, origin, 'plasma') as page:
        assert page.evaluate("async () => (await import('/probe.mjs')).lifecycle()")
        page.clock.run_for(800)
        assert page.evaluate("!document.querySelector('[data-open]')")
    with document(browser, origin, 'plasma') as page:
        page.evaluate("async () => (await import('/probe.mjs')).editor()")

        def verify(focus, events=None, menu=False, panel=False, rect=False):
            row = page.evaluate('editor.read()')
            assert row == [True, menu, panel, rect, events or [], focus], row

        page.evaluate('editor.trigger.focus(); editor.trigger.click()')
        verify(0)
        page.evaluate('editor.open()')
        verify(3, menu=True)
        page.keyboard.press('ArrowDown')
        verify(5, menu=True)
        page.keyboard.press('Space')
        page.clock.run_for(120)
        verify(0, ['quote', 'select'])
        page.evaluate('editor.open()')
        page.keyboard.press('q')
        verify(5, menu=True)
        page.keyboard.press('Escape')
        verify(0, ['escape-key'])
        page.evaluate('editor.open(); editor.outside.focus()')
        verify(1, ['focus-out'])
        page.evaluate('editor.filter.open()')
        verify(6, panel=True)
        assert page.evaluate("!editor.form.querySelector('[role^=menu]') && !editor.form.hasAttribute('role')")
        page.keyboard.type('Filter')
        page.keyboard.press('ArrowDown')
        verify(6, panel=True)
        assert page.evaluate("editor.form.firstElementChild.value === 'Filter'")
        page.evaluate('editor.toast.firstElementChild.focus(); editor.toast.firstElementChild.click()')
        verify(2, panel=True)
        page.evaluate("editor.toast.firstElementChild.dispatchEvent(new KeyboardEvent('keydown',"
                      "{key:'Escape',bubbles:true,cancelable:true}))")
        verify(2, panel=True)
        page.evaluate('editor.form.firstElementChild.focus()')
        page.keyboard.press('Escape')
        verify(1, ['escape-key'])
        page.evaluate('editor.rect.open()')
        verify(7, rect=True)
        page.evaluate('editor.trigger.focus()')
        verify(0, ['focus-out'])
        page.evaluate('editor.dispose()')
        assert page.evaluate("!document.querySelector('[data-popover],dialog')")


def touch_guide(browser, origin):
    markup = re.findall(r'^```html\n(.*?)^```$', GUIDE.read_text(), re.M | re.S)
    assert len(markup) == 1
    page = browser.new_page(viewport={'width': 320, 'height': 640}, has_touch=True, device_scale_factor=2)
    page.set_default_timeout(5000)
    errors, blocked = [], []
    page.on('pageerror', lambda error: errors.append(str(error)))

    def route(req):
        if req.request.url == origin + '/guide':
            return req.fulfill(content_type='text/html', body=(
                '<!doctype html><meta charset="utf-8"><meta name="viewport" '
                'content="width=device-width,initial-scale=1">' + markup[0]))
        if req.request.url == origin + '/menus.js':
            return req.continue_()
        blocked.append(req.request.url)
        return req.abort()

    def tap(node):
        node.wait_for()
        area = node.bounding_box()
        assert area and area['height'] >= 44 and area['width'] >= 44, area
        assert area['x'] >= 0 and area['x'] + area['width'] <= 320, area
        page.touchscreen.tap(area['x']+area['width']/2, area['y']+area['height']/2)

    def notebook(titles):
        assert page.locator('#pages li:visible').all_text_contents() == titles
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')

    try:
        page.route('**/*', route)
        page.goto(origin + '/guide')
        page.wait_for_selector('#sort[aria-haspopup="menu"]')
        sort = page.get_by_role('button', name='Sort')
        menu = page.get_by_role('menu', name='Sort')
        titles = ['Field notes', 'Release plan', 'Workshop notes']
        notebook(titles)
        tap(sort)
        unavailable = menu.get_by_role('menuitem', name='Author')
        assert unavailable.is_disabled()
        tap(unavailable)
        assert menu.is_visible()
        notebook(titles)
        tap(menu.get_by_role('menuitem', name='Last edited'))
        menu.wait_for(state='hidden')
        notebook([titles[1], titles[2], titles[0]])
        sort.focus()
        page.keyboard.press('ArrowDown')
        page.keyboard.press('Enter')
        menu.wait_for(state='hidden')
        notebook(titles)
        tap(page.get_by_role('button', name='Filter'))
        query = page.get_by_role('searchbox', name='Title contains')
        query.wait_for()
        assert query.evaluate('el => document.activeElement === el')
        query.fill('notes')
        page.keyboard.press('ArrowDown')
        assert query.evaluate('el => document.activeElement === el')
        tap(page.get_by_role('button', name='Apply'))
        query.wait_for(state='hidden')
        notebook([titles[0], titles[2]])
        assert not errors and not blocked, (errors, blocked)
    finally:
        page.close()


@contextmanager
def serve_menus():
    with TemporaryDirectory(prefix='plasma-menus-') as tmp:
        cli = ROOT / 'bin/plasma'
        app = Path(tmp) / 'app'
        subprocess.run([cli, 'new', 'app'], cwd=tmp, check=True, timeout=90)
        for filename in ('runtime/menus.blood', 'runtime/menus_tests.blood'):
            assert (app / filename).read_bytes() == (ROOT / filename).read_bytes()
        shutil.copyfile(ROOT / 'tests/menus.blood.in', app / 'app/main.blood')
        subprocess.run(['blood', 'pkg', 'fetch', '--offline'], cwd=app, check=True, timeout=180)
        subprocess.run([cli, 'build'], cwd=app, check=True, timeout=600)
        with serve(app, app / 'bin/app', name='Menus', check_exit=True) as url:
            script(url, '/menus.js')
            yield url


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run without -O')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--engine', choices=ENGINES)
    args = parser.parse_args()
    check_pin()
    with serve_menus() as origin, sync_playwright() as driver:
        for engine in (args.engine,) if args.engine else ENGINES:
            with getattr(driver, engine).launch() as browser:
                count = compare(browser, origin)
                lifecycle(browser, origin)
                touch_guide(browser, origin)
                print(engine, count, 'paired states, lifecycle, editor dialog and touch guide passed', flush=True)
