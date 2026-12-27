// Exercise Remix's two SQLite predicates. The richer metadata is a separate
// comparison against SQL through db.exec(), not additional Remix methods.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createSqliteDatabase } from 'remix/data-table/sqlite'

for (const [name, version] of [
  ['remix', '3.5.0'],
  ['@remix-run/data-table', '1.2.1'],
  ['@remix-run/data-table-sqlite', '1.1.2'],
]) {
  const url = new URL('./node_modules/' + name + '/package.json', import.meta.url)
  assert.equal(JSON.parse(readFileSync(url)).version, version)
}

assert.ok(existsSync('.schema-test') && existsSync('fixture.sqlite'))
const db = createSqliteDatabase({ filename: 'fixture.sqlite', foreignKeys: true })
async function checked(call) {
  try {
    return await call()
  } catch (error) {
    assert.match(error.message, /no such table|unknown database/i)
    return null
  }
}

async function pragma(name, identifier) {
  const quoted = '"' + identifier.replaceAll('"', '""') + '"'
  const { rows } = await db.exec('PRAGMA main.' + name + '(' + quoted + ')')
  return rows
}

async function describe(name) {
  const columns = (await pragma('table_info', name)).map(r => ({
    name: r.name, declared_type: r.type, not_null: Boolean(r.notnull),
    default_sql: r.dflt_value, primary_key: r.pk,
  }))
  const indexes = []
  for (const ix of await pragma('index_list', name)) {
    const terms = (await pragma('index_info', ix.name)).map(r => ({ cid: r.cid, name: r.name }))
    indexes.push({
      name: ix.name, is_unique: Boolean(ix.unique), origin: ix.origin,
      partial: Boolean(ix.partial), terms,
    })
  }
  indexes.sort((a, b) => Buffer.compare(Buffer.from(a.name), Buffer.from(b.name)))
  const foreign_keys = (await pragma('foreign_key_list', name)).map(r => ({
    id: r.id, position: r.seq, parent_table: r.table, column: r.from,
    parent_column: r.to, on_update: r.on_update, on_delete: r.on_delete, match_rule: r.match,
  }))
  return { name, columns, indexes, foreign_keys }
}

try {
  const checks = []
  for (const { name, schema, column } of JSON.parse(process.argv[2])) {
    const ref = schema ? { name, schema } : { name }
    checks.push({
      table: await checked(() => db.hasTable(ref)),
      column: await checked(() => db.hasColumn(ref, column)),
    })
  }
  const tables = []
  const { rows } = await db.exec("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name")
  for (const row of rows) {
    if (!/^sqlite_/i.test(row.name)) tables.push(await describe(row.name))
  }
  console.log(JSON.stringify({ checks, tables }))
} finally {
  await db.close()
}
