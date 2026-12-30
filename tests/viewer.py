"""Verify Folio's server-rendered documents in a generated workspace."""

import os
import sys
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from urllib.parse import quote, urlsplit

from playwright.sync_api import expect, sync_playwright

from server import ROOT, request, serve
from workspace import BROWSERS, generate, instance
from workspace_access import Workspace
from workspace_extras import upload
from workspace_pages import PNG
from workspace_store import block, page, save

TITLE = 'Rain & "<script>not executable</script>"'
AUTHOR = 'Sam <img onerror=edit> & Jo'
HIDDEN = 'Confidential notes inside the bin'


def fixture(origin):
    archive = page('Discarded branch')
    save(origin, 'archive', 0, archive)
    save(origin, 'hidden-child', 0, page(HIDDEN, parent='archive'))
    save(origin, 'archive', 1, dict(archive, trashed=True))
    image = upload(origin, PNG)['id']
    schema = [
        dict(id='done', type='checkbox', label='Ready?', options=[]),
        dict(id='url', type='url', label='Link <sample>', options=[]),
        dict(id='note', type='text', label='Details', options=[]),
    ]
    save(origin, 'collection', 0, page('Examples', kind='database', fields=schema))
    values = [dict(id='done', value='true'), dict(id='url', value='javascript:alert(1)'),
              dict(id='note', value='<img src=x onerror=edit()>')]
    runs = block('runs', text='This is formatted', href='/p/library')
    runs['runs'][0].update(italic=True, underline=True, highlight=True, strike=True, code=True)
    content = [
        block('one', 'h1', 'One'),
        block('two', 'h2', 'Two'),
        block('three', 'h3', 'Three'),
        runs,
        block('quote', 'quote', '<script>quoted</script>'),
        block('code', 'code', 'const example = "<script>"'),
        block('external', text='Reference', href='https://example.org/?x="hello"&y=1'),
        block('missing', text='No longer linked', href='/p/hidden-child'),
        block('dead', 'page', target='hidden-child'),
        block('table', 'database', target='collection'),
        block('media', 'image', 'Harbour & coast', target=image),
        block('unknown', 'image', target='unregistered'),
        block('divider', 'divider'),
        block('first', 'number', 'First'),
        block('second', 'number', 'Second'),
        block('todo', 'todo', 'To do'),
        dict(block('fold', 'toggle', 'Read more'), checked=True),
        dict(block('nested', 'bullet', 'Hidden at first'), depth=1),
    ]
    save(origin, 'story', 0, page(TITLE, parent='collection', values=values, blocks=content),
         headers={'X-Folio-Name': quote(AUTHOR)})
    save(origin, 'child', 0, page('Nested page', parent='story'))
    return image


def document(origin, path, status=200):
    with closing(HTTPConnection('127.0.0.1', urlsplit(origin).port, timeout=12)) as client:
        client.request('GET', path)
        response = client.getresponse()
        raw = response.read()
        assert response.status == status and response.getheader('Content-Type').startswith('text/html')
        assert 'no-store' in response.getheader('Cache-Control')
        policy = response.getheader('Content-Security-Policy')
        assert "script-src 'none'" in policy and "style-src 'self'" in policy and 'unsafe-inline' not in policy
        assert b'<script' not in raw and b'data-plasma-dev' not in raw
        assert HIDDEN.encode() not in raw and b'Discarded branch' not in raw
        assert raw.endswith(b'<!-- rmx:flush document -->')
        client.request('HEAD', path)
        head = client.getresponse()
        assert head.status == status and head.read() == b''
        assert int(head.getheader('Content-Length')) == len(raw)
        return raw


def public_reader(browser, origin, image):
    with browser.new_context(java_script_enabled=False, viewport={'width': 1360, 'height': 860}) as context:
        tab = context.new_page()
        scripts = []
        tab.on('request', lambda r: scripts.append(r.url) if r.resource_type == 'script' else None)
        tab.goto(origin + '/read')
        expect(tab.get_by_role('heading', level=1)).to_have_text('Studio home')
        expect(tab.get_by_role('table', name='Projects')).to_be_visible()
        expect(tab.get_by_role('heading', name='This week', level=2)).to_be_visible()
        # macOS WebKit uses Option-Tab to include ordinary links.
        apple = sys.platform == 'darwin' and browser.browser_type.name == 'webkit'
        tab.keyboard.press('Alt+Tab' if apple else 'Tab')
        expect(tab.get_by_role('link', name='Skip to page')).to_be_focused()
        tab.keyboard.press('Enter')
        expect(tab.locator('main')).to_be_focused()
        tab.get_by_role('rowheader').get_by_role('link', name='Harbour identity').click()
        assert tab.url == origin + '/read/harbour'
        expect(tab.locator('dd')).to_have_text(['In progress', 'Maya Chen', '2027-01-08'])
        tab.get_by_role('navigation', name='Breadcrumb').get_by_role('link', name='Projects').click()
        assert tab.url == origin + '/read/projects'
        # A click can return at navigation commit. Resizing a still-loading
        # script-free document has stalled Firefox's viewport acknowledgement.
        tab.wait_for_load_state('load')
        expect(tab.get_by_role('heading', level=1)).to_have_text('Projects')
        tab.set_viewport_size({'width': 320, 'height': 800})
        assert tab.evaluate('innerWidth') == 320
        for path in ('/read', '/read/projects', '/read/story'):
            tab.goto(origin + path)
            expect(tab.get_by_role('table')).to_be_visible()
            assert tab.evaluate('document.documentElement.scrollWidth <= innerWidth'), path
            assert tab.locator('.sheet').evaluate('el => el.scrollWidth <= el.clientWidth + 1'), path
            assert tab.locator('script, [onerror], [onload], [contenteditable], textarea, [style]').count() == 0
        article = tab.locator('article')
        expect(article.get_by_role('heading', level=1)).to_have_text(TITLE)
        expect(article.locator('.byline')).to_have_text('Last edited by ' + AUTHOR)
        expect(article.locator('h2.h1, h3.h2, h4.h3')).to_have_text(['One', 'Two', 'Three'])
        expect(article.locator('strong em u s code mark')).to_have_text('This is formatted')
        expect(article.locator('blockquote')).to_have_text('<script>quoted</script>')
        expect(article.locator('pre')).to_have_text('const example = "<script>"')
        expect(article.get_by_role('link', name='Reference')).to_have_attribute(
            'href', 'https://example.org/?x="hello"&y=1')
        assert tab.locator('[href*="hidden-child"], [href^="javascript:"]').count() == 0
        expect(article.locator('dl dd')).to_have_text(['Yes', 'javascript:alert(1)', '<img src=x onerror=edit()>'])
        expect(article.locator('ol.number li')).to_have_count(2)
        expect(article.locator('figure img')).to_have_attribute('src', '/api/media/' + image)
        expect(article.locator('figure img')).to_have_attribute('alt', 'Harbour & coast')
        assert article.locator('figure img').evaluate('node => node.naturalWidth') == 1
        assert article.locator('img[src*="unregistered"]').count() == 0
        expect(article.get_by_text('Hidden at first')).to_be_hidden()
        article.locator('summary').click()
        expect(article.get_by_text('Hidden at first')).to_be_visible()
        tab.get_by_role('navigation', name='Subpages').get_by_role('link', name='Nested page').click()
        expect(tab.locator('h1')).to_have_text('Nested page')
        assert tab.url == origin + '/read/child' and scripts == []


def private_reader(browser, app, root):
    space = Workspace(app, root)
    name = 'Alex <script> & Co'
    space.members['viewer']['name'] = name
    space.publish()
    with space.running(), browser.new_context(java_script_enabled=False, viewport={'width': 390, 'height': 844}) as context:
        tab = context.new_page()
        tab.goto(space.origin + '/p/harbour')
        expect(tab.get_by_role('heading', name='Harbour identity')).to_have_count(0)
        tab.get_by_label('Account', exact=True).fill('viewer')
        tab.get_by_label('Access key', exact=True).fill(space.members['viewer']['key'])
        tab.get_by_role('button', name='Sign in', exact=True).click()
        expect(tab.locator('h1')).to_have_text('Harbour identity')
        assert tab.url == space.origin + '/p/harbour'
        for path in ('/', '/p/home', '/read', '/read/home'):
            response = tab.goto(space.origin + path)
            assert "script-src 'none'" in response.headers['content-security-policy']
            assert 'no-store' in response.headers['cache-control']
            expect(tab.locator('h1')).to_have_text('Studio home')
            expect(tab.locator('.member')).to_contain_text(name)
            expect(tab.locator('form[action="/logout"] input[name="_csrf"]')).to_have_count(1)
            assert tab.locator('script, [contenteditable], textarea, .edit').count() == 0
            target = '/read/harbour' if path.startswith('/read') else '/p/harbour'
            expect(tab.get_by_role('rowheader').get_by_role('link', name='Harbour identity')).to_have_attribute(
                'href', target)
            assert tab.evaluate('document.documentElement.scrollWidth <= innerWidth')
        tab.get_by_role('button', name='Sign out', exact=True).click()
        expect(tab.get_by_label('Access key', exact=True)).to_be_visible()
        tab.goto(space.origin + '/read/home')
        expect(tab.get_by_role('heading', name='Studio home')).to_have_count(0)


def check(app, engines=BROWSERS):
    with patch.dict(os.environ):
        for name in list(os.environ):
            if name.startswith('FOLIO_'):
                del os.environ[name]
        with TemporaryDirectory(prefix='folio-reader-dev-') as tmp:
            with patch.dict(os.environ, FOLIO_DB=str(Path(tmp) / 'dev.sqlite')):
                with serve(app, ROOT / 'bin/plasma', name='Folio', dev=True) as dev:
                    assert b'"build"' in request(dev, '/__plasma/state')
                    document(dev, '/read/home')
        with instance(app, empty=True) as blank:
            assert b'No pages yet' in document(blank, '/read')
            document(blank, '/read/home', 404)
        with instance(app) as origin, sync_playwright() as pw:
            image = fixture(origin)
            document(origin, '/read')
            document(origin, '/read/story')
            missing = document(origin, '/read/missing', 404)
            for path in ('/read/archive', '/read/hidden-child', '/read/%3Cunknown%3E'):
                assert document(origin, path, 404) == missing
            for engine in engines:
                with getattr(pw, engine).launch() as browser, TemporaryDirectory(prefix='folio-viewer-') as tmp:
                    public_reader(browser, origin, image)
                    private_reader(browser, app, Path(tmp))
                    print(engine, 'Folio reading, tables, media, escaped content, private access and logout passed')


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    with TemporaryDirectory(prefix='plasma-reader-') as temp:
        check(generate(Path(temp)))
