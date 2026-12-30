import assert from 'node:assert/strict'
import {test} from 'node:test'
import {join} from 'node:path'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import ts from 'typescript'
import {pinned,local,here,requireAt} from './ui-fixture.mjs'

const base = dir=>dir===local?'plasma':'remix'
const load = (dir,name)=>requireAt(dir)(base(dir)+'/'+name)
const modules = ['terminal','fetch-proxy','middleware/cop','middleware/cors','middleware/csrf',
  'middleware/static','middleware/logger','session-storage/memcache','session-storage/redis']

test('packed gateway factories expose identical namespaces and reject bad configuration',()=>{
  for (const path of modules) {
    assert.deepEqual(Object.keys(load(local,path)).sort(),Object.keys(load(pinned,path)).sort())
  }
  for (const dir of [local,pinned]) {
    assert.throws(()=>load(dir,'session-storage/memcache').createMemcacheSessionStorage('host:0'))
    assert.throws(()=>load(dir,'session-storage/redis').createRedisSessionStorage({},{ttl:60}))
    assert.throws(()=>load(dir,'middleware/cop').cop({trustedOrigins:['https://a.test/path']}))
  }
})

test('packed gateway protects a mutation with a real signed session and logs all outcomes',async()=>{
  async function run(dir) {
    const source = readFileSync(join(here,'gateway_example.mjs'),'utf8').replaceAll("'plasma/","'"+base(dir)+"/")
    writeFileSync(join(dir,'gateway.mjs'),source)
    const {albumApp} = requireAt(dir)('./gateway.mjs')
    const lines = []
    const terminal = load(dir,'terminal').createTerminal({stdout:{write:part=>lines.push(part)},colors:false})
    const records = new Map()
    const storage = load(dir,'session-storage/redis').createRedisSessionStorage({
      get:key=>records.get(key) ?? null,set:(key,value)=>records.set(key,value),del:key=>records.delete(key)
    })
    const app = albumApp(['fixture'],storage,terminal)
    const origin = 'https://albums.example'
    const first = await app.fetch(origin+'/token',{headers:{origin}})
    const token = await first.text()
    assert.match(token,/^[0-9a-f]{64}$/)
    const cookie = first.headers.get('set-cookie').split(';')[0]
    const outcomes = []
    for (const [source,value] of [['https://other.example',token],[origin,''],[origin,'wrong'],[origin,token]]) {
      const res = await app.fetch(origin+'/favourite',{method:'POST',
        headers:{origin:source,cookie,'x-csrf-token':value}})
      outcomes.push([res.status,res.headers.get('access-control-allow-origin'),await res.text()])
    }
    assert.deepEqual(outcomes.map(row=>row[0]),[403,403,403,204])
    assert.equal(records.size,1)
    assert.equal(JSON.parse([...records.values()][0])[0].favourite,true)
    return {outcomes,log:lines.join('')}
  }
  const expected = await run(pinned)
  assert.match(expected.log,/POST \/favourite 403/)
  assert.deepEqual(await run(local),expected)
})

test('packed gateway static range response and streamed upstream rewrite keep request boundaries',async()=>{
  async function run(dir) {
    const root = join(dir,'assets')
    mkdirSync(root)
    writeFileSync(join(root,'file.bin'),'abcdefgh')
    const staticFiles = load(dir,'middleware/static').staticFiles(root,{acceptRanges:true})
    const api = load(dir,'router').createRouter({middleware:[staticFiles]})
    const proxy = load(dir,'fetch-proxy').createFetchProxy('https://internal.example/data',{
      xForwardedHeaders:true,fetch:async (url,init)=>{
        const request = new Request(url,init)
        return new Response(JSON.stringify([request.url,request.headers.get('x-forwarded-host'),await request.text()]),
          {headers:{'Set-Cookie':'a=b; Domain=internal.example; Path=/data/items'}})
      }})
    api.post('/items',ctx=>proxy(ctx.request))
    const chunk = await api.fetch('https://albums.example/file.bin',{headers:{range:'bytes=1-3'}})
    const data = await api.fetch('https://albums.example/items?q=7',{method:'POST',body:'new'})
    return [chunk.status,await chunk.text(),await data.json(),data.headers.get('set-cookie')]
  }
  const expected = await run(pinned)
  assert.deepEqual(expected.slice(0,3),[206,'bcd',['https://internal.example/data/items?q=7','albums.example','new']])
  assert.deepEqual(await run(local),expected)
})

test('packed gateway declarations infer request logger, CSRF token and both cache adapters',()=>{
  for (const dir of [local,pinned]) {
    const path = join(dir,'gateway.mts')
    writeFileSync(path,`import {createRouter} from 'pkg/router'
import {createTerminal} from 'pkg/terminal'
import {createFetchProxy} from 'pkg/fetch-proxy'
import {cop} from 'pkg/middleware/cop'
import {cors} from 'pkg/middleware/cors'
import {csrf,getCsrfToken} from 'pkg/middleware/csrf'
import {staticFiles} from 'pkg/middleware/static'
import {logger} from 'pkg/middleware/logger'
import {createRedisSessionStorage} from 'pkg/session-storage/redis'
import {createMemcacheSessionStorage} from 'pkg/session-storage/memcache'
import type {SessionStorage} from 'pkg/session'
const storage:SessionStorage[] = [createMemcacheSessionStorage('host',{ttlSeconds:7}),
  createRedisSessionStorage({get:key=>null,set(){},del(){}})]
const term = createTerminal({colors:false})
const app = createRouter({middleware:[logger({log:line=>term.writeLine(line)}),
  cop(), cors({origin:async url=>true}),staticFiles('.'),csrf()]})
const proxy = createFetchProxy('https://internal.example',{redirect:'manual'})
app.get('/page',ctx=>{ctx.logger('page');const token:string=getCsrfToken(ctx);return proxy(ctx.request)})
// @ts-expect-error incomplete client
createRedisSessionStorage({})
// @ts-expect-error invalid flags
createMemcacheSessionStorage('host',{ttlSeconds:true})
// @ts-expect-error invalid origin
cors({origin:5})
// @ts-expect-error invalid safe method
csrf({safeMethods:['OTHER']})
// @ts-expect-error invalid listing callback
staticFiles('.',{filter:()=>5})
// @ts-expect-error invalid redirect
createFetchProxy('https://internal.example',{redirect:'yes'})
// @ts-expect-error unknown style
term.styles.format('auth','unknown')
`.replaceAll("'pkg/","'"+base(dir)+"/"))
    const program = ts.createProgram([path],{module:ts.ModuleKind.NodeNext,target:ts.ScriptTarget.ESNext,
      strict:true,noEmit:true,skipLibCheck:true,typeRoots:[join(here,'node_modules/@types')],types:['node']})
    assert.deepEqual(ts.getPreEmitDiagnostics(program).map(e=>ts.flattenDiagnosticMessageText(e.messageText,' ')),[],base(dir))
  }
})
