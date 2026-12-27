// Pinned development driver. The caller supplies an isolated, disposable fixture.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { column as c, table, belongsTo, hasOne, hasMany } from 'remix/data-table'
import { createSqliteDatabase } from 'remix/data-table/sqlite'

for (const [name, version] of [
  ['remix', '3.5.0'],
  ['@remix-run/data-table', '1.2.1'],
  ['@remix-run/data-table-sqlite', '1.1.2'],
]) {
  const url = new URL('./node_modules/' + name + '/package.json', import.meta.url)
  assert.equal(JSON.parse(readFileSync(url)).version, version)
}

const people = table({ name: 'people', columns: { id: c.integer(), slug: c.text(), label: c.text() } })
const posts = table({
  name: 'po"sts', columns: {
    id: c.integer(), 'person"id': c.integer(), author: c.text(), rank: c.integer(), status: c.text(),
  },
})

assert.ok(existsSync('.relations-test') && existsSync('fixture.sqlite'))
const db = createSqliteDatabase({ filename: 'fixture.sqlite', foreignKeys: true })
const answers = []
try {
  for (const input of JSON.parse(process.argv[2])) {
    const reverse = input.kind === 'belongsTo'
    const source = reverse ? posts : people
    const target = reverse ? people : posts
    const relation = { hasMany, hasOne, belongsTo }[input.kind]
    assert.ok([hasMany, hasOne, belongsTo].includes(relation))
    try {
      let related = relation(source, target, {
        foreignKey: input.foreign_key,
        targetKey: input.target_key,
      })
      for (const field of input.filter) {
        related = related.where({ [field.name]: field.text ?? field.number })
      }
      for (const term of input.order_by) {
        related = related.orderBy(term.name, term.direction)
      }
      related = related.offset(input.offset).limit(input.limit)
      const rows = await db.query(source).orderBy('id', input.source_direction)
        .limit(input.source_limit).offset(input.source_offset).with({ related }).all()
      answers.push({ error: null, rows })
    } catch (error) {
      const reason = error.cause?.message ?? error.message
      assert.match(reason, /unknown column|unknown predicate column|no such column|invalid order by direction/i)
      answers.push({ error: reason, rows: null })
    }
  }
  console.log(JSON.stringify(answers))
} finally {
  await db.close()
}
