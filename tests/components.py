"""Compare adoption, live edits and component ownership with Remix 3.5.0."""
from contextlib import chdir
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright, expect
from server import ROOT, serve


def reference(browser):
    with chdir(ROOT / 'framework'):
        sys.path.insert(0, str(Path('tests').resolve()))
        try:
            from component_browser import serve as route
        finally:
            sys.path.pop(0)
        pages = json.loads(subprocess.check_output(['node', 'parity/blood-components.mjs'], timeout=20))
        page = browser.new_page()
        try:
            page.route('**/*', route)
            page.route('**/probe.mjs', lambda r: r.fulfill(
                path=Path('parity/blood-components.mjs'), content_type='text/javascript'))
            page.goto('https://app.invalid/')
            return page.evaluate("async p => (await import('/probe.mjs')).reference(p)", pages)
        finally:
            page.close()


def editor(label, key='draft', name='Editor'):
    return (f'<div data-plasma-component="{name}" data-plasma-key="{key}" '
            f'data-plasma-props="&quot;{label}&quot;"><input value="initial">'
            f'<button>{label}:0</button></div>')


def document(body):
    links = ''.join(f'<a data-plasma-nav href="/{n}">{n}</a>' for n in 'BCD')
    return (f'<!doctype html><html><body>{links}<main data-plasma-view="form">{body}</main>'
            '<script src="/frames.js" data-plasma-module="/editor.js"></script>'
            '</body></html><!-- rmx:flush document -->')


def fixture(browser, origin):
    page = browser.new_page()
    page.set_default_timeout(6000)
    for label, body in [('A', editor('A')), ('B', editor('B')), ('C', editor('C', name='Other')),
                        ('D', editor('D', 'different', 'Other'))]:
        page.route(origin + '/' + label, lambda route, request, html=document(body):
                   route.fulfill(content_type='text/html', body=html))
    pending = []
    page.route(origin + '/editor.js', lambda r: pending.append(r))
    page.expose_function('editorRequests', lambda: len(pending))
    page.goto(origin + '/A', wait_until='commit')
    page.wait_for_function("document.querySelector('input')")
    page.evaluate("""() => {
        const input = window.original = document.querySelector('input')
        input.value = 'early draft'
        input.focus()
        input.setSelectionRange(1, 5)
    }""")
    page.wait_for_load_state("domcontentloaded")
    # DOMContentLoaded need not wait for a dynamic import to reach the
    # intercepted route. Keep the module pending until the caller releases it.
    page.wait_for_function("async () => (await editorRequests()) > 0")
    assert len(pending) == 1
    return page, pending[0]


def release(route):
    route.fulfill(path=ROOT / 'framework/parity/blood-editor.mjs', content_type='text/javascript')


def compare(browser, origin):
    expected = reference(browser)
    assert expected[:2] == [
        [True, 'early draft', True, 1, 5, 'A:0', ['mount']],
        [True, 'early draft', True, 1, 5, 'B:1', ['mount']]], expected
    assert expected[2][:3] == [False, 'initial', False] and expected[2][5:] == [
        'C:0', ['mount', 'dispose', 'mount']], expected
    page, route = fixture(browser, origin)
    release(route)
    page.wait_for_function("window.events?.length === 1")

    def snapshot():
        return page.evaluate("""() => {
            const f = document.querySelector('input')
            return [f === original, f.value, f === document.activeElement, f.selectionStart,
                f.selectionEnd, document.querySelector('button').textContent, window.events]
        }""")

    rows = [snapshot()]
    page.locator('button').evaluate('b => b.click()')
    for name in 'BC':
        page.get_by_role('link', name=name, exact=True).evaluate('link => link.click()')
        expect(page.locator('button')).to_have_text('B:1' if name == 'B' else 'C:0')
        rows.append(snapshot())
    assert rows == expected, (rows, expected)
    page.locator('input').fill('new draft')
    page.get_by_text('D', exact=True).click()
    expect(page.locator('button')).to_have_text('D:0')
    expect(page.locator('input')).to_have_value('initial')
    assert snapshot()[-1] == ['mount', 'dispose', 'mount', 'dispose', 'mount']
    page.close()

    # A keyed control can also move from a fallback to a streamed result.
    page, route = fixture(browser, origin)
    release(route)
    page.wait_for_function("window.events?.length === 1")
    page.locator('button').evaluate('b => b.click()')
    fallback = '<!-- rmx:f:f01020304 -->' + editor('Loading') + '<!-- /rmx:f -->'
    metadata = '<script type="application/json" id="rmx-data">{"f":{"f01020304":{"status":"pending"}}}</script>'
    content = document(fallback).replace('</body>', metadata + '</body>')
    content += '<template id="f01020304">' + editor('B') + '<!--rmx:template-end--></template>'
    page.route(origin + '/B', lambda route: route.fulfill(content_type='text/html', body=content))
    page.get_by_text('B', exact=True).evaluate('link => link.click()')
    expect(page.locator('button')).to_have_text('B:1')
    assert snapshot() == expected[1]
    page.route(origin + '/C', lambda r: r.fulfill(content_type='text/html', body=document(editor('X') + editor('Y'))))
    page.get_by_text('C', exact=True).click()
    expect(page.locator('button')).to_have_text(['X:0', 'Y:0'])
    assert page.locator('input').evaluate_all('list => list.every(f => f !== original && f.value === "initial")')
    page.close()

    # A delayed download must not mount the detached original.
    page, route = fixture(browser, origin)
    page.get_by_text('C', exact=True).click()
    expect(page.locator('button')).to_have_text('C:0')
    release(route)
    page.wait_for_function("window.events?.length === 1")
    page.locator('button').click()
    expect(page.locator('button')).to_have_text('C:1')
    page.locator('main').evaluate('view => view.remove()')
    page.wait_for_function("window.events.length === 2")
    assert page.evaluate('window.events') == ['mount', 'dispose']
    page.close()

    page, route = fixture(browser, origin)
    page.evaluate("window.addEventListener('plasma:error', () => window.failed = true)")
    route.fulfill(status=404, body='Missing module')
    page.wait_for_function('window.failed')
    expect(page.locator('input')).to_have_value('early draft')
    expect(page.locator('button')).to_have_text('A:0')
    page.get_by_text('B', exact=True).click()
    expect(page.locator('button')).to_have_text('B:0')
    expect(page.locator('input')).to_have_value('initial')
    page.close()


def harbour(browser, origin):
    page = browser.new_page(viewport={'width': 320, 'height': 850})
    page.goto(origin)
    field = page.locator('#draft')
    field.fill('Pier 4')
    expect(page.locator('#count')).to_have_text('6 / 80')
    page.get_by_text('Reverse route').click()
    expect(page.locator('label')).to_have_text('Trip note for Circular Quay')
    expect(field).to_have_value('Pier 4')
    # The label is part of the shell. The navigation also owns the
    # streamed timetable. Test a completed traversal and an interruption
    # separately so that a cancelled push cannot settle the Back promise.
    page.evaluate('async () => { await navigation.transition?.finished }')
    expect(page.locator('tbody tr')).to_have_count(4)
    page.evaluate('() => navigation.back().finished.then(() => null)')
    expect(page.locator('label')).to_have_text('Trip note for Manly')
    expect(field).to_have_value('Pier 4')
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')

    # Initiate Back exactly when the next shell adopts the live draft.
    # Check the resulting entry and controls even on engines that report
    # AbortError for the interrupted push through navigation.back().finished.
    page.evaluate("""() => {
        window.draft = document.querySelector('#draft')
        const observer = new MutationObserver(() => {
            if (!document.title.startsWith('Manly')) return
            observer.disconnect()
            window.interrupted = [location.search, !!navigation.transition,
                                  !!document.querySelector('table'), draft.value]
            history.back()
        })
        observer.observe(document.head, {subtree:true, childList:true})
    }""")
    with page.expect_request(origin + '/') as back:
        page.get_by_text('Reverse route').click()
    assert back.value.headers.get('x-plasma-frame') == 'true'
    expect(page).to_have_url(origin + '/')
    expect(page.locator('label')).to_have_text('Trip note for Manly')
    expect(page.locator('.wharf strong')).to_have_text('Wharf 3')
    expect(page.locator('tbody tr')).to_have_count(4)
    assert page.evaluate('window.interrupted') == ['?from=manly', True, False, 'Pier 4']
    assert field.evaluate('input => input === window.draft')
    expect(field).to_have_value('Pier 4')
    field.fill('Pier 5 at dawn')
    expect(page.locator('#count')).to_have_text('14 / 80')
    page.close()


def check(app, binary, engines=('chromium', 'firefox', 'webkit')):
    with serve(app, binary, name='Harbour', clean_path=True, check_exit=True) as origin:
        with sync_playwright() as pw:
            for engine in engines:
                browser = getattr(pw, engine).launch()
                try:
                    compare(browser, origin)
                    harbour(browser, origin)
                    print(engine, browser.version, 'adoption, identity, focus, teardown, delayed and failed modules passed')
                finally:
                    browser.close()


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    with TemporaryDirectory(prefix='plasma-components-') as temp:
        cli = ROOT / 'bin/plasma'
        subprocess.run([cli, 'new', 'board', '--stream'], cwd=temp, check=True)
        app = Path(temp) / 'board'
        subprocess.run([cli, 'build'], cwd=app, check=True, timeout=600)
        check(app, app / 'bin/app')
