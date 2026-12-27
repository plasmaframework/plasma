// Read the generated consumer's disposable SQLite fixture through the
// locked public table API. Only this development comparison imports Remix.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { column as c, table } from 'remix/data-table'
import { createSqliteDatabase } from 'remix/data-table/sqlite'

for (const [name, version] of [
  ['remix', '3.5.0'],
  ['@remix-run/data-table', '1.2.1'],
  ['@remix-run/data-table-sqlite', '1.1.2'],
]) {
  const url = new URL('./node_modules/' + name + '/package.json', import.meta.url)
  assert.equal(JSON.parse(readFileSync(url)).version, version)
}

assert.ok(existsSync('.list-test') && existsSync('fixture.sqlite'))
const db = createSqliteDatabase({ filename: 'fixture.sqlite', foreignKeys: true })
const inbox = table({
  name: 'in"box',
  columns: {
    id: c.integer(), team: c.text(), status: c.text(),
    'rank"by': c.integer(), 'due day': c.text(),
  },
})
const answers = []
try {
  for (const input of JSON.parse(process.argv[2])) {
    const options = { limit: input.limit, offset: input.offset }
    if (input.filter.length) {
      options.where = Object.fromEntries(input.filter.map(f => [f.name, f.text ?? f.number]))
    }
    const order = input.order_by.map(o => [o.name, o.direction])
    options.orderBy = order.length === 1 ? order[0] : order
    try {
      const rows = await db.findMany(inbox, options)
      answers.push({ error: null, rows })
    } catch (error) {
      const reason = error.cause?.message ?? error.message
      assert.match(reason, /unknown predicate column|no such column|invalid order by direction/i)
      answers.push({ error: reason, rows: null })
    }
  }
  console.log(JSON.stringify(answers))
} finally {
  await db.close()
}
