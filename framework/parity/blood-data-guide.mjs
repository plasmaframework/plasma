// Run the actual guide blocks in two private, installed applications. The
// launcher owns the optional network fixtures and supplies only loopback URLs.
import assert from 'node:assert/strict'
import {mkdirSync, readFileSync, symlinkSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {test} from 'node:test'
import {chapter, local, pinned, response} from './blood-workflows.mjs'
import {here} from './ui-fixture.mjs'

const project = chapter('08-data-and-validation.md',
  'aff9bf0a3d896742257c3e6c5dfe5d22da0f33fc669f8796d12c38276a9688b7', 19, 11)
const dialect = process.env.PLASMA_GUIDE_DB || 'sqlite'
assert.ok(['sqlite', 'postgres', 'mysql'].includes(dialect))
const plain = value => JSON.parse(JSON.stringify(value))

function database(p) {
  p.entry('app/data/tables', 0)
  const folder = join(p.root, 'db/migrations')
  const [name] = p.code(1).match(/\d+_create_albums/)
  mkdirSync(join(folder, name), {recursive:true})
  let up = p.code(2)
  if (dialect === 'mysql') {
    // MySQL needs indexable primary keys and a table-level foreign key.
    up = up.replaceAll('id text', 'id varchar(120)').replace('not null references', 'not null, foreign key (album_id) references')
  }
  for (const [file, body] of [['up.sql', up], ['down.sql', p.code(3)]]) {
    assert.ok(p.code(1).includes(file))
    writeFileSync(join(folder, name, file), body)
  }
  // Compile both documented alternatives. Only open the adapter
  // matching the isolated server the launcher has just created.
  p.entry('app/postgres',17)
  p.entry('app/mysql',18)
  const sqlite = p.code(4)
  if (dialect === 'sqlite') {
    p.entry('app/db', 4)
  } else {
    const file = dialect === 'postgres' ? 17 : 18
    const peer = file === 17 ? 'pg' : 'mysql2'
    const schema = p.dir === pinned ? 'plasma_reference' : 'plasma_candidate'
    const port = Number(process.env.PLASMA_GUIDE_PORT)
    const secret = process.env.PLASMA_GUIDE_PASSWORD
    assert.ok(Number.isInteger(port) && port >= 1024 && port < 65536)
    assert.ok(/^[a-f0-9]{48}$/.test(secret))
    if (p.dir === local) symlinkSync(join(here,'node_modules',peer), join(local,'node_modules',peer), 'dir')
    const scheme = file === 17 ? 'postgresql' : 'mysql'
    const url = scheme + '://plasma_fixture:' + secret + '@127.0.0.1:' + port + '/' + schema
    process.env.DATABASE_URL = url + (file === 17 ? '?sslmode=disable' : '')
    const adapter = p.code(file).replace('multipleStatements: true,',
      'multipleStatements: true, serverPublicKey: process.env.PLASMA_GUIDE_PUBLIC_KEY,')
    p.write('app/db', [sqlite.split('import { createSqliteDatabase')[0], adapter,
      sqlite.slice(sqlite.indexOf('export async function migrateDatabase'))].join('\n'))
  }
  return folder
}

async function forms(p) {
  const {parseSafe} = p.load('data-schema')
  p.entry('app/actions/albums/edit/schema', 9)
  p.entry('app/actions/albums/search-schema', 10)
  const {albumForm} = await p.read('app/actions/albums/edit/schema')
  const {albumSearch} = await p.read('app/actions/albums/search-schema')
  const valid = {title:' Blue ', artist:'  Joni Mitchell ', year:'1971', id:'ignored'}
  const trace = []
  for (const changes of [{}, {title:'  '}, {artist:null}, {title:new File(['x'], 'a')},
    {year:''}, {year:'0'}, {year:'3.5'}, {year:'NaN'}, {artist:' ',year:'-5'}]) {
    const form = new FormData()
    for (const [key, value] of Object.entries({...valid, ...changes})) if (value !== null) form.append(key, value)
    form.append('title', 'No overwrite')
    const result = parseSafe(albumForm, form)
    if (!Object.keys(changes).length) {
      assert.deepEqual(result.value, {title:'Blue',artist:'Joni Mitchell',year:1971})
    } else assert.ok(result.issues?.length)
    trace.push(result)
  }
  for (const query of ['', 'genre=soul&genre=pop&page=2', 'query=a+b&genre=&page=2&page=-1',
    'query=blues&page=0', 'page=', 'page=0.2']) trace.push(parseSafe(albumSearch, new URLSearchParams(query)))
  assert.deepEqual(trace[9].value, {query:'',page:1,genres:[]})
  assert.deepEqual(trace[10].value, {query:'',page:2,genres:['soul','pop']})
  assert.ok(trace.slice(-3).every(row => !row.success))
  return trace
}

async function routes(p, db) {
  p.entry('app/middleware/database', 5)
  p.write('app/assets', 'export const assets = undefined')
  p.write('app/routes', `import {route} from "remix/routes"
    export const routes = route({albums:{show:{method:"GET",pattern:"/albums/:albumId"}}})`)
  p.write('app/actions/albums/show-page', `export function AlbumPage(handle) {
    return () => <main>{handle.props.album.title} – {handle.props.album.year}</main>
  }`)
  p.entry('app/actions/albums/controller', 8)
  p.entry('app/router', 6, {after:`
    import controller from "./actions/albums/controller.tsx"
    import {routes} from "./routes.ts"
    import {databaseContext} from "./middleware/database.ts"
    router.map(routes.albums,controller)
    router.get('/context', c => new Response(String(c.get(databaseContext) === c.db && c.db === shared)))
    import {db as shared} from "./db.ts"`})
  const {router} = await p.read('app/router')
  const trace = []
  for (const path of ['albums/thriller','albums/missing','context']) {
    trace.push(await response(router.fetch(new Request('https://records.invalid/' + path))))
  }
  assert.deepEqual(trace.map(r => r[0]), [200,404,200])
  assert.match(trace[0][2], /Thriller.*1982/)
  assert.equal(trace[1][2], 'Album not found')
  assert.equal(trace[2][2], 'true')
  assert.equal((await p.read('app/db')).db, db)
  return trace
}

async function writes(p, db, albums, tracks) {
  const trace = []
  const constraint = pattern => error => {
    assert.equal(error.name, 'DataTableDatabaseError')
    assert.match(error.cause.message, pattern)
    trace.push([error.name, error.cause.code])
    return true
  }
  p.entry('transaction', 16)
  await p.read('transaction')
  assert.equal((await db.find(tracks,'all-i-want')).album_id, 'blue')
  p.write('rollback', p.code(16).replaceAll('"blue"', '"second"'))
  await assert.rejects(p.read('rollback'), constraint(/unique|duplicate/i))
  assert.equal(await db.find(albums,'second'), null)
  trace.push(await db.transaction(tx => tx.find(albums,'blue'),
    dialect === 'postgres' ? {isolationLevel:'serializable'} : {}))
  const song = {album_id:'thriller',position:1,id:'first',title:'First'}
  await assert.rejects(db.create(tracks,{...song,album_id:'absent'}), constraint(/foreign key/i))
  await db.create(tracks,{...song,id:'second',position:2,title:'Second'})
  await db.create(tracks,song)
  await assert.rejects(db.create(tracks,{...song,id:'third'}), constraint(/unique|duplicate/i))
  p.entry('app/data/relations', 12)
  p.entry('playlist', 13, {before:'export const titles = []; const console = {log: value => titles.push(value)}'})
  const titles = (await p.read('playlist')).titles
  assert.deepEqual(titles,['First','Second'])
  const {trackAlbum} = await p.read('app/data/relations')
  const first = await db.find(tracks,'first',{with:{album:trackAlbum}})
  assert.equal(first.album.id,'thriller')
  trace.push(titles,first)
  p.entry('app/data/validated',15)
  const checked = (await p.read('app/data/validated')).albums
  for (const attempt of [
    () => db.create(checked,{id:'invalid',title:' ',artist:'?',year:1999}),
    () => db.update(checked,'blue',{title:''}),
  ]) {
    await assert.rejects(attempt(), error => {
      assert.equal(error.name,'DataTableValidationError')
      trace.push([error.name,error.issues])
      return true
    })
  }
  trace.push(await db.update(checked,'blue',{year:1972}))
  assert.equal((await db.find(albums,'blue')).title,'Blue')
  p.entry('app/data/catalog',11)
  const {recentAlbums} = await p.read('app/data/catalog')
  const artist = "O'Connor"
  for (let i=0; i<21; i++) {
    await db.create(albums,{id:'album'+i,title:'Title '+i,artist:i ? 'Various' : artist,year:2000+i})
  }
  const recent = await db.exec(recentAlbums)
  assert.equal(recent.length,20)
  assert.deepEqual(recent[0],{id:'album20',title:'Title 20',year:2020})
  assert.equal(recent.at(-1).year,2001)
  trace.push(recent)
  p.entry('artist',14,{after:'export {result}', before:`import {db} from "./app/db.ts"
    const context = {db,url:new URL("https://records.invalid/?artist=O%27Connor")}`})
  const {result} = await p.read('artist')
  assert.deepEqual(plain(result.rows),[{id:'album0', title:'Title 0'}])
  trace.push(result.rows)
  await db.delete(albums,'blue')
  assert.equal(await db.find(tracks,'all-i-want'),null)
  return trace
}

async function exercise(dir) {
  const p = project(dir)
  const folder = database(p)
  const {albums,tracks} = await p.read('app/data/tables')
  const {loadMigrations} = p.load('data-table/migrations/node')
  const migrations = await loadMigrations(folder)
  const {db,migrateDatabase} = await p.read('app/db')
  const trace = []
  let closed = false
  try {
    const dry = await db.migrate(migrations,{dryRun:true})
    assert.equal(await db.hasTable({name:'albums'}),false)
    trace.push(dry)
    await migrateDatabase()
    await migrateDatabase()
    const file = join(folder, '0001_create_albums/up.sql')
    const original = readFileSync(file, 'utf8')
    writeFileSync(file, original + '\n-- changed after installation')
    await assert.rejects(migrateDatabase(), /checksum|modified|changed|drift/i)
    writeFileSync(file, original)
    assert.equal(await db.hasTable({name:'albums'}),true)
    p.entry('seed',7)
    await p.read('seed')
    trace.push(await forms(p),await routes(p,db),await writes(p,db,albums,tracks))
    if (dialect === 'sqlite') {
      await db.close()
      closed = true
      p.entry('app/resume',4)
      const reopened = (await p.read('app/resume')).db
      try {
        assert.equal((await reopened.find(albums,'thriller')).title,'Thriller')
        trace.push(await reopened.migrate(migrations,{direction:'down',step:1}))
        assert.equal(await reopened.hasTable({name:'albums'}),false)
        assert.equal(await reopened.hasTable({name:'tracks'}),false)
      } finally { await reopened.close() }
    } else {
      trace.push(await db.migrate(migrations,{direction:'down',step:1}))
      assert.equal(await db.hasTable({name:'albums'}),false)
    }
    p.complete()
    return plain(trace)
  } finally {
    if (!closed) await db.close()
  }
}

test('08 ' + dialect + ' migration, input, rendering, relations, hooks, rollback and shutdown', async () => {
  const reference = await exercise(pinned)
  assert.deepEqual(await exercise(local),reference)
})
