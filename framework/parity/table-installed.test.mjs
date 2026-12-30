import assert from 'node:assert/strict'
import {test} from 'node:test'
import {execFileSync} from 'node:child_process'
import {join} from 'node:path'
import {readFileSync,writeFileSync,mkdirSync,symlinkSync} from 'node:fs'
import ts from 'typescript'
import {pinned,local,here,requireAt} from './ui-fixture.mjs'

const path = dir=>dir===local?'plasma/data-table':'remix/data-table'
const load = (dir,suffix='')=>requireAt(dir)(path(dir)+suffix)
const example = dir=>readFileSync(join(here,'table_example.mjs'),'utf8').replaceAll('plasma/data-table',path(dir))

test('installed table entry points expose their public namespaces and share identity across imports',()=>{
  for (const suffix of ['','/sqlite','/mysql','/postgres','/operators','/sql-helpers','/cli','/migrations','/migrations/node']) {
    assert.deepEqual(Object.keys(load(local,suffix)).sort(),Object.keys(load(pinned,suffix)).sort(),suffix)
  }
  for (const dir of [local,pinned]) {
    const api = load(dir)
    for (const [name,value] of Object.entries(load(dir,'/operators'))) assert.equal(api[name],value)
    for (const [driver,Class] of [['sqlite','Sqlite'],['mysql','Mysql'],['postgres','Postgres']]) {
      assert.ok(load(dir,'/'+driver)[Class+'Database'].prototype instanceof api.Database)
    }
    const {compileWhereClause} = load(dir,'/sql-helpers')
    const params = []
    const statement = compileWhereClause([api.and({id:1},api.inList('title',["O'Neil",'雪']))],{
      quoteIdentifier:name=>'"'+name+'"',bindValue(value){params.push(value);return '$'+params.length}
    })
    assert.equal(statement,' where ((("id" = $1)) and ("title" in ($2, $3)))')
    assert.deepEqual(params,[1,"O'Neil",'雪'])
    assert.throws(()=>api.query(api.table({name:'test',columns:{id:api.column.integer()}})).where({missing:1}),api.DataTableQueryError)
  }
})

test('database peer packages remain optional and resolve beside the installed application',async()=>{
  const manifest = requireAt(local)('plasma/package.json')
  for (const [dependency,path,method] of [['pg','/postgres','createPostgresDatabase'],['mysql2','/mysql','createMysqlDatabase']]) {
    assert.ok(manifest.peerDependencies[dependency])
    assert.equal(manifest.peerDependenciesMeta[dependency].optional,true)
    // Check the missing dependency in a fresh process. Node caches package
    // lookups, so installing a peer after an initial miss can stay invisible.
    execFileSync(process.execPath,['--input-type=module','-e',`
      import assert from 'node:assert/strict'
      import {${method} as create} from 'plasma/data-table${path}'
      assert.throws(()=>create({host:'127.0.0.1',port:1}),{code:'MODULE_NOT_FOUND'})
    `],{cwd:local,timeout:5000})
    const create = load(local,path)[method]
    symlinkSync(join(here,'node_modules',dependency),join(local,'node_modules',dependency),'dir')
    // A configured pool connects only on first use. Never supply live credentials.
    const db = create({host:'127.0.0.1',database:'plasma_fixture',port:1,user:'fixture',password:'test'})
    await db.close()
    await db.close()
  }
})

test('installed table example migrates, binds a new key and loads ordered related records on real SQLite',async()=>{
  async function run(dir) {
    writeFileSync(join(dir,'table_example.mjs'),example(dir))
    const {recordAlbum} = requireAt(dir)('./table_example.mjs')
    return Promise.all([recordAlbum("Café d'été",['最後','First','First']),recordAlbum('Untitled',[])])
  }
  const expected = await run(pinned)
  assert.deepEqual(expected[0].tracks.map(row=>row.title),['最後','First','First'])
  assert.deepEqual(expected[1].tracks,[])
  assert.deepEqual(await run(local),expected)
})

test('installed table migrations use real scripts, seed snapshots and CLI rollback bounds',async()=>{
  async function run(dir) {
    const {createSqliteDatabase} = load(dir,'/sqlite')
    const {loadMigrations,loadSeed} = load(dir,'/migrations/node')
    const {runRemixDb} = load(dir,'/cli')
    const {sql,DataTableDatabaseError} = load(dir)
    const root = join(dir,'db'), file = join(root,'seed.sql')
    const migrations = [['001_items','create table items(id integer primary key,title text)','drop table items'],
      ['002_ordered','create index by_title on items(title)','drop index by_title']]
    for(const [name,up,down] of migrations){
      const folder = join(root,name)
      mkdirSync(folder,{recursive:true})
      writeFileSync(join(folder,'up.sql'),up)
      writeFileSync(join(folder,'down.sql'),down)
    }
    writeFileSync(file,"insert into items values(1,'A')")
    const seed = await loadSeed(file)
    writeFileSync(file,'select * from missing')
    const db = createSqliteDatabase({filename:':memory:'})
    const original = console.log
    const log = []
    try {
      const list = await loadMigrations(root)
      const call = (command,options)=>runRemixDb({db,command,migrations:list,...options})
      console.log = (...values)=>log.push(values)
      assert.equal(await call('migrate'),0)
      assert.equal(await call('seed',{seed}),0)
      assert.equal(await call('rollback',{step:1,dryRun:true}),0)
      assert.equal(await call('status'),0)
      await assert.rejects(call('rollback',{step:1,to:'001'}),/Cannot combine/)
      assert.equal(await call('rollback'),0)
      const states = (await db.migrationStatus(list)).map(({id,status})=>[id,status])
      assert.deepEqual(states,[['001','applied'],['002','pending']])
      await db.transaction(async tx=>{
        await tx.exec(sql`insert into items values(2,${'B'})`)
        await assert.rejects(tx.transaction(async inner=>{
          await inner.exec(sql`insert into items values(3,${'C'})`)
          await inner.exec(sql`insert into items values(1,${'D'})`)
        }),DataTableDatabaseError)
      })
      const rows = (await db.exec('select * from items order by id')).rows
      assert.deepEqual(rows.map(row=>row.title),['A','B'])
      assert.equal(await call('rollback',{to:'001_items'}),0)
      assert.equal(await db.hasTable({name:'items'}),false)
      return {log,states,rows}
    } finally {
      console.log = original
      await db.close()
    }
  }
  const expected = await run(pinned)
  assert.ok(expected.log.some(([line])=>line==='would revert 002_ordered'))
  assert.deepEqual(await run(local),expected)
})

test('installed table declarations infer joins, selection, scopes, hooks, validation and return overloads',()=>{
  // Install the optional driver's declarations beside the application.
  // NodeNext resolves @types/pg's import condition via package exports.
  const types = join(local,'node_modules','@types')
  mkdirSync(types,{recursive:true})
  symlinkSync(join(here,'node_modules','@types','pg'),join(types,'pg'),'dir')
  for (const dir of [pinned,local]) {
    const file = join(dir,'table-consumer.mts')
    writeFileSync(file,`import {table,column,eq,query,hasMany,sql,type WriteResult,type DatabaseDriver,Database} from 'pkg'
import {runRemixDb} from 'pkg/cli'
import {createSqliteDatabase} from 'pkg/sqlite'
import {PostgresDatabase,createPostgresDatabase,type PostgresDatabaseInput,type PostgresDatabaseOptions} from 'pkg/postgres'
import type {PoolClient} from 'pg'
declare const lease:PoolClient
interface PgSettings {application_name:string; statement_timeout:number}
declare const poolSettings:PgSettings
const pgInput:PostgresDatabaseInput = poolSettings
const pgOptions:PostgresDatabaseOptions = {template:'seed',maintenanceDatabase:'postgres',now:()=>12}
const pgInstance:PostgresDatabase = createPostgresDatabase(pgInput,pgOptions)
const postgresDialect:'postgres' = new PostgresDatabase(lease).dialect
// @ts-expect-error application name is text
createPostgresDatabase({application_name:17})
// @ts-expect-error template is a database name
new PostgresDatabase(lease,{template:12})
import {createMigrationRegistry} from 'pkg/migrations'
import {loadSeed} from 'pkg/migrations/node'
import {compileFromClause} from 'pkg/sql-helpers'
import {between} from 'pkg/operators'
const songs = table({name:'songs',columns:{id:column.integer(),album_id:column.integer(),title:column.text()}})
const albums = table({name:'albums',columns:{id:column.integer(),title:column.text(),stars:column.integer().nullable()}})
const db = createSqliteDatabase({filename:':memory:'})
const dialect:'sqlite' = db.dialect
const tracks = hasMany(albums,songs).orderBy('id')
const record = await db.create(albums,{title:'A'},{returnRow:true,with:{tracks}})
record.tracks[0].title.toUpperCase()
const stars:number|null = record.stars
const count:number = await db.exec(query(songs).where(between('id',1,3)).count())
const items = await db.query(albums).leftJoin(songs,eq(albums.id,songs.album_id))
  .select({album:albums.title,track:songs.title,n:'songs.id'}).orderBy(songs.id).all()
items[0].album.toLowerCase()
items[0].track.toUpperCase()
items[0].n.toFixed()
const selected = await db.exec(query(songs).select('title').first())
selected?.title.toLowerCase()
const inserted:WriteResult = await db.query(albums).insert({title:'B'})
await db.transaction(async tx=>tx.find(albums,1))
const migrations = createMigrationRegistry()
await runRemixDb({command:'reset',db,migrations,seed:await loadSeed('seed.sql')})
compileFromClause(albums,[],{quoteIdentifier:s=>s,bindValue:v=>'?'})
declare const driver:DatabaseDriver<'test'>
const other = new Database(driver)
const name:'test' = other.dialect
// @ts-expect-error terminal plan cannot be extended
query(albums).first().limit(2)
// @ts-expect-error only a bound query can run all()
query(albums).all()
// @ts-expect-error omitted from projection
selected?.id
// @ts-expect-error alias is text
items[0].track.toFixed()
// @ts-expect-error primary key is numeric
db.find(albums,'wrong')
// @ts-expect-error missing where
db.deleteMany(albums,{limit:2})
// @ts-expect-error column absent from source
db.query(albums).orderBy('songs.title')
// @ts-expect-error mutation requires appropriate column type
db.update(albums,1,{stars:'wrong'})
// @ts-expect-error mixed rollback bounds
runRemixDb({command:'rollback',db,migrations,step:2,to:'001'})
// @ts-expect-error must supply a seed function
runRemixDb({command:'seed',db})
`.replaceAll("'pkg","'"+path(dir)))
    const program = ts.createProgram([file],{module:ts.ModuleKind.NodeNext,target:ts.ScriptTarget.ESNext,
      strict:true,noEmit:true,skipLibCheck:dir===pinned,typeRoots:[join(here,'node_modules/@types')],types:['node']})
    assert.deepEqual(ts.getPreEmitDiagnostics(program).map(e=>[e.file?.fileName.split('/').at(-1),
      e.file?.getLineAndCharacterOfPosition(e.start).line+1,ts.flattenDiagnosticMessageText(e.messageText,' ')]),[],path(dir))
  }
})

test('eager writes keep the stored identity across read hooks, key changes and rollback',async()=>{
  for (const dir of [pinned,local]) {
    const {table,column:c,DataTableQueryError}=load(dir)
    const db = load(dir,'/sqlite').createSqliteDatabase({filename:':memory:'})
    try {
      await db.executeScript("create table records(id integer primary key,label text); insert into records values(1,'neighbour')")
      let mode = 'replace'
      const records = table({
        name:'records',columns:{id:c.integer(),label:c.text()},
        afterRead({value}){
          if (mode==='remove') delete value.id
          else value.id = mode==='null'?null:1
          return {value}
        }
      })
      const saved = await db.create(records,{id:2,label:'new'},{returnRow:true,with:{}})
      assert.deepEqual(saved,{id:1,label:dir===local?'new':'neighbour'})
      const updated = await db.update(records,2,{id:3,label:'edited'},{with:{}})
      assert.deepEqual(updated,{id:1,label:dir===local?'edited':'neighbour'})
      if (dir===pinned) continue
      for (mode of ['remove','null']) {
        await assert.rejects(db.transaction(tx=>tx.create(records,{id:4,label:'rolled back'},
          {returnRow:true,with:{}})),DataTableQueryError)
        await assert.rejects(db.transaction(tx=>tx.update(records,3,{id:5},{with:{}})),DataTableQueryError)
      }
      assert.deepEqual((await db.exec('select id from records order by id')).rows.map(r=>r.id),[1,3])
    } finally { await db.close() }
  }
})

test('SQLite eager writes preserve the raw composite key before JSON and boolean decoding',async()=>{
  const {table,column:c} = load(local)
  const db = load(local,'/sqlite').createSqliteDatabase({filename:':memory:'})
  try {
    await db.executeScript(`create table items(k text default '{"code": 1}',flag integer default 2,
        label text,primary key(k,flag));
      insert into items values('{"code":1}',2,'other JSON'),('{"code": 1}',1,'other flag'),
        ('{"code":1}',1,'both decoded')`)
    const items = table({name:'items',columns:{k:c.json(),flag:c.boolean(),label:c.text()},primaryKey:['k','flag']})
    const row = await db.create(items,{label:'mine'},{returnRow:true,with:{}})
    assert.deepEqual(row,{k:{code:1},flag:true,label:'mine'})
  } finally { await db.close() }
})

test('scoped SQLite writes reject nullable page keys without changing explicit null predicates',async()=>{
  for (const dir of [pinned,local]) {
    const {table,column:c,DataTableQueryError} = load(dir)
    const db = load(dir,'/sqlite').createSqliteDatabase({filename:':memory:'})
    const items = table({name:'items',columns:{tenant:c.integer(),id:c.text(),label:c.text()},primaryKey:['tenant','id']})
    const labels = async()=> (await db.exec('select label from items order by rowid')).rows.map(row=>row.label)
    const seed = "insert into items values(1,null,'red'),(1,null,'blue')"
    const page = {where:{tenant:1},orderBy:['id','asc'],limit:1}
    try {
      await db.executeScript("create table items(tenant integer,id text,label text,primary key(tenant,id));" +
        "insert into items values(1,'ok','other');" + seed)
      const where = {tenant:1,id:null}
      assert.equal((await db.findOne(items,{where})).id,null)
      assert.equal((await db.update(items,where,{label:'direct'})).label,'direct')
      assert.deepEqual(await labels(),['other','direct','direct'])
      assert.equal(await db.delete(items,where),true)
      assert.deepEqual(await labels(),['other'])
      await db.executeScript(seed)
      for (const change of [tx=>tx.updateMany(items,{label:'paged'},page),tx=>tx.deleteMany(items,page)]) {
        if (dir===pinned) {
          // Each nullable tuple becomes the same predicate, exceeding the page limit.
          assert.equal((await change(db)).affectedRows,2)
          continue
        }
        await assert.rejects(db.transaction(async tx=>{
          await tx.exec("insert into items values(2,'added','rollback')")
          await change(tx)
        }),DataTableQueryError)
        assert.deepEqual(await labels(),['other','red','blue'])
      }
      if (dir===pinned) assert.deepEqual(await labels(),['other'])
    } finally { await db.close() }
  }
})

test('scoped SQLite writes preserve the stored JSON key instead of targeting its compact neighbour',async()=>{
  for (const dir of [pinned,local]) {
    const {table,column:c,inList} = load(dir)
    const db = load(dir,'/sqlite').createSqliteDatabase({filename:':memory:'})
    const docs = table({name:'docs',columns:{id:c.json(),label:c.text()}})
    const compact = '{"code":1}', spaced = '{"code": 1}'
    const rows = async()=> (await db.exec('select id,label from docs order by rowid')).rows.map(row=>[row.id,row.label])
    const page = {where:inList('label',['mine','edited']),orderBy:['id','asc'],limit:1}
    try {
      await db.executeScript('create table docs(id text primary key,label text)')
      await db.exec("insert into docs values(?,'neighbour'),(?,'mine')",[compact,spaced])
      assert.equal((await db.updateMany(docs,{label:'edited'},page)).affectedRows,1)
      assert.deepEqual(await rows(),dir===local?[[compact,'neighbour'],[spaced,'edited']]:[[compact,'edited'],[spaced,'mine']])
      assert.equal((await db.deleteMany(docs,page)).affectedRows,1)
      assert.deepEqual(await rows(),dir===local?[[compact,'neighbour']]:[[spaced,'mine']])
    } finally { await db.close() }
  }
})
