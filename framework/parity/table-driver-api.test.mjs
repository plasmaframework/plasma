import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {test} from 'node:test'
import ts from 'typescript'
import * as reference from 'remix/data-table'
import * as refSqlite from 'remix/data-table/sqlite'
import * as refMysql from 'remix/data-table/mysql'
import * as refPostgres from 'remix/data-table/postgres'
import {MysqlDatabaseDriver as PinMysql} from './node_modules/@remix-run/data-table-mysql/dist/lib/driver.js'
import {PostgresDatabaseDriver as PinPostgres} from './node_modules/@remix-run/data-table-postgres/dist/lib/driver.js'
import {SqliteDatabaseDriver as PinSqlite} from './node_modules/@remix-run/data-table-sqlite/dist/lib/driver.js'
import * as local from '../src/table-metadata.js'
import * as operators from '../src/table-operators.js'
import * as sqlite from '../src/table-driver-sqlite.js'
import * as mysql from '../src/table-driver-mysql.js'
import * as postgres from '../src/table-driver-postgres.js'
import {SqliteDatabaseDriver} from '../src/table-driver-sqlite-client.js'
import {MysqlDatabaseDriver} from '../src/table-driver-mysql-client.js'
import {PostgresDatabaseDriver} from '../src/table-driver-postgres-client.js'
import {Database} from '../src/table-database.js'

test('invalid pool configuration fails before resolving peers or reading environment defaults',()=>{
  for (const Driver of [MysqlDatabaseDriver,PostgresDatabaseDriver]) {
    for (const value of [null,undefined,'',' ',1,true,[],()=>{}]) {
      assert.throws(()=>new Driver(value),{name:'TypeError',message:/Invalid .* database configuration/})
    }
  }
})

test('public constructors, supplied client ownership and SQLite typed reads match the installed APIs', async () => {
  for (const [name,source,pin] of [['Sqlite',sqlite,refSqlite],['Mysql',mysql,refMysql],['Postgres',postgres,refPostgres]]) {
    assert.deepEqual(Object.keys(source),Object.keys(pin))
    for (const entry of Object.keys(pin)) assert.equal(source[entry].length,pin[entry].length)
    const client = name === 'Sqlite' ? {exec:assert.fail,prepare:assert.fail,close:assert.fail} :
      {query:assert.fail,end:assert.fail}
    const db = source['create' + name + 'Database'](client,{now:() => 7})
    const expected = pin['create' + name + 'Database'](client)
    assert.ok(db instanceof source[name + 'Database'])
    assert.ok(db instanceof Database)
    assert.equal(db.dialect,expected.dialect)
    assert.deepEqual(db.capabilities,expected.capabilities)
    assert.equal(db.now(),7)
    await assert.rejects(db.wipe(),/config-based construction/)
    await expected.close()
    await db.close()
  }
  async function exercise(api,driver) {
    const db = new driver.SqliteDatabase({filename:':memory:'})
    const c = api.column
    const items = api.table({name:'items',columns:{id:c.integer(),details:c.json(),enabled:c.boolean(),posted:c.timestamp()}})
    try {
      await db.executeScript('create table items(id integer primary key,details text,enabled integer,posted text)')
      const item = await db.create(items,{details:{level:1},enabled:true,posted:new Date(111)},{returnRow:true})
      await db.transaction(async tx => {
        await tx.update(items,item.id,{details:{level:2}})
        await assert.rejects(tx.transaction(async nested => {
          await nested.delete(items,item.id)
          throw new Error('abort')
        }),/abort/)
      })
      const read = await db.query(items).where({enabled:true}).first()
      assert.equal(read.details.level,2)
      assert.ok(read.posted instanceof Date)
      await assert.rejects(db.exec('select ?',[{}]),e => e.code === 'DATA_TABLE_DATABASE_ERROR' && e.cause instanceof TypeError)
      return [item,read,await db.count(items)]
    } finally { await db.close() }
  }
  assert.deepEqual(await exercise(local,sqlite),await exercise(reference,refSqlite))
})

function statements(api,op,driver) {
  const c = api.column
  const table = api.table({name:'items',columns:{id:c.integer(),active:c.boolean(),label:c.text()}})
  const details = api.table({name:'detail',columns:{id:c.integer(),item:c.integer()}})
  const where = [op.eq('active',true),op.ilike('label','A%')]
  const read = {table,select:[{column:'items.id',alias:'result."\x60'}],distinct:true,where,
    joins:[{type:'left',table:details,on:op.eq(table.id,details.item)}],groupBy:['items.id'],
    having:[op.gt('items.id',1)],orderBy:[{column:'items.id',direction:'desc'}],limit:7,offset:2}
  const operations = ['select','count','exists'].map(kind => ({kind,...read}))
  for (const returning of [undefined,'*',['id','label']]) {
    const write = {table,returning}
    operations.push({kind:'delete',where,...write},{kind:'update',where,changes:{active:false,label:'?'},...write},
      {kind:'insert',values:{},...write},{kind:'insertMany',values:[],...write},
      {kind:'insertMany',values:[{id:1,label:'one'},{id:2,active:true}],...write})
    for (const update of [{},{label:'other'},undefined]) {
      operations.push({kind:'upsert',values:{id:4,active:false},update,...write})
    }
  }
  for (const text of [
    "select E'abc\\'? ',? as a, 'it''s ?', \"a\"\"?\", ?",
    'select $$?$$, $tag$?$tag$, ? /* one /* ? */ ? */ -- ?\r, ?',
    'select ?, ?::jsonb, $1, $not_closed$?',
    'select ? /* unclosed ?', 'select ? as "café", ?'
  ]) operations.push({kind:'raw',sql:{text,values:[false,'?']}})
  assert.throws(() => driver.compileSql({kind:'upsert',table,values:{}}),/upsert requires/)
  assert.throws(() => driver.compileSql({kind:'select',...read,orderBy:[{column:'id',direction:'bad'}]}),/Invalid order/)
  return operations.map(operation => driver.compileSql(operation))
}

test('shared compiler agrees on selection, joins, count, writes, upserts and quoted placeholder handling', async () => {
  for (const [Source,Pin] of [[SqliteDatabaseDriver,PinSqlite],[PostgresDatabaseDriver,PinPostgres],[MysqlDatabaseDriver,PinMysql]]) {
    const client = {exec:assert.fail,prepare:assert.fail,query:assert.fail}
    const actual = new Source(client), expected = new Pin(client)
    assert.deepEqual(statements(local,operators,actual),statements(reference,reference,expected))
    await actual.close()
    await expected.close()
  }
})

test('MySQL raw execution preserves literal questions and binds data rather than interpolating escaped strings', async () => {
  const calls = []
  const client = {
    query:assert.fail,
    async execute(text,values) {
      calls.push([text,values])
      return [[{result:42}]]
    }
  }
  const driver = new MysqlDatabaseDriver(client)
  const raw = (text,values) => driver.execute({operation:{kind:'raw',sql:{text,values}}})
  const text = "select '?', \"a?\", \x60b?\x60, ? /* ? */, /*! ? */ ? # ?\n -- ?\n, ?"
  const bytes = Uint8Array.of(1,2,3)
  const values = ["? O'Neil",3n,undefined,bytes.subarray(1)]
  assert.deepEqual(await raw(text,values),{rows:[{result:42}]})
  const typed = text.replace('/*! ? */','/*! cast(? as signed) */').replace(/\?$/,'cast(? as binary)')
  assert.deepEqual(calls,[[typed,[values[0],3n,null,Buffer.from([2,3])]]])
  const page = 'select ?, ?, ?, ?, ? limit /* count ? */ ?, ?'
  await raw(page,[18446744073709551615n,0.03,1e-8,new Date(123),new Date(NaN),0,1])
  assert.deepEqual(calls.at(-1),[
    'select cast(cast(? as decimal(20,0)) as unsigned), cast(? as decimal(3,2)), ?, ' +
    'cast(cast(? as datetime(3)) as char), ? limit /* count ? */ ?, ?',
    ['18446744073709551615','0.03',1e-8,new Date(123),null,'0','1']
  ])
  await assert.rejects(raw('select ?',[10n**65n]),/65 digits/)
  for (const invalid of [-1,0.5,null,2n**64n]) {
    await assert.rejects(raw('delete from items limit ?',[invalid]),/LIMIT and OFFSET/)
  }
  assert.equal(calls.length,2)
  for (const Driver of [MysqlDatabaseDriver,PinMysql]) {
    const db = new Driver({query:assert.fail,execute:assert.fail})
    for (const [values,error] of [[[],/more placeholders/],[[{}],/object parameters/],[[Infinity],/must be finite/]]) {
      await assert.rejects(db.execute({operation:{kind:'raw',sql:{text:'select ?',values}}}),error)
    }
    await assert.rejects(db.execute({operation:{kind:'raw',sql:{text:'select 1',values:[7]}}}),/more values/)
  }
})

function fakePool(pg,failure) {
  const events = []
  function reply(row) { return pg ? {rows:[row]} : [[row]] }
  async function query(text,values) {
    const action = text.split(' ')[0]
    if (text.includes('current_setting')) return reply({timeout:'2500ms'})
    if (text.includes('set_config')) { assert.deepEqual(values,['2500ms']); return reply({}) }
    if (text.includes('get_lock(') || text.includes('pg_advisory_lock(')) {
      events.push('lock')
      if (failure === 'lock') {
        if (pg) throw new Error('clock expired')
        return reply({acquired:0})
      }
      return reply({acquired:1,lock_name:'lock'})
    }
    if (text.includes('release_lock(') || text.includes('pg_advisory_unlock(')) {
      events.push('unlock')
      return reply({released:failure !== 'unlock'})
    }
    if (['begin','commit','rollback'].includes(action)) {
      events.push(action)
      if (failure === action) throw new Error('failed ' + action)
    }
    return reply({})
  }
  const reserve = async () => {
    events.push('acquire')
    return {query,execute:query,beginTransaction:() => query('begin'),commit:() => query('commit'),rollback:() => query('rollback'),
      release:error => events.push(error ? 'dispose' : 'release'),destroy:() => events.push('dispose')}
  }
  return {events,client:{query,end:assert.fail,...pg ? {connect:reserve} : {getConnection:reserve}}}
}

test('both network dialects isolate tokens, close failed leases, serialise locks and prevent scoped client reuse', async () => {
  for (const [pg,Source,Pin] of [[true,PostgresDatabaseDriver,PinPostgres],[false,MysqlDatabaseDriver,PinMysql]]) {
    for (const failure of ['begin','commit','rollback','lock','unlock','callback']) {
      async function trace(Driver) {
        const {client,events} = fakePool(pg,failure)
        const driver = new Driver(client)
        let message
        try {
          if (failure === 'begin') await driver.beginTransaction()
          else if (failure === 'commit' || failure === 'rollback') {
            const tx = await driver.beginTransaction()
            await driver[failure + 'Transaction'](tx)
          } else await driver.withMigrationLock('outer',async () => {
            if (failure === 'callback') throw new Error('callback')
          })
        } catch (error) { message = error.message }
        assert.ok(message)
        assert.equal(events.at(-1),'dispose')
        await driver.close()
        return {events,message}
      }
      assert.deepEqual(await trace(Source),await trace(Pin))
    }
    const {client,events} = fakePool(pg)
    const driver = new Source(client)
    await assert.rejects(driver.beginTransaction({isolationLevel:'unrecognised'}),/Invalid isolation/)
    assert.equal(events.length,0)
    const tx = await driver.beginTransaction()
    await assert.rejects(driver.commitTransaction({...tx}),/Unknown transaction/)
    await driver.rollbackTransaction(tx)
    const entered = Promise.withResolvers(), resume = Promise.withResolvers()
    let scoped
    const first = driver.withMigrationLock('a',async current => {
      scoped = current
      await assert.rejects(current.withMigrationLock('nested',assert.fail),/already held/)
      entered.resolve()
      await resume.promise
    })
    await entered.promise
    const second = driver.withMigrationLock('b',async () => 7)
    await assert.rejects(driver.close(),/while in use/)
    assert.equal(events.filter(e => e === 'lock').length,1)
    resume.resolve()
    await first
    assert.equal(await second,7)
    await assert.rejects(scoped.executeScript('select 1'),/closed/)
    assert.deepEqual(events.slice(-5),['release','acquire','lock','unlock','release'])
  }
})

function assertDriverTypes(code) {
  const file = resolve(import.meta.dirname,'drivers.mts').replaceAll('\\','/')
  const options = {strict:true,noEmit:true,types:[],target:ts.ScriptTarget.ESNext,
    typeRoots:[resolve(import.meta.dirname,'node_modules/@types')],
    module:ts.ModuleKind.NodeNext,lib:['lib.esnext.d.ts','lib.dom.d.ts','lib.dom.iterable.d.ts']}
  const host = ts.createCompilerHost(options)
  const {fileExists,readFile} = host
  host.fileExists = path => path === file || fileExists(path)
  host.readFile = path => path === file ? code : readFile(path)
  const program = ts.createProgram([file],options,host)
  assert.deepEqual(ts.getPreEmitDiagnostics(program).map(d => ts.formatDiagnostic(d,host)),[])
}

test('PostgreSQL public input and options accept pg clients and reject invalid pool settings like Remix', () => {
  const consumer = (module,name) => `
    import * as ${name} from '${module}'
    {
      const input:${name}.PostgresDatabaseInput = settings
      const options:${name}.PostgresDatabaseOptions = {maintenanceDatabase:'maintenance',template:'seed',now:()=>7}
      const db:${name}.PostgresDatabase = new ${name}.PostgresDatabase(input,options)
      const dialect:'postgres' = db.dialect
      for (const connection of [pool,client,borrowed]) {
        const source:${name}.PostgresDatabaseInput = connection
        ${name}.createPostgresDatabase(source,options)
      }
      ${name}.createPostgresDatabase({
        idleTimeoutMillis:null, statement_timeout:false, query_timeout:3000, maxUses:10,
        ssl:{rejectUnauthorized:true}, password:async()=>'temporary',
        onConnect(connection) { void connection.query('select 1') }
      })
      // @ts-expect-error PostgreSQL timeout values are numeric
      ${name}.createPostgresDatabase({query_timeout:'slow'})
      // @ts-expect-error TLS requires a boolean or connection options
      new ${name}.PostgresDatabase({ssl:42})
      // @ts-expect-error The application name must be text
      const invalid:${name}.PostgresDatabaseInput = {application_name:42}
      // @ts-expect-error A template is a database name
      ${name}.createPostgresDatabase(pool,{template:true})
      // @ts-expect-error The clock must be callable
      new ${name}.PostgresDatabase(client,{now:7})
    }`
  assertDriverTypes(`
    import type {Pool,Client,PoolClient} from 'pg'
    declare const pool:Pool, client:Client, borrowed:PoolClient
    interface Settings {application_name:string; statement_timeout:number}
    declare const settings:Settings
    ${consumer('remix/data-table/postgres','reference')}
    ${consumer('../src/table-driver-postgres.js','local')}`)
})

test('all fourteen public driver declaration roles preserve dialects, credentials and connection options', () => {
  const code = [
    "import * as s from '../src/table-driver-sqlite.js'",
    "import * as m from '../src/table-driver-mysql.js'",
    "import * as p from '../src/table-driver-postgres.js'",
    'const result:s.SqliteRunResult={changes:1n,lastInsertRowid:7n}',
    'const stmt:s.SqliteStatement={run:()=>result,all:()=>[],get:()=>({})}',
    'const client:s.SqliteDatabaseClient={prepare:()=>stmt,exec:()=>{}}',
    'const config:s.SqliteDatabaseConfig={filename:":memory:",foreignKeys:true,busyTimeout:0}',
    'const sqlite:s.SqliteDatabase=s.createSqliteDatabase(config)',
    'const one:"sqlite"=new s.SqliteDatabase(client).dialect',
    'const mysqlConfig:m.MysqlDatabaseInput={uri:"mysql://fixture/",connectionLimit:1,multipleStatements:true}',
    'const mysqlOptions:m.MysqlDatabaseOptions={characterSet:"utf8mb4",collation:"utf8mb4_0900_ai_ci"}',
    'const mysql:m.MysqlDatabase=m.createMysqlDatabase(mysqlConfig,mysqlOptions)',
    'const two:"mysql"=new m.MysqlDatabase("mysql://fixture").dialect',
    'const pgConfig:p.PostgresDatabaseInput={connectionString:"postgres://fixture/",max:1,ssl:true}',
    'const pgOptions:p.PostgresDatabaseOptions={maintenanceDatabase:"postgres",template:"template0"}',
    'const pg:p.PostgresDatabase=p.createPostgresDatabase(pgConfig,pgOptions)',
    'const three:"postgres"=new p.PostgresDatabase({query:async()=>({rows:[]})}).dialect',
    '// @ts-expect-error A filename or synchronous client is required',
    's.createSqliteDatabase({foreignKeys:true})',
    '// @ts-expect-error SQLite clients must return prepared statements synchronously',
    's.createSqliteDatabase({prepare:async()=>stmt,exec:()=>{}})',
    '// @ts-expect-error PostgreSQL uses a connectionString option',
    'p.createPostgresDatabase("postgres://fixture")',
    '// @ts-expect-error The migration template belongs to PostgreSQL',
    'm.createMysqlDatabase(mysqlConfig,{template:"bad"})',
    '// @ts-expect-error The pool size must be numeric',
    'p.createPostgresDatabase({max:"oops"})'
  ].join('\n')
  assertDriverTypes(code)
})

test('MySQL leases one connection through metadata and readback and releases it on failure',async()=>{
  const queryError = {code:'DATA_TABLE_QUERY_ERROR'}
  const outage = new Error('metadata unavailable')
  const failedRead = new Error('lookup failed')
  const items = local.table({name:'shop.order`s',columns:{id:local.column.integer(),title:local.column.text()}})
  const cases = [
    [2,[],queryError],
    [3,[{Field:'seq',Extra:'auto_increment',Type:'int'}],queryError],
    [4,outage,{code:'DATA_TABLE_DATABASE_ERROR',cause:outage}],
    [Number.MAX_SAFE_INTEGER+1,undefined,queryError],
    [undefined,undefined,{code:'DATA_TABLE_DATABASE_ERROR',cause:failedRead}],
    [5,[{Field:'ID',Extra:'auto_increment',Type:'int unsigned'}],null]
  ]
  const active = new Set()
  let lookups = 0
  const db = mysql.createMysqlDatabase({
    query:assert.fail,execute:assert.fail,
    async getConnection(){
      const [insertId,fields] = cases.shift()
      assert.equal(active.size,0)
      const lease = {
        async execute(sql,args) {
          assert.ok(active.has(lease))
          if (sql.startsWith('select')) {
            lookups++
            assert.match(sql,/limit \?$/)
            if (insertId === undefined) {
              assert.deepEqual(args,[6,'1'])
              throw failedRead
            }
            assert.deepEqual(args,[5n,'1'])
            return [[{id:5,title:'kept'}]]
          }
          if (insertId === undefined) {
            assert.match(sql,/^update /)
            assert.deepEqual(args,['edited',6])
            return [{affectedRows:1}]
          }
          assert.match(sql,/^insert into `shop`\.`order``s`/)
          return [{affectedRows:1,insertId}]
        },
        async query(sql) {
          assert.ok(active.has(lease))
          assert.equal(sql,"show columns from `shop`.`order``s` where `Key` = 'PRI'")
          assert.notEqual(fields,undefined)
          if (fields===outage) throw outage
          return [fields]
        },
        release(){assert.ok(active.delete(lease))}
      }
      active.add(lease)
      return lease
    }
  })
  try {
    while (cases.length) {
      const [insertId,,expected] = cases[0]
      const write = insertId === undefined ? db.update(items,6,{title:'edited'}) : db.create(items,{title:'kept'},{returnRow:true})
      if (expected) await assert.rejects(write,expected)
      else assert.deepEqual(await write,{id:5,title:'kept'})
      assert.equal(active.size,0)
    }
    assert.equal(lookups,2)
  } finally {await db.close()}
})

test('MySQL binds and reloads the same mutable key while acquiring a connection',async()=>{
  const shared = new Uint8Array(new SharedArrayBuffer(3),1,1)
  shared[0] = 2
  for (const id of [Uint8Array.of(0,2,0).subarray(1,2),shared,new Date(2)]) {
    const date = id instanceof Date
    const set = (key,value)=>{ if (date) key.setTime(value); else key[0] = value }
    const docs = local.table({name:'docs',columns:{id:date?local.column.timestamp():local.column.binary(),label:local.column.text()},
      afterWrite({values}) { set(values[0].id,1) }
    })
    const rows = new Map([[1,'neighbour']])
    const keys = []
    async function execute(sql,[key,value]){
      if (!date) assert.equal(key.length,1)
      const number = date?key.getTime():key[0]
      keys.push(number)
      if (sql.startsWith('insert')) {
        assert.equal(rows.has(number),false)
        rows.set(number,value)
        return [{insertId:0,affectedRows:1}]
      }
      assert.match(sql,/^select/)
      return [rows.has(number)?[{id:key,label:rows.get(number)}]:[]]
    }
    const db = mysql.createMysqlDatabase({
      query:assert.fail,execute,
      async getConnection(){ return {execute,release(){}} }
    })
    try {
      const pending = db.create(docs,{id,label:'mine'},{returnRow:true})
      set(id,3)
      const saved = await pending
      assert.deepEqual(keys,[2,2])
      assert.equal(saved.label,'mine')
      assert.deepEqual([...rows],[[1,'neighbour'],[2,'mine']])
      assert.equal(date?id.getTime():id[0],1)
    } finally { await db.close() }
  }
})

test('MySQL scoped writes preserve numeric boolean keys while public reads decode them',async()=>{
  const docs = local.table({name:'docs',columns:{id:local.column.boolean(),label:local.column.text()}})
  const rows = new Map([[1,'neighbour'],[2,'mine']])
  const db = mysql.createMysqlDatabase({
    query:assert.fail,
    async beginTransaction(){},async commit(){},async rollback(){},
    async execute(sql,args) {
      if (sql.startsWith('select')) {
        return [[...rows].filter(([,label])=>label===args[0]).map(([id])=>({id}))]
      }
      const key = args.at(-1)
      assert.equal(key,2)
      if (sql.startsWith('delete')) return [{affectedRows:+rows.delete(key)}]
      assert.match(sql,/^update/)
      rows.set(key,args[0])
      return [{affectedRows:1}]
    }
  })
  try {
    const page = {where:{label:'mine'},limit:1}
    assert.equal((await db.findOne(docs,page)).id,true)
    assert.equal((await db.updateMany(docs,{label:'edited'},page)).affectedRows,1)
    assert.deepEqual([...rows],[[1,'neighbour'],[2,'edited']])
    assert.equal((await db.deleteMany(docs,{where:{label:'edited'},limit:1})).affectedRows,1)
    assert.deepEqual([...rows],[[1,'neighbour']])
  } finally { await db.close() }
})
