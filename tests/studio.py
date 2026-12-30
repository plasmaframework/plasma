"""Drive the static Folio editor with a new browser profile and no API server."""
import argparse
from contextlib import nullcontext
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from landing import ENGINES, static_site
import workspace_controls as controls
from workspace_pages import PNG
from workspace_picker import cancel_file, choose_file
from workspace_tables import HARBOUR, button, table, title


def saved(page):
    expect(page.locator('#save-state')).to_have_attribute('data-status', 'saved')


def transaction_checks(page):
    # These calls use the local ES module, not a test implementation of a server.
    results = page.evaluate("""async () => {
      const {send} = await import('/studio/transport.js')
      const read = async path => (await send('/api/pages/' + path)).json()
      const write = (path, body) => send('/api/' + path, {method:'POST', body: JSON.stringify(body)})
      const {state, revision} = await read('home')
      const replies = await Promise.all(['Early', 'Late'].map(title =>
        write('pages/home', {revision, state:{...state, title}})))
      const latest = await read('home')
      const conflict = await replies.find(r => r.status === 409).json()
      const old = await read('home/history/' + revision)
      const before = await read('home/history')
      const loop = await write('pages/home', {revision:latest.revision, state:{...state, parent:'home'}})
      const batch = await write('import', {revision:0, state:{pages:[
        {id:'first-record',state}, {id:'second-record',state:{...state,parent:'missing-parent'}}
      ]}})
      const orphan = await send('/api/pages/first-record')
      const after = await read('home/history')
      const missing = await send('/api/pages/home/history/9999999')
      return [replies.map(r => r.status).sort(), latest.revision - revision,
        conflict.revision === latest.revision && conflict.state.title === latest.state.title,
        old.state.title, loop.status, batch.status, orphan.status,
        JSON.stringify(before) === JSON.stringify(after), missing.status]
    }""")
    assert results == [[200, 409], 1, True, 'Studio home', 422, 422, 404, True, 404], results


def trial(browser, origin, shots):
    with browser.new_context(base_url=origin, viewport={'width': 1366, 'height': 880},
                             reduced_motion='reduce') as context:
        context.set_default_timeout(9000)
        violations, errors = [], []

        def check(request):
            url = urlsplit(request.url)
            if url.scheme in ('data', 'blob'):
                return
            if request.method != 'GET' or not request.url.startswith(origin + '/') or '/api/' in url.path:
                violations.append((request.method, request.url))

        context.on('request', check)
        context.on('page', lambda p: p.on('pageerror', lambda e: errors.append(str(e))))
        page = context.new_page()
        page.goto('/studio/')
        title(page, 'Studio home')
        expect(table(page).get_by_role('link')).to_have_count(4)
        links = page.locator('a.internal-link')
        expect(links).to_have_count(4)
        assert links.evaluate_all('items => items.map(a => a.getAttribute("href"))') == [
            '/studio/#/p/' + name for name in ('notes', 'library', 'handbook', 'brief')
        ]
        saved(page)
        assert page.url == origin + '/studio/#/p/home'
        if shots:
            page.screenshot(path=shots / f'{browser.browser_type.name}-studio.png')
        page.locator('a.internal-link[href="/studio/#/p/notes"]').click()
        title(page, 'Weekly notes')
        page.go_back()
        title(page, 'Studio home')
        button(page, 'Board').click()
        progress = page.get_by_role('region', name='In progress', exact=True)
        review = page.get_by_role('region', name='In review', exact=True)
        expect(review.locator('article[data-row="cove"]')).to_have_count(1)
        expect(review.get_by_role('article')).to_have_count(1)
        button(progress, 'Move ' + HARBOUR).click()
        page.get_by_role('listbox', name='Status', exact=True).get_by_role('option', name='In review', exact=True).click()
        expect(review.get_by_role('article')).to_have_count(2)
        expect(progress.get_by_role('article')).to_have_count(0)
        page.reload()
        expect(review.get_by_role('article')).to_have_count(2)
        review.get_by_role('link', name=HARBOUR, exact=True).click()
        title(page, HARBOUR)
        other = context.new_page()
        other.goto(page.url)
        title(other, HARBOUR)
        page.locator('.page-title').fill('Harbour launch')
        title(other, 'Harbour launch')
        for client in (page, other):
            button(client, 'Comments').click()
        text = 'Which launch date?'
        page.get_by_role('textbox', name='Add a comment').fill(text)
        button(page, 'Comment').click()
        expect(other.get_by_text(text, exact=True)).to_be_visible()
        button(other, 'Resolve').click()
        expect(page.locator('#panel')).to_contain_text('No open comments')
        button(page, 'Close comments').click()
        page.locator('.quick').get_by_text('New page', exact=True).click()
        title(page, '')
        page.locator('.page-title').fill('Release notes')
        page.locator('.page-title').press('Enter')
        page.keyboard.type('Pressure test the launch plan')
        saved(page)
        page.locator('.page-title').hover()
        button(page, 'Add cover').click()
        upload = button(page, 'Upload image')
        image = {'name': 'cover.png', 'mimeType': 'image/png', 'buffer': PNG}
        cancel_file(page, upload.click, 'image/png,image/jpeg,image/webp', image)
        cover = page.locator('#banner img')
        expect(cover).to_have_count(0)
        button(page, 'Add cover').click()
        choose_file(page, upload.click, image)
        expect(cover).to_have_js_property('naturalWidth', 1)
        saved(page)
        page.reload()
        title(page, 'Release notes')
        expect(page.locator('.ProseMirror')).to_contain_text('Pressure test the launch plan')
        expect(cover).to_have_js_property('naturalWidth', 1)
        assert cover.get_attribute('src').startswith('blob:')
        page.locator('.quick').get_by_text('Search', exact=True).click()
        page.get_by_role('combobox', name='Search pages and content').fill('Pressure test')
        expect(page.locator('.result-list')).to_contain_text('Release notes')
        button(page.get_by_role('dialog', name='Search pages'), 'Close').click()
        button(page, 'Share').click()
        share = page.get_by_role('dialog', name='Share page')
        expect(share).to_contain_text('Other devices get their own sample data')
        expect(share.get_by_label('Page link')).to_have_value(page.url)
        page.keyboard.press('Escape')
        with browser.new_context(base_url=origin, viewport={'width': 390, 'height': 844},
                                 has_touch=True) as isolated:
            phone = isolated.new_page()
            phone.goto('/studio/#/p/harbour')
            title(phone, HARBOUR)
            phone.goto('/studio/')
            title(phone, 'Studio home')
            expect(table(phone).get_by_role('link')).to_have_count(4)
            expect(controls.status_button(phone, 'In progress')).to_be_visible()
            if shots:
                phone.screenshot(path=shots / f'{browser.browser_type.name}-phone.png')
            for width in (320, 390, 720):
                phone.set_viewport_size({'width':width, 'height':750})
                assert phone.evaluate('document.documentElement.scrollWidth <= innerWidth')
                expect(phone.locator('.demo-lessons')).to_be_in_viewport(ratio=1)
            phone.locator('.demo-lessons').tap()
            expect(phone.locator('article h1')).to_have_text('Build Folio in Blood')
            phone.locator('header #open').tap()
            title(phone, 'Studio home')
            phone.set_viewport_size({'width': 320, 'height': 750})
            # Chromium can retarget a corner tap to the nearby Plasma home link.
            # Dismiss the menu on the non-interactive text in the demo bar.
            controls.touch(phone, origin + '/studio/#', 'In progress', 'In review',
                           outside=phone.locator('.demo-label'))
        # A disconnected tab can save locally. The native app has its own transport.
        context.set_offline(True)
        page.locator('.page-title').fill('Saved in this browser')
        saved(page)
        context.set_offline(False)
        page.reload()
        title(page, 'Saved in this browser')
        transaction_checks(page)
        page.evaluate("localStorage.setItem('unrelated', 'untouched')")
        page.locator('#reset-demo').click()
        button(page.locator('#reset-studio'), 'Cancel').click()
        title(page, 'Saved in this browser')
        page.locator('#reset-demo').click()
        page.locator('#confirm-reset').click()
        title(page, 'Studio home')
        expect(table(page).get_by_role('link')).to_have_count(4)
        expect(other.locator('#elsewhere')).to_be_visible()
        assert page.evaluate("localStorage.getItem('unrelated')") == 'untouched'
        assert other.evaluate("""async () => {
          const { send } = await import('/studio/transport.js')
          return (await send('/api/pages')).status
        }""") == 410
        # Exercise the same controllers and native keyboard order with the
        # browser adapter and its fresh copy of the sample after reset.
        controls.commands(page)
        controls.status(page)
        controls.notices(page, module='/studio/ui.js')
        assert not errors, errors
        assert not violations, violations


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--engine', choices=ENGINES)
    parser.add_argument('--url', help='Root of a built Plasma site')
    parser.add_argument('--shots', type=Path)
    opt = parser.parse_args()
    if opt.shots:
        opt.shots.mkdir(parents=True, exist_ok=True)
    with (nullcontext(opt.url.rstrip('/')) if opt.url else static_site()) as root, sync_playwright() as p:
        for engine in [opt.engine] if opt.engine else ENGINES:
            with getattr(p, engine).launch() as browser:
                print('Checking', engine, browser.version, flush=True)
                trial(browser, root, opt.shots)
                print('Passed keyboard and touch controls, links, board, local saves, comments, images, isolation, transactions and reset.')
