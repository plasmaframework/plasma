"""Exercise the compiled status island with the pinned Blood Web DOM host."""
import argparse
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


ENGINES = ('chromium', 'firefox', 'webkit')


def check(browser, workspace):
    errors = []
    page = browser.new_page(viewport={'width': 320, 'height': 700})
    page.on('pageerror', lambda error: errors.append(str(error)))
    files = {
        '/': ('text/html', b'<!doctype html><meta charset=utf-8><link rel=stylesheet href=/status.css>'
              b'<div id=first></div><div id=second></div>'),
        '/status.css': ('text/css', (workspace / 'components/status.css').read_bytes()),
        '/dom.js': ('text/javascript', (workspace / 'js/blood-dom.min.js').read_bytes()),
        '/table.wasm': ('application/wasm', (workspace / 'target/components.wasm').read_bytes()),
    }

    def serve(route):
        path = urlsplit(route.request.url).path
        if path not in files:
            route.abort()
            return
        mime, body = files[path]
        route.fulfill(content_type=mime, body=body)

    page.route('**/*', serve)
    page.goto('https://components.test/')
    contract = page.evaluate("""async () => {
      const module = await WebAssembly.compileStreaming(fetch('/table.wasm'))
      const functions = WebAssembly.Module.exports(module)
        .filter(item => item.kind === 'function').map(item => item.name)
      return { imports: WebAssembly.Module.imports(module), functions }
    }""")
    assert contract['imports'] == []
    required = {'bw_open', 'bw_close', 'bw_mount', 'bw_resume', 'bw_event', 'bw_flush'}
    assert required <= set(contract['functions']), contract

    def mount(target, props):
        page.evaluate("""async ([target, props]) => {
          const {mountWasm} = await import('/dom.js')
          const root = document.getElementById(target)
          root.app?.close()
          root.app = await mountWasm('/table.wasm', root, {
            state: JSON.stringify(props), initialOutCap: 16, entry: 'status'
          })
        }""", [target, props])

    first = page.locator('#first')
    second = page.locator('#second')
    title = '<img src=x> & "🦘"'
    unusual = 'Review "once" <b>'
    rows = [
        {'id': 't-1', 'title': title, 'status': unusual},
        {'id': 't_2', 'title': 'Untitled', 'status': ''},
        {'id': 't3', 'title': 'B' * 240, 'status': unusual},
    ]
    props = {'label': 'Tasks', 'rows': rows, 'links': True}
    mount('first', props)
    mount('second', props | {'filter': '', 'links': False})
    expect(first.get_by_role('table', name='Tasks')).to_be_visible()
    expect(first.locator('img,b')).to_have_count(0)
    expect(first.get_by_role('link', name='Open ' + title)).to_have_attribute('href', '/p/t-1')
    expect(first.get_by_role('status')).to_have_text('3 records')
    expect(second.get_by_role('status')).to_have_text('1 of 3 records')
    expect(second.get_by_role('link')).to_have_count(0)
    expect(second.locator('[aria-pressed=true]')).to_have_attribute('data-filter', '')
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')

    keep = first.locator('[data-row="t-1"]').element_handle()
    review = first.get_by_role('button', name=unusual, exact=True)
    expect(review).to_have_attribute('data-filter', unusual)
    review.press('Space')
    expect(review).to_be_focused()
    expect(review).to_have_attribute('aria-pressed', 'true')
    expect(first.get_by_role('status')).to_have_text('2 of 3 records')
    expect(first.locator('[data-row]')).to_have_count(2)
    expect(second.get_by_role('status')).to_have_text('1 of 3 records')
    first.get_by_role('button', name='All', exact=True).press('Enter')
    expect(first.get_by_role('status')).to_have_text('3 records')
    assert keep.evaluate("row => row === document.querySelector('#first [data-row]')")

    # Closing a host detaches its handlers, even with a second live instance.
    first.evaluate('root => { root.app.close(); root.app.close() }')
    review.click()
    expect(first.get_by_role('status')).to_have_text('3 records')
    second.get_by_role('button', name=unusual).click()
    expect(second.get_by_role('status')).to_have_text('2 of 3 records')
    selected = second.locator('[aria-pressed=true]').get_attribute('data-filter')
    mount('second', props | {'rows': rows[:2], 'filter': selected})
    expect(second.get_by_role('status')).to_have_text('1 of 2 records')
    mount('second', props | {'rows': rows[1:2], 'filter': selected})
    expect(second.get_by_role('button', name='All')).to_have_attribute('aria-pressed', 'true')

    for bad in [[rows[0], rows[0]], [rows[0] | {'id': 'a/b'}], [rows[0] | {'status': None}]]:
        mount('second', props | {'rows': bad})
        expect(second.get_by_role('alert')).to_be_visible()
        expect(second.locator('a,button')).to_have_count(0)
    many = [{'id': str(i), 'title': 'A' * 240, 'status': 'X' * 512 if i % 2 else 'Done'}
            for i in range(750)]
    mount('second', props | {'rows': many})
    expect(second.locator('[data-row]')).to_have_count(750)
    second.get_by_role('button', name='Done').click()
    expect(second.locator('[data-row]')).to_have_count(375)
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    second.evaluate('root => root.app.close()')
    assert not errors, errors
    page.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('workspace', type=Path)
    parser.add_argument('--engine', choices=ENGINES, action='append')
    args = parser.parse_args()
    with sync_playwright() as pw:
        for name in args.engine or ENGINES:
            with getattr(pw, name).launch() as browser:
                check(browser, args.workspace)
            print(f'{name} passed status filtering, keyed links, isolation and disposal')
