"""Run both unforced and simulated fallbacks on a single-map browser."""
from pathlib import Path
import sys

from playwright.sync_api import sync_playwright

from browser_replay import TESTS

sys.path.insert(0, str(TESTS))
import import_maps as maps
import import_map_registration as registration


def unforced(browser, library):
    page = browser.new_page()

    def serve(route):
        name = route.request.url.split('/')[-1]
        if not name:
            return route.fulfill(content_type='text/html', body='<!doctype html><body></body>')
        if name == 'pinned.js':
            return route.fulfill(content_type='text/javascript', body=maps.bundle)
        if name in ('import-maps.js', 'module-lexer.js'):
            return route.fulfill(content_type='text/javascript', path=Path('src') / name)
        if name in ('one.js', 'two.js'):
            return route.fulfill(content_type='text/javascript', body=f'export default "{name}"')
        return route.abort()

    page.route('https://**/*', serve)
    try:
        page.goto('https://single.invalid/')
        return page.evaluate("""async name => {
          const api=name?await import('/'+name):null
          const rows=[HTMLScriptElement.supports('importmap')]
          if(api)rows.push(await api.detectMultipleImportMapSupport())
          for(const id of ['one','two']){
            const map=document.createElement('script')
            map.type='importmap'
            map.text=JSON.stringify({imports:{[id]:'/'+id+'.js'}})
            document.head.append(map)
          }
          for(const key of ['one','two','unknown']){
            try{rows.push((await (api?api.importModule(key):import(key))).default)}
            catch(error){rows.push(error.name)}
          }
          return rows
        }""", library)
    finally:
        page.close()


def check(browser):
    # Both the host capability and the two independent detectors are tested.
    assert unforced(browser, None) == [True, 'one.js', 'TypeError', 'TypeError']
    for lib in ('pinned.js', 'import-maps.js'):
        assert unforced(browser, lib) == [True, False, 'one.js', 'two.js', 'Error']
    for method in ('importModule', 'importShim'):
        expected = maps.exercise(browser, maps.bundle, method, True)
        actual = maps.exercise(browser, None, method, True)
        assert expected == actual and len(actual[0]) == 28
        assert len(actual[2]) == (13 if method == 'importShim' else 0)
        expected = maps.graphs(browser, maps.bundle, True, method)
        actual = maps.graphs(browser, None, True, method)
        assert expected == actual and list(map(len, actual)) == [18, 18, 11, 15]
        print(method, 'single-map imports, diagnostics, cycles, bindings and request counts matched')
    for mode in ('nonce', 'trusted', 'blocked', 'unsupported', 'removed', 'denied'):
        expected = maps.probe(browser, maps.bundle, mode)
        actual = maps.probe(browser, None, mode)
        assert actual == expected, (mode, expected, actual)
        started, finished, rows = actual
        assert started == finished == (0 if mode == 'unsupported' else 1)
        assert rows[:3] == [True, False, 0]
        if mode != 'unsupported':
            assert rows[3:] == [7, 7]
        else:
            assert [v[0] for v in rows[3:]] == ['TypeError'] * 2
    maps.late_integrity(browser)
    ref = maps.component_bundle()
    for kind in ('scope', 'integrity', 'pending', 'null'):
        expected = maps.conflict(browser, ref, kind)
        assert maps.conflict(browser, None, kind) == expected == [1, 'Start', 'remix-document-reload']


def register(browser):
    r = registration
    total = sum(r.compare(browser, scenario, True)
                for scenario in (r.install, r.transient, r.preloads, r.scopes, r.linked_types, r.redirect, r.attributes))
    total += r.network_redirects(browser)
    print(total, 'registration and network observations checked')


if __name__ == '__main__':
    with sync_playwright() as pw, pw.firefox.launch() as browser:
        print('firefox', browser.version)
        if 'maps' in sys.argv:
            check(browser)
        if 'registration' in sys.argv:
            register(browser)
