"""Hydrate real client entries through import maps installed during navigation."""
import json
import subprocess
import sys
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from browser_replay import PARITY, TESTS

sys.path.insert(0, str(TESTS))
import component_browser
import import_maps


# The component and JSX identities must belong to the running application.
# Its entry depends on a late map and uses another one on the next visit.
EDITOR = """
import {format} from 'cards/count.js'
const {api, jsx} = window.client
window.evaluations++
function entry(name) {
    return api.clientEntry('/editor.js#' + name, function Editor(handle) {
        window.events.push('mount ' + name)
        handle.signal.addEventListener('abort', () => window.events.push('dispose ' + name))
        let count = 0
        const increment = api.on('click', () => { count++; handle.update() })
        return () => jsx('div', {children:[
            jsx('input', {defaultValue:'initial'}),
            jsx('button', {mix:increment, children:format(handle.props.label, count)})
        ]})
    })
}
export const Editor = entry('Editor')
export const Other = entry('Other')
export const details = async key => (await import(key)).label
"""
FILES = {
    '/editor.js': EDITOR,
    '/cards/count.js': "import {join} from 'base'; export const format = (a,b) => join(a, b)",
    '/base.js': "export const join = (label, count) => label + ':' + count",
    '/details.js': "export const label = 'Circular Quay'",
}
START = """<!doctype html><html><head>
<script type="importmap" data-rmx-import-map>{"imports":{"base":"/base.js"}}</script>
</head><body><p>Loading</p></body></html>"""


def exercise(browser, pages, pinned):
    page = browser.new_page()
    errors = []
    page.on('pageerror', lambda exc: errors.append(str(exc)))

    def respond(route):
        path = urlsplit(route.request.url).path
        if path == '/':
            return route.fulfill(content_type='text/html', body=START)
        if path == '/reference-maps.js':
            return route.fulfill(content_type='text/javascript', body=import_maps.bundle)
        if path in FILES:
            return route.fulfill(content_type='text/javascript', body=FILES[path])
        if path == '/absent.js':
            return route.fulfill(status=404, body='Missing module')
        return component_browser.serve(route)

    page.route('https://app.invalid/**', respond)
    try:
        page.goto('https://app.invalid/')
        result = page.evaluate("""async ([pinned,pages]) => {
            const root = pinned ? '/reference/' : '/plasma/'
            const api = await import(root + (pinned ? 'index.js' : 'component.js'))
            const {jsx} = await import(root+'jsx-runtime.js')
            window.client = {api, jsx}
            window.evaluations = 0
            window.events = []
            const maps = await import(pinned ? '/reference-maps.js' : '/plasma/import-maps.js')
            const detected = maps.detectMultipleImportMapSupport()
            const native = await detected
            const trace = [], calls = [], hints = [], failures = []
            const app = api.run({
                compatibility:'remix-3.5.0',
                async loadModule(url, name) {
                    calls.push([url,name])
                    const mod = await maps.importModule(url)
                    if (typeof mod[name] !== 'function') throw Error('Missing export ' + name)
                    return mod[name]
                },
                async processClientEntryPreloads(preloads) {
                    hints.push([...preloads])
                    if (await maps.detectMultipleImportMapSupport()) return preloads
                    maps.preloadShim(preloads)
                    return []
                },
                resolveFrame(src) {
                    const path = new URL(src, location.href).pathname
                    const imports = path === '/A' ? {'cards/':'/cards/'} : {details:'/details.js'}
                    const map = '<script type="importmap" data-rmx-import-map>' +
                                JSON.stringify({imports}) + '</script>'
                    const link = href => '<link rel="modulepreload" data-rmx-module-preload href="'+href+'">'
                    const body = pages[path].split('<!-- rmx:flush fragment -->')[0]
                    return '<!doctype html><html><head>'+map+link('/editor.js')+link('/absent.js')+
                           '</head><body>'+body+'</body></html><!-- rmx:flush document -->'
                },
            })
            app.addEventListener('error', event => failures.push(event.error.message))
            try {
                await app.ready()
                for (const path of ['/A','/B','/C']) {
                    await api.navigate(path, {resetFocus:false})
                    app.flush()
                    const field = document.querySelector('input')
                    const button = document.querySelector('button')
                    if (path === '/A') {
                        window.first = field
                        field.value = 'Kept'
                        field.focus()
                    }
                    const before = button.textContent
                    button.click()
                    app.flush()
                    const mod = await maps.importModule('/editor.js')
                    let detail
                    try { detail = await mod.details('details') }
                    catch (error) { detail = error.name }
                    trace.push([location.pathname,field===window.first,field.value,before,button.textContent,
                                detail,window.evaluations,[...window.events]])
                }
                try { await maps.importModule('/absent.js') }
                catch { trace.push('missing') }
                trace.push((await maps.importModule('details')).label)
            } finally { app.dispose() }
            return {native,cached:detected===maps.detectMultipleImportMapSupport(),trace,calls,hints,failures,
                    events:window.events}
        }""", [pinned, pages])
        assert not errors, errors
        return result
    finally:
        page.close()


def compare(browser, pages):
    expected = exercise(browser, pages, True)
    assert expected['cached'] and not expected['failures'], expected
    assert expected['native'] == (browser.browser_type.name != 'firefox'), expected
    mounted = ['mount Editor']
    replaced = [*mounted, 'dispose Editor', 'mount Other']
    assert expected['trace'] == [
        ['/A', True, 'Kept', 'A:0', 'A:1', 'TypeError' if expected['native'] else 'Error', 1, mounted],
        ['/B', True, 'Kept', 'B:1', 'B:2', 'Circular Quay', 1, mounted],
        ['/C', False, 'initial', 'C:0', 'C:1', 'Circular Quay', 1, replaced],
        'missing', 'Circular Quay',
    ], expected
    assert expected['events'] == [*replaced, 'dispose Other']
    assert expected['hints'] == [['/editor.js', '/absent.js']] * 3, expected
    assert expected['calls'] == [['/editor.js', 'Editor'], ['/editor.js', 'Other']], expected
    actual = exercise(browser, pages, False)
    assert actual == expected, (actual, expected)
    print(browser.browser_type.name, 'entry preloads, late imports, edits, recovery and disposal matched')


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Use normal Python')
    pages = json.loads(subprocess.check_output(['node', PARITY / 'blood-components.mjs'], timeout=20))
    with sync_playwright() as pw:
        for name in sys.argv[1:]:
            with getattr(pw, name).launch() as browser:
                compare(browser, pages)
