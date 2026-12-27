// Exercise the public Remix terminals on a disposable SQLite database.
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

assert.ok(existsSync('.counts-test') && existsSync('fixture.sqlite'))
const db = createSqliteDatabase({ filename: 'fixture.sqlite', foreignKeys: true })
const inbox = table({
  name: 'in"box',
  columns: {
    id: c.integer(), team: c.text(), 'due day': c.text(), 'score"raw': c.decimal(9, 2),
    rank: c.integer(), token: c.binary(), opened: c.text(),
  },
})

function value(field) {
  if (field.blob !== null) return Uint8Array.from(field.blob)
  return field.text ?? field.number ?? field.real
}

async function answer(input, terminal) {
  try {
    let query = db.query(inbox)
    for (const f of input.filter) query = query.where({ [f.name]: value(f) })
    if (input.paged) {
      query = query.select('id').orderBy('id').limit(0).offset(3000)
      assert.deepEqual(await query.all(), [])
    }
    const result = terminal === 'count' ? await query.count() : await query.exists()
    assert.equal(typeof result, terminal === 'count' ? 'number' : 'boolean')
    return { value: result, error: null }
  } catch (error) {
    const message = error.cause?.message ?? error.message
    assert.match(message, /unknown predicate column|no such column/i)
    return { value: null, error: message }
  }
}

try {
  const answers = []
  for (const input of JSON.parse(process.argv[2])) {
    answers.push({ count: await answer(input, 'count'), exists: await answer(input, 'exists') })
  }
  console.log(JSON.stringify(answers))
} finally {
  await db.close()
}
