"""Compare registered module updates against Remix in a generated stream app.

Run python3 -B tests/hot_graph.py after bundling the CLI and installing the locked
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

from fixture_cache import temporary_project
from server import ROOT, serve
from hot_schedule import scheduling


def prepare(project):
    public = project / 'public'
    (public / 'parts').mkdir()
    board = (public / 'board.js').read_text()
    board = ("import { prefix } from './parts/label.js?lang=en#heading'\n"
             "import './stable.js'\n" + board.replace("'Trip note for '", 'prefix'))
    board = board.replace('{ root, signal }', '{ root, signal, state, frame }')
    board = board.replace('  function measure() {', '''  window.noteOwner = frame
  window.mounts = (window.mounts ?? 0) + 1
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
        'limits.js': '//' + 'x' * 30,
        'lazy.js': "export const prefix = 'lazy '\n",
    }
    main = project / 'app/main.blood'
    text = main.read_text()
    marker = '    router.asset("/board.js"'
    assert text.count(marker) == 1
    assets = ''.join(
        f'    router.asset("/{name}", "public/{name}", "text/javascript; charset=utf-8", policy)\n'
        for name in files if name not in ('board.js','limits.js')
    )
    assets += ('    router.asset("/limits.js", "public/limits.js", "text/javascript; charset=utf-8", '
               'plasma.FileOptions { max_bytes: 32 })\n')
    text = text.replace(marker, assets + marker)
    marker = '        page.trusted(plasma.component("TripNote"'
    assert text.count(marker) == 1
    text = text.replace(marker, '''        page.trusted(plasma.component("Peer", "extra", trip.to, "<output></output>"))
        page.trusted("<script type=module src='/plain.js?screen=main#portal'></script>")
        page.trusted("<div data-plasma-frame='passage' data-plasma-src='/'>")
        page.named("note", "/?from=$origin", plasma.component("TripNote"''')
    end = '            """))'
    assert text.count(end) == 1
    text = text.replace(end, end + '\n        page.trusted("</div>")')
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


def state(origin, tag=None, expect_status=200, *, field='If-None-Match'):
    with closing(HTTPConnection('127.0.0.1', urlsplit(origin).port, timeout=12)) as client:
        headers = {field: tag} if tag else {}
        client.request('GET', '/__plasma/state', headers=headers)
        reply = client.getresponse()
        raw = reply.read()
        assert reply.status == expect_status and reply.getheader('Cache-Control') == 'no-store', (field, tag, reply.status)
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
    # Exercise the real development route as well as the app helper.
    with closing(HTTPConnection('127.0.0.1', urlsplit(origin).port, timeout=12)) as http:
        for key, value, expected in [
            ('If-None-Match', tag[2:], 304),
            ('If-None-Match', '"old", ' + tag, 304),
            ('If-None-Match', '*', 304),
            ('If-Match', tag, 412),
            ('If-Match', '*', 200),
            ('If-None-Match', '"old"', 200),
        ]:
            http.request('GET', '/__plasma/state', headers={key: value})
            with http.getresponse() as reply:
                raw = reply.read()
                assert reply.status == expected and reply.getheader('ETag') == tag
                assert reply.getheader('Cache-Control') == 'no-store'
                if expected == 200:
                    assert {item['path']: item for item in json.loads(raw)['files']} == snapshot
                else:
                    assert raw == b''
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
    capped = public / 'limits.js'
    assert capped.stat().st_size == 32 and initial['/limits.js']['digest']
    capped.write_text(files['limits.js'] + 'x')
    for cached in (None, '*', restored):
        marker, incomplete = state(origin, cached)
        assert marker is None and incomplete['/limits.js']['digest'] == ''
    capped.write_text(files['limits.js'].replace('x', 'y'))
    recovered, current = state(origin, restored)
    assert recovered and recovered != restored and current['/limits.js']['digest']
    assert current['/limits.js']['digest'] != initial['/limits.js']['digest']
    state(origin, recovered, 304)
    if os.name == 'posix':
        updated_limit = current
        permissions = capped.stat().st_mode & 0o777
        try:
            capped.chmod(0)
            if not os.access(capped, os.R_OK):
                for field, cached in [('If-None-Match', None), ('If-None-Match', recovered),
                                      ('If-None-Match', '*'), ('If-Match', recovered)]:
                    marker, incomplete = state(origin, cached, field=field)
                    assert marker is None and incomplete['/limits.js']['digest'] == ''
                print('No stale conditional response for an unreadable regular module')
        finally:
            capped.chmod(permissions)
        after, current = state(origin)
        assert after and current == updated_limit
        state(origin, after, 304)
    capped.write_text(files['limits.js'])
    assert state(origin, recovered)[1] == initial
    print('Idle polls returned 304, same-length writes, rename, deletion, byte limits and repair passed')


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
        compiled = reference['generated'].get(case)
        target = compiled['target'] if compiled else reference.get(case, '/board.js')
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
    previous = 'later'
    for name, entry in reference['generated'].items():
        if entry['target'] == 'reload':
            continue
        save(label_module, entry['source'])
        check(f'load {name}', previous)
        save(public / 'lazy.js', f"export const prefix = '{name} '\n")
        check(name, name)
        previous = name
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


def generated_reload(origin, public, files, browser, reference):
    """A computed expression has no static owner. Both servers require a new document."""
    for name, entry in reference['generated'].items():
        if entry['target'] != 'reload':
            continue
        for file, source in files.items():
            (public / file).write_text(source)
        save(public / 'parts/label.js', entry['source'])
        assert state(origin)[1]['/parts/label.js']['imports'] == []
        page = browser.new_page()
        page.set_default_timeout(12000)
        documents, faults = [], []
        page.on('pageerror', lambda error: faults.append(str(error)))
        page.on('request', lambda req: documents.append(req.url) if req.resource_type == 'document' else None)
        page.goto(origin)
        label = page.locator('label[for=draft]')
        expect(label).to_have_text('lazy Manly')
        with page.expect_event('framenavigated', predicate=lambda frame: frame == page.main_frame):
            save(public / 'lazy.js', f"export const prefix = '{name} '\n")
        expect(label).to_have_text(name + ' Manly')
        assert len(documents) == 2 and not faults, (name, documents, faults)
        page.close()
    print('Generated literal dependencies updated in place and computed dependencies reloaded')


def pending_navigation(origin, public, files, browser, reference):
    """Delay real responses in either order. The nested frame is a Plasma fixture."""
    for name, source in files.items():
        (public / name).write_text(source)
    page = browser.new_page()
    page.set_default_timeout(12000)
    errors, documents, imports, held = [], [], [], {}
    page.on('pageerror', lambda err: errors.append(str(err)))

    def track(req):
        url = urlsplit(req.url)
        if req.resource_type == 'document':
            documents.append(req.url)
        if url.path == reference['leaf'] and 'plasma=' in url.query:
            imports.append(req.url)

    page.on('request', track)
    page.goto(origin)
    label = page.locator('label[for=draft]')
    field = page.locator('#draft')
    expect(label).to_have_text('first Manly')
    expect(page.locator('[data-plasma-component=Peer] output')).to_have_text('local')
    page.evaluate("""() => {
      const child = plasmaFrames.get('note')
      window.race = {
        child, parent:plasmaFrames.get('passage'), field:document.querySelector('#draft'),
        starts:[], finished:[], complete:0, faults:[],
      }
      window.disposals = window.peerDisposals = 0
      addEventListener('plasma:error', event => race.faults.push(String(event.detail)))
      child.addEventListener('reloadStart', event => {
        race.starts.push(event.method)
        event.finished.then(signal => {
          race.finished.push(signal.aborted)
          document.body.dataset.finished = race.finished.length
        }, err => race.faults.push(String(err)))
      })
      child.addEventListener('reloadComplete', () => race.complete++)
    }""")

    # Keep interception active while both responses are held. Removing the
    # last one-shot route can let the browser resume its other requests.
    def receive(route):
        req, url = route.request, urlsplit(route.request.url)
        if req.headers.get('x-plasma-target') == 'note':
            assert req.headers['x-plasma-frame'] == 'true'
            key = 'frame'
        elif url.path == reference['leaf'] and 'plasma=' in url.query:
            key = 'module'
        else:
            return route.continue_()
        assert key not in held, (key, url)
        reply = route.fetch()
        assert reply.status == 200, (reply.url, reply.status)
        held[key] = route, reply
        page.evaluate("key => { document.body.dataset[key] = 'held' }", key)

    page.route('**/*', receive)

    def ready(key):
        expect(page.locator('body')).to_have_attribute('data-' + key, 'held', timeout=12000)

    def resume(key):
        page.evaluate('key => { delete document.body.dataset[key] }', key)
        route, response = held.pop(key)
        route.fulfill(response=response)

    def submit(origin_name):
        page.evaluate("""from => {
          const form = document.querySelector('header form[data-plasma-nav]')
          form.dataset.plasmaTarget = 'note'
          form.elements.from.value = from
          form.requestSubmit(form.querySelector('button'))
        }""", origin_name)
        ready('frame')
        assert page.url == origin + '/?from=' + origin_name

    def edit(prefix):
        save(public / 'leaf.js', "export const prefix = '" + prefix + " '\n", replace=True)

    def type_note(value):
        field.fill(value)
        field.evaluate("el => el.setSelectionRange(1, 5, 'backward')")

    def check(title, value, mounts, starts, complete):
        expect(label).to_have_text(title)
        state = field.evaluate("""el => {
          const before = measurements
          el.dispatchEvent(new Event('input', { bubbles:true }))
          return [race.child === plasmaFrames.get('note'), race.parent === plasmaFrames.get('passage'),
                  race.child === window.noteOwner, el === race.field, el === document.activeElement,
                  el.selectionStart, el.selectionEnd, el.selectionDirection, el.value,
                  Number(el.closest('[data-plasma-component]').dataset.generation),
                  window.mounts, disposals, peers, peerDisposals, measurements - before,
                  race.starts, race.finished, race.complete, race.faults]
        }""")
        assert state == [True, True, True, True, True, 1, 5, 'backward', value,
                         mounts, mounts, mounts - 1, 1, 0, 1, ['get'] * starts,
                         [False] * complete, complete, []], (title, state)
        assert len(documents) == 1 and not errors, (documents, errors)

    # Resolve the helper import first. The new listener must then receive
    # props from the same keyed note in the server-rendered response.
    type_note('keep my draft')
    submit('manly')
    edit('next')
    ready('module')
    resume('module')
    check('next Manly', 'keep my draft', 2, 1, 0)
    resume('frame')
    expect(page.locator('body')).to_have_attribute('data-finished', '1')
    check('next Circular Quay', 'keep my draft', 2, 1, 1)

    # Now let navigation finish before the replacement module arrives.
    # Type after the save to check which props and selection it captured.
    submit('quay')
    edit('fresh')
    ready('module')
    resume('frame')
    expect(page.locator('body')).to_have_attribute('data-finished', '2')
    check('next Manly', 'keep my draft', 2, 2, 2)
    type_note('typed during import')
    resume('module')
    check('fresh Manly', 'typed during import', 3, 2, 2)

    # Removing a parent aborts the child visit. Neither late response can
    # recreate its input. A fresh visit must use the latest helper.
    submit('manly')
    edit('latest')
    ready('module')
    page.evaluate("""() => race.parent.replace('<p>Closed</p>')""")
    expect(page.locator('body')).to_have_attribute('data-finished', '3')
    resume('frame')
    expect(field).to_have_count(0)
    with page.expect_request(origin + '/__plasma/state'):
        resume('module')
    expect(page.locator('[data-plasma-frame=passage]')).to_have_text('Closed')
    assert page.evaluate("""async () => {
      const before = measurements
      race.field.dispatchEvent(new Event('input'))
      return [race.field.isConnected, measurements - before, mounts, disposals,
              !plasmaFrames.get('note'), (await race.child.reload()).aborted, race.finished, race.complete]
    }""") == [False, 0, 3, 3, True, True, [False, False, True], 2]
    page.evaluate("""() => race.parent.reload({ src:'/?from=manly' }).then(() => null)""")
    expect(label).to_have_text('latest Circular Quay')
    expect(field).to_have_value('')
    live = field.evaluate("""el => {
      const before = measurements
      el.dispatchEvent(new Event('input'))
      return [el !== race.field, noteOwner !== race.child, noteOwner === plasmaFrames.get('note'),
              measurements - before, mounts, disposals, peers, peerDisposals, race.faults]
    }""")
    assert live == [True, True, True, 1, 4, 3, 1, 0, []], live
    assert len(imports) == len(set(imports)) == 3 and not held, (imports, held)
    assert len(documents) == 1 and not errors, (documents, errors)
    print('Nested navigation and import in both orders, draft, cancellation, disposal and fresh mount passed')
    page.close()


def suspension(origin, public, files, shell):
    """Use trusted hidden, freeze and resume events in a private Chromium shell."""
    if not shell.is_absolute() or not shell.is_file():
        raise ValueError('Set PLASMA_CHROMIUM_SHELL to the absolute path of the Chromium headless shell')
    for name, body in files.items():
        (public / name).write_text(body)
    script = ROOT / 'framework/parity/blood-hot-suspension.mjs'
    with TemporaryDirectory(prefix='plasma-suspension-') as profile:
        with subprocess.Popen(['node', script, shell, profile, origin], stdin=subprocess.PIPE,
                              stdout=subprocess.PIPE, text=True) as browser:
            # The driver closes its private browser and times out if no freeze arrives.
            assert browser.stdout.readline() == 'frozen\n'
            leaf = public / 'leaf.js'
            before = leaf.stat()
            assert 'first' in files['leaf.js']
            save(leaf, files['leaf.js'].replace('first', 'other'))
            after = leaf.stat()
            assert (before.st_mtime_ns, before.st_size) == (after.st_mtime_ns, after.st_size)
            output, _ = browser.communicate('saved\n', timeout=40)
            print(output, end='')
            assert browser.returncode == 0, browser.returncode


def main():
    cli = ROOT / 'bin/plasma'
    reference = json.loads(subprocess.check_output(
        ['node', ROOT / 'framework/parity/blood-hot-graph.mjs'], timeout=30))
    assert set(reference) == {'graph', 'direct', 'reexport', 'leaf', 'broken', 'repaired', 'plain', 'mixed', 'generated'}, reference
    assert set(reference['generated']) == {
        'template', 'grouped', 'options', 'hex', 'unicode', 'braces', 'joined', 'computed'
    }
    print('Remix', reference, flush=True)
    with temporary_project('plasma-hot-') as temp:
        subprocess.run([cli, 'new', 'harbour', '--stream'], cwd=temp, check=True)
        project = temp / 'harbour'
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
                    generated_reload(origin, public, files, browser, reference)
                    pending_navigation(origin, public, files, browser, reference)
                    scheduling(origin, public, files, browser, save)
            if shell := os.environ.get('PLASMA_CHROMIUM_SHELL'):
                suspension(origin, public, files, Path(shell))


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    main()
