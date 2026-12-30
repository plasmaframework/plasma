import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,readFileSync,rmSync,existsSync,unlinkSync} from 'node:fs'
import {setTimeout as pause} from 'node:timers/promises'
import {join} from 'node:path'
import * as pinned from 'remix/node-hmr'
import * as plasma from '../src/node-hmr.mjs'
import {start as supervise} from './hmr-reference.mjs'

const runtime=new URL('../src/node-hmr-runtime.mjs',import.meta.url).href
async function ready(runner){
  let timer
  try{await Promise.race([runner.ready(),new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(Error('child did not signal readiness')),7500)
  })])}finally{clearTimeout(timer)}
}
async function trace(engine,scenario){
  const cwd=mkdtempSync(join(import.meta.dirname,'.multi-'))
  const put=(name,source)=>writeFileSync(join(cwd,name+'.mjs'),source)
  const log=join(cwd,'log')
  const rows=()=>existsSync(log)?readFileSync(log,'utf8').trim().split('\n'):[]
  async function wait(when){
    const start=Date.now()
    while(!when(rows())){
      if(Date.now()-start>8000)throw Error(scenario+' missing event '+rows().join(','))
      await pause(25)
    }
  }
  put('text',`import {registerHooks} from 'node:module'
    import {writeFileSync} from 'node:fs'
    import {pathToFileURL} from 'node:url'
    let missing=false
    process.on('uncaughtExceptionMonitor',error=>{
      missing=error.code==='ERR_MODULE_NOT_FOUND'&&error.url===pathToFileURL('a.mjs').href
    })
    process.on('exit',code=>{
      if(missing&&code!==0)writeFileSync('failed-import',String(process.pid))
    })
    registerHooks({load(url,c,next){const r=next(url,c)
      return r.format==='module'&&r.source&&typeof r.source!=='string'?{...r,source:new TextDecoder().decode(r.source)}:r
    }})`)
  const dep=(name,value)=>put(name,'export const item='+value)
  const entry=n=>put('entry',`
    import {appendFileSync,existsSync} from 'node:fs'
    import {setTimeout as delay} from 'node:timers/promises'
    import {emitServerReady} from '${engine===pinned?'remix/node-hmr/runtime':runtime}'
    import {item as left} from './a.mjs'
    import {item as right} from './b.mjs'
    const log=msg=>appendFileSync('log',msg+'\\n')
    log('start '+left+' '+right)
    import.meta.hot.accept('./a.mjs',mod=>log('a '+mod.item))
    if('${scenario}'!=='mixed')import.meta.hot.accept('./b.mjs',mod=>log('b '+mod.item))
    if('${scenario}'==='boot'&&${n}===1&&existsSync('hold')){
      while(existsSync('hold'))await delay(10)
    }
    log('ready '+${n})
    emitServerReady()
    setInterval(()=>{},60000)`)
  entry(1)
  dep('a',1)
  dep('b',2)
  const runner=supervise(engine,'./entry.mjs',{cwd,nodeArgs:['--import','./text.mjs'],browserHmrChannel:false,
    watch:{ignore:['log'],poll:true,pollInterval:30}})
  try{
    await wait(lines=>lines.includes('ready 1'))
    await ready(runner)
    await pause(250)
    if(scenario==='missing'){
      unlinkSync(join(cwd,'a.mjs'))
      // The replacement must actually fail to import a.mjs before it
      // reappears. A fixed delay can let a slow child start successfully
      // and make the subsequent add event count as another generation.
      const failed=join(cwd,'failed-import')
      await wait(()=>existsSync(failed))
      assert.match(readFileSync(failed,'utf8'),/^[1-9]\d*$/)
      assert.deepEqual(rows(),['start 1 2','ready 1'])
      dep('a',3)
      await wait(lines=>lines.includes('start 3 2'))
    }else if(scenario==='boot'){
      entry(2)
      await wait(lines=>lines.includes('ready 2'))
      await ready(runner)
      writeFileSync(join(cwd,'hold'),'')
      entry(1)
      // Chokidar can coalesce or repeat the replacement while the prior
      // child is still settling. The third start is the barrier we need.
      await wait(lines=>lines.filter(line=>line==='start 1 2').length>=3)
      dep('a',3)
      await wait(lines=>lines.includes('a 3'))
      assert.equal(await Promise.race([runner.ready().then(()=>true),pause(75,false)]),false)
      unlinkSync(join(cwd,'hold'))
    }else{
      dep('a',3);dep('b',4)
      if(scenario==='mixed')await wait(lines=>lines.includes('start 3 4'))
      else await wait(lines=>lines.includes('a 3')&&lines.includes('b 4'))
    }
    await ready(runner)
    await pause(150)
    const data=rows()
    if(scenario==='both')data.splice(2,2,...data.slice(2,4).sort())
    return [runner.generation,data]
  }finally{
    await runner.close()
    rmSync(cwd,{recursive:true,force:true})
  }
}
for(const scenario of ['both','mixed','boot','missing']){
  test('watch changes '+scenario,{timeout:28000},async()=>{
    const expected=await trace(pinned,scenario)
    assert.equal(expected[0],scenario==='boot'?3:scenario==='missing'?1:2)
    const actual=await trace(plasma,scenario)
    assert.deepEqual(actual,expected)
  })
}
