// Compare actual .select(...names) and .select({ alias: name }) calls on
// both public query terminals. Only this development driver imports Remix.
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

assert.ok(existsSync('.projection-test') && existsSync('fixture.sqlite'))
const db = createSqliteDatabase({ filename: 'fixture.sqlite', foreignKeys: true })
const inbox = table({
  name: 'in"box',
  columns: {
    id: c.integer(), 'rank"by': c.integer(), opened: c.text(),
    'mail title': c.text(), score: c.decimal(7, 2), badge: c.binary(),
  },
})
const shared = table({
  name: 'shared', columns: { day: c.text(), team: c.integer(), entry: c.text() },
  primaryKey: ['team', 'day'],
})
const notes = table({
  name: 'notes', columns: { day: c.text(), body: c.text() }, primaryKey: 'day',
})
const sources = { page: inbox, key: inbox, pair: shared, day: notes }

function cells(row) {
  return Object.entries(row).map(([name, value]) => ({
    name,
    text: typeof value === 'string' ? value : null,
    integer: Number.isInteger(value) ? value : null,
    real: typeof value === 'number' && !Number.isInteger(value) ? value : null,
    blob: value instanceof Uint8Array ? Array.from(value) : null,
  }))
}

const answers = []
try {
  for (const { mode, fields, aliases, id, day, named, limit, offset } of JSON.parse(process.argv[2])) {
    assert.ok(Object.hasOwn(sources, mode))
    try {
      let query = db.query(sources[mode])
      if (fields) {
        query = aliases
          ? query.select(Object.fromEntries(fields.map(f => [f.name, f.source])))
          : query.select(...fields.map(f => f.source))
      }
      let rows
      if (mode === 'page') {
        rows = await query.where({ opened: null }).orderBy('rank"by', 'desc')
          .orderBy('id').limit(limit).offset(offset).all()
      } else {
        let key = mode === 'key' ? id : day
        if (named) key = mode === 'pair' ? { day, team: id } : { day }
        const row = await query.find(key)
        rows = row === null ? [] : [row]
      }
      answers.push({ error: null, rows: rows.map(cells) })
    } catch (error) {
      const reason = error.cause?.message ?? error.message
      assert.match(reason, /no such column|syntax error|Composite primary keys require an object value/i)
      answers.push({ error: reason, rows: null })
    }
  }
  console.log(JSON.stringify(answers))
} finally {
  await db.close()
}
