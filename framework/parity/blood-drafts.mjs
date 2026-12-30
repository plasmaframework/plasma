// Run from tests/drafts.py against the bytes served by a generated Plasma app.
// These are Plasma's own autosave semantics. No Remix equivalence is assumed.
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { setImmediate as tick } from 'node:timers/promises'
import test from 'node:test'

globalThis.location = new URL('http://example.test/editor/')
const { createDraft } = await import(pathToFileURL(process.argv[2]))
const snapshot = (revision = 0, state = 'A') => ({revision, state})
const options = {url: '/notes/1', snapshot: snapshot(), delay: 60000, timeout: 3000}

// Deliver responses and server pushes in a controlled order, without clocks.
function editor(extra) {
  const calls = [], changes = []
  const first = Promise.withResolvers()
  globalThis.fetch = (url, init) => {
    const result = Promise.withResolvers()
    const call = {
      url, init, body: JSON.parse(init.body), reply: result.resolve,
      send: (revision, state, status = 200) => result.resolve(Response.json({revision, state}, {status})),
      lose: result.reject
    }
    calls.push(call)
    first.resolve(call)
    init.signal.addEventListener('abort', () => result.reject(init.signal.reason), {once: true})
    return result.promise
  }
  const draft = createDraft({...options, onChange: v => changes.push(v), ...extra})
  return {draft, calls, changes, first: first.promise}
}

test('local URLs, JSON, limits and stale revisions', () => {
  for (const url of ['', '//elsewhere.test', 'https://example.test', 'file:///url',
                     'http://a:b@example.test/', 'javascript:void(0)', '/edit#other'])
    assert.throws(() => createDraft({...options, url}), TypeError)
  for (const bad of [{delay: -1}, {timeout: 0}, {maxBytes: Infinity}, {maxResponseBytes: 1.2},
                     {snapshot: {}}, {snapshot: snapshot(-1)}, {snapshot: snapshot(2 ** 53)}])
    assert.throws(() => createDraft({...options, ...bad}), TypeError)
  const {draft, calls} = editor()
  const cycle = {}
  cycle.next = cycle
  for (const bad of [cycle, [undefined], {n: NaN}, new Map(), new Date(), Symbol(), 2n]) {
    assert.throws(() => draft.edit(bad), TypeError)
    assert.equal(draft.receive(snapshot(1, bad)), false)
  }
  assert.equal(draft.receive(snapshot(2, 'remote')), true)
  assert.equal(draft.receive(snapshot(1)), false)
  assert.equal(draft.receive(snapshot(2)), false)
  assert.equal(draft.view.state, 'remote')
  assert.equal(draft.edit('remote'), false)
  assert.deepEqual(calls, [])
})

test('debounce, one flight, conditional follow-up and independent copies', async () => {
  const initial = snapshot(7, {tags:['first']})
  const headers = new Headers({'X-Editor': 'test', 'Content-Type':'text/plain'})
  const {draft, calls, first, changes} = editor({snapshot: initial, delay: 0, headers})
  initial.state.tags.push('outside')
  headers.set('X-Editor', 'changed')
  draft.view.state.tags.splice(0)
  assert.deepEqual(draft.view.confirmed, {tags:['first']})
  const latest = {tags:['two']}
  draft.edit({tags:[]})
  draft.edit(latest)
  latest.tags.splice(0)
  changes.at(-1).state.tags.push('outside')
  const sent = await first
  const done = draft.flush()
  assert.equal(draft.flush(), done)
  assert.equal(sent.url, 'http://example.test/notes/1')
  assert.deepEqual(sent.body, snapshot(7, {tags:['two']}))
  const {method, credentials, mode, redirect, cache} = sent.init
  assert.deepEqual([method, credentials, mode, redirect, cache],
                   ['POST', 'same-origin', 'same-origin', 'manual', 'no-store'])
  assert.equal(sent.init.headers.get('Content-Type'), 'application/json')
  assert.equal(sent.init.headers.get('X-Editor'), 'test')
  draft.edit({tags:['three']})
  draft.edit({tags:['four']})
  assert.equal(calls.length, 1)
  draft.receive(snapshot(8, {tags:['two']}))
  assert.deepEqual(draft.view.state, {tags:['four']})
  sent.send(8, {tags:['two']})
  await tick()
  assert.deepEqual(calls[1].body, snapshot(8, {tags:['four']}))
  calls[1].send(9, {tags:['four']})
  assert.equal(await done, true)
  assert.equal(calls.length, 2)
  assert.equal(draft.view.dirty, false)
  assert.equal(changes.at(-1).status, 'saved')
  assert.equal(draft.view.revision, 9)
})

test('undo before send drops the request, undo on the wire queues the original value', async () => {
  const {draft, calls} = editor()
  draft.edit('B')
  draft.edit('A')
  assert.equal(await draft.flush(), true)
  assert.equal(calls.length, 0)
  draft.edit('B')
  const done = draft.flush()
  draft.edit('A')
  assert.equal(draft.view.dirty, true)
  calls[0].send(1, 'B')
  await tick()
  assert.deepEqual(calls[1].body, snapshot(1, 'A'))
  calls[1].send(2, 'A')
  assert.equal(await done, true)
  assert.equal(draft.view.state, 'A')
})

test('a dirty draft survives a newer push, 409, and another conflicting edit', async () => {
  const {draft, calls} = editor()
  draft.edit('mine')
  draft.receive(snapshot(1, 'theirs'))
  assert.equal(await draft.retry(), false)
  assert.equal(draft.view.baseRevision, 0)
  assert.equal(draft.view.revision, 1)
  assert.equal(calls.length, 0)
  assert.equal(draft.view.status, 'conflict')
  draft.edit('mine again')
  assert.equal(draft.view.confirmed, 'theirs')
  const keep = draft.keepMine()
  assert.equal(draft.view.baseRevision, 1)
  assert.deepEqual(calls[0].body, snapshot(1, 'mine again'))
  calls[0].send(2, 'newer', 409)
  assert.equal(await keep, false)
  assert.equal(draft.view.state, 'mine again')
  assert.equal(draft.view.confirmed, 'newer')
  assert.equal(draft.view.baseRevision, 1)
  assert.equal(await draft.flush(), false)
  assert.equal(draft.acceptServer(), true)
  assert.equal(draft.view.state, 'newer')
  assert.equal(draft.view.baseRevision, 2)
  assert.equal(draft.view.dirty, false)
  assert.equal(calls.length, 1)
})

test('a stale success cannot rebase newer typing onto a third-party revision', async () => {
  const {draft, calls} = editor()
  draft.edit('mine')
  const done = draft.flush()
  draft.edit('more')
  assert.equal(draft.receive(snapshot(3, 'another editor')), true)
  assert.equal(draft.view.baseRevision, 0)
  calls[0].send(1, 'mine')
  assert.equal(await done, false)
  assert.equal(draft.view.revision, 3)
  assert.equal(draft.view.baseRevision, 0)
  assert.equal(draft.view.status, 'conflict')
  assert.equal(draft.view.state, 'more')
  assert.equal(calls.length, 1)
  const retry = draft.keepMine()
  assert.deepEqual(calls[1].body, snapshot(3, 'more'))
  calls[1].send(4, 'more')
  assert.equal(await retry, true)
  assert.equal(draft.view.baseRevision, 4)
})

test('a lost success is recognised on retry even if JSON keys arrive in another order', async () => {
  const {draft, calls} = editor()
  draft.edit({title:'hello', body:[null, true, 7]})
  const done = draft.flush()
  calls[0].lose(Error('offline'))
  assert.equal(await done, false)
  assert.equal(draft.view.status, 'error')
  assert.equal(draft.view.dirty, true)
  assert.equal(calls.length, 1)
  const retried = draft.retry()
  assert.deepEqual(calls[1].body, calls[0].body)
  calls[1].send(1, {body:[null, true, 7], title:'hello'}, 409)
  assert.equal(await retried, true)
  assert.equal(draft.view.status, 'saved')
  assert.equal(draft.view.revision, 1)
  assert.equal(calls.length, 2)
})

test('undoing further edits after a lost acknowledgement cannot falsely mark the old base saved', async () => {
  const {draft, calls} = editor()
  draft.edit('B')
  const lost = draft.flush()
  calls[0].lose(Error('offline'))
  assert.equal(await lost, false)
  draft.edit('C')
  draft.edit('A')
  assert.equal(draft.view.dirty, true)
  const check = draft.retry()
  calls[1].send(1, 'B', 409)
  assert.equal(await check, false)
  assert.equal(draft.view.status, 'conflict')
  assert.equal(draft.view.state, 'A')
  assert.equal(draft.view.confirmed, 'B')
})

test('more typing on the wire survives a lost acknowledgement and a conditional retry', async () => {
  for (const [revision, content, compatible] of [[1, 'B', true], [1, 'Other', false], [2, 'B', false]]) {
    const {draft, calls} = editor()
    draft.edit('B')
    const failed = draft.flush()
    draft.edit('C')
    calls[0].lose(Error('lost'))
    assert.equal(await failed, false)
    assert.equal(draft.view.state, 'C')
    const done = draft.retry()
    assert.deepEqual(calls[1].body, snapshot(0, 'C'))
    calls[1].send(revision, content, 409)
    await tick()
    if (compatible) {
      assert.deepEqual(calls[2].body, snapshot(1, 'C'))
      assert.equal(draft.view.baseRevision, 1)
      calls[2].send(2, 'C')
    }
    assert.equal(await done, compatible)
    assert.equal(calls.length, compatible ? 3 : 2)
    assert.equal(draft.view.state, 'C')
    assert.equal(draft.view.status, compatible ? 'saved' : 'conflict')
  }
})

test('a late push matching the interrupted batch can advance its buffered edit', async () => {
  const {draft, calls} = editor()
  draft.edit('B')
  const failed = draft.flush()
  draft.edit('C')
  calls[0].lose(Error('lost'))
  assert.equal(await failed, false)
  draft.receive(snapshot(1, 'B'))
  assert.equal(draft.view.state, 'C')
  assert.equal(draft.view.baseRevision, 1)
  const done = draft.flush()
  assert.deepEqual(calls[1].body, snapshot(1, 'C'))
  calls[1].send(2, 'C')
  assert.equal(await done, true)
})

test('local size refusal without a network request can be undone cleanly', async () => {
  const {draft, calls} = editor({maxBytes: 36})
  draft.edit('This is too long')
  assert.equal(await draft.flush(), false)
  draft.edit('A')
  const dirty = draft.view.dirty
  draft.dispose()
  assert.equal(dirty, false)
  assert.equal(calls.length, 0)
})

test('an authoritative push confirms a lost save and stale replies never undo it', async () => {
  const {draft, calls} = editor()
  draft.edit('mine')
  const saved = draft.flush()
  draft.receive(snapshot(2, 'mine'))
  calls[0].lose(Error('lost'))
  assert.equal(await saved, true)
  draft.edit('again')
  const later = draft.flush()
  draft.receive(snapshot(6, 'latest'))
  calls[1].send(5, 'again')
  assert.equal(await later, true)
  assert.equal(draft.view.state, 'latest')
  assert.equal(draft.view.revision, 6)
})

test('refusals, malformed bodies, wrong media, old revisions and size limits preserve changes', async () => {
  const {draft, calls} = editor({maxBytes: 45, maxResponseBytes: 90})
  draft.edit('☁'.repeat(8))
  assert.equal(await draft.flush(), false)
  assert.equal(calls.length, 0)
  assert.equal(draft.view.dirty, true)
  draft.edit('next')
  const json = {headers:{'Content-Type':'application/json'}}
  for (const reply of [Response.json({error:'Invalid'}, {status:422}), new Response('{}'),
      new Response('{', json), new Response(Uint8Array.of(0xff), json), new Response(null, {status:204}),
      Response.json(snapshot(1, '☁'.repeat(40))), Response.json(snapshot(0, 'next')),
      Response.json({revision:2}, {status:409}), Response.json(snapshot(2 ** 53)), Response.json(snapshot(1.5))]) {
    const done = draft.flush()
    calls.at(-1).reply(reply)
    assert.equal(await done, false)
    assert.equal(draft.view.status, 'error')
    assert.equal(draft.view.state, 'next')
    assert.equal(draft.view.revision, 0)
  }
  const done = draft.flush()
  calls.at(-1).reply(Response.json({...snapshot(1, 'next'), serverTime:1}))
  assert.equal(await done, true)
})

test('timeouts and navigation end outstanding writes and ignore future notifications', async () => {
  const owner = new AbortController()
  const {draft, calls, changes} = editor({signal: owner.signal, timeout: 20})
  draft.edit('mine')
  assert.equal(await draft.flush(), false)
  assert.equal(calls[0].init.signal.aborted, true)
  assert.equal(draft.view.status, 'error')
  const done = draft.retry()
  const count = changes.length
  owner.abort()
  draft.dispose()
  assert.equal(await done, false)
  assert.equal(calls[1].init.signal.aborted, true)
  assert.equal(draft.edit('after'), false)
  assert.equal(draft.receive(snapshot(99)), false)
  assert.equal(draft.view.status, 'disposed')
  assert.equal(draft.view.state, 'mine')
  assert.equal(changes.length, count)
})

test('reentrant teardown cannot send the captured request', async () => {
  const {draft, calls} = editor({onChange: view => {
    if (view.status === 'saving') draft.dispose()
  }})
  draft.edit('mine')
  assert.equal(await draft.flush(), false)
  assert.equal(calls.length, 0)
})

test('an exception in a status observer cannot strand a write', async () => {
  const errors = []
  globalThis.dispatchEvent = event => { errors.push(event) }
  const {draft, calls} = editor({delay: 0, onChange: () => { throw Error('observer') }})
  try {
    draft.edit('mine')
    const done = draft.flush()
    calls[0].send(1, 'mine')
    assert.equal(await done, true)
    assert.equal(errors.length, 3)
    assert.ok(errors.every(e => e.type === 'plasma:error' && e.detail.message === 'observer'))
  } finally {
    draft.dispose()
    delete globalThis.dispatchEvent
  }
})
