// Locked development comparison only. The native application reads a separate copy.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { column as c, table, belongsTo, hasMany, hasOne } from 'remix/data-table'
import { createSqliteDatabase } from 'remix/data-table/sqlite'

for (const [name, version] of [
  ['remix', '3.5.0'],
  ['@remix-run/data-table', '1.2.1'],
  ['@remix-run/data-table-sqlite', '1.1.2'],
]) {
  const url = new URL('./node_modules/' + name + '/package.json', import.meta.url)
  assert.equal(JSON.parse(readFileSync(url)).version, version)
}

const tables = {
  teams: table({ name: 'teams', columns: { id: c.integer(), slug: c.text(), label: c.text() } }),
  cards: table({ name: 'cards', columns: { id: c.integer(), owner: c.text(), rank: c.integer(), state: c.text() } }),
  replies: table({ name: 'replies', columns: { id: c.integer(), card: c.integer(), score: c.integer(), state: c.text() } }),
}

function page(query, spec) {
  for (const { name, value } of spec.filters) query = query.where({ [name]: value })
  for (const { name, order } of spec.sort) query = query.orderBy(name, order)
  return query.offset(spec.offset).limit(spec.limit)
}

function edge(source, spec) {
  const build = { belongsTo, hasOne, hasMany }[spec.kind]
  assert.ok([belongsTo, hasOne, hasMany].includes(build))
  return page(build(source, tables[spec.table], {
    foreignKey: spec.foreign_key,
    targetKey: spec.target_key,
  }), spec.page)
}

assert.ok(existsSync('.nested-test') && existsSync('fixture.sqlite'))
const db = createSqliteDatabase({ filename: 'fixture.sqlite', foreignKeys: true })
const answers = []
try {
  for (const { table, root, select, outer, inner } of JSON.parse(process.argv[2])) {
    const source = tables[table]
    try {
      const items = edge(source, outer).with({ related: edge(tables[outer.table], inner) })
      let query = page(db.query(source), root)
      if (select.length) query = query.select(Object.fromEntries(select.map(({ name, column }) => [name, column])))
      const rows = await query.with({ items }).all()
      answers.push({ rows, error: null })
    } catch (error) {
      const reason = error.cause?.message ?? error.message
      assert.match(reason, /unknown (predicate )?column|no such column|invalid order by direction|no such table|safe integer|out of range|too large/i)
      answers.push({ rows: null, error: reason })
    }
  }
  console.log(JSON.stringify(answers))
} finally {
  await db.close()
}
