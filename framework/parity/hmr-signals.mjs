// Run as a dedicated supervisor process. Only its own children receive signals.
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'

const engine = process.versions.bun ? 'bun' : 'node'
const pin = await import('remix/' + engine + '-hmr')
const local = await import('../src/' + engine + '-hmr.mjs')
const start = engine === 'node' ? (await import('./hmr-reference.mjs')).start :
  (api,entry,options) => api.run(entry,options)

async function trace(api,signal,managed) {
  const cwd = mkdtempSync(join(import.meta.dirname,'.hmr-signals-'))
  const runtime = api === pin ? 'remix/' + engine + '-hmr/runtime' :
    new URL('../src/' + engine + '-hmr-runtime.mjs',import.meta.url).href
  let runner,timer
  try {
    writeFileSync(join(cwd,'entry.mjs'),`
      import {appendFileSync} from 'node:fs'
      import {emitServerReady} from ${JSON.stringify(runtime)}
      const log = value => appendFileSync('events',value+'\\n')
      process.on('exit',code=>log('exit '+code))
      import.meta.hot.dispose(()=>{
        log('dispose')
        if (${managed==='duringCleanup'}) {
          process.once('SIGTERM',()=>{})
          clearInterval(interval)
          process.exitCode = 19
        }
      })
      const interval = setInterval(()=>{},10000)
      if (${managed===true}) for (const name of ['SIGINT','SIGTERM']) {
        process.once(name,()=>{
          log(name)
          clearInterval(interval)
          process.exitCode = 17
        })
      }
      emitServerReady()
    `)
    // Node's pinned HMR hook expects the previous hook to return text.
    if (engine === 'node') writeFileSync(join(cwd,'text.mjs'),`
      import {registerHooks} from 'node:module'
      registerHooks({load(url,c,next){
        const result = next(url,c)
        if (result.format === 'module' && ArrayBuffer.isView(result.source)) {
          return {...result,source:new TextDecoder().decode(result.source)}
        }
        return result
      }})
    `)
    runner = start(api,'./entry.mjs',{cwd,browserHmrChannel:false,
      ...(engine === 'node' && {nodeArgs:['--import','./text.mjs']}),
      watch:{poll:true,ignore:['events']}})
    await Promise.race([runner.ready(),new Promise((_,reject)=>{
      timer = setTimeout(()=>reject(Error('Worker failed to start')),7500)
    })])
    if (signal) process.emit(signal,signal)
    await runner.close()
    return readFileSync(join(cwd,'events'),'utf8').trim().split('\n')
  } finally {
    clearTimeout(timer)
    try { await runner?.close() } finally { rmSync(cwd,{recursive:true,force:true}) }
  }
}

const listeners = () => ['SIGINT','SIGTERM'].map(name=>process.rawListeners(name))
for (const [signal,managed] of [['SIGINT',true],['SIGTERM',true],['SIGINT',false],[null,false],['SIGTERM','duringCleanup']]) {
  const expected = await trace(pin,signal,managed)
  assert.ok(expected.includes('dispose'))
  if (managed === true) assert.ok(expected.includes(signal))
  assert.equal(expected.at(-1),'exit '+(managed === 'duringCleanup' ? 19 : managed ? 17 : signal==='SIGINT' ? 130 : 143))
  const before = listeners()
  assert.deepEqual(await trace(local,signal,managed),expected)
  assert.deepEqual(listeners(),before)
}
console.log(engine+'-hmr: interrupt, termination, disposal and application exit status matched')
