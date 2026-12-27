// One isolated call per reopen. Only the test driver supplies SQL or creates
// the working directory, never the application or its database.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createSqliteDatabase } from 'remix/data-table/sqlite'
import { createMigrationRegistry } from 'remix/data-table/migrations'

for (const [name, version] of [
  ['remix', '3.5.0'],
  ['@remix-run/data-table', '1.2.1'],
  ['@remix-run/data-table-sqlite', '1.1.2'],
]) {
  const url = new URL('./node_modules/' + name + '/package.json', import.meta.url)
  assert.equal(JSON.parse(readFileSync(url)).version, version)
}

assert.ok(existsSync('.migration-test'))
const { entries, action, journal, dry, to, step } = JSON.parse(process.argv[2])
const db = createSqliteDatabase({ filename: 'fixture.sqlite', foreignKeys: true })
try {
  const registry = createMigrationRegistry(
    entries.map(({ id, name, up, down }) => ({ id, name, up, down: down ?? undefined })),
  )
  const options = { journalTable: journal }
  if (action === 'status') {
    const statuses = await db.migrationStatus(registry, options)
    for (const row of statuses) {
      if (row.status !== 'pending') {
        assert.ok(row.appliedAt instanceof Date && Number.isFinite(row.appliedAt.valueOf()))
      }
    }
    console.log(JSON.stringify(statuses))
  } else {
    options.direction = action
    options.dryRun = dry
    if (to != null) options.to = to
    if (step != null) options.step = step
    console.log(JSON.stringify(await db.migrate(registry, options)))
  }
} catch (error) {
  if (error.name === 'AssertionError') throw error
  console.log(JSON.stringify({ error: error.message }))
} finally {
  await db.close()
}
