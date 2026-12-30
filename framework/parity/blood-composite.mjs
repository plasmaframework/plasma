// Test a SQLite catalogue with reused identifiers and a nullable composite key.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { table, column as c, belongsTo, hasMany, hasOne, hasManyThrough } from 'remix/data-table'
import { createSqliteDatabase } from 'remix/data-table/sqlite'

assert.equal(JSON.parse(readFileSync(new URL('./node_modules/remix/package.json', import.meta.url))).version, '3.5.0')
assert.ok(existsSync('.plasma-composite') && existsSync('fixture.sqlite'))
const db = createSqliteDatabase({ filename: 'fixture.sqlite' })
const shelves = table({ name: 'shelves', columns: {
  id: c.integer(), tenant: c.text(), label: c.text(),
}, primaryKey: ['tenant', 'id'] })
const books = table({ name: 'books', columns: {
  id: c.integer(), owner: c.text(), shelf: c.integer(), code: c.text(), score: c.integer(),
}, primaryKey: ['owner', 'id'] })
const notes = table({ name: 'notes', columns: {
  tenant: c.text(), id: c.integer(), code: c.text(), rank: c.integer(),
}, primaryKey: ['tenant', 'id'] })
const link = { foreignKey: ['owner', 'shelf'], targetKey: ['tenant', 'id'] }
const second = { foreignKey: ['tenant', 'code'], targetKey: ['owner', 'code'] }
const output = []
try {
  for (const item of JSON.parse(readFileSync(0))) {
    const { kind, limit, offset, skip, take, direction, filter, bad } = item
    const reverse = kind === 'belongsTo'
    const source = reverse ? books : shelves
    const key = bad === 'missing' ? { ...link, foreignKey: ['missing', 'shelf'] }
      : bad === 'width' ? { ...link, foreignKey: ['shelf'] } : link
    try {
      let outer = reverse ? belongsTo(books, shelves, key).orderBy('label', direction)
        : (kind === 'hasOne' ? hasOne : hasMany)(shelves, books, key).orderBy('score', direction).orderBy('id')
      if (filter && !reverse) outer = outer.where({ code: 'X' })
      outer = outer.offset(offset).limit(limit)
      const next = q => q.orderBy('rank', direction).orderBy('id').offset(skip).limit(take)
      let page = outer
      if (kind === 'nested') page = outer.with({ notes: next(hasMany(books, notes, second)) })
      if (kind === 'through') page = next(hasManyThrough(shelves, notes, {
        through: outer, throughTargetKey: second.targetKey, throughForeignKey: second.foreignKey,
      }))
      const rows = await db.query(source).orderBy(reverse ? 'owner' : 'tenant').orderBy('id').with({ page }).all()
      output.push(rows.map(row => row.page))
    } catch (err) {
      if (!bad) throw err
      const message = err.cause?.message ?? err.message
      assert.match(message, bad === 'missing' ? /Unknown column "missing"/ : /Relation key mismatch/)
      output.push('refused')
    }
  }
  console.log(JSON.stringify(output))
} finally {
  await db.close()
}
