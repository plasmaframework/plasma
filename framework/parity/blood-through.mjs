// Only the comparison driver imports the locked reference packages.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { column as c, table, hasMany, hasManyThrough } from 'remix/data-table'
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
  playlists: table({ name: 'playlists', columns: { id: c.integer(), slug: c.text(), label: c.text() } }),
  picks: table({ name: 'picks', columns: {
    id: c.integer(), owner: c.text(), code: c.text(), track: c.integer(), rank: c.integer(), state: c.text(),
  } }),
  songs: table({ name: 'songs', columns: { id: c.integer(), tag: c.text(), score: c.integer(), state: c.text() } }),
  albums: table({ name: 'albums', columns: { id: c.text(), tag: c.text(), score: c.integer() } }),
}

function page(query, spec) {
  for (const { name, value } of spec.filters) query = query.where({ [name]: value })
  for (const { name, order } of spec.sort) query = query.orderBy(name, order)
  return query.offset(spec.offset).limit(spec.limit)
}

assert.ok(existsSync('.through-test') && existsSync('fixture.sqlite'))
const db = createSqliteDatabase({ filename: 'fixture.sqlite', foreignKeys: true })
const answers = []
try {
  for (const { table, root, select, outer, inner } of JSON.parse(process.argv[2])) {
    const source = tables[table]
    try {
      const through = page(hasMany(source, tables[outer.table], {
        targetKey: outer.target_key,
        foreignKey: outer.foreign_key,
      }), outer.page)
      const items = page(hasManyThrough(source, tables[inner.table], {
        through,
        throughTargetKey: inner.target_key,
        throughForeignKey: inner.foreign_key,
      }), inner.page)
      let query = page(db.query(source), root)
      if (select.length) query = query.select(Object.fromEntries(select.map(({ name, column }) => [name, column])))
      const rows = await query.with({ items }).all()
      answers.push({ rows, error: null })
    } catch (error) {
      const reason = error.cause?.message ?? error.message
      assert.match(reason, /unknown (predicate )?column|no such column|invalid order by direction/i)
      answers.push({ rows: null, error: reason })
    }
  }
  console.log(JSON.stringify(answers))
} finally {
  await db.close()
}
