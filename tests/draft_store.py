"""Exercise a generated SQLite starter through its public draft and revision APIs."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from http.client import HTTPConnection
import json
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright
from server import ROOT, serve


def read(origin, path, data=None):
    with closing(HTTPConnection('127.0.0.1', urlsplit(origin).port, timeout=30)) as conn:
        if data is None:
            conn.request('GET', path)
        else:
            conn.request('POST', path, json.dumps(data).encode(),
                         {'Content-Type': 'application/json', 'Origin': origin})
        res = conn.getresponse()
        return res.status, res.read()


def tab(browser, origin):
    page = browser.new_page()
    page.goto(origin + '/')
    page.evaluate("""async () => {
      const {createDraft, createDraftJournal} = await import('/drafts.js')
      const snapshot = await (await fetch('/note')).json()
      window.journal = createDraftJournal({namespace: 'notes'})
      window.draft = createDraft({url:'/note', snapshot, delay:60000, onChange(view) {
        if (!view.dirty) journal.forget('today')
        else journal.remember('today', view.baseRevision, view.state)
      }})
      window.events = new EventSource('/events')
      events.addEventListener('changed', async () => {
        draft.receive(await (await fetch('/note')).json())
      })
      await new Promise(resolve => events.onopen = resolve)
    }""")
    return page


def clients(browser, origin):
    first = tab(browser, origin)
    second = tab(browser, origin)
    base = first.evaluate('draft.view.revision')
    first.evaluate("draft.edit({title:'Winter', body:'Budget'})")
    second.evaluate("draft.edit({title:'Summer', body:'Delivery'})")
    assert first.evaluate('draft.flush()')
    second.wait_for_function("draft.view.status === 'conflict'")
    view = second.evaluate('draft.view')
    assert view['state']['title'] == 'Summer' and view['confirmed']['title'] == 'Winter'
    assert view['revision'] == base + 1 and view['baseRevision'] == base
    assert second.evaluate('journal.entries()[0].revision') == base
    assert second.evaluate('draft.flush()') is False
    assert second.evaluate('draft.keepMine()')
    first.wait_for_function("draft.view.status === 'saved' && draft.view.state.title === 'Summer'")
    assert first.evaluate('draft.view.revision') == base + 2
    first.evaluate("draft.edit({title:'未送信', body:'Temporary'})")
    second.evaluate("draft.edit({title:'Peer', body:'Newer'})")
    assert second.evaluate('draft.flush()')
    first.wait_for_function("draft.view.status === 'conflict'")
    assert first.evaluate('draft.acceptServer()')
    assert first.evaluate('journal.entries()') == []
    second.evaluate("draft.edit({title:'Local copy',body:'not sent'})")
    second.reload()
    old = second.evaluate("""async () => {
      const {createDraftJournal} = await import('/drafts.js')
      return createDraftJournal({namespace:'notes'}).entries()
    }""")
    assert len(old) == 1 and old[0]['state']['title'] == 'Local copy'
    assert old[0]['revision'] == base + 3
    assert json.loads(read(origin, '/note')[1])['state']['title'] == 'Peer'
    first.close()
    second.close()


def check(root):
    app = root / 'book'
    db = root / 'data.sqlite'
    cli = ROOT / 'bin/plasma'
    subprocess.run([cli, 'new', app.name, '--sqlite'], cwd=root, check=True)
    shutil.copyfile(ROOT / 'tests/draft_store.blood.in', app / 'app/main.blood')
    subprocess.run(['blood', 'pkg', 'fetch', '--offline'], cwd=app, check=True)
    subprocess.run([cli, 'build'], cwd=app, check=True, timeout=600)
    binary = app / 'bin/app'
    with serve(app, binary, database=db, name='Notes', clean_path=True, check_exit=True) as origin:
        status, module = read(origin, '/drafts.js')
        assert status == 200
        path = root / 'drafts.mjs'
        path.write_bytes(module)
        subprocess.run(['node', ROOT / 'framework/parity/blood-draft-journal.mjs', path], check=True)
        a = {'revision': 0, 'state': {'title': 'A', 'body': '☀' * 2750}}
        b = {'revision': 0, 'state': {'title': 'B', 'body': '冬' * 2750}}
        assert read(origin, '/note', {**a, 'revision': -1})[0] == 400
        assert read(origin, '/note', {**a, 'revision': 2})[0] == 404
        with ThreadPoolExecutor(2) as pool:
            responses = list(pool.map(lambda body: read(origin, '/note', body), [a, b]))
        assert sorted(code for code, _ in responses) == [200, 409]
        saved, other = [json.loads(raw) for _, raw in responses]
        assert saved == other and saved['revision'] == 1 and saved['state'] in [a['state'], b['state']]
        with sync_playwright() as pw:
            for name in ['chromium', 'firefox', 'webkit']:
                with getattr(pw, name).launch() as browser:
                    clients(browser, origin)
                    print(name, browser.version, 'save, conflict, explicit choices and recovery passed')
        status, reply = read(origin, '/history')
        assert status == 200
        assert [row['revision'] for row in json.loads(reply)] == list(range(10, 0, -1))
        copy = read(origin, '/note')
    with serve(app, binary, database=db, name='Notes', clean_path=True, check_exit=True) as origin:
        assert read(origin, '/note') == copy
        assert read(origin, '/history') == (200, reply)
        print('Both concurrent writers were accounted for. The note and ten revisions survived a restart.')


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run with assertions enabled')
    with TemporaryDirectory(prefix='plasma-editor-') as folder:
        check(Path(folder))
