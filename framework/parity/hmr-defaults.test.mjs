// Run directly with Node or Bun. This comparison uses the current platform's
// real watchers and a child process, including on the native Windows gate.
import assert from 'node:assert/strict'
import fs,{mkdirSync,mkdtempSync,realpathSync,rmSync,unwatchFile,watchFile,writeFileSync} from 'node:fs'
import {syncBuiltinESMExports} from 'node:module'
import {basename,dirname,join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'

const bun = !!process.versions.bun
const engine = bun ? 'bun' : 'node'
const pinned = await import('remix/' + engine + '-hmr')
const plasma = await import('../src/' + engine + '-hmr.mjs')
const start = bun ? (api,entry,options) => api.run(entry,options) : (await import('./hmr-reference.mjs')).start
const runtimeFor = api => api === pinned ? 'remix/' + engine + '-hmr/runtime' :
  new URL('../src/' + engine + '-hmr-runtime.mjs',import.meta.url).href

// Both runtimes share fs.watchFile handles by absolute path. Count existing
// listeners without touching fs.watch or substituting an event source.
function polling(file) {
  const probe = () => {}
  const watcher = watchFile(file,probe)
  try { return watcher.listenerCount('change') > 1 }
  finally { unwatchFile(file,probe) }
}

async function bounded(task,stage) {
  let timer
  try {
    return await Promise.race([task,new Promise((_,reject) => {
      timer = setTimeout(() => reject(Error('Timed out waiting for ' + stage)),7500)
    })])
  } finally { clearTimeout(timer) }
}

function literalPaths(cwd) {
  return {
    active:'generated-next/style.css',
    excluded:['generated/style.css','cache/style.css','generated-next/skip.css'],
    ignore:['generated',join(cwd,'cache'),'./generated-next/skip.css']
  }
}

function literalPatterns(cwd) {
  // Each watched directory is subscribed independently. An excluded parent
  // should not hide a deeper subscription or turn a literal into a pattern.
  return {
    active:'generated/deep/style.css',
    excluded:['generated/style.css','generated/deep/[st]tyle.css','generated/deep/{style,test}.css'],
    ignore:['generated','generated/**','generated/deep/','generated/deep/[st]tyle.css',
      join(cwd,'generated/deep/{style,test}.css')]
  }
}

function explicitGlobs(cwd) {
  return {
    active:'generated-next/style.css',
    excluded:['generated/deep/style.css','cache/theme.css','.git/style.css'],
    ignoreGlobs:['generated/**',join(cwd,'cache/*.css')]
  }
}

async function trace(api,options,expectedPolling,filters,assets = []) {
  const source = (api === pinned ? 'pinned' : 'Plasma')+' '+(filters?.name ?? 'watch')
  const cwd = realpathSync(mkdtempSync(join(import.meta.dirname,'.hmr-defaults-')))
  const {active:target,excluded:paths,...settings} = filters ? filters(cwd) : {active:'style.css',excluded:[]}
  const file = join(cwd,target)
  const ignored = paths.map(name=>join(cwd,name))
  let runner,reader
  try {
    if (filters) {
      for (const path of [file,...ignored]) mkdirSync(dirname(path),{recursive:true})
      for (const path of ignored) writeFileSync(path,'i {color:red}')
      options = {watch:{poll:true,pollInterval:25,...settings}}
    }
    const files = assets.map(name=>join(cwd,name))
    for (const path of files) writeFileSync(path,Buffer.from([0,1,2]))
    writeFileSync(file,'i {color:red}')
    writeFileSync(join(cwd,'entry.mjs'),[
      'import {emitServerReady,createBrowserHmrChannel} from ' + JSON.stringify(runtimeFor(api)),
      'import {resolve} from "node:path"',
      'const channel = await createBrowserHmrChannel()',
      'const file = resolve(' + JSON.stringify(file) + ')',
      'channel.onFileEvents(rows => [{type:"update",data:{changes:rows.map(row => [row.event,row.filePath===file])}}])',
      'channel.updateWatchedFiles({add:[file,...' + JSON.stringify([...ignored,...files]) + '],remove:[]})',
      'emitServerReady()',
      'setInterval(()=>{},10000)'
    ].join('\n'))
    runner = start(api,'./entry.mjs',{cwd,browserHmrChannel:'fetch',...options})
    await bounded(runner.ready(),source + ' startup')
    const active = polling(file)
    assert.equal(active,expectedPolling,source + ' polling at startup')
    // Check the actual subscriptions so an ignored event cannot pass by
    // arriving after the neighbouring update.
    const excluded = ignored.map(polling)
    const response = await runner.fetch(new Request('http://127.0.0.1/__remix_hmr'))
    reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    // The worker reports ready once the polling listeners are registered.
    // On Windows Bun takes its initial stat asynchronously. Separate the
    // single save from that first sample so it cannot become the baseline.
    // Keep the registration and exclusion assertions above the barrier.
    if (bun && process.platform==='win32' && active) {
      await delay(Number(process.env.CHOKIDAR_INTERVAL || options.watch?.pollInterval || 100))
    }
    for (const path of ignored) writeFileSync(path,'i {color:orange}')
    writeFileSync(file,'i {color:orange}')
    const event = await bounded((async () => {
      let stream = ''
      for (;;) {
        const {done,value} = await reader.read()
        if (done) throw Error('HMR channel closed without a CSS update')
        stream += value
        const data = /^data: (.*)\r?\n/m.exec(stream)
        if (data) return JSON.parse(data[1])
      }
    })(),source + ' CSS update')
    assert.equal(polling(file),active,source + ' changed backend while watching')
    return filters ? {polling:active,excluded,event} : {polling:active,event}
  } finally {
    try { await reader?.cancel() }
    finally {
      try {
        await runner?.close()
        assert.equal(polling(file),false,'Polling subscription left after close')
        for (const path of ignored) assert.equal(polling(path),false,'Ignored subscription left after close')
      } finally { rmSync(cwd,{recursive:true,force:true}) }
    }
  }
}

// Observe the real subscription interval rather than timing a CSS edit.
// Bun does not update named fs imports via syncBuiltinESMExports.
async function environment(api) {
  const original = watchFile
  const {mock} = bun ? await import('bun:test') : {}
  function install(fn) {
    if (bun) mock.module('node:fs',()=>({watchFile:fn}))
    else {
      fs.watchFile = fn
      syncBuiltinESMExports()
    }
  }
  const assets = ['logo.PNG','image.svg','audio.mp3']
  const intervals = {}
  try {
    install((file,options,listener)=>{
      const name = basename(file)
      if (typeof options==='object' && (name==='style.css'||assets.includes(name))) {
        (intervals[name]??=[]).push(options.interval)
      }
      return original(file,options,listener)
    })
    process.env.CHOKIDAR_INTERVAL = '41'
    const results = []
    for (const [setting,poll] of [['1',false],['FaLsE',true]]) {
      process.env.CHOKIDAR_USEPOLLING = setting
      // The child environment must not determine the supervisor's backend.
      const env = {...process.env,CHOKIDAR_USEPOLLING:poll?'1':'0',CHOKIDAR_INTERVAL:'16'}
      results.push(await trace(api,{env,watch:Object.create({poll,pollInterval:80})},!poll,false,assets))
    }
    return {results,intervals}
  } finally { install(original) }
}

// Advance only the 30-second SSE intervals. The worker, requests and
// response streams stay real, including cancellation and shutdown.
async function heartbeats(api) {
  const cwd = realpathSync(mkdtempSync(join(import.meta.dirname,'.hmr-heartbeats-')))
  const {setInterval,clearInterval} = globalThis
  const timers = new Set()
  let runner
  try {
    writeFileSync(join(cwd,'entry.mjs'),[
      'import {emitServerReady} from ' + JSON.stringify(runtimeFor(api)),
      'emitServerReady()',
      'setInterval(()=>{},10000)'
    ].join('\n'))
    globalThis.setInterval = (fn,ms,...args) => {
      if (ms!==30000) return setInterval(fn,ms,...args)
      const timer = {tick:fn,unref(){}}
      timers.add(timer)
      return timer
    }
    globalThis.clearInterval = timer => { if (!timers.delete(timer)) clearInterval(timer) }
    runner = start(api,'./entry.mjs',{cwd,browserHmrChannel:'fetch',watch:{poll:true}})
    await bounded(runner.ready(),'heartbeat startup')
    const open = signal => runner.fetch(new Request('http://127.0.0.1/__remix_hmr',{signal}))
    const idle = timers.size
    const first = open()
    const due = [...timers]
    const abort = new AbortController()
    const second = open(abort.signal)
    // Only the first connection has been open for an entire interval.
    for (const timer of due) timer.tick()
    abort.abort()
    const late = await bounded(second.text(),'abort')
    const reader = first.body.pipeThrough(new TextDecoderStream()).getReader()
    assert.equal((await bounded(reader.read(),'connect')).value,': connected\n\n')
    assert.equal((await bounded(reader.read(),'heartbeat')).value,': heartbeat\n\n')
    await reader.cancel()
    const disconnected = timers.size
    const third = open()
    for (const timer of timers) timer.tick()
    await runner.close()
    const last = await bounded(third.text(),'shutdown')
    return {idle,late,disconnected,last,closed:timers.size}
  } finally {
    globalThis.setInterval = setInterval
    globalThis.clearInterval = clearInterval
    try { await runner?.close() }
    finally { rmSync(cwd,{recursive:true,force:true}) }
  }
}

// A proxy may load options from JSON, where an absent policy is commonly
// represented by null. Observe the public callback object on both paths.
async function proxyPolicy(api) {
  const traces=[]
  for (const fails of [false,true]) {
    for (const useDefault of [false,true]) {
      const request=new Request('http://app.test/card')
      const trace=[]
      const runner={generation:0,async ready(){trace.push(this.generation)}}
      const forward=api.createHmrReadyFetch(runner,async current=>{
        assert.equal(current,request)
        if (runner.generation) return new Response('ready')
        runner.generation++
        if (fails) throw Error('restart')
        return new Response(null,{status:503})
      },{shouldRetry:useDefault?null:async context=>{
        assert.equal(context.request,request)
        trace.push([Object.keys(context),context.generation,context.error?.message,context.response?.status])
        return context.generation===0
      }})
      const result=await forward(request)
      assert.equal(await result.text(),'ready')
      traces.push(trace)
    }
  }
  return traces
}

// A stylesheet compiler produces two server modules in separate watch
// batches. A client cannot consume the new sheet until both are current.
async function batches(api) {
  const cwd=realpathSync(mkdtempSync(join(import.meta.dirname,'.hmr-batches-')))
  const put=(name,text)=>writeFileSync(join(cwd,name),text)
  const update=(name,n)=>put(name,'export const version='+n)
  let runner
  try {
    for(const file of ['palette.mjs','layout.mjs','config.mjs'])update(file,1)
    put('theme.css','1')
    // Give the pinned Node hook the same decoded source as Plasma.
    if(!bun)put('text.mjs',[
      "import {registerHooks} from 'node:module'",
      "registerHooks({load(url,c,next){const r=next(url,c)",
      "  return r.format==='module'&&r.source&&typeof r.source!=='string'?{...r,source:new TextDecoder().decode(r.source)}:r",
      "}})"
    ].join('\n'))
    put('entry.mjs',[
      'import {emitServerReady,createBrowserHmrChannel} from '+JSON.stringify(runtimeFor(api)),
      'import {readFileSync,writeFileSync} from "node:fs"',
      'import {resolve} from "node:path"',
      'import "./palette.mjs"; import "./layout.mjs"; import "./config.mjs"',
      'import.meta.hot.accept("./palette.mjs"); import.meta.hot.accept("./layout.mjs")',
      'const channel=await createBrowserHmrChannel()',
      'const files=["theme.css","palette.mjs","layout.mjs"].map(name=>resolve(name))',
      'channel.updateWatchedFiles({add:[files[0]],remove:[]})',
      'channel.onFileEvents(async()=>{',
      '  const revision=Number(readFileSync(files[0],"utf8"))',
      '  writeFileSync(files[1],"export const version="+revision)',
      '  return [revision===3?{type:"reload",files}:{type:"update",files,data:{revision}}]',
      '})',
      'emitServerReady();setInterval(()=>{},10000)'
    ].join('\n'))
    runner=start(api,'./entry.mjs',{cwd,browserHmrChannel:'fetch',watch:{poll:true,pollInterval:25},
      ...(!bun&&{nodeArgs:['--import','./text.mjs']})})
    await bounded(runner.ready(),'batch startup')
    const stream=runner.fetch(new Request('http://app.invalid/__remix_hmr')).text()
    const generations=[runner.generation]
    async function settled(edit) {
      const before=runner.generation
      edit()
      const until=performance.now()+7500
      while(runner.generation===before){
        if(performance.now()>until)throw Error('No update after generation '+before)
        await delay(15)
      }
      await bounded(runner.ready(),'batch update')
      generations.push(runner.generation)
    }
    for(const n of [2,3,4]){
      await settled(()=>put('theme.css',String(n)))
      // On the last edit, restart before the layout is ready.
      await settled(()=>update(n===4?'config.mjs':'layout.mjs',n))
    }
    await runner.close()
    const text=await bounded(stream,'batch close')
    const events=[...text.matchAll(/^data: (.*)$/gm)].map(match=>JSON.parse(match[1]))
    return {generations,events}
  } finally {
    try{await runner?.close()}finally{rmSync(cwd,{recursive:true,force:true})}
  }
}

const [selection,...extra]=process.argv.slice(2)
if (extra.length || selection!==undefined&&!['--policy-only','--heartbeat-only','--ignore-only','--env-only','--batches-only'].includes(selection)) {
  throw Error('Choose one HMR comparison or omit the selector for all checks')
}
const selected=name=>selection===undefined||selection==='--'+name+'-only'
if (selected('policy')) {
  const expected=await proxyPolicy(pinned)
  assert.deepEqual(await proxyPolicy(plasma),expected)
  for (const browserHmrChannel of [{port:null},{pathname:null}]) {
    for (const api of [pinned,plasma]) {
      let runner
      try { assert.throws(()=>{runner=api.run('./never.mjs',{browserHmrChannel})},TypeError) }
      finally { await runner?.close() }
    }
  }
  console.log(engine,process.versions[engine],process.platform,'retry context, default policy and invalid channel options')
}
if (selected('heartbeat')) {
  const expected = await heartbeats(pinned)
  assert.deepEqual(expected,{idle:0,late:': connected\n\n',disconnected:0,last:': connected\n\n: heartbeat\n\n',closed:0})
  assert.deepEqual(await heartbeats(plasma),expected)
  console.log(engine,process.versions[engine],process.platform,'per-connection heartbeats, abort, cancel and close')
}

// Chokidar reads these overrides in the supervisor. Test platform defaults
// independently of the developer's shell.
const overrides = ['CHOKIDAR_USEPOLLING','CHOKIDAR_INTERVAL']
const saved = overrides.filter(key=>key in process.env).map(key => [key,process.env[key]])
try {
  for (const key of overrides) delete process.env[key]
  if(selected('batches')){
    const actual=await batches(pinned)
    const server={type:'server:update'},reload={type:'browser:reload'}
    assert.deepEqual(actual,{generations:[0,1,2,3,4,5,6],events:[
      server,{type:'browser:update',data:{revision:2}},server,server,reload,server,reload
    ]})
    assert.deepEqual(await batches(plasma),actual)
    console.log(engine,process.versions[engine],process.platform,'split server edits, held browser updates and restart')
  }
  const expected = {
    polling:process.platform === 'win32' || (bun && process.platform === 'darwin'),
    event:{type:'browser:update',data:{changes:[['change',true]]}}
  }
  const modes = selection ? [] : [{},...(bun ? [{watch:{poll:undefined}}] : [])]
  for (const options of modes) {
    const result = await trace(pinned,options,expected.polling)
    assert.deepEqual(result,expected)
    assert.deepEqual(await trace(plasma,options,result.polling),result)
    console.log(engine,process.versions[engine],process.platform,
      options.watch ? 'undefined poll' : 'omitted watch',result.polling ? 'polling' : 'native','CSS update and close')
  }
  if (selected('ignore')) {
    const filtered = {polling:true,excluded:[false,false,false],event:expected.event}
    for (const filters of [literalPaths,literalPatterns]) {
      const result = await trace(pinned,{},true,filters)
      assert.deepEqual(result,filtered,filters.name)
      assert.deepEqual(await trace(plasma,{},true,filters),result,filters.name)
    }
    assert.deepEqual(await trace(plasma,{},true,explicitGlobs),filtered,'explicit globs and .git protection')
    console.log(engine,process.versions[engine],process.platform,'literal files and directories, explicit globs, CSS updates and close')
  }
  if (selected('env')) {
    const result = await environment(pinned)
    assert.deepEqual(result,{results:[true,false].map(polling=>({polling,event:expected.event})),
      intervals:{'style.css':[41],'image.svg':[41],'logo.PNG':[300],'audio.mp3':[300]}})
    assert.deepEqual(await environment(plasma),result)
    console.log(engine,process.versions[engine],process.platform,'parent polling and interval overrides, CSS updates and close')
  }
} finally {
  for (const key of overrides) delete process.env[key]
  for (const [key,value] of saved) process.env[key] = value
}
