import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSqliteDatabase as reference } from 'remix/data-table/sqlite'
import { createMigrationRegistry as registry } from 'remix/data-table/migrations'
import { createSqliteDatabase as local } from '../src/table-driver-sqlite.js'
import { createMigrationRegistry } from '../src/table-migrations-api.js'
import { createMigrationRunner } from '../src/table-migrations.js'

const pinRunner = (await import(new URL('./lib/migrations/runner.js', import.meta.resolve('@remix-run/data-table')))).createMigrationRunner
const journalTable = 'main.Review_History'
const first = { id: '01', name: 'récords', up: 'create table records(id integer primary key, title text)', down: 'drop table records' }
const second = { id: '02', name: 'seed', up: "insert into records values(1, 'first')", down: 'delete from records where id = 1' }
const third = { id: '03', name: 'empty', up: '\ufeff\n ', down: '' }
const input = [third, first, second]

async function compare(run) {
  async function trace(open, register) {
    const db = open({ filename: ':memory:' })
    try { return await run(db, register) }
    finally { await db.close() }
  }
  assert.deepEqual(await trace(local, createMigrationRegistry), await trace(reference, registry))
}

async function capture(call) {
  try { return await call() }
  catch (error) { return [error.name, error.message, error.code] }
}

async function state(db, entries, name = journalTable) {
  return (await db.migrationStatus(entries, { journalTable: name })).map(({ appliedAt, ...row }) => {
    if (row.status !== 'pending') {
      assert.ok(appliedAt instanceof Date)
      assert.ok(Number.isFinite(appliedAt.valueOf()))
    }
    return row
  })
}

test('SQLite registry migration plans, dry runs, batches, drift, orphans and inclusive rollback targets', async () => {
  await compare(async (db, register) => {
    const entries = register([second, first])
    const run = options => db.migrate(entries, { journalTable, ...options })
    const trace = [await state(db, entries), await run({ dryRun: true })]
    assert.equal(await db.hasTable({ name: 'Review_History' }), false)
    for (const options of [{ step: 0 }, { step: 2.5 }, { step: 1, to: '01' }, { to: 'missing' }]) {
      await assert.rejects(run(options))
      trace.push(await capture(() => run(options)))
    }
    assert.equal(await db.hasTable({ name: 'Review_History' }), false)
    trace.push(await run({ to: '01_récords' }), await state(db, entries))
    entries.register(third)
    trace.push(await run({}), await run({}), await state(db, entries, 'Review_History'))
    assert.deepEqual((await state(db, entries)).map(row => row.batch), [1, 2, 2])
    assert.equal((await db.exec('select count(*) as n from records')).rows[0].n, 1)
    const drift = [{ ...first, up: first.up + ';' }, second, third]
    trace.push(await state(db, drift), await capture(() => db.migrate(drift, { journalTable })))
    trace.push(await state(db, [first, third]), await capture(() => db.migrate([first, third], { journalTable })))
    assert.equal((await state(db, drift))[0].status, 'drifted')
    assert.equal((await state(db, [first, third]))[1].status, 'missing')
    const noDown = [first, { ...second, down: undefined }, third]
    trace.push(await capture(() => db.migrate(noDown, { journalTable, direction: 'down' })))
    assert.equal((await state(db, entries))[2].status, 'applied')
    trace.push(await run({ direction: 'down', to: '02_seed', dryRun: true }))
    trace.push(await db.migrate([third], { direction: 'down', journalTable, step: 1 }))
    trace.push(await run({ direction: 'down', to: '01' }), await state(db, entries))
    assert.equal(await db.hasTable({ name: 'records' }), false)
    return trace
  })
})

test('SQLite range comparisons use UTF-16 independently of locale ordering, fit bound IDs and disambiguate labels', async () => {
  await compare(async db => {
    const list = ["o'k", '𐀀', 'z', 'É', '_', '🚆', '\ue000', 'B', 'a', 'a_name'].map(id => ({ id, name: 'name', up: '', down: '' }))
    const trace = [await capture(() => db.migrate(list, { to: 'a_name' }))]
    assert.match(trace[0][1], /Ambiguous migration target/)
    for (const options of [{ dryRun: true, to: '🚆' }, { step: 2 }, { to: 'z' }, {}, { direction: 'down', step: 2 },
      { direction: 'down', to: '🚆' }, { direction: 'down' }]) {
      trace.push(await db.migrate(list, options), await state(db, list, 'data_table_migrations'))
    }
    return trace
  })
})

test('SQLite errors roll back both body and journal, directives can opt out and explicit modes win', async () => {
  await compare(async db => {
    const trace = []
    const none = ' -- Data-Table/Transaction : NONE \r\n'
    const duplicate = none + '-- data-table/transaction: auto\n'
    const broken = 'create table interrupted(id integer); insert into missing values (1);'
    const entry = { id: '04', name: 'test', up: broken }
    for (const descriptor of [
      entry, { ...entry, up: duplicate + broken }, { ...entry, up: duplicate + broken, transaction: 'required' },
      { ...entry, up: none + broken }
    ]) {
      const error = await capture(() => db.migrate([descriptor]))
      const present = await db.hasTable({ name: 'interrupted' })
      assert.equal(present, descriptor.up === none + broken)
      trace.push(error, present, await state(db, [descriptor], 'data_table_migrations'))
    }
    await db.executeScript('drop table interrupted')
    const withDown = { ...first, down: 'drop table records; insert into missing values(1)' }
    trace.push(await db.migrate([withDown]))
    trace.push(await capture(() => db.migrate([withDown], { direction: 'down' })))
    assert.equal(await db.hasTable({ name: 'records' }), true)
    assert.equal((await state(db, [first], 'data_table_migrations'))[0].status, 'applied')
    return trace
  })
})

test('successful and failed SQLite seeds run after migrations and reset validates inputs before wiping', async () => {
  await compare(async db => {
    const seen = []
    await db.reset({ migrations: [first], journalTable, async seed(session) {
      assert.equal(session, db)
      await session.executeScript(second.up)
    } })
    seen.push((await db.exec('select title from records')).rows[0].title)
    const reason = new Error('seed failed')
    await assert.rejects(db.reset({ migrations: [first], journalTable, async seed() { throw reason } }), error => error === reason)
    seen.push(await state(db, [first]), (await db.exec('select count(*) as n from records')).rows[0].n)
    return seen
  })
  const db = local({ filename: ':memory:' })
  try {
    await db.executeScript(first.up + ';' + second.up)
    for (const invalid of [
      { journalTable: ' ' }, { journalTable: 'bad\0table' }, { journalTable: 'temp.history' },
      { seed: 'file.sql' }, { migrations: [first, first] }, { migrations: [{ id: '01' }] },
      { migrations: [{ ...first, up: '-- data-table/transaction:none\n-- data-table/transaction:auto' }] }
    ]) {
      await assert.rejects(db.reset({ migrations: [first], ...invalid }))
      assert.equal((await db.exec('select title from records')).rows[0].title, 'first')
    }
  } finally { await db.close() }
})

test('SQLite journals quote names, detect legacy aliases and reject malformed rows before scripts execute', async () => {
  const db = local({ filename: ':memory:' })
  try {
    const name = 'history"; drop table keep; --'
    await db.executeScript('create table keep(item integer)')
    await db.migrate([first], { journalTable: name })
    assert.equal(await db.hasTable({ name: 'keep' }), true)
    assert.equal((await state(db, [first], name))[0].status, 'applied')
    await db.executeScript('alter table "history""; drop table keep; --" rename to "main.Review_History"')
    assert.deepEqual((await db.migrate([first], { journalTable })).applied, [])
    await db.executeScript('create table Review_History as select * from "main.Review_History"')
    await assert.rejects(state(db, [first]), /Ambiguous migration journal/)
    await db.executeScript('update Review_History set batch = 1.1')
    await assert.rejects(db.migrate(input, { journalTable: 'Review_History' }), /Invalid migration journal batch/)
    assert.equal((await db.exec('select count(*) as n from records')).rows[0].n, 0)
    await db.executeScript('update Review_History set batch=1; insert into Review_History select * from Review_History')
    await assert.rejects(state(db, [first], 'Review_History'), /Duplicate migration journal id/)
    await db.executeScript('create view "main.broken" as select * from missing_view_source')
    await assert.rejects(db.migrate([second], { journalTable: 'main.broken' }), /missing_view_source/)
    assert.equal(await db.hasTable({ name: 'broken' }), false)
    assert.equal((await db.exec('select count(*) as n from records')).rows[0].n, 0)
  } finally { await db.close() }
})

test('migration locks use the supplied driver, report rejected modes and preserve rollback and commit failures', async () => {
  async function replay(create) {
    const trace = []
    const fail = new Error('failure'), cleanup = new Error('rollback')
    let mode
    const token = { id: 'one' }
    const driver = {
      capabilities: { migrationLock: true, transactionalDdl: true },
      async execute({ operation, transaction }) {
        if (operation.sql.text.startsWith('insert')) {
          assert.equal(transaction, token)
          trace.push(['values', ...operation.sql.values])
          if (mode === 'write') throw fail
        }
        return { rows: [] }
      },
      async executeScript(sql, transaction) {
        if (sql.startsWith('create table if not exists')) return
        trace.push(['script', sql])
        assert.equal(transaction, token)
        if (mode === 'both') throw fail
      },
      async beginTransaction() { trace.push('begin'); return token },
      async rollbackTransaction(tx) { assert.equal(tx, token); trace.push('rollback'); if (mode === 'both') throw cleanup },
      async commitTransaction(tx) { assert.equal(tx, token); trace.push('commit'); if (mode === 'commit') throw fail }
    }
    const locked = {
      capabilities: driver.capabilities,
      async withMigrationLock(name, run) {
        trace.push(['lock', name])
        try { return await run(driver) } finally { trace.push('unlock') }
      }
    }
    const runner = create(locked, [first], { journalTable: 'locked_history' })
    trace.push(await runner.up())
    for (mode of ['write', 'commit', 'both']) {
      const error = await runner.up().catch(error => error)
      if (mode === 'both') {
        assert.ok(error instanceof AggregateError)
        assert.equal(error.cause, fail)
        assert.deepEqual(error.errors, [fail, cleanup])
      } else assert.equal(error, fail)
      trace.push(error.message)
    }
    trace.push(await capture(() => create(driver, [first]).up()))
    driver.capabilities.transactionalDdl = false
    trace.push(await capture(() => create(locked, [{ ...first, transaction: 'required' }]).up({ dryRun: true })))
    return trace
  }
  const trace = await replay(createMigrationRunner)
  assert.deepEqual(trace, await replay(pinRunner))
  assert.equal(trace.filter(event => event === 'rollback').length, 2)
  assert.equal(trace.filter(event => event === 'commit').length, 2)
  assert.equal(trace.filter(event => event === 'unlock').length, 5)
})

test('journal probes propagate outages and known permission failures without admitting a fresh migration', async () => {
  for (const create of [pinRunner, createMigrationRunner]) {
    const outage = new Error('offline')
    let calls = 0
    const driver = { async execute() { calls++; throw outage } }
    await assert.rejects(create(driver, input).status(), error => error === outage)
    assert.equal(calls, 2)
  }
  const denied = Object.assign(new Error('permissions'), { code: '42501' })
  const driver = { dialect: 'postgres', async execute() { throw denied } }
  await assert.rejects(createMigrationRunner(driver, input).status(), error => error === denied)
})

test('changing pending migration scripts cannot change the SQL or journal after dispatch', async () => {
  for (const open of [reference, local]) {
    const db = open({ filename: ':memory:' })
    try {
      const change = { ...first }
      const altered = 'create table altered(id integer primary key)'
      for (const method of ['migrate', 'reset']) {
        change.up = first.up
        const pending = method === 'reset' ? db.reset({ migrations: [change] }) : db.migrate([change])
        change.up = altered
        await pending
        // The pinned runner retains caller-owned descriptor references.
        assert.equal(await db.hasTable({ name: 'records' }), open === local, method)
        assert.equal(await db.hasTable({ name: 'altered' }), open === reference, method)
        const expected = open === local ? 'applied' : 'drifted'
        const checking = { ...first }
        const status = db.migrationStatus([checking])
        checking.up = altered
        assert.equal((await status)[0].status, 'applied')
        assert.equal((await db.migrationStatus([first]))[0].status, expected)
      }
    } finally { await db.close() }
  }
})
