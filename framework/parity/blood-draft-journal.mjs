// Pass the ES module served by the actual compiled consumer.
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
const {createDraftJournal} = await import(pathToFileURL(process.argv[2]))
const data = new Map()
const storage = {
  get length() { return data.size },
  key(i) { return [...data.keys()][i] ?? null },
  getItem(k) { return data.get(k) ?? null },
  setItem(k, v) { data.set(k, v) },
  removeItem(k) { data.delete(k) },
}
const open = (namespace = 'notes') => createDraftJournal({namespace, storage})
const first = open(), second = open(), privateNotes = open('notes:private')
assert.deepEqual(first.entries(), [])
const state = {name: 'Morning', items: ['café', '駅']}
assert.ok(first.remember('a:1', 7, state))
state.name = 'Changed'
const [row] = open().entries()
assert.equal(row.id, 'a:1')
assert.equal(row.revision, 7)
assert.deepEqual(row.state, {name: 'Morning', items: ['café', '駅']})
row.state.items.pop()
assert.equal(first.entries()[0].state.items.length, 2)
assert.ok(first.remember('a:1', 8, state))
assert.ok(second.remember('a:1', 7, {name:'Other tab'}))
assert.ok(privateNotes.remember('a:1', 0, {name:'Unpublished'}))
assert.equal(first.entries().length, 2)
assert.equal(privateNotes.entries().length, 1)
assert.equal(second.discard(row), false, 'a stale recovery prompt must not delete a newer edit')
assert.equal(first.discard(privateNotes.entries()[0]), false)
assert.ok(second.forget('a:1'))
assert.equal(first.entries().length, 1)
assert.equal(first.entries()[0].state.name, 'Changed')
const latest = first.entries()[0]
assert.equal(second.discard({...latest, id: 'wrong'}), false)
assert.ok(open().discard(latest))
assert.equal(first.entries().length, 0)
assert.equal(privateNotes.entries().length, 1)
assert.throws(() => first.remember('bad', -1, {}))
assert.throws(() => first.remember('', 0, {}))
assert.throws(() => first.remember('bad', 1, undefined))
assert.throws(() => open(''))
assert.ok(second.remember('a:1', 9, {name: 'Keep it'}))
const badKey = [...data.keys()].find(k => k.includes('a%3A1') && !k.includes('private'))
assert.ok(badKey)
const pending = data.get(badKey)
const failures = []
const blocked = createDraftJournal({namespace: 'notes', storage: {
  get length() { throw Error('unavailable') },
  setItem() { throw Error('quota') },
  removeItem() { throw Error('denied') },
}, onError: e => failures.push(e.message)})
assert.equal(blocked.remember('a:1', 9, {}), false)
assert.equal(blocked.forget('a:1'), false)
assert.deepEqual(blocked.entries(), [])
assert.deepEqual(failures, ['quota', 'denied', 'unavailable'])
for (const value of ['{', 'null', '{}', '[]', JSON.stringify({...JSON.parse(pending),revision:'10'})]) {
  data.set(badKey, value)
  assert.deepEqual(first.entries(), [])
}
assert.equal(privateNotes.entries().length, 1)
console.log('Draft recovery, isolation, multiple writers, stale reads, malformed records and unavailable storage passed.')
