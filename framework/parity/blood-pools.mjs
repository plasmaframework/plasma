// Used only by tests/database_pools.py with fresh databases and a one-run CA.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { isIPv4 } from 'node:net'
import { lookup } from 'node:dns/promises'
import { createPostgresDatabase } from 'remix/data-table/postgres'
import { createMysqlDatabase } from 'remix/data-table/mysql'
import { createMigrationRegistry } from 'remix/data-table/migrations'

const [driver, phase] = process.argv.slice(2)
assert.ok(existsSync('.plasma-pool-test'))
assert.ok(['mysql', 'postgres'].includes(driver))
assert.ok(['seed', 'check'].includes(phase))
assert.equal(JSON.parse(readFileSync(new URL('./node_modules/remix/package.json', import.meta.url))).version, '3.5.0')
const mysql = driver === 'mysql'
const host = process.env.PLASMA_POOL_HOST
const port = Number(process.env.PLASMA_POOL_PORT)
const password = process.env.PLASMA_POOL_PASSWORD
assert.match(password, /^[a-f0-9]{48}$/)
assert.ok(Number.isInteger(port) && port > 1023 && port < 65536)
const ips = await lookup(host, { all: true })
assert.ok(ips.length && ips.every(({ address }) => isIPv4(address) && address.startsWith('127.')))
const migrations = createMigrationRegistry([
  { id: '001', name: 'stories', up: 'CREATE TABLE stories (id integer PRIMARY KEY)', down: 'DROP TABLE stories' },
  { id: '002', name: 'note', up: 'INSERT INTO stories VALUES (7)', down: 'DELETE FROM stories WHERE id = 7' },
])

function connect(database, roots) {
  const ssl = { ca: readFileSync(roots, 'utf8'), rejectUnauthorized: true }
  const config = { host, port, password, user: 'plasma_fixture', database }
  return mysql
    ? createMysqlDatabase({ ...config, ssl: { ...ssl, verifyIdentity: true }, connectionLimit: 2, connectTimeout: 5000 })
    : createPostgresDatabase({ ...config, ssl, max: 2, connectionTimeoutMillis: 5000 })
}

if (phase === 'seed') {
  const untrusted = connect('plasma_reference', 'unrelated.pem')
  try {
    await assert.rejects(untrusted.exec('SELECT 1'))
  } finally {
    await untrusted.close()
  }
}

for (const name of ['plasma_reference', 'plasma_candidate']) {
  const db = connect(name, 'ca.pem')
  try {
    const tls = await db.exec(mysql ? "SHOW SESSION STATUS LIKE 'Ssl_cipher'" : 'SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()')
    assert.ok(mysql ? tls.rows[0].Value : tls.rows[0].ssl)
    if (phase === 'seed') {
      assert.equal((await db.migrate(migrations, { step: 1 })).applied.length, 1)
      if (name === 'plasma_candidate') continue
      assert.equal((await db.migrate(migrations)).applied.length, 1)
      assert.equal((await db.migrate(migrations)).applied.length, 0)
      const id = async tx => Number((await tx.exec(mysql ? 'SELECT CONNECTION_ID() AS id' : 'SELECT pg_backend_pid() AS id')).rows[0].id)
      await db.exec("INSERT INTO events VALUES ('persisted')")
      await db.exec("INSERT INTO events VALUES ('single')")
      await db.transaction(async tx => {
        const outer = await id(tx)
        await tx.exec("INSERT INTO events VALUES ('once')")
        await assert.rejects(tx.transaction(async child => {
          assert.equal(await id(child), outer)
          await child.exec("INSERT INTO events VALUES ('undo')")
          throw Error('Undo')
        }), /Undo/)
        await tx.exec("INSERT INTO events VALUES ('twice')")
      })
      // Both transactions must own a distinct connection at the same time.
      const barrier = Promise.withResolvers()
      let waiting = 0
      const worker = () => db.transaction(async tx => {
        const client = await id(tx)
        if (++waiting === 2) barrier.resolve()
        await barrier.promise
        return client
      })
      const [a, b] = await Promise.all([worker(), worker()])
      assert.notEqual(a, b)
    } else {
      const status = await db.migrationStatus(migrations)
      assert.deepEqual(status.map(r => [r.status, r.batch]), [['applied', 1], ['applied', 2]])
      assert.deepEqual((await db.exec('SELECT label FROM events ORDER BY label')).rows.map(r => r.label),
        ['once', 'persisted', 'single', 'twice'])
      assert.equal((await db.migrate(migrations, { direction: 'down', step: 1 })).reverted.length, 1)
      assert.deepEqual((await db.exec('SELECT * FROM stories')).rows, [])
      assert.equal((await db.migrate(migrations)).applied.length, 1)
    }
  } finally {
    await db.close()
  }
}
