"""Real browser edits on an isolated, generated Blood project."""
from contextlib import chdir
import json
from pathlib import Path
import subprocess
import sys
from urllib.error import HTTPError
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright
from dev import save
from fixture_cache import temporary_project
from server import ROOT, serve


def reference(browser):
    with chdir(ROOT / 'framework'):
        sys.path.insert(0, str(Path('tests').resolve()))
        try:
            from component_browser import execute
        finally:
            sys.path.pop(0)
        log = execute(browser, 'reference', 'hot-browser')
        values = [log[k][0] for k in ('first', 'update 1', 'update 2', 'update 3')]
        assert values == ['A:1', 'B:2', 'C:20', 'D:21']
        return values


def build_notice(app, page, field):
    # A broken Blood edit must keep the current document and draft usable.
    source = app / 'app/main.blood'
    original = source.read_text()
    banner = page.locator('[data-plasma-build="failed"]')

    def state(response):
        return response.url.endswith('/__plasma/state')

    def unchanged():
        expect(field).to_have_value('unchanged')
        expect(field).to_be_focused()
        assert field.evaluate('f => [f === original, f.selectionStart, f.selectionEnd]') == [True, 1, 4]

    try:
        save(source, original + '\ninvalid syntax !!! private_diagnostic\n')
        expect(banner).to_be_visible(timeout=30000)
        expect(banner.get_by_role('status')).to_have_text(
            'Build failed. Showing the last working version. Check the Plasma terminal.')
        unchanged()
        assert 'private_diagnostic' not in page.content()
        with page.expect_response(state):
            banner.get_by_role('button', name='Dismiss').click()
        expect(banner).to_be_hidden()
        with page.expect_response(state):
            unchanged_field = field.evaluate('f => f === original')
        assert unchanged_field
        expect(banner).to_be_hidden()
        save(source, original)
        expect(banner).to_have_count(0, timeout=15000)
        # A separate failure must be visible again after a dismissal.
        field.evaluate('f => { f.focus(); f.setSelectionRange(1, 4) }')
        save(source, original + '\nsecond invalid edit !!!\n')
        expect(banner).to_be_visible(timeout=30000)
        unchanged()
        save(source, original)
        expect(banner).to_have_count(0, timeout=15000)
        unchanged()
    finally:
        if source.read_text() != original:
            save(source, original)
    print(page.context.browser.browser_type.name, 'build notice, dismissal and two undos preserved the draft and focus')


def check_assets(app, origin, browser):
    expected = reference(browser)
    sheet = app / 'public/board.css'
    code = app / 'public/board.js'
    initial = sheet.read_text()
    example = code.read_text()
    clock = (ROOT / 'framework/parity/blood-hot.mjs').read_text()
    save(code, clock)
    page = browser.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    try:
        page.goto(origin)
        label = page.locator('.note label')
        expect(label).to_have_text(expected[0])
        field = page.locator('#draft')
        field.fill('unchanged')
        field.evaluate("""input => {
            window.original = input
            input.setSelectionRange(1, 4)
            window.addEventListener('plasma:error', () => document.body.dataset.failed = 'yes')
        }""")
        build_notice(app, page, field)
        save(sheet, initial + '\nbody { color: rgb(16, 46, 71) }\n')
        expect(page.locator('body')).to_have_css('color', 'rgb(16, 46, 71)')
        expect(page.locator('link[rel="stylesheet"]')).to_have_count(1)
        for broken in ['export function invalid( {', 'export const missing = 7',
                       'export function TripNote() { throw Error("broken setup") }']:
            page.evaluate('delete document.body.dataset.failed')
            save(code, broken)
            expect(page.locator('body')).to_have_attribute('data-failed', 'yes')
            expect(label).to_have_text(expected[0])
            field.evaluate("f => f.dispatchEvent(new Event('input'))")
        assert page.evaluate('window.edits') == 4
        for i, (letter, start) in enumerate([('B', 1), ('C', 20), ('D', 20)], 1):
            source = clock.replace("'A:'", f"'{letter}:'").replace('version = 1', f'version = {start}')
            save(code, source)
            expect(label).to_have_text(expected[i])
            expect(field).to_have_value('unchanged')
            expect(field).to_be_focused()
            assert field.evaluate("f => [f === original, f.selectionStart, f.selectionEnd]") == [True, 1, 4]
            field.evaluate("f => f.dispatchEvent(new Event('input'))")
            assert page.evaluate('window.edits') == 4 + i
        save(sheet, initial)
        expect(page.locator('body')).to_have_css('color', 'rgb(11, 41, 78)')
        save(code, example)
        expect(label).to_have_text('Trip note for Manly')
        expect(page.locator('#count')).to_have_text('9 / 80')
        assert not errors, errors
    finally:
        page.close()
        save(sheet, initial)
        save(code, example)


def mixed_edit(app, origin, browser):
    """Keep a template reload pending until a concurrent broken module is fixed."""
    page = browser.new_page()
    module = app / 'public/board.js'
    saved = module.read_text()
    try:
        page.goto(origin)
        expect(page.locator('.note label')).to_have_text('Trip note for Manly')
        page.evaluate("""() => {
            window.beforeEdit = document
            window.addEventListener('plasma:error', () => document.body.dataset.failed = 'yes')
        }""")

        # Both saves must land before the same server snapshot.
        def edit(route):
            save(module, 'export function broken( {')
            save(app / 'watched.html', 'second')
            route.continue_()

        page.route('**/__plasma/state', edit, times=1)
        expect(page.locator('body')).to_have_attribute('data-failed', 'yes')
        with page.expect_response(origin + '/__plasma/state'):
            pass
        assert page.evaluate('window.beforeEdit === document')
        with page.expect_event('framenavigated', predicate=lambda f: f == page.main_frame, timeout=10000):
            save(module, saved)
        expect(page.locator('.note label')).to_have_text('Trip note for Manly')
        assert page.evaluate('window.beforeEdit === undefined')
        print('Pending template reload survived a failed component update')
    finally:
        page.close()
        save(module, saved)


def check_native(app, origin, browser):
    source = app / 'app/main.blood'
    original = source.read_text()
    page = browser.new_page()
    page.goto(origin)
    page.evaluate('window.firstPage = document')
    save(app / 'watched.html', 'first')
    edited = original.replace('Sample timetable', 'Edited timetable').replace(
        'let router = plasma.Router.new()', 'let router = plasma.Router.new()\n    router.watch_template("watched.html")', 1)
    with page.expect_event('framenavigated', predicate=lambda frame: frame == page.main_frame, timeout=120000):
        save(source, edited)
    expect(page.locator('nav span')).to_have_text('Edited timetable')
    assert page.evaluate('window.firstPage === undefined')
    page.close()


def templates(temp, cli):
    subprocess.run([cli, 'new', 'weather', '--weather', '--lesson', '3'], cwd=temp, check=True)
    app = Path(temp) / 'weather'
    with serve(app, cli, dev=True) as origin, sync_playwright() as pw:
        browser = pw.chromium.launch()
        try:
            page = browser.new_page()
            page.goto(origin)
            expect(page.locator('article h1').first).to_have_text('Sydney')
            place = app / 'shared/place.html'
            save(place, place.read_text().replace('<h1>', '<h1>Updated ', 1))
            expect(page.locator('article h1').first).to_have_text('Updated Sydney', timeout=12000)
            script = app / 'public/weather.js'
            save(script, "document.body.dataset.weather = 'reloaded'")
            expect(page.locator('body')).to_have_attribute('data-weather', 'reloaded', timeout=12000)
            print('Cirrus template and ordinary script reload passed')
        finally:
            browser.close()


def check(app, cli):
    with serve(app, app / 'bin/app', name='Harbour', clean_path=True) as url:
        for path in ('/__plasma/state', '/__plasma/dev.js'):
            try:
                urlopen(url + path, timeout=5)
            except HTTPError as exc:
                assert exc.code == 404
            else:
                raise AssertionError('Development route in a standalone build')
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            page = browser.new_page()
            page.goto(url)
            expect(page.locator('[data-plasma-dev]')).to_have_count(0)
            browser.close()
    with serve(app, cli, name='Harbour', dev=True) as origin:
        with urlopen(origin + '/__plasma/state', timeout=5) as reply:
            assert reply.headers['Cache-Control'] == 'no-store'
            state = json.load(reply)
            assert len(state['build']) == 16
            assert [a['path'] for a in state['files']] == ['/board.css', '/board.js']
        with sync_playwright() as pw:
            for engine in (pw.chromium, pw.firefox, pw.webkit):
                browser = engine.launch()
                try:
                    check_assets(app, origin, browser)
                    print(engine.name, browser.version, 'CSS, hot module state, reset, failed edit, recovery and focus passed')
                    if engine == pw.chromium:
                        check_native(app, origin, browser)
                        print('Successful native rebuild reloaded the open page')
                        mixed_edit(app, origin, browser)
                finally:
                    browser.close()


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    cli = ROOT / 'bin/plasma'
    with temporary_project('plasma-hot-') as temp:
        subprocess.run([cli, 'new', 'board', '--stream'], cwd=temp, check=True)
        project = temp / 'board'
        subprocess.run([cli, 'build'], cwd=project, check=True, timeout=600)
        check(project, cli)
        templates(temp, cli)
