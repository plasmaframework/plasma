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


def check(browser, origin):
    viewport = {'width': 320, 'height': 720}
    with browser.new_page(java_script_enabled=False, viewport=viewport) as page:
        page.goto(origin + '/folio/')
        expect(page.locator('tbody tr')).to_have_count(4)
        expect(page.locator('tbody')).to_contain_text('Harbour identity')
        expect(page.locator('.plasma-filters')).to_be_hidden()
    with browser.new_page(viewport=viewport) as page:
        errors, responses = [], []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('response', lambda r: responses.append(r))
        assert page.goto(origin + '/').ok
        assert page.locator('script').count() == 0
        assert not [r for r in responses if r.url.endswith(('.js', '.wasm'))]
        assert page.goto(origin + '/folio/').ok
        rows = page.locator('tbody tr')
        expect(rows).to_have_count(4)
        original = rows.filter(has_text='Field guide').element_handle()
        assert not [r for r in responses if r.url.endswith('.wasm')]
        page.get_by_role('button', name='Done', exact=True).click()
        expect(rows).to_have_count(1)
        assert original.evaluate('node => node === document.querySelector("tbody tr")')
        page.get_by_role('button', name='All', exact=True).press('Enter')
        expect(rows).to_have_count(4)
        wasm = [r for r in responses if r.url.endswith('.wasm')]
        assert len(wasm) == 1 and wasm[0].ok
        assert wasm[0].headers['content-type'].split(';')[0] == 'application/wasm'
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        assert not errors, errors
    with browser.new_page() as page:
        page.route('**/*.js', lambda route: route.abort())
        page.goto(origin + '/folio/')
        expect(page.locator('tbody tr')).to_have_count(4)
    with browser.new_page() as page:
        page.route('**/*.wasm', lambda route: route.abort())
        page.goto(origin + '/folio/')
        with page.expect_event('requestfailed', predicate=lambda req: req.url.endswith('.wasm')):
            page.get_by_role('button', name='Done', exact=True).click()
        expect(page.locator('tbody tr')).to_have_count(4)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument('--dist', type=Path)
    source.add_argument('--url')
    parser.add_argument('--browser', action='append', choices=['chromium', 'firefox', 'webkit'])
    args = parser.parse_args()
    server = nullcontext(args.url.rstrip('/')) if args.url else serve(args.dist)
    with server as origin, sync_playwright() as engines:
        for name in args.browser or ['chromium', 'firefox', 'webkit']:
            with getattr(engines, name).launch() as browser:
                check(browser, origin)
                print(name, 'static HTML, lazy adoption, filter and fallback passed', flush=True)
