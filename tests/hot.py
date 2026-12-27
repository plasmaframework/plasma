"""Compare registered module updates against Remix in a generated stream app.

Run python3 -B tests/hot.py after bundling the CLI and installing the locked
development dependencies. All editor saves and network requests are local.
"""

import json
import os
import subprocess
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from server import ROOT, serve


def prepare(project):
    public = project / 'public'
    (public / 'parts').mkdir()
    board = (public / 'board.js').read_text()
    board = ("import { prefix } from './parts/label.js?lang=en#heading'\n"
             "import './stable.js'\n" + board.replace("'Trip note for '", 'prefix'))
    board = board.replace('{ root, signal }', '{ root, signal, state }')
    board = board.replace('  function measure() {', '''  window.mounts = (window.mounts ?? 0) + 1
  root.dataset.generation = state.generation = (state.generation ?? 0) + 1
  signal.addEventListener('abort', () => window.disposals++)
  function measure() {
    window.measurements = (window.measurements ?? 0) + 1''')
    files = {
        'board.js': board,
        'parts/label.js': "export { prefix } from '../leaf.js?unit=label#text'\n",
        'leaf.js': "export const prefix = 'first '\n",
        'stable.js': "window.siblingLoads = (window.siblingLoads ?? 0) + 1\n",
        # Edits below board.js stop there, even though a plain entry imports it.
        'plain.js': "import './board.js'\ndocument.body.dataset.plain = 'old'\n",
        'peer.js': """import { heading } from './shared.js'
export function Peer({ root, signal }) {
  window.peers = (window.peers ?? 0) + 1
  signal.addEventListener('abort', () => window.peerDisposals++)
  return () => { root.querySelector('output').textContent = heading }
}
""",
        'shared.js': "export const heading = 'local '\n",
        'cycle.js': "import './leaf.js?unit=label#text'\n",
        'lazy.js': "export const prefix = 'lazy '\n",
    }
    main = project / 'app/main.blood'
    text = main.read_text()
    marker = '    router.asset("/board.js"'
    assert text.count(marker) == 1
    assets = ''.join(
        f'    router.asset("/{name}", "public/{name}", "text/javascript; charset=utf-8", policy)\n'
        for name in files if name != 'board.js'
    )
    text = text.replace(marker, assets + marker)
    marker = '        page.trusted(plasma.component("TripNote"'
    assert text.count(marker) == 1
    text = text.replace(marker, '''        page.trusted(plasma.component("Peer", "extra", trip.to, "<output></output>"))
        page.trusted("<script type=module src='/plain.js?screen=main#portal'></script>")
''' + marker)
    main.write_text(text.replace(r'data-plasma-module=\"/board.js\"',
                                 r'data-plasma-module=\"/board.js /peer.js\"'))
    return files


def save(path, source, replace=False):
    """Same-length, restored-mtime writes and same-directory atomic replacement."""
    before = path.stat()
    destination = path.with_suffix('.saving') if replace else path
    destination.write_text(source)
    os.utime(destination, ns=(before.st_atime_ns, before.st_mtime_ns))
    if replace:
        destination.replace(path)
    assert path.stat().st_mtime_ns == before.st_mtime_ns


def state(origin, tag=None, expect_status=200):
    with closing(HTTPConnection('127.0.0.1', urlsplit(origin).port, timeout=12)) as client:
        headers = {'If-None-Match': tag} if tag else {}
        client.request('GET', '/__plasma/state', headers=headers)
        reply = client.getresponse()
        raw = reply.read()
        assert reply.status == expect_status and reply.getheader('Cache-Control') == 'no-store'
        received = reply.getheader('ETag')
        if expect_status == 304:
            assert raw == b'' and received == tag
            return
        assert b'public/' not in raw and b'export const' not in raw
        return received, {item['path']: item for item in json.loads(raw)['files']}


def validators(origin, public, files, reference):
    tag, snapshot = state(origin)
    root, helper, child = reference['graph']
    assert snapshot[root]['imports'] == [helper, '/stable.js']
    assert snapshot[helper]['imports'] == [child]
    assert snapshot[child]['imports'] == []
    assert snapshot['/plain.js']['imports'] == [root]
    assert tag and tag.startswith('W/"'), tag
    for _ in range(15):
        state(origin, tag, 304)
    path = public / 'leaf.js'
    original = files['leaf.js']
    changed = original.replace('first', 'other')
    assert len(changed) == len(original)
    save(path, changed)
    edited, updated = state(origin, tag)
    assert edited != tag and updated[child]['digest'] != snapshot[child]['digest']
    save(path, changed, replace=True)
    renamed, unchanged = state(origin, edited)
    assert renamed != edited and unchanged == updated
    path.unlink()
    missing, deleted = state(origin, renamed)
    assert missing is None and deleted[child]['digest'] == ''
    path.write_text(original)
    restored, initial = state(origin, renamed)
    assert restored != renamed and initial == snapshot
    state(origin, restored, 304)
    print('Idle polls returned 304, same-length writes, rename, deletion and repair passed')


def browser_check(origin, public, files, browser, reference):
    for name, source in files.items():
        (public / name).write_text(source)
    initial, _ = state(origin)
    page = browser.new_page()
    page.set_default_timeout(12000)
    documents, modules, faults, validators = [], [], [], []

    def requests(req):
        url = urlsplit(req.url)
        if req.resource_type == 'document':
            documents.append(req.url)
        if url.path == '/__plasma/state':
            validators.append(req.headers.get('if-none-match'))
        if url.path.endswith('.js') and 'plasma=' in url.query:
            modules.append(url.path)

    page.on('request', requests)
    page.on('pageerror', lambda error: faults.append(str(error)))
    page.goto(origin)
    note = page.locator('#draft')
    label = page.locator('label[for=draft]')
    peer = page.locator('[data-plasma-component="Peer"] output')
    body = page.locator('body')
    expect(label).to_have_text('first Manly')
    expect(peer).to_have_text('local')
    expect(body).to_have_attribute('data-plain', 'old')
    note.fill('before helper edit')
    note.evaluate('''el => {
      el.focus()
      el.setSelectionRange(2, 8, 'backward')
      window.trip = el
      window.fare = plasmaFrames.get('fare')
      window.disposals = window.peerDisposals = 0
      window.hotErrors = []
      addEventListener('plasma:error', event => {
        hotErrors.push(String(event.detail))
        document.body.dataset.failures = hotErrors.length
      })
    }''')
    generation, peers, failures = 1, 1, 0

    def check(case, expected, *, failed=False, both=False):
        nonlocal generation, peers, failures
        if failed:
            failures += 1
            expect(body).to_have_attribute('data-failures', str(failures))
        else:
            generation += 1
            expect(page.locator('[data-plasma-component="TripNote"]')).to_have_attribute(
                'data-generation', str(generation))
        if both:
            peers += 1
            expect(peer).to_have_text(expected)
        expect(label).to_have_text(expected + ' new Manly')
        live = note.evaluate('''el => {
          const before = measurements
          el.dispatchEvent(new Event('input', { bubbles: true }))
          return [
            el === window.trip, document.activeElement === el,
            el.selectionStart, el.selectionEnd, el.selectionDirection,
            el.value, !!window.fare && window.fare === plasmaFrames.get('fare'),
            window.mounts, window.disposals, window.peers, window.peerDisposals,
            window.siblingLoads, window.hotErrors.length, measurements - before
          ]
        }''')
        assert len(documents) == 1 and not faults, (case, documents, faults)
        assert live == [True, True, 2, 8, 'backward', 'before helper edit', True,
                        generation, generation - 1, peers, peers - 1, 1, failures, 1], (case, live)
        accepted = [path for path in modules if path in ('/board.js', '/peer.js')]
        target = reference.get(case, '/board.js')
        assert sorted(accepted) == ([target, '/peer.js'] if both else [target]), (case, modules)
        assert '/stable.js' not in modules and '/plain.js' not in modules, (case, modules)
        assert len(modules) == len(set(modules)), (case, modules)
        modules.clear()

    board, label_module, leaf = (public / file for file in ('board.js', 'parts/label.js', 'leaf.js'))
    direct = files['board.js'].replace('prefix + destination', "prefix + 'new ' + destination")
    save(board, direct)
    check('direct', 'first')
    assert validators[0] == initial, validators
    save(leaf, files['leaf.js'].replace('first', 'other'))
    check('leaf', 'other')
    save(label_module, """import { prefix as value } from '../leaf.js?unit=label#text'
export const prefix = value.toUpperCase()
""", replace=True)
    check('reexport', 'OTHER')
    save(leaf, 'export const prefix = ;')
    check('broken', 'OTHER', failed=True)
    cycle = "import './cycle.js'\nexport const prefix = 'fixed '\n"
    save(leaf, cycle)
    check('repaired', 'FIXED')
    leaf.unlink()
    check('missing', 'FIXED', failed=True)
    leaf.write_text(cycle)
    check('restored', 'FIXED')

    # While the entry is syntactically incomplete its old listeners still
    # own the last working graph. Keep those edges until setup succeeds.
    save(board, 'export const = ;')
    check('broken owner', 'FIXED', failed=True)
    save(leaf, cycle.replace('fixed', 'retry'))
    check('child of a broken owner', 'FIXED', failed=True)
    save(board, direct)
    check('retained graph', 'RETRY')

    save(board, direct.replace('function TripNote', 'function Missing'))
    check('incompatible export', 'RETRY', failed=True)
    save(board, direct.replace('  window.mounts =', '''  input.blur()
  input.setSelectionRange(0, 0)
  throw Error('broken setup')
  window.mounts ='''))
    check('setup exception', 'RETRY', failed=True)
    save(board, direct)
    check('setup recovery', 'RETRY')

    save(label_module, "export const { prefix } = await import('../lazy.js')\n")
    check('literal import', 'lazy')
    save(public / 'lazy.js', "export const prefix = 'later '\n")
    check('lazy dependency', 'later')
    save(label_module, "export { heading as prefix } from '../shared.js'\n")
    check('new edge', 'local')
    save(public / 'shared.js', "export const heading = 'remote '\n")
    check('two owners', 'remote', both=True)
    save(label_module, "import { heading } from '../shared.js'\nexport const prefix = heading\n")
    save(public / 'shared.js', "export const heading = 'paired '\n")
    check('paired saves', 'paired', both=True)

    # A plain script asks for a document reload. Keep it pending until the
    # accepting module works again, even when the saves arrive in separate polls.
    save(board, 'export const = ;')
    check('before reload', 'paired', failed=True)

    save(public / 'plain.js', """import { prefix as caption } from './parts/label.js?lang=en#heading'
document.body.dataset.plain = 'new'
document.body.dataset.caption = caption.trim()
""")
    tag, snapshot = state(origin)
    assert snapshot['/plain.js']['imports'] == ['/parts/label.js']
    assert snapshot['/parts/label.js']['imports'] == ['/shared.js']
    # WebKit can report 200 to its inspector even when native fetch got 304.
    # Observe the actual validator on the next poll and read the Fetch status.
    with page.expect_request(lambda req: req.url == origin + '/__plasma/state' and
                             req.headers.get('if-none-match') == tag):
        pass
    unchanged = page.evaluate("""async tag => {
      const reply = await fetch('/__plasma/state', {
        headers: { 'If-None-Match': tag }, cache: 'no-store'
      })
      return [reply.status, await reply.text()]
    }""", tag)
    assert unchanged == [304, ''] and len(documents) == 1 and reference['plain'] == 'reload'
    with page.expect_event('framenavigated', predicate=lambda frame: frame == page.main_frame):
        save(board, direct)
    expect(body).to_have_attribute('data-plain', 'new')
    expect(body).to_have_attribute('data-caption', 'paired')
    expect(label).to_have_text('paired new Manly')
    assert len(documents) == 2 and not faults, (documents, faults)

    # Board and Peer can both accept the edit. The ordinary script reaches
    # the same helper through a re-export, so it needs a fresh document.
    assert reference['mixed'] == 'reload'
    with page.expect_event('framenavigated', predicate=lambda frame: frame == page.main_frame):
        save(public / 'shared.js', "export const heading = 'mixed '\n")
    expect(body).to_have_attribute('data-caption', 'mixed')
    expect(label).to_have_text('mixed new Manly')
    expect(peer).to_have_text('mixed')
    assert len(documents) == 3 and not faults, (documents, faults)
    print(f'{generation} mounts, {failures} recoverable errors, two owners, one deferred and one mixed reload')
    page.close()


def main():
    cli = ROOT / 'bin/plasma'
    reference = json.loads(subprocess.check_output(
        ['node', ROOT / 'framework/parity/blood-hot.mjs'], timeout=30))
    print('Remix', reference, flush=True)
    with TemporaryDirectory(prefix='plasma-hot-') as temp:
        subprocess.run([cli, 'new', 'harbour', '--stream'], cwd=temp, check=True)
        project = Path(temp) / 'harbour'
        files = prepare(project)
        public = project / 'public'
        for name, source in files.items():
            (public / name).write_text(source)
        with serve(project, cli, dev=True, name='Harbour') as origin, sync_playwright() as pw:
            validators(origin, public, files, reference)
            for engine in (pw.chromium, pw.firefox, pw.webkit):
                with engine.launch() as browser:
                    print(engine.name, browser.version, flush=True)
                    browser_check(origin, public, files, browser, reference)


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    main()
