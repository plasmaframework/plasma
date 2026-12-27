"""Check the generated static pages or the packaged Worker through its local preview."""
import argparse
from contextlib import contextmanager, nullcontext
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import threading

from playwright.sync_api import expect, sync_playwright


class Static(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, '.wasm': 'application/wasm'}

    def log_message(self, *_):
        pass


@contextmanager
def serve(folder):
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Static, directory=str(folder))) as server:
        task = threading.Thread(target=server.serve_forever)
        task.start()
        try:
            yield f'http://127.0.0.1:{server.server_port}'
        finally:
            server.shutdown()
            task.join()


def selected(page, label, title=None):
    expect(page.get_by_role('radio', name=label, exact=True)).to_be_checked()
    rows = page.locator('tbody tr:visible')
    expect(rows).to_have_count(1 if title else 4)
    expect(rows).to_contain_text([title] if title else [
        'Harbour identity', 'Cove packaging', 'Drift website', 'Field guide',
    ])
    expect(page.get_by_role('status')).to_have_text(
        '1 of 4 records' if title else '4 records', use_inner_text=True)


def exercise(page):
    selected(page, 'All')
    page.get_by_role('radio', name='Done', exact=True).click()
    selected(page, 'Done', 'Field guide')
    page.get_by_role('radio', name='All', exact=True).press('Space')
    selected(page, 'All')
    page.keyboard.press('ArrowRight')
    selected(page, 'In progress', 'Harbour identity')
    page.keyboard.press('ArrowRight')
    selected(page, 'In review', 'Cove packaging')
    page.keyboard.press('ArrowRight')
    selected(page, 'Not started', 'Drift website')
    page.get_by_role('radio', name='All', exact=True).click()
    selected(page, 'All')
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')


def check(browser, origin):
    viewport = {'width': 320, 'height': 720}
    errors = []
    for mode in ('disabled', 'script', 'blocked', 'invalid', 'normal', 'delayed'):
        with browser.new_page(viewport=viewport, java_script_enabled=mode != 'disabled') as page:
            page.on('pageerror', lambda error: errors.append(str(error)))
            requests = []
            page.on('request', lambda r: requests.append(r.url))
            pending_js, pending_wasm = [], []
            if mode == 'script':
                page.route('**/*.js', lambda route: route.abort())
            elif mode == 'blocked':
                page.route('**/*.wasm', lambda route: route.abort())
            elif mode == 'invalid':
                page.route('**/*.wasm', lambda route: route.fulfill(
                    body=b'invalid module', content_type='application/wasm'))
            elif mode == 'delayed':
                page.route('**/filters.*.js', lambda route: pending_js.append(route))
                page.route('**/*.wasm', lambda route: pending_wasm.append(route))
            elif mode == 'normal':
                assert page.goto(origin + '/').ok
                assert page.locator('script').count() == 0
                assert not any(url.endswith(('.js', '.wasm')) for url in requests)

            wait = 'commit' if mode == 'delayed' else 'load'
            assert page.goto(origin + '/folio/', wait_until=wait).ok
            page.set_default_timeout(4000)
            island = page.locator('[data-bw-island=status]')
            rows = page.locator('tbody tr')
            expect(rows).to_have_count(4)
            expect(page.locator('.plasma-filters')).to_be_hidden()
            expect(page.locator('.project-choices span')).to_have_text(['4', '1', '1', '1', '1'])
            original = rows.filter(has_text='Field guide').element_handle()
            assert not any(url.endswith('.wasm') for url in requests)
            if mode == 'delayed':
                # Filter before module evaluation, then change the selection
                # again with the WASM request still in flight.
                page.get_by_role('radio', name='In review').click()
                selected(page, 'In review', 'Cove packaging')
                assert pending_js
                with page.expect_request('**/*.wasm'):
                    for route in pending_js:
                        route.continue_()
                page.get_by_role('radio', name='Done').click()
                selected(page, 'Done', 'Field guide')
                assert pending_wasm
                for route in pending_wasm:
                    route.continue_()
            elif mode == 'normal':
                with page.expect_response('**/*.wasm') as response:
                    page.get_by_role('radio', name='Done').click()
                assert response.value.ok
                assert response.value.headers['content-type'].split(';')[0] == 'application/wasm'
            else:
                exercise(page)
                if mode in ('blocked', 'invalid'):
                    expect(island).to_have_attribute('data-enhancement', 'unavailable')
                    assert len([url for url in requests if url.endswith('.wasm')]) == 1
                else:
                    assert not any(url.endswith('.wasm') for url in requests)
                expect(rows).to_have_count(4)
                assert not errors, (mode, errors)
                continue

            expect(island).to_have_attribute('data-bw-hydrated', 'true')
            expect(rows).to_have_count(1)
            selected(page, 'Done', 'Field guide')
            expect(island.locator('[aria-pressed=true]')).to_have_attribute('data-filter', 'Done')
            assert original.evaluate('node => node === document.querySelector("tbody tr")')
            page.get_by_role('radio', name='All').press('Space')
            expect(rows).to_have_count(4)
            exercise(page)
            expect(island.locator('[aria-pressed=true]')).to_have_attribute('aria-label', 'All')
            assert len([url for url in requests if url.endswith('.wasm')]) == 1
            assert not errors, (mode, errors)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument('--dist', type=Path)
    source.add_argument('--url')
    parser.add_argument('--base-path', default='', help='Path under --dist, for example /tide')
    parser.add_argument('--browser', action='append', choices=['chromium', 'firefox', 'webkit'])
    args = parser.parse_args()
    server = nullcontext(args.url.rstrip('/')) if args.url else serve(args.dist)
    with server as origin, sync_playwright() as engines:
        for name in args.browser or ['chromium', 'firefox', 'webkit']:
            with getattr(engines, name).launch() as browser:
                check(browser, origin + args.base_path.rstrip('/'))
                print(name, 'static HTML, lazy adoption, filter and fallback passed', flush=True)
