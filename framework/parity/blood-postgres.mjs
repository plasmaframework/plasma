// Only the disposable PostgreSQL harness launches this development oracle.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { column as c, table } from 'remix/data-table'
import { createPostgresDatabase } from 'remix/data-table/postgres'
import { createMigrationRegistry } from 'remix/data-table/migrations'

for (const [name, version] of [
  ['remix', '3.5.0'], ['@remix-run/data-table', '1.2.1'],
  ['@remix-run/data-table-postgres', '1.0.3'], ['pg', '8.23.1'],
]) {
  const path = new URL('./node_modules/' + name + '/package.json', import.meta.url)
  assert.equal(JSON.parse(readFileSync(path)).version, version)
}

const connectionString = process.env.PLASMA_PG_FIXTURE
assert.ok(existsSync('.plasma-postgres-test'))
assert.match(connectionString, /^postgresql:\/\/plasma_fixture:[a-f0-9]+@127\.0\.0\.1:\d+\/plasma_reference\?sslmode=disable$/)
const db = createPostgresDatabase({ connectionString, max: 1, connectionTimeoutMillis: 5000 })
assert.equal(db.capabilities.savepoints, true)
assert.equal(db.capabilities.returning, true)

function field([name, value]) {
  const number = typeof value === 'number'
  return {
    name, text: typeof value === 'string' ? value : null,
    number: number && Number.isInteger(value) ? value : null,
    real: number && !Number.isInteger(value) ? value : null,
    flag: typeof value === 'boolean' ? value : null,
    blob: value instanceof Uint8Array ? [...value] : null,
  }
}
const row = item => Object.entries(item).map(field)
const cell = item => item.blob == null
  ? item.text ?? item.number ?? item.real ?? item.flag ?? null : Buffer.from(item.blob)
const pairs = fields => Object.fromEntries(fields.map(f => [f.name, cell(f)]))
const sources = {
  'No"tes': table({
    name: 'Work.No"tes',
    columns: { id: c.integer(), title: c.text(), done: c.boolean(), token: c.binary(), note: c.text().nullable() },
  }),
  Labels: table({
    name: 'Work.Labels',
    columns: { room: c.text(), 'part no': c.integer(), label: c.text() },
    primaryKey: ['part no', 'room'],
  }),
}
function code(error) {
  for (let e = error; e; e = e.cause) {
    if (/^[A-Z0-9]{5}$/.test(e.code)) return 'SQLSTATE ' + e.code
    if (/update\(\) failed to find row/.test(e.message)) return 'Missing update row'
    if (e.message === 'Requested rollback') return e.message
  }
  throw error
}

async function transaction(kind) {
  const insert = (target, label) => target.exec('insert into events(label) values ($1)', [label])
  const options = { readOnly: kind === 'readonly', isolationLevel: 'serializable' }
  return db.transaction(async tx => {
    if (kind === 'isolation') {
      return (await tx.exec('show transaction_isolation')).rows.map(row)
    }
    if (kind === 'deferred') {
      await tx.exec("insert into refs(label) values ('missing')")
    } else if (kind === 'ddl-rollback') {
      await tx.exec('create table transient(id integer)')
      throw Error('Requested rollback')
    } else if (kind === 'nested') {
      await insert(tx, 'outer')
      await assert.rejects(tx.transaction(async child => {
        await insert(child, 'lost')
        await insert(child, 'outer')
      }), error => code(error) === 'SQLSTATE 23505')
      await tx.transaction(child => insert(child, 'inner'))
      await insert(tx, 'tail')
    } else {
      await insert(tx, kind)
      if (kind === 'rollback') throw Error('Requested rollback')
    }
    return []
  }, options)
}

async function migrate({ action, entries, journal, dry, step, to }) {
  const migrations = createMigrationRegistry(entries.map(entry => ({ ...entry, down: entry.down ?? undefined })))
  const options = { journalTable: journal }
  if (action === 'status') return db.migrationStatus(migrations, options)
  options.direction = action
  options.dryRun = dry
  if (step != null) options.step = step
  if (to != null) options.to = to
  return db.migrate(migrations, options)
}

async function run({ kind, sql, values, keys, schema, name }) {
  const out = { rows: [], count: null, flag: null, error: null, migration: null }
  try {
    if (kind === 'migration') {
      out.migration = JSON.stringify(await migrate(JSON.parse(sql)))
    } else if (kind === 'raw' || kind === 'one' || kind === 'exec') {
      const result = await db.exec(sql, values.map(cell))
      if (kind === 'exec') out.count = result.affectedRows
      else out.rows = result.rows.map(row)
    } else if (kind === 'exists') {
      out.flag = await db.hasTable({ schema, name })
    } else if (kind === 'column') {
      out.flag = await db.hasColumn({ schema, name }, sql)
    } else if (['create', 'find', 'update', 'delete'].includes(kind)) {
      const source = sources[name]
      assert.ok(source)
      const key = keys.length === 1 ? cell(keys[0]) : pairs(keys)
      if (kind === 'create') out.rows = [row(await db.create(source, pairs(values), { returnRow: true }))]
      if (kind === 'update') out.rows = [row(await db.update(source, key, pairs(values)))]
      if (kind === 'delete') out.flag = await db.delete(source, key)
      if (kind === 'find') {
        const result = await db.find(source, key)
        if (result) out.rows = [row(result)]
      }
    } else {
      assert.ok(['commit', 'rollback', 'nested', 'readonly', 'ddl-rollback', 'deferred', 'isolation'].includes(kind))
      out.rows = await transaction(kind)
    }
  } catch (error) {
    if (kind === 'migration' && !error.code && !error.cause) out.error = error.message
    else out.error = code(error)
  }
  return out
}

try {
  const results = []
  for (const input of JSON.parse(process.argv[2])) results.push(await run(input))
  console.log(JSON.stringify(results))
} finally {
  await db.close()
}
