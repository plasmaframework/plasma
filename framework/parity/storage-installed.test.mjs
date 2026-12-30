import assert from 'node:assert/strict'
import {test} from 'node:test'
import {join} from 'node:path'
import {readFileSync,writeFileSync} from 'node:fs'
import {buildSync} from 'esbuild'
import {chromium,firefox,webkit} from 'playwright'
import ts from 'typescript'
import {local,pinned,here,requireAt} from './ui-fixture.mjs'

const base = dir=>dir===pinned?'remix':'plasma'
const load = (dir,path)=>requireAt(dir)(base(dir)+'/'+path)
const example = readFileSync(join(here,'signed_session_example.mjs'),'utf8')
const input = 'https://example.test/language'

test('installed cookie sessions cross the package boundary and preserve clean reads',async()=>{
  const apps = new Map()
  for (const dir of [pinned,local]) {
    writeFileSync(join(dir,'preferences.mjs'),example.replaceAll("'plasma/","'"+base(dir)+"/"))
    apps.set(dir,requireAt(dir)('./preferences.mjs').preferences(['temporary test key']))
  }
  for (const [writer,reader] of [[pinned,local],[local,pinned]]) {
    const fresh = await apps.get(writer).fetch(input)
    const header = fresh.headers.get('set-cookie')
    assert.match(header,/HttpOnly/)
    assert.match(header,/Secure/)
    const cookie = header.split(';')[0]
    const request = value=>apps.get(reader).fetch(input,{headers:{cookie:value}})
    const known = await request(cookie)
    assert.deepEqual(await known.json(),{language:'en-AU'})
    assert.equal(known.headers.get('set-cookie'),null)
    const damaged = await request(cookie+'x')
    assert.notEqual(damaged.headers.get('set-cookie'),null)
    const unsigned = load(reader,'cookie').createCookie('sid')
    const store = load(reader,'session-storage/cookie').createCookieSessionStorage()
    assert.throws(()=>load(reader,'middleware/session').session(unsigned,store),/signed/)
  }
})

test('installed filesystem storage keeps the lazy file class and metadata across readers',async()=>{
  for (const [writer,reader] of [[pinned,local],[local,pinned]]) {
    const root = join(local,'files')
    const store = dir=>load(dir,'file-storage/fs').createFsFileStorage(root)
    const key = '../cover/✨'
    const original = new File(['photo'],'album.jpg',{lastModified:75,type:'image/jpeg'})
    await store(writer).set(key,original)
    const disk = store(reader)
    const reopened = await disk.get(key)
    assert(reopened instanceof load(reader,'lazy-file').LazyFile)
    assert.equal(await reopened.slice(1).text(),'hoto')
    assert.deepEqual((await disk.list({includeMetadata:true})).files,
      [{key,name:original.name,size:5,lastModified:75,type:'image/jpeg'}])
    await disk.remove(key)
    assert.equal(await store(writer).get(key),null)
    assert.throws(()=>load(reader,'file-storage/fs').createFsFileStorage(join(local,'package.json')),/not a directory/)
  }
})

test('installed cookie middleware and disk storage declarations reject invalid inputs',()=>{
  for (const dir of [pinned,local]) {
    const input = join(dir,'storage.mts')
    writeFileSync(input,`import {createCookie} from 'pkg/cookie'
import {session} from 'pkg/middleware/session'
import {createCookieSessionStorage} from 'pkg/session-storage/cookie'
import {createFsFileStorage} from 'pkg/file-storage/fs'
import {createRouter} from 'pkg/router'
const disk = createFsFileStorage('private')
const count:number = (await disk.list({includeMetadata:true})).files[0].size
const storage = createCookieSessionStorage()
const cookie = createCookie('sid',{secrets:['fixture']})
const app = createRouter({middleware:[session(cookie,storage)]})
app.get('/', ctx=>{ctx.session.flash('notice',true);return new Response()})
// @ts-expect-error no metadata by default
const wrong = (await disk.list()).files[0].size
// @ts-expect-error expected a directory
createFsFileStorage(5)
// @ts-expect-error keys are strings
createCookie('sid',{secrets:[1]})
// @ts-expect-error raw name cannot replace a cookie
session('sid',storage)
// @ts-expect-error no options on cookie storage
createCookieSessionStorage({})
`.replaceAll("'pkg/","'"+base(dir)+"/"))
    const program = ts.createProgram([input],{module:ts.ModuleKind.NodeNext,target:ts.ScriptTarget.ESNext,
      strict:true,noEmit:true,skipLibCheck:true,types:[]})
    assert.deepEqual(ts.getPreEmitDiagnostics(program).map(e=>ts.flattenDiagnosticMessageText(e.messageText,' ')),[],base(dir))
  }
})

// Only fixture secrets and synthetic records are bundled into the page.
async function consumer({createCookie,createCookieSessionStorage,createSession,createMemorySessionStorage}) {
  const cookie = createCookie('s',{secrets:['isolated-test']})
  const client = createCookieSessionStorage()
  const initial = createSession('fixture')
  initial.set('name','Zoë 🌐')
  initial.flash('once','hello')
  const header = await cookie.serialize(await client.save(initial))
  const pair = header.split(';')[0]
  const next = await client.read(await cookie.parse(pair))
  const memory = createMemorySessionStorage()
  const id = await memory.save(next)
  const final = await memory.read(id)
  return [header,await cookie.parse(pair+'x'),next.get('once'),final.get('name'),final.has('once')]
}

for(const engine of [chromium,firefox,webkit])test(engine.name()+' installed signed cookie and memory storage',async()=>{
  const browser = await engine.launch()
  try {
    async function run(dir) {
      const page = await browser.newPage()
      await page.route('https://example.test/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html>'}))
      await page.goto(input)
      const imports = ['cookie','session-storage/cookie','session','session-storage/memory']
        .map((id,i)=>'import * as api'+i+' from "'+base(dir)+'/'+id+'"').join('\n')
      const payload = imports+'\nglobalThis.app={...api0,...api1,...api2,...api3}'
      const js = buildSync({stdin:{contents:payload,resolveDir:dir},write:false,bundle:true,platform:'browser'}).outputFiles[0].text
      await page.addScriptTag({content:js})
      return page.evaluate(consumer,await page.evaluateHandle(()=>globalThis.app))
    }
    const expected = await run(pinned)
    assert.deepEqual(expected.slice(1),[null,'hello','Zoë 🌐',false])
    assert.deepEqual(await run(local),expected)
  } finally { await browser.close() }
})
