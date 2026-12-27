"""Check notifications, clocks and hints in independent local and pinned browser documents."""
import argparse
from contextlib import contextmanager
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

FIXTURE = PARITY / 'blood-notices.mjs'
GUIDE = ROOT / 'TOASTS.md'


def check_pin():
    locked()
    pkg = json.loads((LIBRARY / 'ui/package.json').read_text())
    for path in ('toast', 'tooltip'):
        assert pkg['exports'][f'./{path}']['default'] == f'./dist/{path}.js'


@contextmanager
def document(browser, origin, which, *, clock=True, expect=('toast.js','tooltip.js')):
    errors, imports, blocked = [], set(), []
    base = HOST if which == 'remix' else origin
    page = browser.new_page()
    page.set_default_timeout(5000)
    page.on('pageerror', lambda err: errors.append(str(err)))

    def route(req):
        url = req.request.url
        if url == base + '/probe.mjs':
            return req.fulfill(content_type='text/javascript', path=FIXTURE)
        if which == 'remix' and urlsplit(url).hostname == 'reference.invalid':
            if url == HOST + '/':
                paths = {'@remix-run/component':'/component/index.js',
                         '@remix-run/component/jsx-runtime':'/component/jsx-runtime.js',
                         '@remix-run/ui/toast':'/ui/toast.js', '@remix-run/ui/tooltip':'/ui/tooltip.js'}
                return req.fulfill(content_type='text/html', body=(
                    '<!doctype html><meta charset="utf-8"><script type="importmap">' +
                    json.dumps({'imports': paths}) + '</script><main></main>'))
            return reference(req, imports)
        if which == 'plasma' and url in (base+'/', base+'/notices.js'):
            return req.continue_()
        blocked.append(url)
        return req.abort()

    try:
        page.route('**/*', route)
        if clock:
            page.clock.install(time='2026-07-01T00:00:00Z')
            page.clock.pause_at('2026-07-01T00:01:00Z')
        page.goto(base+'/')
        yield page
        if which == 'remix':
            assert set(expect) <= imports
        else:
            assert not imports
        assert not errors and not blocked, (errors, blocked)
    finally:
        page.close()


def scenarios():
    first = dict(id='a', title='Save', description='All changes saved')
    second = dict(id='b', title='Link copied', announcement='Ready to paste')
    third = dict(id='c', title='Replaced')
    yield 'toasts', 'items', dict(initial=[first], limit=2), [
        ('add', second), ('add', third), ('add', dict(id='b', description='Edited')),
        ('region', dict(limit=1, label='Recent changes')), ('close', 'b'), ('close', 'absent'),
        ('region', dict(limit=3)), ('click', 'action-c'), ('veto', 'close-c'), ('click', 'close-c'),
        ('click', 'close-c'), ('text', 'h3', ''), ('text', 'h3', 'Saved again'),
        ('text', 'p', ''), ('all',), ('all',), ('dispose',)]
    yield 'toasts', 'keyboard', dict(initial=[first, second]), [
        ('focus', 'before'), ('key', 'F6', dict(shiftKey=True)), ('key', 'F6', dict(ctrlKey=True)),
        ('key', 'F6', dict(cancel=True)), ('key', 'F6'), 'Tab', ('key', 'Escape', dict(cancel=True)),
        ('key', 'Escape'), ('key', 'F6'), ('key', 'F6'), 'Shift+Tab', ('key', 'F6'),
        'Tab', ('focus', 'close-a'), ('key', 'Escape'), ('key', 'F6')]
    yield 'toasts', 'move-focus', dict(initial=[first, second, third], limit=2), [
        ('focus', 'before'), ('key', 'F6'), 'Tab', ('click', 'close-c'), ('close', 'b'),
        ('region', dict(limit=1)), ('add', third), ('close', 'c'), ('close', 'a')]
    yield 'toasts', 'timers', {}, [
        ('add', dict(**first, timeout=800)), 500, ('pointer', 'region', 'enter'), 1200,
        ('add', dict(**second, timeout=600)), ('window', 'blur'), ('pointer', 'region', 'leave'),
        1000, ('window', 'focus'), 200, 150, ('hide', True), 1000, ('hide', False), 200, 100,
        ('add', dict(**third, timeout=200)), 150, ('add', dict(**third, timeout=300)), 100, 250,
        ('add', dict(**second, timeout=200)), ('dispose',), 500, ('mount',), 100, 150]
    yield 'toasts', 'touch', dict(initial=[dict(**first, timeout=500)]), [
        ('pointer', 'region', 'enter', dict(type='touch')), ('pointer', 'region', 'down', dict(type='touch')),
        600, ('pointer', 'after', 'down', dict(type='touch', primary=False)),
        ('pointer', 'region', 'down', dict(type='touch')), 500,
        ('pointer', 'after', 'down', dict(type='touch')), 400, 200]
    yield 'toasts', 'keep-open', dict(initial=[dict(**first, timeout=400)]), [
        ('focus', 'before'), 100, ('key', 'F6'), 'Tab', 1000, ('key', 'F6'), 200, 200,
        ('add', dict(**second, timeout=300)), ('add', second), 500, ('all',)]
    yield 'toasts', 'boundaries', dict(initial=[first,second],limit=1), [
        ('key', 'F6'), ('key', 'F6'), ('focus', 'before'), ('key', 'F6'), 'Tab', 'Shift+Tab',
        ('key', 'F6'), 'Tab', ('focus', 'close-b'), 'Tab', ('attr', 'region', 'hidden', ''), ('key', 'F6'),
        ('attr', 'region', 'hidden', None), ('attr', 'region', 'inert', ''), ('key', 'F6'),
        ('attr', 'region', 'inert', None), ('key', 'F6'), ('all',)]
    yield 'toasts', 'neighbours', dict(initial=[first,second,third]), [
        ('focus', 'before'), ('key', 'F6'), 'Tab', ('onFocus', 'close-b', 'b'),
        ('close', 'c'), ('close', 'a'), ('key', 'F6')]
    yield 'toasts', 'countdown', dict(initial=[dict(**first, timeout=60000)],countdown=True), [
        150, ('pointer', 'region', 'enter'), ('region',dict(countdown=False)),
        ('region',dict(countdown=True)), ('add',dict(**second,timeout=25000)), ('pointer', 'region', 'leave'),
        ('window', 'blur'), ('window', 'focus'), ('add',first), ('dispose',)]
    yield 'toasts', 'labels', dict(initial=[first]), [
        ('text','h3',''), ('child','h3','img'), ('text','p',''), ('child','p','span'),
        ('text','p',''), ('text','h3',''), ('dispose',)]
    enter = ('pointer', 'first', 'enter')
    leave = ('pointer', 'first', 'leave')
    yield 'hints', 'hover', {}, [
        ('pointer', 'first', 'enter', dict(type='touch')), 750,
        enter, 400, leave, 450, enter, 599, 2, ('key', 'Escape', dict(repeat=True)),
        ('key', 'Escape', dict(isComposing=True)), ('key', 'Escape'), enter, 750, leave,
        enter, 620, ('pointer', 'first', 'down'), enter, 620, leave, enter, 620,
        ('pointer', 'after', 'down'), ('dispose',)]
    yield 'hints', 'group', dict(group=dict(delay=220, closeDelay=60, timeout=350)), [
        enter, 225, ('pointer', 'second', 'enter'), ('pointer', 'second', 'leave'), 30, 40,
        enter, leave, 70, 500, enter, 190, 50,
        ('pointer', 'first', 'leave', dict(y=-.1)), 90, 45, 65,
        ('pointer', 'off', 'enter'), 400, ('dispose',)]
    yield 'hints', 'travel', dict(entries=dict(first=dict(delay=0, closeDelay=50))), [
        enter, ('pointer', 'first', 'leave', dict(y=-.1)), 75, ('pointer', 'first-tip', 'enter'),
        500, ('pointer', 'first-tip', 'leave', dict(related='first')), enter, leave, 20, enter, 100,
        ('pointer', 'first-tip', 'leave'), 60, ('dispose',)]
    yield 'hints', 'focus', {}, [
        ('focus', 'before'), 'Tab', ('focus', 'first-tip'), ('focus', 'first'),
        ('focus', 'second'), ('edit', 'second', dict(disabled=True)), ('edit', 'second', dict(disabled=False)),
        ('focus', 'off'), ('focus', 'first'), ('key', 'Escape'), enter, 700,
        ('focus', 'after'), ('focus', 'first'), ('pointer', 'first', 'down', dict(type='touch')),
        ('focus', 'after'), ('dispose',)]
    yield 'hints', 'controlled', dict(entries=dict(first=dict(defaultOpen=True))), [
        ('edit', 'first', dict(disabled=True)), ('edit', 'first', dict(disabled=True)),
        ('edit', 'first', dict(disabled=False)), ('pointer', 'fixed', 'enter'), 700,
        ('edit', 'fixed', dict(open=True)), ('key', 'Escape'), ('edit', 'fixed', dict(disabled=True)),
        ('edit', 'fixed', dict(disabled=False)), ('edit', 'fixed', dict(open=False)), ('dispose',)]

    yield 'hints', 'approach', dict(entries=dict(first=dict(delay=0, closeDelay=60))), [
        enter, ('pointer', 'first', 'leave', dict(y=-.1)), ('pointer', 'first', 'move', dict(y=-.13)),
        enter, 250, ('pointer', 'first', 'leave', dict(y=-.1)), ('pointer', 'after', 'move'), 20, 60,
        ('pointer', 'first', 'enter', dict(type='pen')), ('pointer','first','leave',dict(type='pen')), 80,
        ('pointer', 'second', 'enter'), 350, ('edit', 'second', dict(disabled=True)), 350, ('dispose',)]
    yield 'hints', 'stack', dict(entries=dict(first=dict(delay=0),second=dict(delay=0))), [
        enter, ('pointer', 'second', 'enter'), ('key','Escape',dict(cancel=True)), ('key','Escape'),
        ('key','Escape'), ('key','Escape'), ('pointer','first','leave'), enter,
        ('pointer','first-tip','down'), ('pointer','second','down'), ('dispose',)]
    yield 'hints', 'flip', dict(entries=dict(first=dict(delay=0),second=dict(delay=0))), [
        ('position', -12, 3), enter, leave, ('position', 70, 145), ('pointer','second','enter'),
        ('pointer','first','down'), ('dispose',)]


def trace(browser, origin, which, kind, settings, steps):
    with document(browser, origin, which) as page:
        page.evaluate("async args => (await import('/probe.mjs')).open(args)",
                      dict(which=which, kind=kind, settings=settings))
        if settings.get('initial'):
            page.evaluate('() => probe.flush()')
        rows = [page.evaluate('probe.read()')]
        for step in steps:
            if isinstance(step, int):
                page.clock.run_for(step)
            elif isinstance(step, str):
                page.keyboard.press(step)
            else:
                page.evaluate('value => probe.step(value)', step)
                if step[0]=='position':
                    # Both layouts track moving anchors by frame. ResizeObserver
                    # may update the arrow before the popup moves on the next frame.
                    page.clock.run_for(40)
            page.evaluate('() => probe.flush()')
            rows.append(page.evaluate('probe.read()'))
        manager = page.evaluate('probe.manager()') if kind == 'toasts' else None
        page.evaluate('probe.dispose()')
        return dict(rows=rows, manager=manager)


def touch_guide(browser, origin):
    """Check the exact example with actual taps and keyboard focus."""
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
        if req.request.url == origin + '/notices.js':
            return req.continue_()
        blocked.append(req.request.url)
        return req.abort()

    def tap(label):
        control = page.get_by_role('button', name=label, exact=True)
        size = control.bounding_box()
        assert size and size['width'] >= 44 and size['height'] >= 44, size
        control.tap()
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')

    try:
        page.route('**/*', route)
        page.goto(origin + '/guide')
        region = page.get_by_role('region', name='Recent changes')
        region.wait_for(state='attached')
        assert region.get_attribute('aria-live') == 'polite'
        note = page.locator('#note')
        page.keyboard.press('ArrowRight')
        archive = page.locator('#archive')
        archive.focus()
        assert page.get_by_role('tooltip').is_visible()
        assert archive.get_attribute('aria-describedby') == 'hint'
        page.keyboard.press('Escape')
        assert page.locator('#hint').is_hidden()
        tap('Archive')
        assert region.is_visible() and note.text_content() == 'Archived'
        assert page.locator('#hint').is_hidden()
        assert region.get_by_role('dialog', name='Note archived').count() == 1
        tap('Undo')
        assert note.text_content() == 'Trip notes' and not region.locator('[data-toast]').count()
        tap('Archive')
        tap('Archive')
        assert region.get_by_role('button', name='Dismiss').count() == 1
        tap('Dismiss')
        assert not region.locator('[data-toast]').count()
        archive.focus()
        page.keyboard.press('Enter')
        page.keyboard.press('F6')
        assert region.evaluate('node => node===document.activeElement')
        page.keyboard.press('Tab')
        page.keyboard.press('Escape')
        assert archive.evaluate('node => node===document.activeElement')
        assert not region.locator('[data-toast]').count()
        assert not errors and not blocked, (errors, blocked)
    finally:
        page.close()


def pointer_trip(browser, origin, which):
    with document(browser, origin, which) as page:
        page.evaluate("async which => (await import('/probe.mjs')).open({which,kind:'hints',"
                      "settings:{entries:{first:{delay:0,closeDelay:80}}}})", which)
        page.locator('#after').evaluate("el => el.style.cssText='position:fixed;top:330px;left:150px'")
        rows = []

        def centre(name):
            box = page.locator('#'+name).bounding_box()
            assert box, name
            return box['x']+box['width']/2, box['y']+box['height']/2

        def record():
            page.evaluate('probe.flush()')
            rows.append(page.evaluate('probe.read()'))

        page.mouse.move(*centre('first'))
        record()
        page.mouse.move(*centre('first-tip'), steps=12)
        page.clock.run_for(500)
        record()
        page.mouse.click(*centre('after'))
        record()
        page.evaluate('probe.dispose()')
        return rows


def extra_checks(browser, origin):
    pointer = pointer_trip(browser, origin, 'plasma')
    assert pointer == pointer_trip(browser, origin, 'remix')
    assert [item['hints'][0]['visible'] for item in pointer] == [True, True, False]
    assert pointer[-1]['focus'] == 'after'
    assert pointer[-1]['events'][0] == ['callback', 'first', False, 'outside-press']
    # Match the keyboard policy used by Plasma's other overlays. Holding
    # Escape should not clear the stack or interfere with an active IME.
    for state in (dict(repeat=True), dict(isComposing=True)):
        settings = dict(initial=[dict(id='alert', title='News')])
        steps = [('focus', 'before'), ('key', 'F6'), 'Tab', ('key', 'Escape', state)]
        expected = trace(browser, origin, 'remix', 'toasts', settings, steps)['rows']
        actual = trace(browser, origin, 'plasma', 'toasts', settings, steps)['rows']
        assert expected[:-1] == actual[:-1]
        assert expected[-1]['focus'] == 'before' and not expected[-1]['entries']
        assert expected[-1]['keys'] == [['Escape', True]]
        assert actual[-1]['focus'] == 'alert' and actual[-1]['entries'] == [['alert', 0]]
        assert actual[-1]['keys'] == [['Escape', False]]
    for which in ('remix','plasma'):
        with document(browser, origin, which, clock=False, expect=('toast.js',)) as page:
            failures = page.evaluate("async which => (await import('/probe.mjs')).invalid(which)", which)
            assert failures == ['Error']*5 + ['RangeError']*7, failures
    with document(browser, origin, 'plasma') as page:
        assert page.evaluate("async () => (await import('/probe.mjs')).lifecycle()")
        page.clock.run_for(200)
        assert page.evaluate('checkDetached()')
    with document(browser, origin, 'plasma', clock=False) as page:
        page.evaluate("async () => (await import('/probe.mjs')).inline()")
        undo = page.get_by_role('button', name='Undo')
        assert undo.count() == 1
        page.keyboard.press('F6')
        page.evaluate('demo.check(true)')
        page.keyboard.press('Tab')
        page.evaluate('demo.check(true)')
        page.keyboard.press('F6')
        page.evaluate('demo.check(false)')
        undo.click()
        assert page.evaluate('demo.finish()')
    touch_guide(browser, origin)


def check(browser, origin):
    total = 0
    reasons = set()
    for kind, name, settings, steps in scenarios():
        expected = trace(browser, origin, 'remix', kind, settings, steps)
        actual = trace(browser, origin, 'plasma', kind, settings, steps)
        rows = actual['rows']
        assert actual['manager'] == expected['manager'], name
        for i, (left, right) in enumerate(zip(rows, expected['rows'], strict=True)):
            assert left == right, (name, i, steps[i-1] if i else 'initial', left, right)
            reasons.update(event[-1] for event in left['events'] if event[0]=='callback')
        total += len(rows)
        # Independent checks prevent two empty or disconnected fixtures from passing.
        if name == 'items':
            store = actual['manager']
            assert store['invalid'] == ['RangeError']*6 and len(store['changes']) == 10
            assert store['records'][1] == 'toast-2' and store['changes'][3][1]['revision'] == 2
            assert rows[2]['entries'] == [['c', 0], ['b', 0], ['a', 0]]
            assert rows[2]['live'][2] == ['Ready to paste', 'true']
            assert rows[4]['rows'][1]['inert'] and rows[8]['events'] == [['action', 'action-c']]
            assert len(rows[10]['entries']) == 2 and len(rows[11]['entries']) == 1
        if name == 'keyboard':
            assert [rows[i]['focus'] for i in (5, 6, 8, 9)] == ['region', 'b', 'a', 'before']
            assert rows[6]['live'] == [['polite', 'false', 'additions text']]
        if name == 'boundaries':
            assert all(rows[i]['focus']=='before' for i in (6, 10, 12, 15, 18))
        if name == 'neighbours':
            assert rows[5]['focus']=='a' and rows[6]['focus']=='before'
        if name == 'timers':
            assert [len(rows[i]['entries']) for i in (8, 11, 16, 20, 21, 24, 27)] == [2, 1, 0, 1, 0, 1, 0]
        if name == 'countdown':
            assert rows[2]['rows'][0]['animations'] == [[60000,'paused']]
            assert not rows[3]['rows'][0]['animations']
            assert rows[6]['rows'][0]['animations'] == [[25000,'running']]
        if name == 'hover':
            assert not rows[8]['hints'][0]['visible'] and rows[9]['hints'][0]['aligned']
            assert rows[11]['hints'][0]['visible'] and not rows[12]['hints'][0]['visible']
        if name == 'group':
            assert rows[3]['hints'][1]['tip'][3] == '' and not rows[3]['hints'][0]['visible']
        if name == 'flip':
            tip = rows[2]['hints'][0]
            assert tip['placement'] == 'bottom' and tip['aligned'] and tip['arrow'] == ['true','bottom',True]
            assert rows[4]['hints'][0]['placement'] == 'top' and rows[4]['hints'][0]['aligned']
        if name == 'stack':
            assert rows[4]['hints'][0]['visible'] and not rows[4]['hints'][1]['visible']
    assert reasons == {'trigger-focus','trigger-hover','trigger-press','escape-key','outside-press','group','disabled'}
    assert total == 272, total
    extra_checks(browser, origin)
    return total


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run without -O')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--engine', choices=ENGINES)
    args = parser.parse_args()
    check_pin()
    with TemporaryDirectory(prefix='plasma-notices-') as tmp:
        cli = ROOT / 'bin/plasma'
        app = Path(tmp) / 'app'
        subprocess.run([cli, 'new', 'app'], cwd=tmp, check=True, timeout=90)
        for filename in ('runtime/notices.blood', 'runtime/notices_tests.blood'):
            assert (app / filename).read_bytes() == (ROOT / filename).read_bytes()
        shutil.copyfile(ROOT / 'tests/notices.blood.in', app / 'app/main.blood')
        subprocess.run(['blood', 'pkg', 'fetch', '--offline'], cwd=app, check=True, timeout=180)
        subprocess.run([cli, 'build'], cwd=app, check=True, timeout=600)
        with serve(app, app / 'bin/app', name='Notices', check_exit=True) as url, sync_playwright() as driver:
            script(url, '/notices.js')
            for engine in (args.engine,) if args.engine else ENGINES:
                with getattr(driver, engine).launch() as browser:
                    count = check(browser, url)
                    print(engine, f'• {count} paired toast and tooltip states, invalid inputs, '
                          'real pointer travel, two Escape differences, lifecycle checks and the phone guide', flush=True)
