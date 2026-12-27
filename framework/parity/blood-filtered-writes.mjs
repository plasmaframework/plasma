// Exercise one write against a fresh fixture. Python verifies every changed table separately.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { column as c, table } from 'remix/data-table'
import { and, eq, ne, gt, gte, lt, lte, between, inList, notInList, isNull, notNull, like, ilike } from 'remix/data-table/operators'
import { createSqliteDatabase } from 'remix/data-table/sqlite'

for (const [name, version] of [
  ['remix', '3.5.0'],
  ['@remix-run/data-table', '1.2.1'],
  ['@remix-run/data-table-sqlite', '1.1.2'],
]) {
  const file = new URL('./node_modules/' + name + '/package.json', import.meta.url)
  assert.equal(JSON.parse(readFileSync(file)).version, version)
}
assert.ok(existsSync('.filtered-write-test') && existsSync('fixture.sqlite'))
const tables = {
  cards: { columns: { id: c.integer(), title: c.text(), rank: c.integer(), note: c.text().nullable(), token: c.binary() } },
  diary: { columns: { day: c.text(), room: c.text(), body: c.text() }, primaryKey: ['room', 'day'] },
  inbox: { columns: { address: c.text().nullable(), label: c.text() }, primaryKey: 'address' },
  'in"box': { columns: { 'group key': c.text(), 'last"slot': c.integer() }, primaryKey: 'group key' },
  packets: { columns: { hash: c.binary(), title: c.text() }, primaryKey: 'hash' },
  events: { columns: { id: c.integer(), status: c.text() } },
  owners: { columns: { id: c.integer() } },
  jobs: { columns: { id: c.integer(), owner: c.integer() } },
}
function scalar({ text, number, real, blob }) {
  return blob === null ? text ?? number ?? real : Uint8Array.from(blob)
}
const operators = { eq, ne, gt, gte, lt, lte, between, inList, notInList, isNull, notNull, like, ilike }
function condition({ op, column, values }) {
  const args = values.map(scalar)
  if (op === 'filter') return { [column]: args[0] }
  assert.ok(Object.hasOwn(operators, op))
  if (op === 'inList' || op === 'notInList') return operators[op](column, args)
  return operators[op](column, ...args)
}
const { name, remove, changes, terms, order, limit, offset } = JSON.parse(process.argv[2])
assert.ok(Object.hasOwn(tables, name))
const source = table({ name, ...tables[name] })
const options = { where: terms.length > 1 ? and(...terms.map(condition)) : terms.length ? condition(terms[0]) : {} }
if (order.length) options.orderBy = order
if (limit !== null) options.limit = limit
if (offset) options.offset = offset
const fields = Object.fromEntries(changes.map(f => [f.name, scalar(f.value)]))
const db = createSqliteDatabase({ filename: 'fixture.sqlite', foreignKeys: true })
const result = { count: null, error: null }
try {
  const outcome = remove
    ? await db.deleteMany(source, options)
    : await db.updateMany(source, fields, options)
  result.count = outcome.affectedRows
} catch (error) {
  result.error = error.cause?.message ?? error.message
} finally {
  await db.close()
}
console.log(JSON.stringify(result))
