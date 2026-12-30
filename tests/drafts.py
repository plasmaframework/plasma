"""Replay autosave races and real browser edits against a fresh CLI project."""
import json
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from server import ROOT, request, serve, unfollowed_redirect


def open_editor(page, origin):
    assert page.goto(origin).status == 200
    page.evaluate("""async () => {
        const {createDraft} = await import('/drafts.js')
        const field = document.querySelector('textarea')
        const snapshot = await (await fetch('/note')).json()
        const owner = new AbortController()
        field.value = snapshot.state
        const draft = createDraft({
          url: '/note', snapshot, headers: {'X-Editor':'test'}, signal: owner.signal, delay: 60000,
          onChange(view) {
            if (field.value !== view.state) field.value = view.state
            field.dataset.status = view.status
          }
        })
        const refresh = async () => draft.receive(await (await fetch('/note')).json())
        field.oninput = () => draft.edit(field.value)
        Object.assign(window, {draft, owner, refresh})
    }""")
    return page.locator('textarea')


def save(page, action, status, ok=True):
    with page.expect_response(lambda r: r.request.method == 'POST') as reply:
        assert page.evaluate(action) is ok
    assert reply.value.status == status, (reply.value.status, reply.value.text()[:100])


def replay(browser, origin):
    errors, redirects = [], []
    with browser.new_page() as left, browser.new_page() as right:
        for tab in (left, right):
            tab.on('pageerror', lambda error: errors.append(error))
            tab.on('requestfinished', lambda req: redirects.append(req.url) if urlsplit(req.url).path == '/elsewhere' else None)
        a, b = open_editor(left, origin), open_editor(right, origin)
        a.fill('Notes • 旅\nTwo lines')
        save(left, 'draft.flush()', 200)
        b.fill('Another editor')
        save(right, 'draft.flush()', 409, False)
        expect(b).to_have_value('Another editor')
        assert right.evaluate('draft.view.confirmed') == a.input_value()
        assert not right.evaluate('draft.retry()')
        save(right, 'draft.keepMine()', 200)
        a.fill('Still typing')
        assert left.evaluate('refresh()')
        expect(a).to_have_value('Still typing')
        expect(a).to_have_attribute('data-status', 'conflict')
        assert left.evaluate('draft.acceptServer()')
        expect(a).to_have_value('Another editor')
        a.fill(' ')
        save(left, 'draft.flush()', 422, False)
        assert left.evaluate('draft.view.error') == 'Write a note.'
        expect(a).to_have_value(' ')
        a.fill('redirect')
        # A manual redirect is opaque to browser code.
        # Check the exact HTTP result separately, then the editor's refusal.
        redirected = left.request.post(
            origin + '/note', data={'revision': 2, 'state': 'redirect'}, max_redirects=0,
            headers={'X-Editor': 'test', 'Accept': 'application/json', 'Content-Type': 'application/json'}
        )
        assert redirected.status == 307 and redirected.headers['location'] == '/elsewhere'
        with left.expect_request(lambda r: r.method == 'POST') as sent:
            assert not left.evaluate('draft.flush()')
        assert sent.value.post_data_json == {'revision': 2, 'state': 'redirect'}
        assert left.evaluate('draft.view.dirty')
        assert left.evaluate('draft.view.error') == 'Could not confirm the save.'
        assert not redirects

        # Send the write through to the application. Drop only its response.
        committed = []

        def interrupt(route):
            response = route.fetch()
            assert response.status == 200, response.status
            committed.append(response.json())
            route.abort()

        left.route('**/note', interrupt)
        a.fill('Committed')
        assert not left.evaluate('draft.flush()')
        left.unroute('**/note', interrupt)
        expect(a).to_have_attribute('data-status', 'error')
        assert committed == [{'revision': 3, 'state': 'Committed'}]
        save(left, 'draft.retry()', 409)
        expect(a).to_have_attribute('data-status', 'saved')
        assert left.evaluate('draft.view.revision') == 3
        assert right.evaluate('refresh()')
        expect(b).to_have_value('Committed')

        # The default router cap is only 8 KiB. This fixture opts into 1 MiB.
        long_note = '🌊' * 24000
        left.evaluate('text => draft.edit(text)', long_note)
        save(left, 'draft.flush()', 200)
        b.fill('Do not send')
        right.evaluate('owner.abort()')
        assert not right.evaluate('draft.flush()')
        assert json.loads(request(origin, '/note')) == {'revision': 4, 'state': long_note}

        # Keep typing before the HTTP response is lost. Retrying the later
        # edit first discovers the missing commit, then uses its revision.
        left.route('**/note', interrupt)
        assert not left.evaluate("""() => {
            draft.edit('First')
            const result = draft.flush()
            draft.edit('Second')
            return result
        }""")
        left.unroute('**/note', interrupt)
        expect(a).to_have_value('Second')
        assert committed[-1] == {'revision': 5, 'state': 'First'}
        replies = []
        left.on('response', lambda r: replies.append(r.status) if r.request.method == 'POST' else None)
        assert left.evaluate('draft.retry()')
        assert replies == [409, 200], replies
        expect(a).to_have_attribute('data-status', 'saved')
        assert json.loads(request(origin, '/note')) == {'revision': 6, 'state': 'Second'}
        assert not errors, errors


def check(project):
    binary = project / 'bin/app'
    with serve(project, binary, name='Drafts', clean_path=True, check_exit=True) as origin:
        module = project / 'consumer.mjs'
        module.write_bytes(request(origin, '/drafts.js'))
        subprocess.run(['node', ROOT / 'framework/parity/blood-drafts.mjs', module], check=True, timeout=60)
    with sync_playwright() as pw:
        for engine in ('chromium', 'firefox', 'webkit'):
            with serve(project, binary, name='Drafts', clean_path=True, check_exit=True) as origin:
                with unfollowed_redirect(project, origin, '/elsewhere'), getattr(pw, engine).launch() as browser:
                    replay(browser, origin)
                    print(engine, browser.version, 'conditional edits, conflicts, retry and disposal passed', flush=True)


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    with TemporaryDirectory(prefix='plasma-drafts-') as directory:
        root = Path(directory).resolve()
        cli, project = ROOT / 'bin/plasma', root / 'notes'
        subprocess.run([cli, 'new', project], cwd=root, check=True)
        shutil.copyfile(ROOT / 'tests/drafts.blood.in', project / 'app/main.blood')
        subprocess.run(['blood', 'pkg', 'fetch'], cwd=project, check=True, timeout=180)
        subprocess.run([cli, 'build'], cwd=project, check=True, timeout=600)
        check(project)
