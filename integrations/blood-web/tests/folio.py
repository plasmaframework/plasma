"""Run against a generated, compiled Folio starter. Only temporary databases are used."""
import argparse
import csv
from io import StringIO
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from unittest.mock import patch
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / 'tests'))
from workspace import BROWSERS, instance
from workspace_access import Workspace, sign_in
from workspace_controls import linked_loading, peer_edit, status_button
from workspace_tables import button, download, edit_value, HARBOUR, table, title


def editor(browser, url):
    with browser.new_page(viewport={'width': 390, 'height': 844}) as tab:
        errors, fetched = [], []
        tab.on('pageerror', lambda error: errors.append(str(error)))
        tab.on('request', lambda request: fetched.append(request.url.removeprefix(url)))
        response = tab.goto(url + '/p/projects')
        policy = response.headers['content-security-policy']
        assert "'wasm-unsafe-eval'" in policy and "'unsafe-eval'" not in policy
        title(tab, 'Projects')
        expect(status_button(tab, 'In progress')).to_be_visible()
        assert not set(fetched).intersection(['/components.wasm', '/blood-dom.js', '/status.js', '/status.css'])
        button(tab, 'Status').click()
        island = tab.locator('folio-status')
        expect(island.locator('tbody tr')).to_have_count(4)
        assert fetched.count('/components.wasm') == fetched.count('/blood-dom.js') == 1
        button(island, 'In progress').press('Enter')
        expect(island.locator('tbody tr')).to_have_count(1)
        button(tab, 'Database options').click()
        data = download(tab, 'Export view as CSV', 'Projects.csv')
        records = list(csv.reader(StringIO(data.decode('utf-8-sig'))))
        assert len(records) == 2 and records[1][0:2] == [HARBOUR, 'In progress']
        link = island.locator('a[href="/p/harbour"]')
        link.focus()
        peer_edit(url, 'harbour', title='R&D <Studio> “East”')
        expect(link).to_have_text('R&D <Studio> “East”', timeout=12000)
        expect(link).to_be_focused()
        expect(island.locator('tbody tr')).to_have_count(1)
        link.press('Enter')
        expect(tab).to_have_url(url + '/p/harbour')
        title(tab, 'R&D <Studio> “East”')
        edit_value(tab, 'Owner', 'R&D <Studio> “East”', 'Maya Chen', 'Zoë Lee')
        tab.reload()
        expect(button(tab, 'Owner for R&D <Studio> “East”, Zoë Lee')).to_be_visible()
        tab.goto(url + '/p/projects')
        expect(island.locator('tbody tr')).to_have_count(4)
        button(tab, 'Board').click()
        expect(island).to_have_count(0)
        button(tab, 'Table').click()
        expect(button(table(tab), 'Owner for R&D <Studio> “East”, Zoë Lee')).to_be_visible()
        assert not errors, errors


def failed_and_stale(browser, url):
    for resource in ['status.js', 'status.css', 'blood-dom.js']:
        with browser.new_page() as tab:
            tab.route('**/' + resource, lambda route: route.abort())
            tab.goto(url + '/p/projects')
            button(tab, 'Status').click()
            expect(tab.get_by_text('Status unavailable.', exact=False)).to_be_visible()
            expect(table(tab).get_by_role('link')).to_have_count(4)
            button(tab, 'Board').click()
            expect(tab.locator('.board')).to_be_visible()
    with browser.new_page() as tab:
        tab.route('**/components.wasm', lambda route: route.abort(), times=1)
        tab.goto(url + '/p/projects')
        button(tab, 'Status').click()
        expect(tab.get_by_text('Status unavailable.', exact=False)).to_be_visible()
        expect(table(tab).get_by_role('link')).to_have_count(4)
        button(tab, 'Table').click()
        button(tab, 'Status').click()
        expect(button(tab, 'All')).to_be_visible()
    with browser.new_page() as tab:
        replies = []
        tab.route('**/components.wasm', lambda route: replies.append(route), times=1)
        tab.goto(url + '/p/home')
        with tab.expect_request('**/components.wasm'):
            button(tab, 'Status').click()
        button(tab, 'Table').click()
        expect(tab.locator('folio-status')).to_have_count(0)
        replies[0].continue_()
        button(tab, 'Status').click()
        button(tab, 'Done').click()
        expect(tab.locator('folio-status tbody tr')).to_have_count(1)
        expect(tab.locator('folio-status a')).to_have_text('Field guide')
        tab.locator('folio-status a').click()
        title(tab, 'Field guide')


def private(browser, app):
    with TemporaryDirectory() as tmp:
        space = Workspace(app, Path(tmp))
        with space.running(), browser.new_page() as editor, browser.new_page() as peer:
            editor.goto(space.origin + '/p/projects')
            expect(editor.locator('folio-status')).to_have_count(0)
            assert HARBOUR not in editor.content()
            sign_in(editor, 'editor', space.members['editor']['key'])
            button(editor, 'Status').click()
            button(editor, 'In review').click()
            expect(editor.locator('folio-status tbody tr')).to_have_count(1)
            peer.goto(space.origin + '/p/projects')
            sign_in(peer, 'admin', space.members['admin']['key'])
            status_button(peer, 'In progress').click()
            peer.get_by_role('option', name='In review', exact=True).click()
            expect(status_button(peer, 'In review')).to_be_visible()
            editor.bring_to_front()
            expect(editor.locator('folio-status tbody tr')).to_have_count(2, timeout=12000)
            expect(editor.locator('folio-status tbody')).to_contain_text(HARBOUR)
            assert editor.evaluate('!localStorage.length && !sessionStorage.length')
            space.members['editor']['role'] = 'viewer'
            space.publish()
            expect(editor.get_by_label('Access key', exact=True)).to_be_visible(timeout=12000)
            expect(editor.locator('folio-status')).to_have_count(0)
            sign_in(editor, 'editor', space.members['editor']['key'])
            expect(table(editor).get_by_role('columnheader', name='Status')).to_be_visible()
            expect(table(editor)).to_contain_text(HARBOUR)
            expect(table(editor).get_by_role('button')).to_have_count(0)
            expect(editor.locator('script')).to_have_count(0)


def run(app, names):
    with patch.dict(os.environ, FOLIO_PRELOAD='1'), instance(app) as url:
        with urlopen(url + '/components.wasm') as response:
            assert response.headers.get_content_type() == 'application/wasm'
            assert response.read() == (app / 'public/components.wasm').read_bytes()
        with urlopen(url + '/read/projects') as response:
            assert "script-src 'none'" in response.headers['Content-Security-Policy']
            assert b'<script' not in response.read()
    with sync_playwright() as engines:
        for name in names:
            with getattr(engines, name).launch() as browser:
                with instance(app) as url, browser.new_page(reduced_motion='reduce') as tab:
                    linked_loading(tab, url)
                with instance(app) as url:
                    editor(browser, url)
                    failed_and_stale(browser, url)
                private(browser, app)
                print(name, 'Folio status, edits, fallback, live updates and roles passed', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('app', type=Path)
    parser.add_argument('--browser', action='append', choices=BROWSERS)
    args = parser.parse_args()
    run(args.app.resolve(), args.browser or BROWSERS)
