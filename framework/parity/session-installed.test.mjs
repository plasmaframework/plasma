import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {gunzipSync} from 'node:zlib'
import ts from 'typescript'
import {local,pinned,here,requireAt} from './ui-fixture.mjs'

const base = dir=>dir===pinned?'remix':'plasma'
const load = (dir,path)=>requireAt(dir)(base(dir)+'/'+path)
const paths = ['session','session-storage/fs','session-storage/memory','fs',
  'middleware/async-context','middleware/method-override','middleware/compression']

test('installed server helpers expose matching values and share session and file constructors',async()=>{
  const example = readFileSync(join(here,'session_example.mjs'),'utf8')
  for (const path of paths) assert.deepEqual(Object.keys(load(local,path)).sort(),Object.keys(load(pinned,path)).sort())
  for (const dir of [local,pinned]) {
    writeFileSync(join(dir,'example.mjs'),example.replaceAll("from 'plasma/","from '"+base(dir)+"/"))
    const {oneRequestNotice} = requireAt(dir)('./example.mjs')
    for (const root of [undefined,join(dir,'sessions')]) {
      assert.deepEqual(await oneRequestNotice(root),['Album saved',false,'en-AU'])
    }
    const {Session} = load(dir,'session')
    for (const store of [load(dir,'session-storage/memory').createMemorySessionStorage(),
      load(dir,'session-storage/fs').createFsSessionStorage(join(dir,'sessions'))]) {
      const fresh = await store.read(null)
      assert(fresh instanceof Session)
      assert.equal(await store.save(fresh),null)
      fresh.destroy()
      assert.throws(()=>fresh.set('fail',true),/destroyed/)
    }
    const {writeFile,openLazyFile} = load(dir,'fs')
    const path = join(dir,'record.txt')
    await writeFile(path,new Blob(['a record']))
    const file = openLazyFile(path,{name:'public.txt'})
    assert(file instanceof load(dir,'lazy-file').LazyFile)
    assert.equal(await file.slice(2).text(),'record')
    assert.throws(()=>openLazyFile(dir),/not a file/)
  }
})

test('installed server middleware shares form data, request context and the compressor',async()=>{
  async function dispatch(dir) {
    const {getContext,asyncContext} = load(dir,'middleware/async-context')
    const {methodOverride} = load(dir,'middleware/method-override')
    const {compression} = load(dir,'middleware/compression')
    const router = load(dir,'router').createRouter({middleware:[
      asyncContext(),
      async (ctx,next)=>{ctx.set(FormData,await ctx.request.formData());return next()},
      methodOverride(),compression({threshold:0,encodings:['gzip']})
    ]})
    router.route('PATCH','/item/:id',async ctx=>{
      await Promise.resolve()
      assert.equal(getContext(),ctx)
      return Response.json([ctx.method,ctx.request.method,ctx.params.id])
    })
    const request = encoding=>new Request('https://example.test/item/42',{method:'POST',
      headers:{'accept-encoding':encoding},body:new URLSearchParams({_method:'patch'})})
    const ok = await router.fetch(request('gzip'))
    assert.equal(ok.headers.get('content-encoding'),'gzip')
    const decoded = JSON.parse(gunzipSync(await ok.arrayBuffer()))
    const denied = await router.fetch(request('identity;q=0, gzip;q=0'))
    assert.throws(getContext,/No request context/)
    return [ok.status,decoded,denied.status]
  }
  const expected = await dispatch(pinned)
  assert.deepEqual(expected,[200,['PATCH','POST','42'],406])
  assert.deepEqual(await dispatch(local),expected)
})

test('installed server declarations accept typed sessions and reject invalid storage and middleware calls',()=>{
  for (const dir of [pinned,local]) {
    const source = `import {createSession, type SessionStorage} from 'pkg/session'
import {createMemorySessionStorage} from 'pkg/session-storage/memory'
import {createFsSessionStorage,type FsSessionStorageOptions} from 'pkg/session-storage/fs'
import {createMemcacheSessionStorage,type MemcacheSessionStorageOptions} from 'pkg/session-storage/memcache'
import {createRedisSessionStorage,type RedisSessionStorageClient,type RedisSessionStorageOptions} from 'pkg/session-storage/redis'
import {createMemoryFileStorage} from 'pkg/file-storage/memory'
import type {ListOptions,ListResult} from 'pkg/file-storage'
import {openLazyFile,writeFile} from 'pkg/fs'
import {getContext,asyncContext} from 'pkg/middleware/async-context'
import {compression} from 'pkg/middleware/compression'
import {methodOverride} from 'pkg/middleware/method-override'
import {createRouter} from 'pkg/router'
const disk:FsSessionStorageOptions={useUnknownIds:true}
const cache:MemcacheSessionStorageOptions={ttlSeconds:60,keyPrefix:'cache:'}
const redis:RedisSessionStorageOptions={ttl:120,keyPrefix:'items:'}
const client:RedisSessionStorageClient={
  async get(key){return null},set(key,value){},del(key){},setEx(key,ttl,value){},async expire(key,ttl){}
}
const stores:SessionStorage[]=[createMemorySessionStorage(),createFsSessionStorage('dir',disk),
  createMemcacheSessionStorage('demo.test',cache),createRedisSessionStorage(client,redis)]
const page:ListOptions & {includeMetadata:true}={prefix:'media/',limit:10,includeMetadata:true}
const listing:ListResult<typeof page>=await createMemoryFileStorage().list(page)
const mime:string=listing.files[0]!.type
const data = createSession<{a:number},{msg:string}>()
data.set('a',1)
data.flash('msg','hi')
const a:number | undefined = data.get('a')
const id:Promise<string|null> = stores[0]!.save(await stores[1]!.read(null))
await writeFile('out',openLazyFile('in',{name:'copy'}))
createRouter({middleware:[asyncContext(),methodOverride({fieldName:'override'}),compression({encodings:r=>['gzip']})]})
const req:Request = getContext().request
// @ts-expect-error invalid persisted value
data.set('a','bad')
// @ts-expect-error invalid flash key
data.flash('other','hi')
// @ts-expect-error invalid disk directory
createFsSessionStorage(5)
// @ts-expect-error disk storage has no TTL option
disk.ttl=2
// @ts-expect-error Memcached uses a numeric TTL
cache.ttlSeconds='3'
// @ts-expect-error Redis accepts ttl instead of ttlSeconds
redis.ttlSeconds=3
// @ts-expect-error clients must support deletion
const incomplete:RedisSessionStorageClient={get:key=>null,set(key,value){}}
// @ts-expect-error file cursors are strings
page.cursor=5
// @ts-expect-error invalid memory option
createMemorySessionStorage({useUnknownIds:1})
// @ts-expect-error invalid file content
writeFile('out','text')
// @ts-expect-error invalid compression
compression({encodings:['zip']})
// @ts-expect-error invalid method field
methodOverride({fieldName:5})
`.replaceAll("'pkg/","'"+base(dir)+"/")
    const input = join(dir,'server.mts')
    writeFileSync(input,source)
    const program = ts.createProgram([input],{module:ts.ModuleKind.NodeNext,target:ts.ScriptTarget.ESNext,
      strict:true,exactOptionalPropertyTypes:true,noUncheckedIndexedAccess:true,noEmit:true,
      typeRoots:[join(here,'node_modules/@types')],types:['node']})
    assert.deepEqual(ts.getPreEmitDiagnostics(program).map(e=>ts.flattenDiagnosticMessageText(e.messageText,' ')),[],base(dir))
  }
})
