"""Exercise the shipped optimistic action module against a disposable Blood app."""

from contextlib import closing
from http.client import HTTPConnection
import json
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from server import ROOT, serve, unfollowed_redirect, wait_for


def compare(app):
    cases = json.loads(subprocess.check_output(
        ['node', ROOT / 'framework/parity/blood-actions-live.mjs'], cwd=ROOT, timeout=20
    ))
    assert len(cases) == 14
    with serve(app, app / 'bin/app', name='Actions', clean_path=True, check_exit=True) as origin:
        for case in cases:
            with closing(HTTPConnection(urlsplit(origin).netloc, timeout=10)) as client:
                client.request('POST', '/edit', case['body'], case['headers'])
                reply = client.getresponse()
                body = reply.read()
                assert reply.status == case['status'], (case, reply.status, body)
                assert reply.getheader('Cache-Control') == case['cache'], case
                assert reply.getheader('Location') == case['location'], case
                if case['output'] is not None:
                    assert json.loads(body) == case['output'], (case, body)
    print('14 conditional form submissions matched the Remix 3.5.0 application', flush=True)


def open_editor(page, origin):
    assert page.goto(origin + '/').status == 200
    page.evaluate("""async () => {
        const {createActions} = await import('/actions.js')
        const initial = await (await fetch('/record')).json()
        const owner = new AbortController()
        const options = {action: '/edit', initial, signal: owner.signal, maxPending: 3,
          headers: {'X-Custom-Key': 'demo'},
          optimistic: (state, fields) => ({value: fields.get('value'), changes: state.changes + 1})}
        const edits = createActions(options)
        const history = []
        const stop = edits.subscribe(view => {
          history.push(view)
          document.querySelector('output').textContent = view.state.value
          document.querySelector('[role=alert]').textContent = view.error ?? ''
        })
        edits.enhance(document.querySelector('form'))
        const push = () => new Promise((resolve, reject) => {
          const source = new EventSource('/push')
          source.addEventListener('change', event => {
            source.close()
            resolve(edits.apply(JSON.parse(event.data)))
          })
          source.onerror = () => { source.close(); reject(Error('Event stream failed')) }
        })
        window.probe = {options, owner, edits, history, stop, push, createActions}
    }""")


def save(page, text, status):
    page.get_by_label('Value').fill(text)
    with page.expect_response(lambda reply: reply.request.method == 'POST') as reply:
        page.get_by_role('button', name='Save').click()
    assert reply.value.status == status, (reply.value.status, reply.value.text()[:200])


def forms(page, other):
    save(page, ' A & ☁ ', 200)
    expect(page.locator('output')).to_have_text('A & ☁')
    expect(page.locator('[name=revision]')).to_have_value('2')
    assert page.evaluate('probe.history.map(h => h.pending)') == [0, 1, 0]
    assert page.evaluate('probe.history[1].state.value') == ' A & ☁ '
    save(page, '  ', 422)
    expect(page.get_by_role('alert')).to_have_text('Enter a value')
    expect(page.locator('output')).to_have_text('A & ☁')
    save(other, 'Stale', 409)
    expect(other.get_by_role('alert')).to_contain_text('changed elsewhere')
    expect(other.locator('output')).to_have_text('A & ☁')
    expect(other.get_by_label('Value')).to_have_value('Stale')
    # A failed edit must not quietly upgrade the revision of a stale draft.
    expect(other.locator('[name=revision]')).to_have_value('1')
    assert other.evaluate('probe.edits.snapshot.revision') == 2
    assert page.evaluate("""() => {
        const form = document.querySelector('form')
        const button = form.querySelector('button')
        const checks = []
        for (const [name, value] of [['formaction','/elsewhere'], ['formenctype','text/plain'],
                                    ['formmethod','get'], ['formtarget','_blank']]) {
          button.setAttribute(name, value)
          form.addEventListener('submit', event => {
            checks.push(event.defaultPrevented)
            event.preventDefault()
          }, {once: true})
          form.requestSubmit(button)
          button.removeAttribute(name)
        }
        return checks
    }""") == [False] * 4


def pushed_before_reply(app, page, other):
    page.evaluate("""() => {
        window.first = probe.edits.submit({value: ' One ', gate: 'after'})
    }""")
    wait_for(app / 'started-after')
    assert page.evaluate('probe.edits.snapshot.pending') == 1
    assert page.evaluate('probe.push()')
    assert not page.evaluate('probe.push()')
    assert page.evaluate('probe.edits.snapshot.state') == {'changes': 3, 'value': 'One'}
    assert other.evaluate('probe.push()')
    assert other.evaluate('probe.edits.submit({value:"Remote"})')['ok']
    assert page.evaluate('probe.push()')
    (app / 'release-after').touch()
    assert page.evaluate('first')['revision'] == 3
    assert not page.evaluate('probe.edits.apply({revision: 3, state: {value:"Late"}})')
    assert page.evaluate('probe.edits.snapshot') == {
        'state': {'changes': 4, 'value': 'Remote'}, 'revision': 4, 'error': None, 'pending': 0,
    }


def overlapping(app, page, other):
    page.evaluate("""() => {
        const {submit} = probe.edits
        window.writes = [
          submit({value:'First', gate:'before'}),
          submit({value:'Discard'}, {key:'selection'}),
          submit({value:'Keep'}, {key:'selection'}),
          submit({value:'Last'}),
          submit({value:'Over capacity'})
        ]
    }""")
    wait_for(app / 'started-before')
    assert page.evaluate('writes[1]')['superseded']
    assert not page.evaluate('writes[4]')['ok']
    assert page.evaluate('probe.edits.snapshot.pending') == 3
    assert page.evaluate('probe.edits.snapshot.state') == {'changes': 7, 'value': 'Last'}
    assert other.evaluate('probe.edits.submit({value:"Elsewhere"})')['revision'] == 5
    (app / 'release-before').touch()
    writes = page.evaluate('Promise.all(writes)')
    assert [write['status'] for write in writes] == [409, 0, 200, 200, 0], writes
    assert writes[2]['revision'] == 6 and writes[3]['revision'] == 7
    assert page.evaluate('probe.edits.snapshot.state') == {'changes': 7, 'value': 'Last'}
    page.evaluate("""() => {
        const {submit} = probe.edits
        Promise.all([
          submit({revision:'2', value:'Stale'}, {key:'selection'}),
          submit({value:'Fresh'}, {key:'selection'})
        ]).then(results => { window.outcomes = results.map(result => result.status) })
    }""")
    page.wait_for_function('window.outcomes', timeout=5000)
    assert page.evaluate('outcomes') == [409, 200]
    assert page.evaluate("fetch('/record').then(r => r.json())") == {
        'revision': 8, 'state': {'changes': 8, 'value': 'Fresh'},
    }


def rollback(page):
    assert page.evaluate("""() => {
        const {createActions, options} = probe
        const changed = probe.edits.snapshot
        changed.state.value = 'outside'
        if (probe.edits.snapshot.state.value !== 'Fresh') return false
        for (const record of [null, {}, {revision: 9}, {revision: 9.5, state: 'x'},
                               {revision: '11', state: 'x'}, {revision: 2 ** 53, state: 'x'}]) {
          if (probe.edits.apply(record)) return false
        }
        if (probe.edits.snapshot.revision !== 8) return false
        for (const action of ['//outside.invalid/x', 'javascript:0',
                              'http://name@' + location.host + '/edit']) {
          try { createActions({...options, action}); return false }
          catch (error) { if (!(error instanceof TypeError)) throw error }
        }
        return true
    }""")
    moved = []
    page.on('requestfinished', lambda req: moved.append(req.url) if urlsplit(req.url).path == '/moved' else None)
    for value, status in [('redirect', 0), ('markup', 200), ('old', 200), ('broken', 200), (' ', 422)]:
        result = page.evaluate('value => probe.edits.submit({value})', value)
        assert not result['ok'] and result['status'] == status, (value, result)
        if value == 'redirect':
            assert result['error'] == 'Could not confirm the change.', result
        assert page.evaluate('probe.edits.snapshot.state.value') == 'Fresh'
    assert not moved, moved
    assert page.evaluate("""async () => {
        const {options,createActions} = probe
        const unpaired = createActions({...options, headers:{}})
        return (await unpaired.submit({value:'Missing'})).status
    }""") == 403
    page.route('**/edit', lambda route: route.abort())
    assert not page.evaluate('probe.edits.submit({value:"Lost"})')['ok']
    assert page.evaluate('probe.edits.snapshot.state.value') == 'Fresh'
    page.unroute('**/edit')


def disposal(app, page):
    assert not page.evaluate("""async () => {
        const {createActions,options} = probe
        const slow = createActions({...options, timeout: 300})
        const result = await slow.submit({value:'Slow',gate:'timeout'})
        return result.ok || slow.snapshot.pending !== 0 || slow.snapshot.state.value !== 'Native'
    }""")
    wait_for(app / 'started-timeout')
    page.evaluate("""() => {
        window.writes = [probe.edits.submit({value:'Hold',gate:'dispose'}),
                         probe.edits.submit({value:'Queued'})]
    }""")
    wait_for(app / 'started-dispose')
    assert page.evaluate("""async () => {
        const {owner, edits, history} = probe
        const count = history.length
        owner.abort()
        edits.dispose()
        const results = await Promise.all([...writes, edits.submit({value:'Gone'})])
        return results.every(result => result.aborted) &&
          !edits.apply({revision:100,state:{}}) && edits.snapshot.state.value === 'Fresh' &&
          edits.snapshot.pending === 0 && history.length === count
    }""")
    for name in ('timeout', 'dispose'):
        (app / ('release-' + name)).touch()


def check(app):
    compare(app)
    with sync_playwright() as pw:
        for engine in ('chromium', 'firefox', 'webkit'):
            for name in ('before', 'after', 'dispose', 'timeout'):
                for prefix in ('started-', 'release-'):
                    (app / (prefix + name)).unlink(missing_ok=True)
            with serve(app, app / 'bin/app', name='Actions', clean_path=True, check_exit=True) as origin:
                with unfollowed_redirect(app, origin, '/moved'), getattr(pw, engine).launch() as browser:
                    native = browser.new_page(java_script_enabled=False)
                    native.goto(origin)
                    save(native, 'Native', 303)
                    expect(native.locator('output')).to_have_text('Native')
                    native.close()
                    page, other = browser.new_page(), browser.new_page()
                    errors = []
                    for tab in (page, other):
                        tab.on('pageerror', lambda err: errors.append(str(err)))
                        open_editor(tab, origin)
                    forms(page, other)
                    pushed_before_reply(app, page, other)
                    overlapping(app, page, other)
                    rollback(page)
                    disposal(app, page)
                    assert not errors, errors
                    print(engine, browser.version, 'forms, conflicts, pushes, queue, rollback and disposal passed', flush=True)


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    with TemporaryDirectory(prefix='plasma-live-actions-') as tmp:
        root = Path(tmp).resolve()
        cli = ROOT / 'bin/plasma'
        app = root / 'probe'
        subprocess.run([cli, 'new', app], cwd=root, check=True)
        shutil.copyfile(ROOT / 'tests/actions_live.blood.in', app / 'app/main.blood')
        subprocess.run(['blood', 'pkg', 'fetch'], cwd=app, check=True, timeout=180)
        subprocess.run([cli, 'build'], cwd=app, check=True, timeout=600)
        check(app)
