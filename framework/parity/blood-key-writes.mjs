// Exercise one locked public write. A new process reopens the file after each operation.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { column as c, table } from 'remix/data-table'
import { createSqliteDatabase } from 'remix/data-table/sqlite'

for (const [name, version] of [
  ['remix', '3.5.0'],
  ['@remix-run/data-table', '1.2.1'],
  ['@remix-run/data-table-sqlite', '1.1.2'],
]) {
  const file = new URL('./node_modules/' + name + '/package.json', import.meta.url)
  assert.equal(JSON.parse(readFileSync(file)).version, version)
}
assert.ok(existsSync('.key-write-test') && existsSync('fixture.sqlite'))
const sources = {
  cards: {
    columns: { id: c.integer(), title: c.text(), rank: c.integer(), note: c.text().nullable(), token: c.binary() },
  },
  parcels: {
    columns: { id: c.integer(), label: c.text().nullable(), weight: c.decimal(7, 2), token: c.binary() },
  },
  scratch: { columns: { id: c.integer(), label: c.text() } },
  diary: { columns: { day: c.text(), room: c.text(), body: c.text() }, primaryKey: ['room', 'day'] },
  inbox: { columns: { address: c.text(), label: c.text() }, primaryKey: 'address' },
  'in"box': { columns: { 'group key': c.text(), 'last"slot': c.integer() }, primaryKey: 'group key' },
  packets: { columns: { hash: c.binary(), title: c.text() }, primaryKey: 'hash' },
  events: { columns: { id: c.integer(), status: c.text() } },
  owners: { columns: { id: c.integer() } },
  jobs: { columns: { id: c.integer(), owner: c.integer() } },
}
function input({ text, number, real, blob }) {
  return blob === null ? text ?? number ?? real : Uint8Array.from(blob)
}
function fields(values) {
  return Object.fromEntries(values.map(f => [f.name, input(f)]))
}
function row(value) {
  return Object.entries(value).map(([name, item]) => ({
    name, text: typeof item === 'string' ? item : null,
    number: Number.isInteger(item) ? item : null,
    real: typeof item === 'number' && !Number.isInteger(item) ? item : null,
    blob: item instanceof Uint8Array ? Array.from(item) : null,
  }))
}
const { name, create, named, keys, remove, changes } = JSON.parse(process.argv[2])
assert.ok(Object.hasOwn(sources, name))
const source = table({ name, ...sources[name] })
const db = createSqliteDatabase({ filename: 'fixture.sqlite', foreignKeys: true })
const result = { row: null, removed: null, error: null }
try {
  if (create) {
    result.row = row(await db.create(source, fields(changes), { returnRow: true }))
  } else {
    const key = named ? fields(keys) : input(keys[0])
    if (remove) result.removed = await db.delete(source, key)
    else result.row = row(await db.update(source, key, fields(changes)))
  }
} catch (error) {
  result.error = error.cause?.message ?? error.message
} finally {
  await db.close()
}
console.log(JSON.stringify(result))
