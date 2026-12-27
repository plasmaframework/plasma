"""Compare the generated server document and its live nodes with the locked renderer."""
import json
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit, urlencode

from playwright.sync_api import expect, sync_playwright

from files import script
from server import ROOT, serve


PARITY = ROOT / 'framework/parity'
DIST = (PARITY / 'node_modules/@remix-run/component/dist').resolve()
ORACLE = 'https://reference.invalid'
SAMPLE = ROOT / 'examples/shelf'
PROBE = PARITY / 'blood-views.mjs'
REVISIONS = (
    ('A draft 🌿', dict(title='First refresh', bay='New & <fresh> 🌿', coast='Fresh coast')),
    (None, dict(title='Clean refresh', bay='Short', coast='Clean coast')),
    ('Later draft', dict(title='After editing', bay='', coast='Last coast')),
)


def refreshes(page, field, local):
    """Compare drafts, the reset target and the submitted controls in a retained form."""
    states = []
    field.focus()
    for index, (draft, values) in enumerate(REVISIONS):
        if draft is not None:
            if index:  # The first draft was typed before hydration.
                field.fill(draft)
            field.evaluate("el => el.setSelectionRange(1,4,'backward')")
        page.evaluate('src => probe.refresh(src)', '/?' + urlencode(values))
        state = page.evaluate('probe.capture()')
        assert state['active'] and state['originalField'] and state['originalItem'] and state['originalList']
        assert state['title'] == values['title']
        live = draft if draft is not None else values['bay']
        assert next(row[6:] for row in state['rows'] if row[0] == 'bay') == [live, values['bay']]
        assert dict(state['form']) == dict(bay=live, coast=values['coast'], sun='')
        if draft is None:
            # A clean, shorter value may move the reference caret to zero. Plasma
            # restores the previous position, clamped to the new value's length.
            caret = state.pop('selection')
            if local:
                previous = states[-1]['selection'][:2]
                assert caret[:2] == [min(pos, len(live)) for pos in previous]
            states.append(state)
        else:
            assert state['selection'] == [1, 4, 'backward']
            field.evaluate('el => el.form.reset()')
            reset = page.evaluate('probe.capture()')
            assert dict(reset['form'])['bay'] == values['bay']
            states.extend([state, reset])
    return states, caret


def drive(browser, reference, origin, order):
    errors = []
    with browser.new_context() as context:
        page = context.new_page()
        page.on('pageerror', lambda exc: errors.append(str(exc)))
        page.set_default_timeout(6500)

        def route(call):
            url = urlsplit(call.request.url)
            path = url.path
            if not call.request.url.startswith(origin + '/'):
                return call.abort()
            if path == '/probe.mjs':
                return call.fulfill(content_type='text/javascript', path=PROBE)
            if origin == ORACLE:
                if path == '/':
                    key = order if call.request.is_navigation_request() else url.query
                    return call.fulfill(content_type='text/html; charset=utf-8', body=reference[key])
                if path.startswith('/reference/'):
                    file = (DIST / path.removeprefix('/reference/')).resolve()
                    if file.is_relative_to(DIST) and file.suffix == '.js' and file.is_file():
                        return call.fulfill(content_type='text/javascript', path=file)
                return call.abort()
            if path == '/shelf.js':
                # Hold only the module evaluation, while the browser owns the document.
                reply = call.fetch()
                return call.fulfill(content_type='text/javascript', body=(
                    "await new Promise(r=>{window.release=r})\n" + reply.text()))
            return call.continue_()

        page.route('**/*', route)
        query = urlencode(dict(order=order, title='<Reading> & "notes" ☁', coast='<img src=x>'))
        page.goto(origin + '/?' + query, wait_until='domcontentloaded')
        page.evaluate("""async () => {
          window.probe = await import('/probe.mjs')
          window.early = document.querySelector('[name=bay]')
          window.item = early.closest('li')
          window.list = item.closest('ol')
        }""")
        rows = []
        def capture():
            rows.append(page.evaluate('probe.capture()'))
        capture()
        field = page.locator('[name=bay]')
        field.fill('A draft 🌿')
        field.evaluate("el => el.setSelectionRange(2,6,'backward')")
        capture()
        if origin == ORACLE:
            page.evaluate('probe.start()')
        else:
            page.wait_for_function("typeof window.release === 'function'")
            page.evaluate('release()')
        expect(page.locator('article')).to_have_attribute('data-ready', 'yes')
        capture()
        page.locator('[type=button]').evaluate('el => el.click()')
        capture()
        check = page.get_by_role('checkbox', name='海岸')
        check.check()
        expect(page.locator('output')).to_have_text('1 of 3 read')
        capture()
        field.focus()
        field.evaluate("el => el.setSelectionRange(1,4,'backward')")
        for label in ('Oldest first', 'Newest first') if order == 'first' else ('Newest first', 'Oldest first'):
            page.locator('[type=submit]').evaluate('el => el.click()')
            expect(page.locator('[type=submit]')).to_have_text(label)
            capture()
        page.get_by_role('button', name='Clear marks').click()
        expect(check).not_to_be_checked()
        capture()
        visits = refreshes(page, field, origin != ORACLE)
        life = page.evaluate('local => probe.lifecycle(local)', origin != ORACLE)
        focus = 'note' if order == 'first' else 'title'
        fields = page.evaluate('args => probe.fields(...args)', [origin != ORACLE, focus])
        assert not errors, errors
        return rows, life, fields, visits


def reference_docs():
    command = ['node', PROBE, *(urlencode(values) for _, values in REVISIONS)]
    return json.loads(subprocess.check_output(command, cwd=PARITY, timeout=20))


def compare(engine, docs, origin):
    with engine.launch() as browser:
        for order in ('first', 'last'):
            expected, lifecycle, reference_forms, (visits, ref_caret) = drive(browser, docs, ORACLE, order)
            active, local, forms, (refreshed, caret) = drive(browser, docs, origin, order)
            assert len(visits) == len(refreshed) == 5
            for step, (a, b) in enumerate(zip(visits, refreshed)):
                assert a == b, (order, 'refresh', step, {k: (v, b[k]) for k, v in a.items() if v != b[k]})
                assert [r[0] for r in b['rows']] == [r[0] for r in active[-1]['rows']]
            assert len(active) == len(expected) == 8
            for step, (a, b) in enumerate(zip(expected, active)):
                assert a == b, (order, step, {k: (v, b[k]) for k, v in a.items() if v != b[k]})
                assert b['originalField'] and b['originalItem'] and b['originalList']
                assert not b['injected']
                if step:
                    assert next(r[6] for r in b['rows'] if r[0] == 'bay') == 'A draft 🌿'
            assert local == lifecycle, (local, lifecycle)
            assert local['renders'] == 3 and local['cancelled'] == 1 and local['same']
            assert local['aborts'] == [True, False, False, True, False, True, True, True]
            assert len(reference_forms) == len(forms) == 6
            for step, (a, b) in enumerate(zip(reference_forms, forms)):
                assert a == b, (order, step, {k: (v, b[k]) for k, v in a.items() if v != b[k]})
            early, moved, returned, restored, reset, fresh = forms
            focus = 'note' if order == 'first' else 'title'
            assert early['active'] == [focus, 2, 7, 'backward']
            assert len(early['events']) == early['beforeTask'] == 11
            assert [event[0] for event in early['events'] if event[1] == focus] == ['input']
            assert moved['active'] == ['title', 1, 5, 'backward']
            assert returned['same'] and returned['active'] == ['note', 0, 4, 'forward']
            assert dict(restored['form'])['fixed'] == 'Initial'
            assert dict(reset['form'])['note'] == 'Reset'
            assert not fresh['same'] and not fresh['events'] and dict(fresh['form'])['fallback'] == 'b'
        with browser.new_context(java_script_enabled=False) as no_script:
            page = no_script.new_page()
            page.goto(origin + '/')
            expect(page.locator('h1')).to_have_text('Reading list')
            page.locator('[name=bay]').fill('Pencil & paper')
            page.get_by_role('checkbox', name='海岸').check()
            page.get_by_role('button', name='Newest first').click()
            expect(page.locator('li').first).to_have_attribute('data-book', 'sun')
            expect(page.locator('output')).to_have_text('1 of 3 read')
            expect(page.locator('[name=bay]')).to_have_value('Pencil & paper')
        with browser.new_context() as ctx:
            page = ctx.new_page()
            page.route('**/probe.mjs', lambda call: call.fulfill(content_type='text/javascript', path=PROBE))
            page.goto(origin + '/')
            expect(page.locator('article')).to_have_attribute('data-ready', 'yes')
            assert page.evaluate("async () => (await import('/probe.mjs')).boundaries()") == 14
        print(engine.name, browser.version, '16 Shelf, 10 refresh/reset and 12 field states, lifecycle,',
              'native form and failure recovery. Clean caret (Remix, Plasma)', ref_caret, caret)


def check(app):
    docs = reference_docs()
    with serve(app, app / 'bin/app', name='Shelf', clean_path=True) as origin, sync_playwright() as pw:
        script(origin, '/views.js')
        for engine in (pw.chromium, pw.firefox, pw.webkit):
            compare(engine, docs, origin)


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    with TemporaryDirectory(prefix='plasma-shelf-') as tmp:
        cli = ROOT / 'bin/plasma'
        app = Path(tmp) / 'shelf'
        subprocess.run([cli, 'new', 'shelf'], cwd=tmp, check=True, env={'PATH': ''})
        for file in ('runtime/views.blood', 'runtime/views_tests.blood'):
            assert (app / file).read_bytes() == (ROOT / file).read_bytes()
        shutil.copyfile(SAMPLE / 'main.blood', app / 'app/main.blood')
        (app / 'public').mkdir(exist_ok=True)
        for file in ('shelf.js', 'shelf.css'):
            shutil.copyfile(SAMPLE / file, app / 'public' / file)
        for args in (['blood', 'pkg', 'fetch', '--offline'], ['blood', 'check', '--frozen'],
                     ['blood', 'lint', 'app/'], [cli, 'build']):
            subprocess.run(args, cwd=app, check=True, timeout=600)
        check(app)
