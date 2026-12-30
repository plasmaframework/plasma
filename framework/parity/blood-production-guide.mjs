import assert from 'node:assert/strict'
import {fork,spawnSync} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {once} from 'node:events'
import {existsSync,mkdirSync,readFileSync,symlinkSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {test} from 'node:test'
import {setTimeout as delay} from 'node:timers/promises'
import {chapter,local,pinned} from './blood-workflows.mjs'

const project=chapter('15-production.md',
  '6c89ddd38264c44b8bd5d92c8c29917e07d35a90ebdaeb2d3aa42d48f45022a0',0,11)
const host=readFileSync(new URL('blood-production-host.ts',import.meta.url),'utf8')
const tools=join(import.meta.dirname,'node_modules')
const trace='records-37'

function prepare(dir) {
  const p=project(dir)
  p.complete()
  const {root,pkg}=p
  mkdirSync(join(root,'app/public'),{recursive:true})
  writeFileSync(join(root,'server.ts'),host.replaceAll("'remix/","'"+pkg+"/"))
  writeFileSync(join(root,'app/public/entry.ts'),"export const title:string='Records'")
  if (dir===local) for(const dep of ['picomatch','oxc-parser','oxc-transform','oxc-minify','oxc-resolver',
    'lightningcss','@typescript-eslint','get-tsconfig','magic-string','source-map-js','@oxc-project']){
    symlinkSync(join(tools,dep),join(dir,'node_modules',dep),'junction')
  }
  const env={PATH:process.env.PATH,NODE_ENV:'production',PORT:'0',ORIGIN:'https://records.test',
    DATABASE_URL:'file:records.db',SESSION_KEY:randomBytes(32).toString('hex'),PROVIDER_KEY:randomBytes(16).toString('hex')}
  return {root,env,args:['--import',pkg+'/node-tsx']}
}

function invalid({root,env,args}) {
  for (const [key,value] of Object.entries({PORT:'-1',ORIGIN:'other',DATABASE_URL:'',
    SESSION_KEY:'',PROVIDER_KEY:'',NODE_ENV:'development'})) {
    const proc=spawnSync(process.execPath,[...args,'server.ts'],{cwd:root,env:{...env,[key]:value},
      encoding:'utf8',timeout:8000})
    assert.ifError(proc.error)
    assert.equal(proc.status,1,proc.stderr)
    assert.match(proc.stderr,/Invalid configuration/)
    assert.ok(!proc.stderr.includes(env.SESSION_KEY)&&!proc.stderr.includes(env.PROVIDER_KEY))
    assert.equal(existsSync(join(root,'records.db')),false)
  }
}

async function server({root,env,args},proxy,exercise) {
  const child=fork('server.ts',[],{cwd:root,execArgv:args,silent:true,
    env:{...env,GATEWAY:proxy?'local':'fixed'}})
  const log=[]
  let output=''
  child.stderr.on('data',chunk=>output+=chunk)
  child.stdout.on('data',chunk=>output+=chunk)
  child.on('message',event=>log.push(event))
  const closed=once(child,'close')
  async function wait(kind){
    const limit=Date.now()+10000
    do {
      const event=log.find(e=>e.kind===kind)
      if (event)return event.data
      if (child.exitCode!==null||child.signalCode)break
      await delay(10)
    }while(Date.now()<limit)
    assert.fail('Missing '+kind+' '+JSON.stringify(log)+' '+output)
  }
  try{
    const {port,href,migrated}=await wait('ready')
    const origin='http://127.0.0.1:'+port
    assert.equal(migrated,proxy?0:1)
    assert.ok(href.startsWith('/assets/') && href!=='/assets/app/public/entry.ts')
    const get=(path,headers={},method='GET')=>{
      const url=new URL(path,origin)
      assert.equal(url.origin,origin)
      return fetch(url,{headers:{'X-Request-Id':trace,'Accept-Encoding':'identity',...headers},
        method,redirect:'error',signal:AbortSignal.timeout(10000)})
    }
    const result=await exercise({get,href,wait}).catch(error=>{error.message+=' '+output+' '+JSON.stringify(log);throw error})
    const work=get('/work')
    await wait('working')
    child.kill(proxy?'SIGINT':'SIGTERM')
    await wait('draining')
    child.kill(proxy?'SIGTERM':'SIGINT')
    await assert.rejects(get('/health'),/fetch failed/)
    child.send('finish')
    assert.equal(await (await work).text(),'finished')
    const total=await wait('stopped')
    assert.deepEqual(await closed,[0,null],output)
    for (const key of ['ready','draining','stopped'])assert.equal(log.filter(e=>e.kind===key).length,1)
    const requests=log.filter(e=>e.kind==='request').map(e=>e.data)
    assert.equal(requests.length,total-Number(!proxy))
    assert.ok(requests.every(row=>row.id===trace))
    assert.deepEqual(log.filter(e=>e.kind==='error').map(e=>e.data),proxy?[]:['adapter'])
    assert.ok(!output.includes(env.SESSION_KEY)&&!output.includes(env.PROVIDER_KEY))
    return [result,requests.map(({status,path})=>[status,path===href?'entry':path])]
  }finally{
    if (child.exitCode===null&&!child.signalCode) child.kill('SIGKILL')
    await closed
  }
}

async function replay(dir) {
  const p=prepare(dir)
  invalid(p)
  const output=[]
  let cookie,etag,asset
  for(const proxy of [false,true]) {
    output.push(await server(p,proxy,async({get,href,wait})=>{
      const response=await get('/health')
      if(!response.ok)throw Error('Health failed '+response.status+' '+await response.text())
      assert.equal(response.headers.get('X-Request-Id'),trace)
      assert.equal(response.headers.get('Cache-Control'),'no-store')
      const health=await response.json()
      assert.deepEqual(health,{ready:true,count:Number(proxy)})
      const origin=await (await get('/origin',{'X-Forwarded-Host':'gateway.test','X-Forwarded-Proto':'https',
        'X-Forwarded-For':'192.0.2.7'})).json()
      assert.deepEqual(origin,proxy?['https://gateway.test','192.0.2.7']:['https://records.test','127.0.0.1'])
      const script=await get(href)
      assert.match(script.headers.get('Cache-Control'),/immutable/)
      assert.match(await script.text(),/Records/)
      if (!proxy) {
        asset=href
        const missing=await get('/cover')
        assert.equal(missing.status,404)
        assert.equal(await missing.text(),'')
        const saved=await get('/record',{},'POST')
        assert.equal(await saved.text(),'saved')
        const header=saved.headers.get('Set-Cookie')
        assert.match(header,/HttpOnly/i)
        assert.match(header,/Secure/i)
        cookie=header.split(';')[0]
      } else assert.equal(href,asset)
      assert.equal(await (await get('/account')).text(),'guest')
      const gzip={'Accept-Encoding':'gzip'}
      const html=await get('/account',{...gzip,Cookie:cookie})
      assert.match(html.headers.get('Vary'),/Accept-Encoding/i)
      assert.equal(html.headers.get('Cache-Control'),'private, no-store')
      assert.equal(html.headers.get('Content-Encoding'),'gzip')
      assert.equal(await html.text(),'editor')
      const file=await get('/cover',gzip)
      assert.equal(file.headers.get('Cache-Control'),'public, max-age=60')
      assert.equal(file.headers.get('Content-Encoding'),null)
      if(!proxy)etag=file.headers.get('ETag')
      assert.ok(etag)
      assert.equal(file.headers.get('ETag'),etag)
      assert.equal(await file.text(),'cover-bytes')
      const unchanged=await get('/cover',{'If-None-Match':etag})
      assert.equal(unchanged.status,304)
      const range=await get('/cover',{...gzip,Range:'bytes=1-3'})
      assert.equal(range.status,206)
      assert.equal(range.headers.get('Content-Range'),'bytes 1-3/11')
      assert.equal(range.headers.get('Content-Encoding'),null)
      assert.equal(await range.text(),'ove')
      const fixed=await get('/fixed',gzip), already=await get('/already',gzip)
      assert.equal(fixed.headers.get('Content-Encoding'),null)
      assert.equal(await fixed.text(),'plain')
      assert.equal(already.headers.get('Content-Encoding'),'identity')
      assert.equal(await already.text(),'original')
      if(!proxy){
        const error=await get('/fail')
        assert.equal(error.status,500)
        assert.equal(await error.text(),'Unable to complete request')
        const stream=await get('/events',gzip)
        assert.equal(stream.headers.get('Content-Encoding'),'gzip')
        const reader=stream.body.pipeThrough(new TextDecoderStream()).getReader()
        let event=''
        while (!event.endsWith('\n\n')){
          const part=await reader.read()
          assert.ok(!part.done)
          event+=part.value
        }
        assert.equal(event,'data: ready\n\n')
        await reader.cancel()
        await wait('aborted')
      }
      return {health,origin,cache:script.headers.get('Cache-Control')}
    }))
  }
  return output
}

test('15 start, validate, serve, observe, drain and restart with persistent state',async()=>{
  const expected=await replay(pinned)
  assert.deepEqual(await replay(local),expected)
})
