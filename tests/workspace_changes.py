"""Check bounded Folio index replay, concurrent writes and real browser transfers."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from http.client import HTTPConnection
import argparse
import gzip
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier
from unittest.mock import patch
from urllib.parse import quote, urlsplit

from playwright.sync_api import expect, sync_playwright

from server import HOST, serve
from workspace import BROWSERS, folio_project, instance
from workspace_extras import fetch as discussion, upload
from workspace_import import batch, item, submit
from workspace_pages import PNG
from workspace_store import block, page, read, save


def index(origin, cursor=None, gate=None):
    path = '/api/pages' if cursor is None else '/api/changes?after=' + quote(cursor, safe='')
    with closing(HTTPConnection(HOST, urlsplit(origin).port, timeout=12)) as client:
        if gate:
            client.connect()
            gate.wait(timeout=6)
        client.request('GET', path)
        with client.getresponse() as response:
            raw = response.read()
            assert response.status == 200, (response.status, raw[:100])
            assert response.getheader('Cache-Control') == 'no-store'
            assert response.getheader('Content-Type') == 'application/json'
            token = response.getheader('X-Folio-Cursor')
            assert token and len(token) <= 128
            return json.loads(raw), token


def replay(origin):
    original, start = index(origin)
    space = original['space']
    assert original == dict(space=space, pages=[])
    empty = dict(space=space, pages=[], total=0)
    assert index(origin, start) == (empty, start)
    save(origin, 'one', 0, page('First'), headers={'X-Folio-Space': space})
    guarded_reads(origin, space)
    save(origin, 'two', 0, page('Other'))
    save(origin, 'one', 1, page('Renamed'))
    delta, cursor = index(origin, start)
    assert cursor != start
    assert delta == {**read(origin), 'total': 2}
    assert [p['revision'] for p in delta['pages']] == [2, 1]
    save(origin, 'one', 1, page('Stale'), 409)
    other = {'X-Folio-Space': 'different'}
    save(origin, 'one', 2, page('Wrong workspace'), 412, headers=other)
    submit(origin, batch(item('wrong')), (412,), headers=other)
    assert read(origin) == original | {'pages': delta['pages']}
    assert index(origin, cursor) == (empty, cursor)
    save(origin, 'two', 1, page('Other', trashed=True))
    changed, cursor = index(origin, cursor)
    assert changed == {**empty, 'pages': [read(origin)['pages'][1]]}
    assert changed['pages'][0]['trashed']
    submit(origin, batch(item('three'), item('four', parent='three')))
    imported, cursor = index(origin, cursor)
    assert imported['total'] == 4 and [p['id'] for p in imported['pages']] == ['three']
    snapshot = read(origin)
    for bad in ('', 'not-a-cursor', 'x' * 129, 'another/space', '0-0'):
        assert index(origin, bad) == (snapshot, cursor)
    # The import is a single notice. Exactly 64 later notices can be
    # replayed from this cursor, even if they all refer to the same page.
    for revision in range(2, 66):
        save(origin, 'one', revision, page(f'Name {revision}'))
    latest, tip = index(origin, cursor)
    assert [(p['id'], p['revision']) for p in latest['pages']] == [('one', 66)]
    assert latest['total'] == 0
    save(origin, 'one', 66, page('Full history'))
    snapshot, reset = index(origin, cursor)
    assert snapshot == read(origin)
    assert tip != reset
    assert index(origin, reset) == (empty, reset)
    # A response racing a commit may include its metadata immediately or
    # in the following response. It must never skip a change.
    known = {p['id']: p for p in snapshot['pages']}
    cursor = reset
    with ThreadPoolExecutor(max_workers=3) as pool:
        for offset in range(6):
            gate = Barrier(3)
            reading = pool.submit(index, origin, cursor, gate)
            left = pool.submit(save, origin, 'one', 67 + offset, page(f'Left {offset}'), gate=gate)
            right = pool.submit(save, origin, 'two', 2 + offset, page(f'Right {offset}'), gate=gate)
            changes, cursor = reading.result()
            left.result()
            right.result()
            follow, cursor = index(origin, cursor)
            for response in [changes, follow]:
                assert response['space'] == space and response['total'] == 0
                for row in response['pages']:
                    known[row['id']] = row
            assert known == {p['id']: p for p in read(origin)['pages']}
    return cursor, read(origin)


def guarded_reads(origin, space):
    correct = {'X-Folio-Space': space}
    duplicate = {**correct, 'x-folio-space': space}
    stale = {'X-Folio-Space': 'different'}
    save(origin, 'one', 1, page('Duplicate header'), 400, headers=duplicate)
    media = '/api/media/' + upload(origin, PNG, **correct)['id']
    for path in ('/api/pages/one', '/api/pages/one/history', '/api/pages/one/history/1',
                 '/api/pages/one/backlinks', '/api/pages/one/comments', '/api/search?q=First',
                 '/api/pages', '/api/changes?after=invalid', media):
        # Older clients and ordinary browser image requests omit the header.
        assert discussion(origin, path) == discussion(origin, path, **correct)
        discussion(origin, path, (400,), **duplicate)
        _, rejected = discussion(origin, path, (412,), **stale)
        assert set(rejected) == {'error'} and 'workspace' in rejected['error']
    discussion(origin, '/api/events', (400,), **duplicate)
    discussion(origin, '/api/events', (412,), **stale)
    with closing(HTTPConnection(HOST, urlsplit(origin).port, timeout=10)) as client:
        client.request('HEAD', media, headers=stale)
        with client.getresponse() as response:
            assert response.status == 412 and not response.read()


@contextmanager
def run(app, db, port=0):
    with patch.dict(os.environ, FOLIO_DB=str(db), FOLIO_EMPTY='1'):
        with serve(app, app / 'bin/app', name='Folio', clean_path=True, check_exit=True, port=port) as origin:
            yield origin


def check(app):
    with TemporaryDirectory(prefix='folio-cursors-') as tmp:
        source = Path(tmp) / 'original.sqlite'
        with run(app, source) as origin:
            cursor, snapshot = replay(origin)
        with run(app, source) as origin:
            data, current = index(origin, cursor)
            assert current != cursor and data == snapshot
        with run(app, Path(tmp) / 'other.sqlite') as origin:
            data, replaced = index(origin, current)
            assert replaced != current and data['space'] != snapshot['space']
            assert data == read(origin)
    print('Index replay passed bound reads, coalescing, conflicts, imports, retention, races and restarts.', flush=True)


def record(i):
    name = f'page{i:04}'
    body = 'Weekly planning. ' + ('Market research summary. ' * 9) + name
    return dict(id=name, state=page(f'Research note {i:04}', rank=float(i), blocks=[block(text=body)]))


def is_change(response):
    return urlsplit(response.url).path == '/api/changes'


def representations(origin, path):
    """Measure raw response bodies without Playwright's automatic decoding."""
    with closing(HTTPConnection(HOST, urlsplit(origin).port, timeout=12)) as client:
        def fetch(method, accepts, status=200):
            client.request(method, path, headers={'Accept-Encoding': accepts})
            with client.getresponse() as response:
                raw = response.read()
                assert response.status == status, (path, method, accepts, response.status)
                assert response.getheader('Content-Type') == 'application/json'
                assert response.getheader('Cache-Control') == 'no-store'
                assert response.getheader('X-Content-Type-Options') == 'nosniff'
                assert response.getheader('Vary') == 'Accept-Encoding'
                assert response.getheader('ETag') is None
                if method == 'HEAD':
                    assert not raw
                else:
                    assert int(response.getheader('Content-Length')) == len(raw)
                return raw, response.headers

        plain, identity = fetch('GET', 'identity')
        assert 'Content-Encoding' not in identity and 'Accept-Ranges' not in identity
        assert fetch('GET', 'gzip;q=0, *;q=1')[0] == plain
        coded, encoded = fetch('GET', 'br, gzip')
        assert encoded['Content-Encoding'] == 'gzip' and encoded['Accept-Ranges'] == 'none'
        assert encoded['X-Folio-Cursor'] == identity['X-Folio-Cursor'] and encoded['X-Folio-Cursor']
        assert gzip.decompress(coded) == plain
        assert len(coded) < len(plain)
        for accepts, expected in [('identity', identity), ('gzip', encoded)]:
            _, head = fetch('HEAD', accepts)
            for name in ['Content-Encoding', 'Content-Length', 'X-Folio-Cursor', 'Accept-Ranges']:
                assert head.get(name) == expected.get(name), (name, head, expected)
        refused, fields = fetch('GET', 'identity;q=0, gzip;q=0', 406)
        assert 'Content-Encoding' not in fields and set(json.loads(refused)) == {'error'}
        print(path, f'{len(plain)} identity bytes, {len(coded)} gzip bytes.', flush=True)
        return plain


def transfer(browser, origin, count):
    for start in range(0, count, 180):
        submit(origin, batch(*(record(i) for i in range(start, min(start + 180, count)))))
    errors, api = [], []
    with browser.new_context(base_url=origin, viewport={'width': 390, 'height': 844}) as context:
        tab = context.new_page()
        tab.set_default_timeout(15000)
        tab.on('pageerror', lambda error: errors.append(str(error)))
        tab.on('response', lambda r: api.append(r) if '/api/' in r.url else None)
        with tab.expect_response(is_change) as ready:
            tab.goto('/p/page0000', wait_until='domcontentloaded')
        title = tab.get_by_role('textbox', name='Page title')
        expect(title).to_have_value('Research note 0000')
        assert ready.value.json()['pages'] == []
        startup = [r for r in api if urlsplit(r.url).path == '/api/pages']
        assert len(startup) == 1 and len(startup[0].json()['pages']) == count
        if len(startup[0].body()) >= 1024:
            assert startup[0].headers.get('content-encoding') == 'gzip'
            assert representations(origin, '/api/pages') == startup[0].body()
        prior = tab.locator('.nav-row[data-id="page0000"] a').element_handle()
        title.focus()
        title.evaluate('(input) => input.setSelectionRange(3, 10)')
        api.clear()
        other = record(count - 1)
        changed = f'Renamed page {count-1:04}'
        with tab.expect_response(is_change) as change:
            save(origin, other['id'], 1, dict(other['state'], title=changed))
        patch = change.value.json()
        assert patch['space'] == startup[0].json()['space']
        assert [(p['id'], p['revision'], p['title']) for p in patch['pages']] == [(other['id'], 2, changed)]
        label = tab.locator(f'.nav-row[data-id="{other["id"]}"] a')
        expect(label).to_have_text(changed)
        expect(label).to_have_attribute('title', changed)
        expect(title).to_be_focused()
        assert title.evaluate('input => [input.selectionStart, input.selectionEnd]') == [3, 10]
        expect(title).to_have_value('Research note 0000')
        assert not errors, errors
        paths = [urlsplit(r.url).path for r in api]
        assert paths.count('/api/changes') == 1, paths
        assert '/api/pages' not in paths and '/api/pages/page0000' not in paths, paths
        size, before, after = len(startup[0].body()), len(ready.value.body()), len(change.value.body())
        assert after < 1024 and before < 256
        assert 'content-encoding' not in ready.value.headers and 'content-encoding' not in change.value.headers
        if size >= 1024:
            # An expired cursor returns the current complete index after the edit.
            current, _ = index(origin)
            assert next(p for p in current['pages'] if p['id'] == other['id'])['title'] == changed
            assert json.loads(representations(origin, '/api/changes?after=expired')) == current
        assert prior.evaluate("node => node.isConnected")
        print(browser.browser_type.name, f'{count} pages, decoded index bytes {size} initial, {before} catch-up,',
              f'{after} remote rename.', flush=True)


def leaving_page(browser, origin):
    """Exercise real navigation starts while the previous page still owns the editor."""
    submit(origin, batch(item('leaving')))
    with browser.new_context(base_url=origin) as context:
        tab = context.new_page()
        tab.set_default_timeout(10000)
        errors, visits, writes = [], [], []
        tab.on('pageerror', lambda error: errors.append(str(error)))
        tab.on('console', lambda msg: errors.append(msg.text) if msg.type == 'error' else None)
        tab.route(origin + '/destination', lambda route: visits.append(route))
        checks = []
        tab.on('request', lambda request: checks.append(request.url) if is_change(request) else None)
        with tab.expect_response(is_change):
            tab.goto('/p/leaving')
        title = tab.get_by_role('textbox', name='Page title')
        expect(title).to_have_value('leaving')

        def start_visit(long=False):
            before = len(checks)
            with tab.expect_request(origin + '/destination'):
                tab.evaluate("""() => {
                    document.dispatchEvent(new Event('visibilitychange'))
                    location.assign('/destination')
                }""")
            # Leave the new document outstanding beyond the normal 110 ms
            # refresh delay. A refused WebKit fetch never hits the network.
            # WebKit suspends rendering while timers keep firing. Hold the
            # final response until the unattended retry has also fired.
            tab.wait_for_timeout(5500 if long else 400)
            assert len(visits) == 1 and len(checks) == before
            assert not errors, errors
            return visits.pop()

        held = start_visit()
        save(origin, 'leaving', 1, page('While departing'))
        with tab.expect_response(is_change) as caught:
            held.fulfill(status=204)
        assert caught.value.status == 200
        expect(title).to_have_value('While departing')

        # Dismiss a real beforeunload prompt with a save in flight.
        endpoint = origin + '/api/pages/leaving'

        def hold_write(route):
            if route.request.method == 'POST':
                writes.append(route)
            else:
                route.continue_()

        tab.route(endpoint, hold_write)
        title.click()
        with tab.expect_request(lambda r: r.url == endpoint and r.method == 'POST'):
            title.fill('Stay and save')
        expect(tab.locator('#save-state')).to_have_attribute('data-status', 'saving')
        with tab.expect_event('dialog') as prompt:
            tab.evaluate("() => { setTimeout(() => location.assign('/destination'), 0) }")
        assert prompt.value.type == 'beforeunload'
        with tab.expect_response(is_change):
            prompt.value.dismiss()
            tab.keyboard.press('End')
            writes[0].continue_()
        expect(tab.locator('#save-state')).to_have_attribute('data-status', 'saved')
        assert not visits and len(writes) == 1
        stored = read(origin, 'leaving')
        assert stored['revision'] == 3 and stored['state']['title'] == 'Stay and save'
        tab.unroute(endpoint, hold_write)
        save(origin, 'leaving', 3, page('Still connected'))
        expect(title).to_have_value('Still connected')

        final = start_visit(long=browser.browser_type.name == 'webkit')
        final.fulfill(status=200, content_type='text/html', body='<main>Destination</main>')
        expect(tab.locator('main')).to_have_text('Destination')
        assert not errors, errors
    print(browser.browser_type.name, 'preserved background sync and a pending save across interrupted departures')


def suspended_reads(browser, origin):
    # Hold real responses for the page and the cursor. A restored page
    # must start new reads after the browser cancels these three.
    submit(origin, batch(item('suspended')))
    paths = ['/api/pages/suspended/backlinks', '/api/pages/suspended/comments', '/api/changes']
    with browser.new_context(base_url=origin) as context:
        tab = context.new_page()
        tab.set_default_timeout(10000)
        errors = []
        tab.on('pageerror', lambda error: errors.append(str(error)))
        tab.add_init_script("""{
            const send = window.fetch
            window.reads = []
            let targets, gate
            window.hold = paths => {
                targets = new Set(paths)
                gate = new Promise(done => { window.releaseReads = done })
            }
            window.fetch = async function(url, options) {
                const path = new URL(url, location.href).pathname
                const read = {path, url, signal: options?.signal}
                window.reads.push(read)
                const pause = targets.delete(path) && gate
                const response = await send.apply(this, arguments)
                if (pause) {
                    if (!response.ok) throw Error('Expected a successful read of ' + path)
                    read.held = true
                    await pause
                }
                return response
            }
            hold(""" + json.dumps(paths) + """)
        }""")

        def suspend(current, revision, edit):
            tab.wait_for_function("""paths => paths.every(path =>
                reads.findLast(row => row.path===path)?.held)""", arg=paths)
            expect(title).to_have_value(current)
            trace = tab.evaluate("""paths => {
                const signals=paths.map(path => reads.findLast(row => row.path===path).signal)
                const before=signals.map(signal => signal.aborted)
                dispatchEvent(new PageTransitionEvent('pagehide', {persisted:true}))
                return [before, signals.map(signal => signal.reason?.name)]
            }""", paths)
            assert trace == [[False] * len(paths), ['AbortError'] * len(paths)], trace
            previous = tab.evaluate("reads.findLast(row => row.path==='/api/changes').url")
            save(origin, 'suspended', revision, page(edit))
            with tab.expect_response(is_change) as restored:
                tab.evaluate("dispatchEvent(new PageTransitionEvent('pageshow', {persisted:true}))")
            assert restored.value.status == 200 and restored.value.url == origin + previous
            # A restored tab must be able to resume even if code that
            # read the old response has not finished yet.
            expect(title).to_have_value(edit)
            tab.evaluate('releaseReads()')
            tab.wait_for_function("""paths => paths.every(path => reads.some(
                row => row.path===path && !row.signal.aborted))""", arg=paths)

        tab.goto('/p/suspended')
        title = tab.get_by_role('textbox', name='Page title')
        suspend('suspended', 1, 'Edited while away')

        # If the index arrived but the newer page did not, the next
        # refresh must still use the previous cursor.
        paths = ['/api/pages/suspended']
        tab.evaluate('paths => hold(paths)', paths)
        save(origin, 'suspended', 2, page('Earlier detail'))
        suspend('Edited while away', 3, 'Latest detail')
        expect(tab.locator('#save-state')).to_have_text('Saved')
    assert not errors, errors
    print(browser.browser_type.name, 'cancelled four suspended reads and resumed twice from the last cursor')


def interruptions(browser, origin):
    # Commit between sending the index and establishing EventSource. The
    # first onopen must catch this without downloading the index again.
    submit(origin, batch(item('a'), item('b'), item('c')))
    with browser.new_context(base_url=origin, reduced_motion='reduce') as context:
        tab = context.new_page()
        errors, snapshots = [], []
        tab.set_default_timeout(9500)
        tab.on('pageerror', lambda e: errors.append(str(e)))
        tab.on('response', lambda r: snapshots.append(r) if urlsplit(r.url).path == '/api/pages' else None)
        title = tab.get_by_role('textbox', name='Page title')

        def link(key):
            return tab.locator(f'.nav-row[data-id="{key}"] a')

        def commit_during_open(route):
            initial = route.fetch()
            save(origin, 'b', 1, page('Written during startup'))
            route.fulfill(response=initial)

        tab.route('/api/pages', commit_during_open, times=1)
        tab.goto('/p/a')
        expect(title).to_have_value('a')
        expect(link('b')).to_have_text('Written during startup')
        assert len(snapshots) == 1

        # Lose an entire response and then just the current document.
        # Both reads must recover without another event or a full index.
        attempts = []

        def interrupt(route):
            attempts.append(route.request.url)
            if len(attempts) == 1:
                route.fulfill(status=503, json={'error': 'Try again'})
            else:
                route.continue_()

        tab.route('**/api/changes?*', interrupt)
        save(origin, 'b', 2, page('Recovered change'))
        expect(link('b')).to_have_text('Recovered change')
        assert len(attempts) >= 2 and attempts[0] == attempts[1], attempts
        tab.unroute('**/api/changes?*', interrupt)
        tab.route('/api/pages/a', lambda route: route.abort(), times=1)
        save(origin, 'a', 1, page('Recovered detail'))
        expect(title).to_have_value('Recovered detail')
        expect(tab.locator('#save-state')).to_have_text('Saved')

        # Leave a navigation in flight while the active page moves to the
        # bin and its destination is edited. A late snapshot must neither
        # steal the navigation nor permanently replace the newer version.
        held = []

        def pause(route):
            held.append((route, route.fetch()))

        tab.route('/api/pages/c', pause, times=1)
        with tab.expect_request('/api/pages/c'):
            link('c').click()
        save(origin, 'a', 2, page('Removed', trashed=True))
        save(origin, 'c', 1, page('Latest destination'))
        expect(link('a')).to_have_count(0)
        expect(link('c')).to_have_text('Latest destination')
        route, reply = held.pop()
        route.fulfill(response=reply)
        expect(title).to_have_value('Latest destination')
        expect(tab).to_have_url('/p/c')

        # Leave a refresh in flight, then choose another page.
        tab.route('/api/pages/c', pause, times=1)
        with tab.expect_request('/api/pages/c'):
            save(origin, 'c', 2, page('Late update'))
        link('b').click()
        expect(title).to_have_value('Recovered change')
        route, reply = held.pop()
        route.fulfill(response=reply)
        expect(link('c')).to_have_text('Late update')
        expect(title).to_have_value('Recovered change')
        assert len(snapshots) == 1

        # Exercise the back-forward cache hooks. A newly opened stream
        # starts at the tip, with no live notification for this change.
        tab.evaluate("window.dispatchEvent(new Event('pagehide'))")
        save(origin, 'b', 3, page('During disconnect'))
        message = dict(body='Update from Sam', author='Sam', quote='', block='b', parent='')
        discussion(origin, '/api/pages/b/comments', body=dict(revision=0, state=message))
        tab.evaluate("window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))")
        expect(title).to_have_value('During disconnect')
        expect(tab.locator('.discussion-count')).to_have_text('1')
        assert len(snapshots) == 1
        submit(origin, batch(item('d'), item('e')))
        expect(link('d')).to_have_text('d')
        expect(link('e')).to_have_text('e')
        assert len(snapshots) == 2

        # Replacing a server with a different database must never merge
        # two workspaces or let the old editor silently keep writing.
        def replace_workspace(route):
            response = route.fetch()
            data = response.json()
            route.fulfill(response=response, json={**data, 'space': 'another-workspace'})

        # A write arriving before the next cursor read carries the old
        # identity. Simulate the server rejecting it, then send a new index.
        def reject(route):
            route.fulfill(status=412, json={'error': 'Workspace changed'})

        tab.route('/api/pages/b', reject, times=1)
        with tab.expect_request('/api/pages/b') as pending:
            title.fill('Local unsent title')
        assert pending.value.headers.get('x-folio-space') == snapshots[0].json()['space']
        expect(tab.locator('#save-state')).to_have_text('Unsaved')
        tab.route('**/api/changes?*', replace_workspace, times=1)
        save(origin, 'b', 4, page('Different workspace'))
        warning = tab.get_by_role('dialog', name='Workspace changed')
        expect(warning).to_be_visible()
        tab.keyboard.press('Escape')
        expect(warning).to_be_visible()
        assert tab.locator('.page-title').input_value() == 'Local unsent title'
        assert tab.evaluate("Object.values(localStorage).some(v => v.includes('Local unsent title'))")
        assert not errors, errors
    print(browser.browser_type.name, 'passed startup, two retries, late loads, reconnect, comments, imports and reset.',
          flush=True)


def interrupted_navigation(browser, app):
    # Suspend a document read while replacing the database at the same
    # origin. No change poll or event can tell the tab about the switch.
    with TemporaryDirectory(prefix='folio-switch-') as tmp, browser.new_context() as context:
        tab = context.new_page()
        tab.set_default_timeout(10000)
        held, errors, polls = [], [], []
        tab.on('pageerror', lambda error: errors.append(str(error)))
        tab.on('request', lambda req: polls.append(req) if is_change(req) else None)
        title = tab.get_by_role('textbox', name='Page title')
        with run(app, Path(tmp) / 'first.sqlite') as origin:
            save(origin, 'home', 0, page('First workspace'))
            save(origin, 'notes', 0, page('First notes'))
            first = read(origin)['space']
            with tab.expect_response(is_change):
                tab.goto(origin + '/p/home')
            expect(title).to_have_value('First workspace')
            tab.evaluate("window.dispatchEvent(new Event('pagehide'))")
            tab.route('**/api/pages/notes', lambda route: held.append(route), times=1)
            with tab.expect_request(origin + '/api/pages/notes'):
                tab.locator('.nav-row[data-id="notes"] a').click()
            assert len(held) == 1

        with run(app, Path(tmp) / 'second.sqlite', urlsplit(origin).port) as replacement:
            assert replacement == origin
            save(origin, 'home', 0, page('Second workspace'))
            save(origin, 'notes', 0, page('Second notes'))
            assert read(origin)['space'] != first and read(origin, 'notes')['revision'] == 1
            with tab.expect_response(origin + '/api/pages/notes') as blocked:
                held.pop().continue_()
            assert blocked.value.status == 412, blocked.value.status
            assert blocked.value.request.headers.get('x-folio-space') == first
            warning = tab.get_by_role('dialog', name='Workspace changed')
            expect(warning).to_be_visible()
            expect(title).to_have_value('First workspace')
            assert tab.url == origin + '/p/home' and len(polls) == 1
            assert 'Second notes' not in tab.content()
            warning.get_by_role('button', name='Reload workspace').click()
            expect(title).to_have_value('Second workspace')
            assert not errors, errors
    print(browser.browser_type.name, 'rejected a navigation across a same-origin workspace restart.', flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--app', type=Path, help='Use an existing disposable built Folio project')
    parser.add_argument('--engine', action='append', choices=BROWSERS)
    parser.add_argument('--pages', type=int, default=750)
    args = parser.parse_args()
    if not 2 <= args.pages <= 750:
        parser.error('Choose 2 to 750 pages')
    with folio_project(args.app) as app:
        check(app)
        with sync_playwright() as pw:
            for engine in args.engine or BROWSERS:
                with getattr(pw, engine).launch() as browser:
                    with instance(app, empty=True) as origin:
                        transfer(browser, origin, args.pages)
                    with instance(app, empty=True) as origin:
                        interruptions(browser, origin)
                    with instance(app, empty=True) as origin:
                        suspended_reads(browser, origin)
                    with instance(app, empty=True) as origin:
                        leaving_page(browser, origin)
                    interrupted_navigation(browser, app)


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    main()
