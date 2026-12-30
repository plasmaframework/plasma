import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {readFileSync,writeFileSync} from 'node:fs'
import {request} from 'node:http'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
import {setTimeout as wait} from 'node:timers/promises'
import test from 'node:test'
import {gunzipSync} from 'node:zlib'
import {chapter,local,pinned,response} from './blood-workflows.mjs'

const project=chapter('03-request-handling.md',
  '57bdeade792f79cb33994e9ae5ac0acb3237327f0505354d9e6d0f215d888b2f',14,8)
const cache=new Map()
function build(dir){
  if(cache.has(dir))return cache.get(dir)
  const p=project(dir)
  const {code,entry,write}=p
  const app='app/actions/'
  write('app/routes',`import {route,form} from 'remix/routes'
    export const routes=route({home:'/',albums:{show:'/albums/:albumId',edit:form('/albums/:albumId/edit')}})`)
  write('app/assets','export const assets=undefined')
  write(app+'controller','export default {actions:{home:c=>new Response(c.url.href)}}')
  write(app+'albums/controller',`export default {actions:{show(c){
    return c.render(<p>{c.params.albumId}</p>)
  }}}`)
  entry(app+'albums/edit/controller',10,{before:'export default {actions:{index(){return new Response("edit")},',after:'}}'})
  entry('app/router',9)
  entry('app/full',11)
  entry('app/middleware/request-id',12)
  entry('app/require-json',13,{after:'export {requireJson}'})
  entry('app/timing',8,{before:'export const elapsed=[];const console={log:m=>elapsed.push(m)}',after:'export {timing}'})
  entry('fetch',0,{before:'import {router} from "./app/router.ts";const readings=[];const console={log:v=>readings.push(v)}',after:'export {readings}'})
  assert.deepEqual(code(7).split('\n').map(s=>s.trim().split(/\s+[→←]\s+/)),[
    ['request','first','second','action'],['response','first','second','action']])

  const prefix=code(1).split('const port =')[0]
  write('node',code(1).replace('server.listen(port,','server.listen(0,"127.0.0.1",')
    .replace('console.log(`Server listening on http://localhost:${port}`);','')+'\nexport {server}')
  write('trusted',prefix+`const errors=[]
    const console={error:e=>errors.push(e.message)}
    router.get('/fail',()=>{throw Error('unavailable')})
    ${code(2)}
    export {server,errors}`)
  write('address',prefix+`const addresses=[]
    const console={log:m=>addresses.push(m)}
    ${code(3)}
    export const server=http.createServer(requestListener)
    export {addresses}`)
  const shared=readFileSync(new URL('fetch-host-reference.mjs',import.meta.url),'utf8')
  write('hosts/app/router',shared+`
    const base=reference()
    let status='idle'
    base.get('/state',()=>new Response(status))
    base.get('/wait',async c=>{
      status='waiting'
      await new Promise(resolve=>{
        // A pending Promise alone gives Workers no outstanding I/O. Model a
        // real wait with a bounded timer. Only an actual abort passes.
        const deadline=setTimeout(()=>{status='expired';resolve()},5000)
        const cancel=()=>{clearTimeout(deadline);status='cancelled';resolve()}
        if(c.request.signal.aborted)return cancel()
        c.request.signal.addEventListener('abort',cancel,{once:true})
      })
      return new Response(null,{status:499})
    })
    export const router={async fetch(request){
      try{return await base.fetch(request)}
      catch{return new Response('Internal Server Error',{status:500})}
    }}`,'js')
  // Leave each Fetch handler unchanged. Select ephemeral loopback listeners
  // and report their actual ports to this private parent process.
  write('hosts/bun',code(4).replace('Bun.serve','const server=Bun.serve')
    .replace('port: 44100','port: 0, hostname: "127.0.0.1"')+'\nconsole.log(server.port)')
  write('hosts/deno',code(5).replace('port: 44100','port: 0, hostname: "127.0.0.1", onListen: a=>console.log(a.port)'))
  entry('hosts/worker',6)
  p.complete()
  cache.set(dir,p)
  return p
}

async function listen(server,run){
  if(!server.listening){
    if(!server.address())server.listen(0,'127.0.0.1')
    await once(server,'listening')
  }
  try{return await run('http://127.0.0.1:'+server.address().port)}
  finally{
    server.closeAllConnections()
    await new Promise(resolve=>server.close(resolve))
  }
}

async function pipeline(dir){
  const {load,read}=build(dir)
  const {readings}=await read('fetch')
  assert.equal(readings[0],200)
  assert.match(readings[1],/^text\/html/)
  const rows=[readings]
  for(const key of ['node','trusted','address']){
    const profile=await read(key)
    const {server}=profile
    if(key==='node'&&!server.listening)await once(server,'listening')
    await listen(server,async origin=>{
      const headers={'x-forwarded-proto':'https','x-forwarded-host':'records.invalid'}
      const out=await fetch(origin+'/',{headers})
      const source=await out.text()
      assert.equal(source,key==='trusted'?'https://records.invalid/':origin+'/')
      const body=new FormData()
      body.append('title','Blue <Sky>')
      const result=await fetch(origin+'/albums/1/edit',{method:'POST',body})
      const markup=await result.text()
      assert.match(markup,/<p>Submitted Blue &lt;Sky&gt;<\/p>/)
      rows.push([out.status,result.status,markup])
      if(key==='trusted'){
        const failed=await fetch(origin+'/fail')
        assert.deepEqual([failed.status,await failed.text(),profile.errors],[500,'Internal Server Error',['unavailable']])
      }else if(key==='address'){
        assert.equal(profile.addresses.length,2)
        for(const value of profile.addresses)assert.match(value,/^Request from 127\.0\.0\.1:\d+$/)
      }
    })
  }
  const {createRouter}=load('router')
  const {timing,elapsed}=await read('app/timing')
  const {RequestId,requestId}=await read('app/middleware/request-id')
  const {requireJson}=await read('app/require-json')
  const order=[]
  function scope(name){return async(c,next)=>{
    order.push('+'+name)
    const out=await next()
    order.push('-'+name)
    return out
  }}
  const r=createRouter({middleware:[timing(),requestId(),scope('first'),requireJson(),scope('second')]})
  r.post('/check',async c=>{
    order.push('action')
    return new Response(c.get(RequestId),{status:201,statusText:'Generated'})
  })
  const ids=new Set()
  const post=async value=>{
    const res=await r.fetch(new Request('https://example.invalid/check',{method:'POST',headers:{'content-type':value}}))
    const id=res.headers.get('X-Request-Id')
    assert.match(id,/^[a-f0-9-]{36}$/)
    assert.ok(!ids.has(id))
    ids.add(id)
    const text=await res.text()
    if(value==='text/plain')assert.deepEqual([res.status,text],[415,'Expected JSON'])
    else assert.deepEqual([res.status,res.statusText,text],[201,'Generated',id])
  }
  await post('text/plain')
  assert.deepEqual(order.splice(0),['+first','-first'])
  await post('Application/JSON ; charset=utf-8')
  assert.deepEqual(order.splice(0),['+first','+second','action','-second','-first'])
  await Promise.all(Array.from({length:8},()=>post('application/json')))
  assert.equal(ids.size,10)

  assert.equal(elapsed.length,10)
  for(const line of elapsed)assert.match(line,/^POST \/check \d+\.\dms$/)
  const logs=[],log=console.log
  let router
  try{
    console.log=value=>logs.push(value)
    ;({router}=await read('app/full'))
  }finally{console.log=log}
  const payload='Album cover\n'.repeat(1000)
  router.get('/cover',()=>new Response(payload))
  const res=await router.fetch(new Request('https://app.invalid/cover',{headers:{'Accept-Encoding':'gzip'}}))
  assert.equal(res.headers.get('content-encoding'),'gzip')
  assert.equal(gunzipSync(await res.arrayBuffer()).toString(),payload)
  rows.push(await response(router.fetch(new Request('https://app.invalid/missing'))))
  assert.equal(logs.length,2)
  assert.match(logs[0],/GET \/cover 200 /)
  assert.match(logs[1],/GET \/missing 404 /)
  return rows
}

test('03 Node listener, trusted proxy, logging, compression, forms and context order',async()=>{
  const expected=await pipeline(pinned)
  assert.deepEqual(await pipeline(local),expected)
})

// Live comparison inputs from Plasma's independent Fetch-host harness.
async function serve(temp,cmd,args,run,control=false) {
  const child = spawn(cmd,args,{
    cwd:temp, stdio:['ignore','pipe','inherit',control?'pipe':'ignore'],
    env:{PATH:process.env.PATH,HOME:temp,TMPDIR:temp,DENO_DIR:join(temp,'deno'),BUN_INSTALL_CACHE_DIR:join(temp,'bun'),NO_COLOR:'1'}
  })
  const closed = new Promise(resolve=>child.once('close',resolve))
  const lines = createInterface({input:child.stdio[control?3:1]})
  try {
    const line = await new Promise((resolve,reject)=>{
      const timer = setTimeout(()=>reject(Error(cmd+' startup timeout')),15000)
      child.once('error',reject)
      lines.once('line',line=>{clearTimeout(timer);resolve(line)})
      closed.then(code=>{clearTimeout(timer);reject(Error(cmd+' exited with '+code))})
    })
    const port = Number(control ? JSON.parse(line).port : line)
    assert.ok(Number.isInteger(port) && port>0 && port<65536,'Bad port '+line)
    await run('http://127.0.0.1:'+port)
  } finally {
    lines.close()
    child.kill()
    const force = setTimeout(()=>child.kill('SIGKILL'),3000)
    try {await closed} finally {clearTimeout(force)}
  }
}

const cases = [
  ['/albums/42?q=abc',200],
  ['/albums/blue%20sky',200],
  ['/albums/42',200,{method:'HEAD'}],
  ['/albums/9',200,{method:'POST',body:new URLSearchParams({_method:'patch',title:'Moon & <sky> 🎧'})}],
  ['/albums/6',200,{method:'PATCH',body:new URLSearchParams({title:'Six'})}],
  ['/albums/4',405,{method:'POST',body:new URLSearchParams({_method:'invalid'})}],
  ['/albums/3',400,{method:'POST',headers:{'content-type':'multipart/form-data; boundary=test'},body:'invalid'}],
  ['/missing',404],
  ['/json',415,{method:'POST',body:'plain'}],
  ['/json',200,{method:'POST',headers:{'content-type':'Application/JSON; charset=utf-8'},body:'{"music":"🎧"}'}],
  ['/redirect',303],
  ['/fail',500]
]
const form = new FormData()
form.append('_method','PATCH')
form.append('title','First song')
form.append('title','Second song')
cases.push(['/albums/7',200,{method:'POST',body:form}])

const ids = new Set()
async function record(response,expected) {
  const {status,headers} = response
  const data = Buffer.from(await response.arrayBuffer())
  let body = data.toString()
  assert.equal(status,expected,body.slice(0,140))
  const id = headers.get('x-request-id')
  if(id) {
    assert.match(id,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    assert.ok(!ids.has(id),'Reused request ID')
    ids.add(id)
    if (body.startsWith('<!DOCTYPE html>')) {
      assert.ok(body.includes(id),'Mismatched request context')
      body=body.replace(id,'<id>')
    }
  }
  return {status,body,hasId:!!id,trace:headers.get('x-trace'),location:headers.get('location'),
    cookies:headers.getSetCookie(),allow:headers.get('allow'),range:headers.get('content-range')}
}

const exchange = (origin,path,init={},peer) => fetch(origin+path,{
  ...init,redirect:'manual',signal:AbortSignal.timeout(8000),
  headers:{'accept-encoding':'identity',...init.headers,...(peer?{'x-test-peer':peer}:{})}
})

async function checkStream(origin,peer) {
  const res = await exchange(origin,'/stream',{},peer)
  assert.equal(res.status,200)
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let body=''
  while (!body.includes('\n')) {
    const {value,done}=await reader.read()
    assert.ok(!done)
    body+=decoder.decode(value)
  }
  assert.equal(body,'start\n')
  const release = await exchange(origin,'/release',{method:'POST'},peer)
  assert.equal(release.status,204)
  for(;;) {
    const {value,done}=await reader.read()
    if(done) break
    body+=decoder.decode(value)
  }
  assert.equal(body,'start\nend\n')
}

async function cancel(origin){
  const client=request(origin+'/wait',{agent:false})
  const end=new Promise(resolve=>client.on('error',resolve).on('response',resolve))
  client.end()
  async function state(value){
    for(let i=0;i<200;i++){
      if(await (await exchange(origin,'/state')).text()===value)return
      await wait(10)
    }
    assert.fail('missing state '+value)
  }
  try{await state('waiting')}
  finally{client.socket?.resetAndDestroy()}
  assert.equal((await end).code,'ECONNRESET')
  await state('cancelled')
}

async function exercise(origin){
  const rows=[]
  for(const [path,status,init] of cases)rows.push(await record(await exchange(origin,path,init),status))
  rows.push(...await Promise.all(Array.from({length:8},async(_,i)=>record(await exchange(origin,'/albums/'+i),200))))
  await checkStream(origin)
  await cancel(origin)
  return rows
}

async function hosted(dir,name){
  const p=build(dir)
  if(name==='node'){
    const {createRequestListener}=p.load('node-fetch-server')
    const {createServer}=await import('node:http')
    const {router}=await p.read('hosts/app/router')
    return listen(createServer(createRequestListener(router.fetch)),exercise)
  }
  const root=join(p.root,'hosts')
  const source=p.bundle(name==='workerd'?'export {default} from "./hosts/worker.mjs"':
    'import "./hosts/'+name+'.mjs"')
  writeFileSync(join(root,'entry.mjs'),source)
  writeFileSync(join(root,'app.capnp'),`
    using Workerd = import "/workerd/workerd.capnp";
    const config :Workerd.Config = (
      services = [(name = "main", worker = (
        modules = [(name = "entry", esModule = embed "entry.mjs")],
        compatibilityDate = "2026-01-01", compatibilityFlags = ["enable_request_signal", "request_signal_passthrough"]
      ))],
      sockets = [(name = "host", address = "127.0.0.1:0", http = (), service = "main")]
    );`)
  const args={
    bun:['--no-install','--no-env-file','entry.mjs'],
    deno:['run','--no-config','--no-lock','--no-prompt','--cached-only','--allow-net=127.0.0.1','entry.mjs'],
    workerd:['serve','--control-fd=3','app.capnp']
  }
  const cmd=process.env[name.toUpperCase()]||name
  let result
  await serve(root,cmd,args[name],async origin=>{result=await exercise(origin)},name==='workerd')
  return result
}

for(const name of ['node','bun','deno','workerd']){
  test('03 '+name+' HTTP entry, 21 exchanges, gated stream and cancelled action',async()=>{
    const expected=await hosted(pinned,name)
    assert.equal(expected.length,21)
    assert.deepEqual(await hosted(local,name),expected)
  })
}
