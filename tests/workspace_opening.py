"""Compare a generated Folio navigation with the editor's authoritative API reads."""
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from workspace import BROWSERS, generate, instance
from workspace_access import Workspace
from workspace_store import block, page, read, save

TITLE = 'Planning & </title> · @@reader@@'
TEXT = 'Garden & river </template><script>window.unexpected=true</script> &lt; ☀️'
MARKER = b'<template id="folio-revision"'


def shell(origin, url, method='GET', accept='text/html, application/xhtml+xml'):
    with closing(HTTPConnection('127.0.0.1', urlsplit(origin).port, timeout=10)) as conn:
        conn.request(method, url, headers={'Accept': accept})
        with conn.getresponse() as reply:
            assert reply.status == 200, (reply.status, reply.read()[:200])
            assert 'Accept' in reply.headers.get('Vary', '')
            assert "script-src 'self'" in reply.headers['Content-Security-Policy']
            return reply.headers, reply.read()


def wire(app, origin):
    headers, html = shell(origin, '/')
    assert b'Studio home' in html and b'Welcome to Tide Studio.' in html and MARKER in html
    assert headers['Cache-Control'] == 'no-store' and 'ETag' not in headers
    head, body = shell(origin, '/', 'HEAD')
    assert not body and int(head['Content-Length']) == len(html)
    for accept in ('*/*', 'text/plain', 'text/html;q=0,*/*', 'text/html;q=invalid'):
        fields, body = shell(origin, '/p/home', accept=accept)
        assert fields['Cache-Control'] == 'no-cache'
        assert body == (app / 'public/index.html').read_bytes()
    state = page(TITLE, blocks=[block(text=TEXT)])
    save(origin, 'post', 0, state)
    _, body = shell(origin, '/p/post')
    assert b'Planning &amp; &lt;/title&gt;' in body and MARKER in body
    assert b'</template><script>' not in body and body.count(b'<script') == 1
    assert b'@@reader@@' in body and b'&lt;/template&gt;' in body
    save(origin, 'parent', 0, page('Folder'))
    save(origin, 'child', 0, page('Private child', parent='parent'))
    save(origin, 'parent', 1, page('Folder', trashed=True))
    save(origin, 'long', 0, page('Long', blocks=[block(text='z' * 66000)]))
    for path in ('parent', 'child', 'missing', 'long'):
        _, body = shell(origin, '/p/' + path)
        assert MARKER not in body and b'Private child' not in body
        assert f'href="/read/{path}"'.encode() in body
    print('Negotiation, HEAD, escaping, bounded snapshots and visibility passed.')


def check_reader(browser, origin, shots=None):
    with browser.new_context(base_url=origin, java_script_enabled=False,
                             viewport={'width': 390, 'height': 844}) as context:
        tab = context.new_page()
        tab.goto('/')
        expect(tab.get_by_role('heading', name='Studio home')).to_be_visible()
        expect(tab.get_by_text('Welcome to Tide Studio.', exact=False)).to_be_visible()
        if shots:
            tab.screenshot(path=shots / 'opening.png')
        tab.goto('/p/post')
        expect(tab.get_by_role('heading', name=TITLE)).to_be_visible()
        expect(tab.locator('.opening p')).to_have_text(TEXT)
        tab.get_by_role('link', name='Read this page without JavaScript').click()
        expect(tab).to_have_url('/read/post')
        expect(tab.get_by_role('heading', name=TITLE)).to_be_visible()


def check_editor(browser, origin):
    with browser.new_context(base_url=origin) as context:
        tab = context.new_page()
        errors, requests = [], []
        tab.on('pageerror', lambda error: errors.append(str(error)))
        tab.on('request', lambda r: requests.append(urlsplit(r.url).path) if r.method == 'GET' else None)
        title = tab.get_by_role('textbox', name='Page title')
        tab.goto('/p/post')
        expect(title).to_have_value(TITLE)
        expect(tab.locator('#editor')).to_contain_text(TEXT)
        assert not tab.evaluate('window.unexpected')
        assert '/api/pages/post' not in requests and requests.count('/api/pages') == 1, requests
        assert not tab.locator('#folio-revision').count()
        tab.goto('/p/long')
        expect(title).to_have_value('Long')
        assert requests.count('/api/pages/long') == 1
        # Between the document and index, a different tab can save a revision.
        def publish(route):
            save(origin, 'post', 1, page('New copy'))
            route.continue_()

        tab.route('/api/pages', publish, times=1)
        tab.goto('/p/post')
        expect(title).to_have_value('New copy')
        assert requests.count('/api/pages/post') == 1
        # Even a matching revision cannot cross a workspace boundary.
        def stale(route):
            response = route.fetch()
            assert MARKER in response.body()
            route.fulfill(response=response, body=response.body().replace(b'data-space="', b'data-space="other-'))

        tab.route('/p/post', stale, times=1)
        tab.reload()
        expect(title).to_have_value('New copy')
        assert requests.count('/api/pages/post') == 2
        # A truncated or stale embedded value must never erase stored work.
        def truncated(route):
            response = route.fetch()
            body = response.body().replace(b'</template>', b'!</template>')
            route.fulfill(response=response, body=body)

        tab.route('/p/post', truncated, times=1)
        tab.reload()
        expect(title).to_have_value('New copy')
        assert requests.count('/api/pages/post') == 3
        assert not errors and read(origin, 'post')['revision'] == 2, errors


def private(browser, app, root):
    space = Workspace(app, root)
    with space.running(), browser.new_context() as context:
        tab = context.new_page()
        reqs = []
        tab.on('request', lambda r: reqs.append(urlsplit(r.url).path))
        initial = tab.goto(space.origin + '/p/notes')
        assert MARKER not in initial.body() and b'Weekly notes' not in initial.body()
        tab.get_by_label('Account', exact=True).fill('editor')
        tab.get_by_label('Access key', exact=True).fill(space.members['editor']['key'])
        tab.get_by_role('button', name='Sign in', exact=True).click()
        expect(tab.get_by_role('textbox', name='Page title')).to_have_value('Weekly notes')
        assert '/api/pages/notes' not in reqs and reqs.count('/api/pages') == 1, reqs


def check(app, engines=BROWSERS, shots=None):
    with sync_playwright() as pw:
        for engine in engines:
            with getattr(pw, engine).launch() as browser, instance(app) as origin:
                wire(app, origin)
                check_reader(browser, origin, shots)
                check_editor(browser, origin)
                with TemporaryDirectory(prefix='private-first-') as tmp:
                    private(browser, app, Path(tmp))
                print(engine, 'first document, revision reuse, race recovery and membership passed.')


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run without -O')
    with TemporaryDirectory(prefix='first-folio-') as tmp:
        check(generate(Path(tmp).resolve()))
