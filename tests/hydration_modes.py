"""Compare the pinned component policy independently from the default cleanup policy."""
import json
from pathlib import Path
import subprocess
import sys

from playwright.sync_api import sync_playwright

from differential import PARITY

sys.path.insert(0, str(PARITY.parent / 'tests'))
from component_browser import serve, source  # noqa: E402


def replay(browser, runtime, suite, html=None):
    page = browser.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route('https://app.invalid/**', serve)
    page.route('https://app.invalid/props.mjs', lambda r: r.fulfill(
        path=Path('parity/prop-components.mjs'), content_type='text/javascript'))
    if html:
        page.route('https://app.invalid/', lambda r: r.fulfill(body=html, content_type='text/html'))
    try:
        page.goto('https://app.invalid/')
        result = page.evaluate("""async ([runtime, suite]) => {
            const pinned = runtime === 'reference'
            const path = pinned ? '/reference/' : '/plasma/'
            const api = await import(path + (pinned ? 'index.js' : 'component.js'))
            const jsx = await import(path + 'jsx-runtime.js')
            const tests = await import(path + (pinned ? 'test.js' : 'component-test.js'))
            const options = pinned ? {} : { compatibility: 'remix-3.5.0' }
            if (!pinned) {
              let refused = false
              try { api.run({compatibility: 'unknown'}) }
              catch (error) { refused = error instanceof TypeError && /compatibility/.test(error.message) }
              if (!refused) throw Error('expected unknown compatibility version to fail')
            }
            if (suite === 'props') {
              const {components} = await import('/props.mjs')
              const lib = components(api, jsx)
              const calls = [], failures = []
              const app = api.run({...options, async loadModule(url, name) {
                calls.push([url, name])
                return lib[name]
              }})
              app.addEventListener('error', event => failures.push(event.error.message))
              window.capture = async action => {
                if (action !== 'hide') await app.ready()
                app.flush()
                return [action, [...calls], [...failures], [...document.querySelectorAll('button')].map(b=>b.textContent)]
              }
              window.stopApp = () => app.dispose()
              return capture('setup')
            }
            const {compare} = await import('/' + suite + '.mjs')
            const roots = {...api}
            for (const key of ['createRoot', 'createRangeRoot']) {
              roots[key] = (target, opts) => api[key](target, {...opts,...options})
            }
            return compare(roots, jsx, {...tests, render: (node, opts) => tests.render(node, {...opts,...options})})
        }""", [runtime, suite])
        if suite == 'props':
            result = [result]
            for action in ('show', 'hide'):
                page.click('#show')
                result.append(page.evaluate('step => capture(step)', action))
            page.evaluate('stopApp()')
        assert not errors, errors
        return result
    finally:
        page.close()


def compare(browser, pages):
    differences = []
    for name in ['components', 'recovery']:
        expected = replay(browser, 'reference', name)
        actual = replay(browser, 'plasma', name)
        assert expected.keys() == actual.keys()
        differences.extend((name, k, expected[k], actual[k]) for k in expected if expected[k] != actual[k])
        print(len(expected), name, 'policy traces')
    for server in ('reference', 'plasma'):
        html = pages[server]['invalid']
        expected = replay(browser, 'reference', 'props', html)
        actual = replay(browser, 'plasma', 'props', html)
        assert expected[-1][-1] == ['Toggle', 'Child 0'] and len(expected[-1][2]) == 1, expected
        if expected != actual:
            differences.append((server, 'props', expected[-1][-1], actual[-1][-1]))
    assert not differences, differences
    print('Original signal, portal and failed update behaviour matched on both page sources')


if __name__ == '__main__':
    assert source == Path('src').resolve()
    pages = json.loads(subprocess.check_output(['node', 'parity/prop-pages.mjs']))
    with sync_playwright() as pw:
        for name in sys.argv[1:]:
            with getattr(pw, name).launch() as browser:
                print(name, browser.version)
                compare(browser, pages)
