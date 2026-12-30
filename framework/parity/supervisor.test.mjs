import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,readFileSync,rmSync,existsSync} from 'node:fs'
import {setTimeout as pause} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import * as pinned from 'remix/node-hmr'
import * as plasma from '../src/node-hmr.mjs'
import {start} from './hmr-reference.mjs'

test('retry decisions, request identity, async policy and generation ordering',async()=>{
  async function trace(engine,method,result,roll,policy){
    const log=[]
    let generation=5,count=0
    const req=new Request('https://app.invalid/',{method})
    const runner={get generation(){return generation},async ready(){log.push('ready '+generation)}}
    const fn=engine.createHmrReadyFetch(runner,async r=>{
      log.push(['fetch',r===req,generation])
      if(++count>1)return new Response(null,{status:200})
      if(roll)generation++
      if(result==='error')throw Error('failed')
      return new Response(null,{status:result})
    },policy==='default'?{}:{async shouldRetry(ctx){
      log.push(['decide',ctx.request===req,ctx.generation,ctx.error?.message,ctx.response?.status])
      await Promise.resolve()
      if(policy==='throw')throw Error('hook')
      return policy==='yes'
    }})
    try{log.push((await fn(req)).status)}catch(e){log.push(e.message)}
    return log
  }
  let n=0
  for(const method of ['GET','HEAD','POST','PUT','PATCH','DELETE'])
    for(const kind of [200,400,500,502,503,504,'error'])for(const roll of [true,false])
      for(const policy of ['default','yes','no','throw']){
        const args=[method,kind,roll,policy]
        assert.deepEqual(await trace(plasma,...args),await trace(pinned,...args))
        n++
      }
  assert.equal(n,336)
})
test('channel configuration and unsupervised imports',async()=>{
  for(const config of [{pathname:'wrong'},{mode:'fetch',publicUrl:'  '},{port:-1},{port:1.5},{port:65536}]){
    function error(engine){
      try{engine.run('never.mjs',{browserHmrChannel:config})}catch(e){return [e.name,e.message]}
      assert.fail('invalid options accepted')
    }
    assert.deepEqual(error(plasma),error(pinned))
  }
  const failure=path=>import(path).then(()=>null,e=>[e.name,e.message])
  assert.deepEqual(await failure('../src/node-hmr-runtime.mjs'),await failure('remix/node-hmr/runtime'))
})
async function ready(runner){
  let timer
  try{await Promise.race([runner.ready(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('child not ready')),6000)})])}
  finally{clearTimeout(timer)}
}
async function until(check){
  for(let n=0;n<220;n++){const value=check();if(value)return value;await pause(25)}
  throw Error('No watcher notification')
}
const runtime=new URL('../src/node-hmr-runtime.mjs',import.meta.url).href
const source=(entry,mode)=>`
import {writeFileSync,appendFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {emitServerReady,createBrowserHmrChannel} from '${entry}'
const mode='${mode}'
const out=data=>appendFileSync('events',JSON.stringify(data)+'\\n')
try{
 const channel=await createBrowserHmrChannel()
 const other=await createBrowserHmrChannel()
 const file=resolve('sample.css')
 const off=other.onFileEvents(async()=>{out('bad');return []})
 off()
 other.updateWatchedFiles({add:[file,file],remove:[]})
 other.close()
 other.close()
 channel.onFileEvents(async batch=>{
   const events=batch.map(e=>[e.event,e.filePath===file])
   out(events)
   return [{type:'update',data:{css:events}}]
 })
 channel.updateWatchedFiles({add:[file],remove:[]})
 channel.updateWatchedFiles({add:[file],remove:[]})
 out([channel.url,Object.keys(channel).sort()])
}catch(e){out(e.message)}
out([process.env.REMIX_NODE_HMR,process.argv.slice(2),process.env.FIXTURE])
emitServerReady()
writeFileSync('ready','1')
setInterval(()=>{},10000)
`
async function exercise(engine,mode){
  const cwd=mkdtempSync(fileURLToPath(new URL('./.watch-',import.meta.url)))
  const path=name=>join(cwd,name)
  const events=()=>readFileSync(path('events'),'utf8').trim().split('\n').map(v=>JSON.parse(v))
  const entry=engine===pinned?'remix/node-hmr/runtime':runtime
  const embedded=mode==='fetch'
  writeFileSync(path('sample.css'),'body{}')
  writeFileSync(path('entry.mjs'),source(entry,mode))
  const runner=start(engine,'./entry.mjs',{cwd,watch:{poll:true,pollInterval:30},
    entryArgs:['one','two'],env:{...process.env,FIXTURE:'local'},
    browserHmrChannel:mode==='off'?false:embedded?{mode:'fetch',pathname:'/events',publicUrl:'/dev'}:{port:0}})
  const observations=[]
  try{
    await until(()=>existsSync(path('ready')))
    await ready(runner)
    const initial=events()
    observations.push([runner.generation,typeof runner.fetch,...initial])
    if(mode==='off')return observations
    let address=initial[0][0]
    const request=(name,method='GET')=>new Request('http://app.invalid/'+name,{method})
    if(embedded){
      for(const [url,method] of [['other','GET'],['events','POST'],['events','HEAD']])observations.push(runner.fetch(request(url,method)))
    }else{
      assert.ok(address.startsWith('http://127.0.0.1:'))
      initial[0][0]=new URL(address).pathname
      for(const method of ['POST','OPTIONS']){
        const res=await fetch(address,{method})
        observations.push([res.status,res.headers.get('access-control-allow-methods')])
      }
    }
    const ctrl=new AbortController()
    const res=embedded?runner.fetch(new Request(request('events?dev=1'),{signal:ctrl.signal})):await fetch(address,{signal:ctrl.signal})
    observations.push([res.status,...['content-type','cache-control','x-accel-buffering'].map(k=>res.headers.get(k))])
    const reader=res.body.pipeThrough(new TextDecoderStream()).getReader()
    async function next(){
      const timer=setTimeout(()=>ctrl.abort(),6000)
      try{return (await reader.read()).value}finally{clearTimeout(timer)}
    }
    observations.push(await next())
    await pause(260)
    writeFileSync(path('sample.css'),'body{color:blue}')
    observations.push(await next())
    ctrl.abort()
    await reader.cancel().catch(()=>{})
    observations.push([runner.generation,events().slice(2)])
    await runner.close()
    if(embedded)observations.push(runner.fetch(request('events')).status)
    return observations
  }finally{
    await runner.close()
    rmSync(cwd,{force:true,recursive:true})
  }
}
for(const mode of ['off','fetch','server'])test('child bridge and real '+mode+' file events', {timeout:25000},async()=>{
  const expected=await exercise(pinned,mode)
  const actual=await exercise(plasma,mode)
  assert.deepEqual(actual,expected)
  if(mode!=='off')assert.ok(JSON.stringify(expected).includes('browser:update'))
})

async function revision(engine,hot){
  const cwd=mkdtempSync(fileURLToPath(new URL('./.watch-',import.meta.url)))
  const path=join(cwd,'entry.mjs'),log=join(cwd,'log')
  const dep=join(cwd,'dep.mjs')
  if(hot==='dep'){
    writeFileSync(dep,'export const item=1')
    writeFileSync(join(cwd,'other.mjs'),'export const item=7')
  }
  const contents=n=>`
import {appendFileSync} from 'node:fs'
import {emitServerReady} from '${engine===pinned?'remix/node-hmr/runtime':runtime}'
export const value=${n}
const out=v=>appendFileSync('log',v+'\\n')
out('started '+value)
${hot==='dep'?`
import './dep.mjs'
import './other.mjs'
import.meta.hot.accept('./dep.mjs',mod=>out('accepted '+mod.item))
import.meta.hot.accept(['./other.mjs','./dep.mjs'],([other,changed])=>out('index '+(other===undefined)+' '+changed.item))
`:hot?`
import.meta.hot.dispose(data=>{data.last=value;out('disposed '+value)})
import.meta.hot.accept(next=>{out('accepted '+next.value)})
out('prior '+(import.meta.hot.data.last??0))`:''}
emitServerReady()
setInterval(()=>{},10000)
`
  writeFileSync(path,contents(1))
  // Node's default loader returns bytes. The pinned hook analyses text
  // provided by earlier hooks such as a TS loader. Use the same text input.
  writeFileSync(join(cwd,'text.mjs'),`import {registerHooks} from 'node:module'
registerHooks({load(url,c,next){
  const r=next(url,c)
  if(r.format==='module'&&r.source&&typeof r.source!=='string')return {...r,source:new TextDecoder().decode(r.source)}
  return r
}})`)
  const runner=start(engine,'./entry.mjs',{cwd,nodeArgs:['--import','./text.mjs'],browserHmrChannel:'fetch',watch:{ignore:['log'],poll:true,pollInterval:25}})
  try{
    await until(()=>existsSync(log))
    await ready(runner)
    const rows=[runner.generation]
    const reader=runner.fetch(new Request('http://app.invalid/__remix_hmr')).body.pipeThrough(new TextDecoderStream()).getReader()
    assert.equal((await reader.read()).value,': connected\n\n')
    await pause(220)
    if(hot==='dep')writeFileSync(dep,'export const item=2')
    else writeFileSync(path,contents(2))
    await until(()=>readFileSync(log,'utf8').includes(hot?'accepted 2':'started 2'))
    await ready(runner)
    const timer=setTimeout(()=>reader.cancel(),4000)
    try{rows.push((await reader.read()).value)}finally{clearTimeout(timer)}
    rows.push(runner.generation,readFileSync(log,'utf8').trim().split('\n'))
    await reader.cancel()
    return rows
  }finally{
    await runner.close()
    rmSync(cwd,{recursive:true,force:true})
  }
}
for(const hot of [true,false])test(hot?'accepted change retains data':'restart waits for new child readiness',async()=>{
  const expected=await revision(pinned,hot)
  assert.equal(expected[2],1)
  assert.deepEqual(await revision(plasma,hot),expected)
})

test('direct dependencies keep ordered array slots and update single handlers',async()=>{
  const expected=await revision(pinned,'dep')
  assert.ok(expected[3].includes('index true 2'))
  assert.deepEqual(await revision(plasma,'dep'),expected)
})

async function indirect(engine,mode){
  const cwd=mkdtempSync(fileURLToPath(new URL('./.watch-',import.meta.url)))
  const put=(file,source)=>writeFileSync(join(cwd,file+'.mjs'),source)
  const log=join(cwd,'events')
  const lines=()=>existsSync(log)?readFileSync(log,'utf8').trim().split('\n'):[]
  const notify="import {appendFileSync} from 'node:fs';const out=v=>appendFileSync('events',v+'\\n');"
  put('text',`import {registerHooks} from 'node:module'
    registerHooks({load(url,c,next){const r=next(url,c)
      return r.format==='module'&&r.source&&typeof r.source!=='string'?{...r,source:new TextDecoder().decode(r.source)}:r
    }})`)
  put('leaf','export const number=1')
  put('left',"import {number} from './leaf.mjs';export const left=number*2")
  put('right',"import {number} from './leaf.mjs';export const right=number*3")
  put('steady',notify+"out('steady');export const base=10")
  put('sum',`${notify}
    import {left} from './left.mjs'
    import {right} from './right.mjs'
    import {base} from './steady.mjs'
    export const total=left+right+base
    out('total '+total)
    import.meta.hot.dispose(()=>out('drop '+total))
    ${mode==='self'?"import.meta.hot.accept(next=>out('self '+next.total))":''}
  `)
  put('entry',`${notify}
    import {emitServerReady} from '${engine===pinned?'remix/node-hmr/runtime':runtime}'
    import {total} from './sum.mjs'
    ${mode==='mixed'?"import './leaf.mjs'":''}
    ${mode==='self'?'':"import.meta.hot.accept('./sum.mjs',next=>out('dep '+next.total))"}
    out('start '+total)
    emitServerReady()
    setInterval(()=>{},10000)
  `)
  const runner=start(engine,'./entry.mjs',{cwd,nodeArgs:['--import','./text.mjs'],browserHmrChannel:false,watch:{ignore:['events'],poll:true,pollInterval:30}})
  try{
    await until(()=>lines().includes('start 15'))
    await ready(runner)
    const generations=[runner.generation]
    for(const n of [2,3]){
      await pause(230)
      put('leaf','export const number='+n)
      await until(()=>lines().some(row=>row.endsWith(' '+(10+5*n))&&!row.startsWith('total')))
      await ready(runner)
      generations.push(runner.generation)
    }
    return {lines:lines(),generations}
  } finally {
    await runner.close()
    rmSync(cwd,{recursive:true,force:true})
  }
}
for(const mode of ['self','dep','mixed'])test('diamond import graph '+mode,async()=>{
  const expected=await indirect(pinned,mode)
  assert.deepEqual(expected.generations,[0,1,2])
  assert.deepEqual(await indirect(plasma,mode),expected)
})

async function recover(engine,scenario){
  const cwd=mkdtempSync(fileURLToPath(new URL('./.watch-',import.meta.url)))
  const log=join(cwd,'log'),path=join(cwd,'main.mjs')
  const rows=()=>existsSync(log)?readFileSync(log,'utf8').trim().split('\n'):[]
  const entry=n=>`
    import {appendFileSync} from 'node:fs'
    import {emitServerReady} from '${engine===pinned?'remix/node-hmr/runtime':runtime}'
    const out=v=>appendFileSync('log',v+'\\n')
    export const value=${n}
    globalThis.didRun=true
    out('load '+value)
    import.meta.hot.accept(mod=>{
      out('accept '+mod.value)
      if(mod.value===2)import.meta.hot.invalidate('decline')
    })
    import.meta.hot.dispose(()=>out('drop '+value))
    emitServerReady()
    setInterval(()=>{},10000)
  `
  writeFileSync(join(cwd,'text.mjs'),`import {registerHooks} from 'node:module'
    import {writeFileSync} from 'node:fs'
    process.on('exit',code=>{if(code!==0&&!globalThis.didRun)writeFileSync(${JSON.stringify(cwd+'-exit')},String(code))})
    registerHooks({load(url,c,next){const r=next(url,c)
      return r.format==='module'&&r.source&&typeof r.source!=='string'?{...r,source:new TextDecoder().decode(r.source)}:r
    }})`)
  writeFileSync(path,entry(1))
  const runner=start(engine,'./main.mjs',{cwd,nodeArgs:['--import','./text.mjs'],browserHmrChannel:false,watch:{ignore:['log'],poll:true,pollInterval:25}})
  try{
    await until(()=>rows().includes('load 1'))
    await ready(runner)
    await pause(230)
    writeFileSync(path,scenario==='syntax'?'export const broken =':entry(2))
    if(scenario==='syntax'){
      await until(()=>rows().filter(x=>x==='drop 1').length===2)
      // Loading the broken file can take longer than a fixed sleep on CI.
      // Do not repair it before the replacement child has actually failed.
      await until(()=>existsSync(cwd+'-exit'))
      await pause(100)
      assert.equal(await Promise.race([runner.ready().then(()=>true),pause(80,false)]),false)
    }
    else await until(()=>rows().filter(x=>x==='load 2').length===2)
    await pause(240)
    const before=runner.generation
    writeFileSync(path,entry(3))
    await until(()=>rows().includes('load 3'))
    await ready(runner)
    return [before,runner.generation,rows()]
  }finally{
    await runner.close()
    rmSync(cwd+'-exit',{force:true})
    rmSync(cwd,{recursive:true,force:true})
  }
}
for(const scenario of ['decline','syntax'])test('recover after '+scenario,async()=>{
  const expected=await recover(pinned,scenario)
  assert.equal(expected[1],scenario==='syntax'?1:2)
  const actual=await recover(plasma,scenario)
  assert.deepEqual(actual,expected)
})
