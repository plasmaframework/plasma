import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {copyFileSync,mkdtempSync,mkdirSync,writeFileSync,existsSync,readFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {setTimeout as pause} from 'node:timers/promises'
import * as pinned from 'remix/node-hmr'
import * as plasma from '../src/node-hmr.mjs'
import {start as supervise} from './hmr-reference.mjs'

async function bounded(action,what,ms=6500){
  let timer
  try{
    return await Promise.race([action,new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('Timed out waiting for '+what)),ms)
    })])
  }finally{clearTimeout(timer)}
}

function project(t,engine){
  const cwd=mkdtempSync(join(import.meta.dirname,'.watch-'))
  const put=(name,source)=>writeFileSync(join(cwd,name),source)
  const path=join(cwd,'events')
  const rows=()=>existsSync(path)?readFileSync(path,'utf8').trim().split('\n'):[]
  async function wait(row){
    const until=performance.now()+6500
    while(!rows().includes(row)){
      if(performance.now()>until)throw Error('Missing '+row+', saw '+rows())
      await pause(20)
    }
  }
  const runtime=engine===pinned?'remix/node-hmr/runtime':new URL('../src/node-hmr-runtime.mjs',import.meta.url).href
  const supervisor=engine===pinned?'remix/node-hmr':new URL('../src/node-hmr.mjs',import.meta.url).href
  // The pinned loader analyses text from earlier hooks, so both engines
  // receive the same source bytes decoded before HMR instrumentation.
  put('text.mjs',[
    "import {registerHooks} from 'node:module'",
    "registerHooks({load(url,c,next){const r=next(url,c)",
    "  return r.format==='module'&&r.source&&typeof r.source!=='string'?{...r,source:new TextDecoder().decode(r.source)}:r",
    "}})"
  ].join('\n'))
  const setup=[
    "import {appendFileSync,existsSync} from 'node:fs'",
    "import {resolve} from 'node:path'",
    "import {setTimeout as delay} from 'node:timers/promises'",
    "import {emitServerReady,createBrowserHmrChannel} from "+JSON.stringify(runtime),
    "const out=v=>appendFileSync('events',v+'\\n')"
  ].join('\n')+'\n'
  const options={cwd,nodeArgs:['--import','./text.mjs'],browserHmrChannel:'fetch',
    watch:{poll:true,pollInterval:25,ignore:['events','release-*']}}
  let runner
  async function stop(){
    const active=runner
    runner=undefined
    await active?.close()
  }
  t.after(async()=>{
    try{await stop()}finally{rmSync(cwd,{recursive:true,force:true})}
  })
  function start(){
    runner=supervise(engine,'./entry.mjs',options)
    return runner
  }
  return {t,cwd,put,rows,wait,start,stop,setup,supervisor,options,engine}
}

function compare(name,trace,check){
  test(name,{timeout:30000},async t=>{
    const expected=await trace(project(t,pinned))
    check(expected)
    const actual=await trace(project(t,plasma))
    assert.deepEqual(actual,expected)
  })
}

function subscribe(runner){
  const reader=runner.fetch(new Request('http://app.invalid/__remix_hmr')).body
    .pipeThrough(new TextDecoderStream()).getReader()
  return async()=> (await bounded(reader.read(),'SSE message')).value
}

for(const signal of ['SIGINT','SIGTERM']){
  const windows=process.platform==='win32'
  const name=windows?'Windows parent '+signal+' listener via IPC terminates its worker':
    'parent forwards '+signal+' and awaits application shutdown'
  compare(name,async({cwd,put,setup,wait,rows,supervisor,options})=>{
    put('entry.mjs',setup+[
      "const timer=setTimeout(()=>process.exit(1),9000)",
      "import.meta.hot.dispose(async()=>{await delay(15);out('dispose')})",
      "for(const name of ['SIGINT','SIGTERM'])process.once(name,async()=>{",
      "  out(name);await delay(80);out('drained');clearTimeout(timer)",
      "})",
      "emitServerReady()"
    ].join('\n'))
    put('parent.mjs',[
      "import {run} from "+JSON.stringify(supervisor),
      "import {appendFileSync} from 'node:fs'",
      "import {subscribe} from 'node:diagnostics_channel'",
      "subscribe('child_process',({process:worker})=>worker.once('exit',()=>{",
      "  appendFileSync('events','stopped '+worker.killed+'\\n')",
      "}))",
      "const runner=run('./entry.mjs',"+JSON.stringify(options)+")",
      "await runner.ready()",
      "if(process.send)process.once('message',name=>{process.disconnect();process.emit(name,name)})",
      "appendFileSync('events','ready\\n')"
    ].join('\n'))
    // On Windows child.kill() forcibly ends the parent and can orphan the
    // application. Exercise its listener via IPC, without claiming to send
    // a console interrupt. Observe the worker's actual exit on both hosts.
    const stdio=windows?['ignore','inherit','inherit','ipc']:'inherit'
    const child=spawn(process.execPath,['parent.mjs'],{cwd,stdio,timeout:12000})
    const gone=once(child,'exit')
    try{
      await wait('ready')
      if(windows)child.send(signal)
      else child.kill(signal)
      const outcome=await bounded(gone,'parent exit')
      return [outcome,rows()]
    }finally{
      if(child.exitCode===null&&child.signalCode===null){child.kill('SIGTERM');await gone}
    }
  },result=>assert.deepEqual(result,[[0,null],windows?['ready','stopped true']:
    ['ready',signal,'dispose','drained','stopped true']]))
}

test('concurrent Plasma runners share and release their signal handlers',async()=>{
  const signals=['SIGINT','SIGTERM']
  const snapshot=()=>signals.map(signal=>process.rawListeners(signal))
  const before=snapshot()
  const runners=[]
  try{
    for(let i=0;i<12;i++)runners.push(plasma.run('./never-start.mjs',{browserHmrChannel:false}))
    const during=snapshot()
    // Close synchronously before the queued launches and check that all
    // pending ready promises complete, even with repeated close requests.
    const stopped=runners.flatMap(runner=>[runner.ready(),runner.close(),runner.close()])
    await bounded(Promise.all(stopped),'early close')
    for(const [i,list] of during.entries())assert.equal(list.length,before[i].length+1)
    assert.deepEqual(snapshot(),before)
  }finally{await Promise.all(runners.map(runner=>runner.close()))}
})

compare('initial boot and accepted entry edits wait for explicit readiness',async({put,start,wait,setup,rows})=>{
  const entry=n=>put('entry.mjs',setup+[
    "export const revision="+n,
    "out('boot '+revision)",
    "import.meta.hot.accept(next=>out('accept '+next.revision))",
    "const timer=setInterval(()=>{},10000)",
    "import.meta.hot.dispose(()=>clearInterval(timer))",
    "async function listen(){",
    "  while(!existsSync('release-'+revision))await delay(10)",
    "  out('listening '+revision);emitServerReady()",
    "}",
    "void listen()"
  ].join('\n'))
  entry(1)
  const runner=start()
  const next=subscribe(runner)
  assert.equal(await next(),': connected\n\n')
  const observations=[]
  for(const n of [1,2]){
    if(n===2)entry(2)
    await wait(n===1?'boot 1':'accept 2')
    observations.push(await Promise.race([runner.ready().then(()=>true),pause(375,false)]))
    put('release-'+n,'')
    await wait('listening '+n)
    await bounded(runner.ready(),'server ready')
    observations.push(runner.generation)
  }
  return [observations,await next(),rows()]
},([states,message])=>{
  assert.deepEqual(states,[false,0,false,1])
  assert.equal(message,'data: {"type":"server:update"}\n\n')
})

for(const [failure,attempt] of [
  ['reject',"throw Error('bad stylesheet')"],
  ['timeout',"return await new Promise(()=>{})"],
  ['invalid payload',"return [{type:'update',data:null}]"],
  ['circular payload',"const data={};data.loop=data;return [{type:'update',data}]"]
]){
  compare('browser event '+failure+' does not restart a healthy server',async({put,setup,start,wait,rows})=>{
    put('theme.css','body{}')
    put('entry.mjs',setup+[
      "const channel=await createBrowserHmrChannel()",
      "channel.updateWatchedFiles({add:[resolve('theme.css')],remove:[]})",
      "let first=true",
      "channel.onFileEvents(async events=>{",
      "  if(first){first=false;out('handling');",
      attempt,
      "  }",
      "  return [{type:'update',data:{css:events[0].event}}]",
      "})",
      "out('started');emitServerReady();setInterval(()=>{},10000)"
    ].join('\n'))
    const runner=start()
    const next=subscribe(runner)
    assert.equal(await next(),': connected\n\n')
    await bounded(runner.ready(),'style server')
    await pause(250)
    put('theme.css','body{color:blue}')
    await wait('handling')
    await bounded(runner.ready(),'rejected stylesheet')
    const state=[runner.generation,rows()]
    if(!runner.generation){
      await pause(220)
      put('theme.css','body{color:red}')
      state.push(await next())
    }
    return state
  },result=>assert.deepEqual(result,[0,['started','handling'],'data: {"data":{"css":"change"},"type":"browser:update"}\n\n']))
}

for (const firstBoot of [true,false]) {
  const name=firstBoot?'repairing a TypeScript dependency rejected on initial boot':
    'correcting a broken TypeScript dependency restores readiness and subsequent hot edits'
  compare(name,project=>dependencyRecovery(project,firstBoot),result=>{
    const update='data: {"type":"server:update"}\n\n'
    const generation=firstBoot?0:1
    assert.deepEqual(result,[false,[generation,update],[generation+1,update],
      [...firstBoot?[]:['started 1'],'failed','started 2','accepted 3']])
  })
}

async function dependencyRecovery({cwd,put,setup,wait,rows,start,options,engine},firstBoot){
  put('package.json','{"type":"module"}')
  mkdirSync(join(cwd,'lib'))
  // Observe the worker failing before the module can load.
  // Recover by editing the broken file alone, without touching its importer.
  put('failure.mjs',[
    "import {appendFileSync} from 'node:fs'",
    "let syntax=false",
    "process.on('uncaughtExceptionMonitor',e=>{syntax=e instanceof SyntaxError})",
    "process.on('exit',code=>{if(syntax&&code)appendFileSync('events','failed\\n')})"
  ].join('\n'))
  if(engine===plasma)for(const name of ['node-tsx.mjs','load-module.mjs']){
    copyFileSync(new URL('../src/'+name,import.meta.url),join(cwd,name))
  }
  options.nodeArgs.push('--import',engine===pinned?'remix/node-tsx':'./node-tsx.mjs','--import','./failure.mjs')
  const save=value=>put('lib/title.ts','export const value: number = '+value)
  save(firstBoot?'':'1')
  put('entry.mjs',setup+[
    "import {value} from './lib/title.ts'",
    "import.meta.hot.accept('./lib/title.ts',mod=>out('accepted '+mod.value))",
    "out('started '+value);emitServerReady();setInterval(()=>{},10000)"
  ].join('\n'))
  const runner=start()
  const next=subscribe(runner)
  assert.equal(await next(),': connected\n\n')
  if(!firstBoot){
    await bounded(runner.ready(),'initial server')
    await pause(250)
    save('')
  }
  await wait('failed')
  const recovery=next()
  const ready=runner.ready()
  const early=await Promise.race([ready.then(()=>true),recovery.then(()=>true),pause(200,false)])
  save('2')
  await bounded(ready,'repaired server')
  const first=[runner.generation,await recovery]
  await pause(250)
  save('3')
  await wait('accepted 3')
  await bounded(runner.ready(),'next hot edit')
  return [early,first,[runner.generation,await next()],rows()]
}

for(const scenario of ['persistent','propagate','consumers','detach']){
  compare('repeated edits to '+scenario+' graph',async({t,put,setup,wait,start,rows})=>{
    const leaf=n=>put('leaf.mjs','export const value='+n)
    const changing=n=>put('changing.mjs',setup+[
      scenario==='detach'&&n===1?"import './leaf.mjs'":"",
      "export const version="+n,
      "out('evaluated '+version)",
      "import.meta.hot.dispose(()=>out('dispose '+version))",
      scenario==='consumers'?'':[
        "import.meta.hot.accept(async next=>{",
        "  out('handler '+version+' '+next.version)",
        scenario==='propagate'?"  if(next.version===2){await delay(10);import.meta.hot.invalidate('pass to importer')}":'',
        "})"
      ].join('\n')
    ].join('\n'))
    leaf(1)
    changing(1)
    for(const name of ['left','right']){
      put(name+'.mjs',setup+[
        "import './changing.mjs'",
        "import.meta.hot.accept('./changing.mjs',next=>out('"+name+" '+next.version))"
      ].join('\n'))
    }
    put('entry.mjs',setup+[
      scenario==='consumers'?"import './left.mjs';import './right.mjs'":"import './changing.mjs'",
      scenario==='propagate'?"import.meta.hot.accept('./changing.mjs',next=>out('parent '+next.version))":'',
      "out('started');emitServerReady();setInterval(()=>{},10000)"
    ].join('\n'))
    const runner=start()
    const next=subscribe(runner)
    assert.equal(await next(),': connected\n\n')
    await bounded(runner.ready(),'graph server')
    const generations=[]
    for(const n of [2,3]){
      await pause(240)
      if(scenario==='detach'&&n===3){
        leaf(2)
        await pause(450)
        await bounded(runner.ready(),'detached edit')
        generations.push(runner.generation)
      }
      // The reference builds each consumer's import URL with Date.now().
      // Give one edit a single timestamp so a millisecond boundary cannot
      // turn it into two different modules. All timers and I/O stay real.
      const timestamp=Date.now()
      const clock=scenario==='consumers'?t.mock.method(Date,'now',()=>timestamp):undefined
      try{
        changing(n)
        await wait('evaluated '+n)
        assert.equal(await next(),'data: {"type":"server:update"}\n\n')
        await bounded(runner.ready(),'edited graph')
      }finally{clock?.mock.restore()}
      generations.push(runner.generation)
    }
    return [generations,rows()]
  },([generations,rows])=>{
    assert.deepEqual(generations,scenario==='consumers'?[2,4]:scenario==='detach'?[1,1,2]:[1,2])
    assert.equal(rows.filter(row=>row==='started').length,1)
    if(scenario==='consumers'){
      for(const name of ['left','right'])for(const n of [2,3])assert.ok(rows.includes(name+' '+n))
    }else{
      assert.ok(rows.includes('handler 1 3'))
      assert.ok(rows.includes('dispose 2'))
      if(scenario==='propagate')assert.ok(rows.includes('parent 2'))
    }
  })
}

compare('conditional package exports and application import aliases use the supervised graph',async({cwd,put,setup,wait,start,rows})=>{
  const dir='node_modules/dev-colours/'
  mkdirSync(join(cwd,dir),{recursive:true})
  put('package.json',JSON.stringify({imports:{'#accent':'./accent.mjs'}}))
  put(dir+'package.json',JSON.stringify({name:'dev-colours',exports:{'node-hmr':'./dev.mjs',default:'./public.mjs'}}))
  put(dir+'public.mjs',"throw Error('wrong export condition')")
  const colour=(name,value)=>put(name,'export const colour='+JSON.stringify(value))
  colour(dir+'dev.mjs','blue')
  colour('accent.mjs','orange')
  put('entry.mjs',setup+[
    "import {colour as base} from 'dev-colours'",
    "import {colour as accent} from '#accent'",
    "out('started '+base+' '+accent)",
    "import.meta.hot.accept('dev-colours',next=>out('base '+next.colour))",
    "import.meta.hot.accept('#accent',next=>out('accent '+next.colour))",
    "emitServerReady();setInterval(()=>{},10000)"
  ].join('\n'))
  const runner=start()
  await bounded(runner.ready(),'package server')
  await pause(250)
  colour(dir+'dev.mjs','navy')
  await wait('base navy')
  await bounded(runner.ready(),'package edit')
  await pause(250)
  colour('accent.mjs','amber')
  await wait('accent amber')
  await bounded(runner.ready(),'alias edit')
  return [runner.generation,rows()]
},result=>assert.deepEqual(result,[2,['started blue orange','base navy','accent amber']]))

compare('concurrent channels share a file, release owners and clean up subscribers',async({put,setup,start,rows})=>{
  put('theme.css','body{}')
  put('entry.mjs',setup+[
    "const [a,b]=await Promise.all([createBrowserHmrChannel(),createBrowserHmrChannel()])",
    "out('shared '+(a.url===b.url))",
    "for(const channel of [a,b])channel.updateWatchedFiles({add:[resolve('theme.css')],remove:[]})",
    "const off=a.onFileEvents(async()=>{out('bad');return []})",
    "off()",
    "a.onFileEvents(async()=>{a.close();await delay(10);return [{type:'update',data:{owner:'a'}}]})",
    "let count=0",
    "b.onFileEvents(async()=>{",
    "  if(++count===1)return [{type:'update',data:{owner:'b'}}]",
    "  b.close();b.close();b.updateWatchedFiles({add:[resolve('theme.css')],remove:[]})",
    "  return [{type:'update',data:{owner:'b'}},{type:'reload'}]",
    "})",
    "emitServerReady();setInterval(()=>{},10000)"
  ].join('\n'))
  const runner=start()
  const streams=[subscribe(runner),subscribe(runner)]
  const request=signal=>runner.fetch(new Request('http://app.invalid/__remix_hmr',{signal})).body
  const aborted=request(AbortSignal.abort())
  const ctrl=new AbortController()
  const cancelled=request(ctrl.signal)
  await cancelled.cancel()
  ctrl.abort()
  assert.ok((await aborted.getReader().read()).done)
  await bounded(runner.ready(),'shared channels')
  const observations=[rows()]
  const receive=async()=>observations.push(await Promise.all(streams.map(next=>next())))
  await receive()
  await pause(250)
  put('theme.css','body{color:blue}')
  await receive()
  await receive()
  await pause(250)
  put('theme.css','body{color:red}')
  await receive()
  await bounded(runner.ready(),'last owner')
  assert.equal(runner.generation,0)
  await runner.close()
  await receive()
  return observations
},result=>{
  const twice=s=>[s,s]
  assert.deepEqual(result,[['shared true'],twice(': connected\n\n'),
    twice('data: {"data":{"owner":"a"},"type":"browser:update"}\n\n'),
    twice('data: {"data":{"owner":"b"},"type":"browser:update"}\n\n'),
    twice('data: {"type":"browser:reload"}\n\n'),twice(undefined)])
})

compare('occupied standalone port reports the bind failure and preserves the other listener',async({put,setup,start,stop,rows,options})=>{
  const host='127.0.0.1'
  const occupied=createServer((req,res)=>res.end('original'))
  occupied.listen(0,host)
  await once(occupied,'listening')
  const {port}=occupied.address()
  try{
    options.browserHmrChannel={host,port}
    put('entry.mjs',setup+[
      "const attempts=await Promise.allSettled([createBrowserHmrChannel(),createBrowserHmrChannel()])",
      "for(const attempt of attempts)out(attempt.reason?.message??attempt.status)",
      "emitServerReady();setInterval(()=>{},10000)"
    ].join('\n'))
    const runner=start()
    await bounded(runner.ready(),'server after bind failure')
    const error=await bounded(stop().then(()=>null,e=>e.code),'channel bind error')
    const response=await fetch('http://'+host+':'+port+'/hmr')
    return [rows(),error,await response.text()]
  }finally{await new Promise(resolve=>occupied.close(resolve))}
},result=>assert.deepEqual(result,[Array(2).fill('Browser HMR is disabled for this node-hmr runtime'),'EADDRINUSE','original']))

compare('browser edits sharing the entry wait for the accepted listener to reopen',async({put,setup,start,wait})=>{
  const entry=n=>put('entry.mjs',setup+[
    "export const version="+n,
    "const channel=await createBrowserHmrChannel()",
    "const path=resolve('entry.mjs')",
    "channel.updateWatchedFiles({add:[path],remove:[]})",
    "channel.onFileEvents(async()=>[{type:'update',files:[path],data:{asset:true}}])",
    "const timer=setInterval(()=>{},10000)",
    "import.meta.hot.dispose(()=>{channel.close();clearInterval(timer)})",
    "import.meta.hot.accept(next=>out('accepted '+next.version))",
    "async function listen(){",
    "  while(version===2&&!existsSync('release-entry'))await delay(10)",
    "  emitServerReady()",
    "}",
    "void listen()"
  ].join('\n'))
  entry(1)
  const runner=start()
  const next=subscribe(runner)
  assert.equal(await next(),': connected\n\n')
  await bounded(runner.ready(),'shared entry')
  await pause(240)
  const first=next()
  entry(2)
  await wait('accepted 2')
  const early=await Promise.race([first.then(()=>true),pause(180,false)])
  put('release-entry','')
  await bounded(runner.ready(),'shared entry restart')
  return [early,runner.generation,await first,await next()]
},result=>assert.deepEqual(result,[false,1,
  'data: {"data":{"asset":true},"type":"browser:update"}\n\n',
  'data: {"type":"server:update"}\n\n']))
