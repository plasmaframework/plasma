import assert from 'node:assert/strict'
import {existsSync,mkdtempDisposableSync,readFileSync,symlinkSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {test} from 'node:test'
import {tableMetadataKey as referenceKey} from 'remix/data-table'
import {createSqliteDatabase as referenceDatabase} from 'remix/data-table/sqlite'
import {SqliteDatabaseDriver as Reference} from './node_modules/@remix-run/data-table-sqlite/dist/lib/driver.js'
import {tableMetadataKey} from '../src/table-common.js'
import {SqliteDatabaseDriver as Local} from '../src/table-driver-sqlite-client.js'
import {createSqliteDatabase} from '../src/table-driver-sqlite.js'

const table = {name:'items',schema:'main'}
const schema = 'create table items(id integer primary key,label text unique,active integer,stamp text)'
function raw(db,text,values = [],transaction) {
  return db.execute({operation:{kind:'raw',sql:{text,values}},transaction})
}

async function exercise(Driver,file) {
  const db = new Driver({filename:file,foreignKeys:true,busyTimeout:23})
  const key = Driver === Local ? tableMetadataKey : referenceKey
  const source = {[key]:{name:'items',primaryKey:['id']}}
  const out = [db.dialect,db.capabilities]
  const exec = async (kind,plan = {}) => {
    const operation = {kind,table:source,select:'*',joins:[],where:[],groupBy:[],having:[],orderBy:[],...plan}
    out.push(db.compileSql(operation),await db.execute({operation}))
  }
  try {
    assert.ok(Object.isFrozen(db.capabilities))
    out.push(await raw(db,'pragma foreign_keys'),await raw(db,'pragma busy_timeout'))
    await db.executeScript(schema)
    assert.equal(await db.hasTable(table),true)
    assert.equal(await db.hasColumn(table,'id'),true)
    assert.equal(await db.hasColumn(table,'ID'),false)
    await exec('insertMany',{values:[],returning:'*'})
    await exec('insert',{values:{label:'x',active:false,stamp:new Date(0)}})
    await exec('insertMany',{values:[{label:"? '",active:true},{label:'☀',stamp:new Date(12)}],returning:'*'})
    await exec('insert',{values:{},returning:'*'})
    await exec('upsert',{values:{id:1,label:'ignored'},update:{},returning:'*'})
    await exec('upsert',{values:{id:1,label:'edited'},returning:['label']})
    await exec('select',{limit:2,offset:1,orderBy:[{column:'id',direction:'desc'}]})
    await exec('exists')
    await exec('count')
    await exec('update',{changes:{active:true},returning:['id']})
    await assert.rejects(raw(db,'select ?',[new Date(NaN)]),/valid dates/)
    await assert.rejects(raw(db,'select ?',[{}]),/Date or typed array/)
    await assert.rejects(raw(db,'insert into items (label) values (?)',['edited']),/UNIQUE/)
    out.push(await raw(db,'select hex(?) as bytes, ? as nil, ? as enabled',[new Uint8Array([0,255]),undefined,true]))
    const tx = await db.beginTransaction({isolationLevel:'read uncommitted'})
    await assert.rejects(db.wipe(),/cannot wipe while transactions are open/)
    assert.throws(() => db.close(),/cannot close while transactions are open/)
    await db.createSavepoint(tx,'start"here')
    await db.executeScript('alter table items add column extra text',tx)
    assert.ok(await db.hasColumn(table,'extra',tx))
    await db.rollbackToSavepoint(tx,'start"here')
    await db.releaseSavepoint(tx,'start"here')
    await db.commitTransaction(tx)
    await assert.rejects(db.commitTransaction(tx),/Unknown transaction token: tx_1/)
    const tx2 = await db.beginTransaction()
    await db.executeScript('drop table items',tx2)
    await db.rollbackTransaction(tx2)
    assert.equal(await db.hasColumn(table,'extra'),false)
    await exec('delete',{returning:'*'})
    await db.wipe()
    assert.equal(await db.hasTable(table),false)
    out.push(await raw(db,'pragma foreign_keys'),await raw(db,'pragma busy_timeout'))
    for (const [type,values] of [
      ['json',['{"n":2}','bad','false',null]],['boolean',[1,0,2n,0n,'1',null]],
      ['timestamp',['2025-01-01 00:00:00','2025-01-01 01:02:03.400','2025-02-29 00:00:00','2025-01-01T00:00:00Z']]
    ]) out.push(values.map(value => db.decodeValue(value,{type})))
    db.close()
    await assert.rejects(db.hasTable(table),/SQLite database is closed/)
    return out
  } finally { db.close() }
}

test('SQLite in memory and on private disk preserves writes, savepoints, probes, values and connection settings', async t => {
  const directory = mkdtempDisposableSync(join(tmpdir(),'plasma-sqlite-'))
  t.after(() => directory.remove())
  for (const memory of [true,false]) {
    const expected = await exercise(Reference,memory ? ':memory:' : join(directory.path,'pin.db'))
    assert.deepEqual(await exercise(Local,memory ? ':memory:' : join(directory.path,'local.db')),expected)
  }
})

test('borrowed SQLite clients preserve reader precedence and retire uncertain transactions without closing the owner', async () => {
  async function probe(Driver,errors) {
    const handle = new DatabaseSync(':memory:'), calls = []
    const driver = new Driver({
      exec(text) {
        calls.push(text)
        if (errors.includes(text)) throw new Error('forced ' + text)
        handle.exec(text)
      },
      prepare(text) {
        const statement = handle.prepare(text)
        if (text.includes('reader')) return {reader:true,all:statement.all.bind(statement),columns:assert.fail}
        if (text.includes('names')) return {columnNames:['id'],all:statement.all.bind(statement)}
        if (text.includes('write')) return {run:statement.run.bind(statement),get columnNames(){throw new Error('missing')}}
        return statement
      },
      close:assert.fail
    })
    try {
      await driver.executeScript(schema)
      await raw(driver,'/*write*/ insert into items (label) values (?)',['a'])
      for (const hint of ['reader','names']) calls.push(await raw(driver,'/*'+hint+'*/select id from items'))
      await assert.rejects(driver.wipe(),/requires config-based construction/)
      const tx = await driver.beginTransaction()
      const end = errors.includes('commit') ? 'commitTransaction' : 'rollbackTransaction'
      await assert.rejects(driver[end](tx),error => {
        calls.push([error.name,error.message,error.cause?.message,error.errors?.map(item => item.message)])
        return true
      })
      driver.close()
      if (errors.includes('rollback')) await assert.rejects(driver.hasTable(table),/closed/)
      else assert.ok(await driver.hasTable(table))
      assert.ok(handle.prepare('select 1').get())
      return calls
    } finally { handle.close() }
  }
  for (const failures of [['commit'],['rollback'],['commit','rollback']]) {
    assert.deepEqual(await probe(Local,failures),await probe(Reference,failures))
  }
})

test('owned SQLite reset validates paths, sidecars and transaction identity before mutation', async t => {
  const directory = mkdtempDisposableSync(join(tmpdir(),'plasma-sqlite-'))
  t.after(() => directory.remove())
  const filename = join(directory.path,'owned.db'), other = join(directory.path,'other.db')
  const config = {filename}
  const db = new Local(config)
  const peer = new Local({filename:':memory:'})
  try {
    const token = await db.beginTransaction(), second = await peer.beginTransaction()
    await assert.rejects(db.rollbackTransaction(second),/Unknown transaction/)
    await assert.rejects(db.executeScript('select 1',{...token}),/Unknown transaction/)
    await db.rollbackTransaction(token)
    await peer.rollbackTransaction(second)
    await db.executeScript(schema)
    writeFileSync(other,'untouched')
    config.filename = other
    await db.wipe()
    assert.equal(readFileSync(other,'utf8'),'untouched')
    assert.equal(await db.hasTable(table),false)
    assert.throws(() => new Local({filename,busyTimeout:'0; select 1'}),/busy timeout/)
    if (process.platform !== 'win32') {
      symlinkSync(other,filename + '-wal')
      await assert.rejects(db.wipe(),/regular SQLite file/)
      assert.ok(existsSync(filename))
      assert.throws(() => new Local({filename:filename + '-wal'}),/regular SQLite file/)
    }
  } finally { db.close(); peer.close() }
})

const seeded = schema + '; insert into items(id) values(1)'
const selectIds = 'select id from items order by id'
const conflict = 'insert or rollback into items(id) values(2),(1)'
const nextWrite = 'insert into items(id) values(3)'

function describe(error) {
  if (!error) return
  return {
    message:error.message,code:error.errcode,
    errors:error.errors?.map(describe),cause:error.errors ? undefined : describe(error.cause)
  }
}

test('a caught conflict may continue after ABORT but must never write in autocommit after ROLLBACK', async () => {
  async function run(create,clause,nested) {
    const owner = new DatabaseSync(':memory:')
    const db = create(owner)
    try {
      owner.exec(seeded)
      let caught,failed
      const work = tx => tx.exec(conflict.replace('rollback',clause))
      try {
        await db.transaction(async tx => {
          try { await (nested ? tx.transaction(work) : work(tx)) }
          catch (error) { caught = describe(error) }
          await tx.exec(nextWrite)
        })
      } catch (error) { failed = describe(error) }
      const rows = () => owner.prepare(selectIds).all().map(row => row.id)
      const result = {caught,failed,ids:rows()}
      assert.equal(owner.isTransaction,false)
      if (create === createSqliteDatabase) {
        await db.transaction(tx => tx.exec('insert into items(id) values(4)'))
        assert.deepEqual(rows(),[...result.ids,4])
      }
      return result
    } finally {
      await db.close()
      assert.equal(owner.isOpen,true)
      owner.close()
    }
  }
  for (const nested of [false,true]) {
    const aborted = await run(referenceDatabase,'abort',nested)
    assert.equal(aborted.failed,undefined)
    assert.deepEqual(aborted.ids,[1,3])
    assert.deepEqual(await run(createSqliteDatabase,'abort',nested),aborted)
    const pin = await run(referenceDatabase,'rollback',nested)
    assert.deepEqual(pin.ids,[1,3])
    assert.equal(pin.failed.message,'SQLite commit and rollback both failed')
    const local = await run(createSqliteDatabase,'rollback',nested)
    assert.deepEqual(local.caught,pin.caught)
    assert.deepEqual(local.ids,[1])
    assert.equal(local.failed.message,'Database transaction and rollback both failed')
    assert.match(local.failed.errors[0].cause.message,/SQLite transaction has ended/)
    assert.deepEqual(local.failed.errors[1],pin.failed.errors[1])
  }
})

test('trigger rollback preserves errors, committed memory data and rejects work through every live handle', async () => {
  const setup = seeded + "; create trigger stop before insert on items when new.id = 2 begin select raise(rollback,'rejected'); end"
  const script = 'insert into items(id) values(2);' + nextWrite
  const pin = referenceDatabase({filename:':memory:'})
  const db = createSqliteDatabase({filename:':memory:'})
  try {
    await pin.executeScript(setup)
    await db.executeScript(setup)
    const failure = driver => driver.transaction(tx => tx.executeScript(script)).then(assert.fail,describe)
    const expected = await failure(pin)
    assert.equal(expected.errors[0].message,'rejected')
    assert.deepEqual(await failure(db),expected)
    assert.equal(await pin.hasTable(table),false)
    assert.equal(await db.hasTable(table),true)
    const ended = /SQLite transaction has ended/
    await assert.rejects(db.transaction(async tx => {
      await assert.rejects(tx.executeScript(script),/rejected/)
      for (const handle of [db,tx]) {
        await assert.rejects(handle.executeScript(nextWrite),ended)
        await assert.rejects(handle.hasTable(table),ended)
        await assert.rejects(handle.hasColumn(table,'label'),ended)
        await assert.rejects(handle.transaction(inner => inner.exec(nextWrite)),ended)
      }
    }),error => {
      assert.equal(error.message,'SQLite commit and rollback both failed')
      assert.deepEqual(describe(error.errors[1]),expected.errors[1])
      return true
    })
    await db.transaction(tx => tx.exec('insert into items(id) values(4)'))
    assert.deepEqual((await db.exec(selectIds)).rows.map(row => row.id),[1,4])
  } finally { await db.close(); await pin.close() }
})

test('a transaction opened by the SQLite owner after a rollback belongs to the owner', async () => {
  const owner = new DatabaseSync(':memory:')
  const db = createSqliteDatabase(owner)
  try {
    owner.exec(seeded)
    for (const implicit of [true,false]) {
      await assert.rejects(db.transaction(async tx => {
        if (implicit) await assert.rejects(tx.exec(conflict),error => error.cause.errcode === 1555)
        else await tx.executeScript('rollback')
        owner.exec('begin; insert into items(id) values(5)')
        await assert.rejects(tx.executeScript(nextWrite),/SQLite transaction has ended/)
      }),/SQLite transaction has ended/)
      assert.equal(owner.isTransaction,true)
      assert.deepEqual(owner.prepare(selectIds).all().map(row => row.id),[1,5])
      owner.exec('rollback')
    }
    await db.transaction(tx => tx.exec(nextWrite))
    assert.deepEqual(owner.prepare(selectIds).all().map(row => row.id),[1,3])
  } finally { await db.close(); owner.close() }
})

test('an opaque borrowed client cannot resume writes after an uncertain SQLite failure', async () => {
  for (const clause of ['abort','rollback']) {
    const owner = new DatabaseSync(':memory:')
    const client = {exec:owner.exec.bind(owner),prepare:owner.prepare.bind(owner),close:assert.fail}
    if (clause === 'rollback') {
      Object.defineProperty(client,'isTransaction',{get(){throw Error('flag unavailable')}})
    }
    const db = createSqliteDatabase(client)
    try {
      owner.exec(seeded)
      await assert.rejects(db.transaction(async tx => {
        await tx.exec('insert into items(id) values(5)')
        await assert.rejects(tx.exec(conflict.replace('rollback',clause)),error => error.cause.errcode === 1555)
        await assert.rejects(tx.executeScript(nextWrite),/SQLite transaction state is unknown/)
      }),error => {
        if (clause === 'rollback') {
          assert.equal(error.message,'SQLite transaction state is unknown and rollback failed')
          assert.match(error.errors[1].message,/cannot rollback/)
        } else assert.equal(error.message,'SQLite transaction state is unknown')
        return true
      })
      assert.equal(owner.isTransaction,false)
      assert.deepEqual(owner.prepare(selectIds).all().map(row => row.id),[1])
    } finally { await db.close(); owner.close() }
  }
})
