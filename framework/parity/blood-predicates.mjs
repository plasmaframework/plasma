// The public SQLite query operators on their pinned development dependency.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { column as c, table, hasMany } from 'remix/data-table'
import { createSqliteDatabase } from 'remix/data-table/sqlite'
import {
  eq, ne, gt, gte, lt, lte, between, inList, notInList, like, ilike, isNull, notNull,
} from 'remix/data-table/operators'

for (const [name, version] of [
  ['remix', '3.5.0'],
  ['@remix-run/data-table', '1.2.1'],
  ['@remix-run/data-table-sqlite', '1.1.2'],
]) {
  const url = new URL('./node_modules/' + name + '/package.json', import.meta.url)
  assert.equal(JSON.parse(readFileSync(url)).version, version)
}

assert.ok(existsSync('.predicates-test') && existsSync('fixture.sqlite'))
const db = createSqliteDatabase({ filename: 'fixture.sqlite', foreignKeys: true })
const boxes = table({ name: 'boxes', columns: { id: c.integer() } })
assert.ok([undefined, '--wide', '--dotted'].includes(process.argv[3]))
const extra = process.argv[3] === '--wide'
  ? Object.fromEntries(Array.from({ length: 512 }, (_, i) => ['c' + i, c.integer()]))
  : process.argv[3] === '--dotted' ? { 'due.day': c.text() } : {}
const cards = table({
  name: 'cards',
  columns: {
    id: c.integer(), owner: c.integer(), team: c.text(), opened: c.text(), rank: c.integer(),
    'score"raw': c.decimal(9, 2), 'due day': c.text(), token: c.binary(), ...extra,
  },
})

const operators = { eq, ne, gt, gte, lt, lte, between, inList, notInList, like, ilike, isNull, notNull }

function predicate({ op, column, values }) {
  const args = values.map(v => v.blob === null ? v.text ?? v.number ?? v.real : Uint8Array.from(v.blob))
  if (op === 'filter') return { [column]: args[0] }
  assert.ok(Object.hasOwn(operators, op))
  if (op === 'inList' || op === 'notInList') return operators[op](column, args)
  return operators[op](column, ...args)
}

function scope(query, input) {
  for (const item of input.terms) query = query.where(predicate(item))
  return query.orderBy('id', 'asc').offset(input.offset).limit(input.limit)
}

async function execute(input, method) {
  if (method === 'related') {
    const link = hasMany(boxes, cards, { foreignKey: 'owner', targetKey: 'id' })
    const rows = await db.query(boxes).orderBy('id').with({ hits: scope(link, input) }).all()
    assert.deepEqual(rows.map(row => row.id), [1, 2, 3, 4])
    return rows.map(row => row.hits.map(hit => hit.id))
  }
  const query = scope(db.query(cards), input).select('id')
  if (method === 'rows') return (await query.all()).map(row => row.id)
  return method === 'count' ? query.count() : query.exists()
}

try {
  const answers = []
  for (const input of JSON.parse(process.argv[2])) {
    const answer = { errors: [] }
    for (const method of ['rows', 'count', 'exists', 'related']) {
      try {
        answer[method] = await execute(input, method)
      } catch (error) {
        const message = error.cause?.message ?? error.message
        assert.match(message, /unknown predicate column|no such column/i)
        answer[method] = null
        answer.errors.push(message)
      }
    }
    answers.push(answer)
  }
  console.log(JSON.stringify(answers))
} finally {
  await db.close()
}
