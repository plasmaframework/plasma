// Development oracle for tests/packages.py. The pinned Cirrus benchmark
// uses the Fetch standard for outgoing requests and Remix for server routing.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createSqliteDatabase } from 'remix/data-table/sqlite'
import { sql } from 'remix/data-table'

for (const [name, version] of [
  ['remix', '3.5.0'],
  ['@remix-run/data-table', '1.2.1'],
  ['@remix-run/data-table-sqlite', '1.1.2'],
]) {
  const path = new URL(`./node_modules/${name}/package.json`, import.meta.url)
  assert.equal(JSON.parse(readFileSync(path)).version, version)
}
const url = 'https://inventory.example.test/items'
const item = { id: 1, name: "Kelly's ☁" }
const request = new Request(url, {
  method: 'POST',
  body: JSON.stringify(item),
  headers: { 'Content-Type': 'application/json' },
})
request.headers.append('X-Group', '  central ')
request.headers.append('x-group', 'west')
const response = Response.json(await request.json(), { status: 201 })
const missing = new Response('unknown', { status: 404 })
const saved = await response.json()
assert.throws(() => new Request(url, { method: 'GET', body: '' }), TypeError)
assert.throws(() => request.headers.set('X-Group', 'bad\r\nheader'), TypeError)
await assert.rejects(() => new Response('invalid').json(), SyntaxError)

const db = createSqliteDatabase({ filename: ':memory:', foreignKeys: true })
try {
  const [{ foreign_keys }] = (await db.exec('PRAGMA foreign_keys')).rows
  const [{ timeout }] = (await db.exec('PRAGMA busy_timeout')).rows
  await db.executeScript(`
    CREATE TABLE items(id INTEGER PRIMARY KEY, name TEXT UNIQUE);
    CREATE TABLE purchases(id INTEGER REFERENCES items(id) DEFERRABLE INITIALLY DEFERRED);
  `)
  const report = await db.transaction(async (tx) => {
    await tx.exec(sql`INSERT INTO items VALUES (${saved.id}, ${saved.name})`)
    await assert.rejects(
      tx.transaction(async (child) => {
        await child.exec("INSERT INTO items VALUES (2, 'middle')")
        await child.exec('CREATE TABLE transient(id INTEGER)')
        throw new Error('undo child')
      }),
      /undo child/,
    )
    await tx.transaction((child) => child.exec("INSERT INTO items VALUES (3, 'last')"))
    return 'committed'
  })
  await assert.rejects(
    db.transaction(async (tx) => {
      await tx.exec("INSERT INTO items VALUES (4, 'rolled back')")
      throw new Error('undo parent')
    }),
    /undo parent/,
  )
  await assert.rejects(db.transaction((tx) => tx.exec('INSERT INTO purchases VALUES (99)')))
  await db.transaction((tx) => tx.exec('INSERT INTO purchases VALUES (3)'))
  assert.equal(await db.hasTable({ name: 'transient' }), false)
  const rows = (await db.exec('SELECT id, name FROM items ORDER BY id')).rows
  const orders = (await db.exec('SELECT id FROM purchases')).rows
  const blob = new Uint8Array([0, 255, 39])
  const [typed] = (await db.exec(sql`SELECT ${blob} AS data, ${-3.75} AS price, ${null} AS empty`)).rows
  // Check the SQLite types and lengths. The actual values vary between calls.
  const [sample] = (await db.exec(sql`SELECT typeof(random()) AS kind, length(randomblob(${17})) AS bytes,
    length(randomblob(0)) AS minimum`)).rows
  assert.deepEqual(sample, { kind: 'integer', bytes: 17, minimum: 1 })
  const [clock] = (await db.exec('SELECT CURRENT_TIMESTAMP AS stamp')).rows
  assert.deepEqual(rows, [item, { id: 3, name: 'last' }])
  assert.deepEqual(orders, [{id: 3}])
  assert.deepEqual(typed, {data: blob, price: -3.75, empty: null})
  console.log(JSON.stringify({
    status: response.status, ok: response.ok, missing: missing.status, missingOk: missing.ok,
    content: request.headers.get('content-type'), group: request.headers.get('x-group'),
    foreign_keys, timeout, report, rows, purchase: orders[0].id, data: [...typed.data],
    price: typed.price, isNull: typed.empty === null, stamp: clock.stamp, sample,
  }))
} finally {
  await db.close()
}
