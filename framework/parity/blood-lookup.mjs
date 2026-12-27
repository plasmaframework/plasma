// Development-only primary-key lookups through the pinned public API.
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

assert.ok(existsSync('.lookup-test') && existsSync('fixture.sqlite'))
const db = createSqliteDatabase({ filename: 'fixture.sqlite', foreignKeys: true })
const sources = {
  entries: { columns: { id: c.integer(), tag: c.text(), body: c.text() } },
  notes: { columns: { day: c.text(), body: c.text(), revision: c.integer() }, primaryKey: 'day' },
  shared: {
    columns: { day: c.text(), space: c.text(), body: c.text() },
    primaryKey: ['space', 'day'],
  },
  'in"box': { columns: { 'group key': c.text(), count: c.integer() }, primaryKey: 'group key' },
  scratch: { columns: { name: c.text() } },
  blobs: { columns: { token: c.binary(), label: c.text() }, primaryKey: 'token' },
}

const answer = []
try {
  for (const { name, probes } of JSON.parse(process.argv[2])) {
    assert.ok(Object.hasOwn(sources, name))
    let source
    try {
      source = table({ name, ...sources[name] })
    } catch (error) {
      assert.match(error.message, /must include an "id" column or an explicit primaryKey/)
      assert.equal(probes.length, 1)
      answer.push({ error: error.message, row: null })
      continue
    }
    const input = field => field.blob === null ? field.text ?? field.number : Uint8Array.from(field.blob)
    for (const { named, fields } of probes) {
      const key = named ? Object.fromEntries(fields.map(f => [f.name, input(f)])) : input(fields[0])
      try {
        const row = await db.find(source, key)
        answer.push({
          row: row === null ? null : Object.entries(row).map(([name, value]) => ({
            name, text: typeof value === 'string' ? value : null,
            number: typeof value === 'number' ? value : null,
            blob: value instanceof Uint8Array ? Array.from(value) : null,
          })),
          error: null,
        })
      } catch (error) {
        assert.match(error.message, /Composite primary keys require|Missing key/)
        answer.push({ error: error.message, row: null })
      }
    }
  }
  console.log(JSON.stringify(answer))
} finally {
  await db.close()
}
