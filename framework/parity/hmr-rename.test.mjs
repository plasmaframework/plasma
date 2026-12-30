import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import fs from 'node:fs'
import {syncBuiltinESMExports} from 'node:module'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test} from 'node:test'
import {setTimeout as pause} from 'node:timers/promises'
import {run} from '../src/node-hmr.mjs'

test('an atomic save can report only its temporary filename',{timeout:10000},async()=>{
  // The native backend is private to this test process. Use real files
  // and a real development child, with deterministic rename notifications.
  const cwd=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'plasma-hmr-rename-')))
  const path=name=>join(cwd,name)
  const original=fs.watch,handle=new EventEmitter()
  const runtime=new URL('../src/node-hmr-runtime.mjs',import.meta.url).href
  let runner,closed=false
  try{
    fs.watch=(dir,notify)=>{
      assert.equal(dir,cwd)
      handle.on('change',notify)
      handle.close=()=>{closed=true;handle.removeAllListeners()}
      return handle
    }
    syncBuiltinESMExports()
    fs.writeFileSync(path('entry.mjs'),[
      'import {appendFileSync} from "node:fs"',
      'import {emitServerReady} from '+JSON.stringify(runtime),
      'import "./value.mjs";import "./other.mjs"',
      'import.meta.hot.accept(["./value.mjs","./other.mjs"],items=>{',
      '  appendFileSync("events",JSON.stringify(items.map(item=>item?.value))+"\\n")',
      '})',
      'emitServerReady();setInterval(()=>{},10000)'
    ].join('\n'))
    fs.writeFileSync(path('value.mjs'),'export const value=1')
    fs.writeFileSync(path('other.mjs'),'export const value=9')
    runner=run('./entry.mjs',{cwd,watch:{poll:false},browserHmrChannel:false})
    await runner.ready()
    fs.writeFileSync(path('.tmp'),'export const value=2')
    fs.renameSync(path('.tmp'),path('value.mjs'))
    for(let i=0;i<3;i++)handle.emit('change','rename','.tmp')
    const deadline=performance.now()+5000
    while(!fs.existsSync(path('events'))){
      if(performance.now()>deadline)throw Error('missing atomic module replacement')
      await pause(20)
    }
    await runner.ready()
    assert.equal(fs.readFileSync(path('events'),'utf8'),'[2,null]\n')
    assert.equal(runner.generation,1)
    await runner.close()
    assert.equal(closed,true)
  }finally{
    await runner?.close()
    fs.watch=original
    syncBuiltinESMExports()
    fs.rmSync(cwd,{recursive:true,force:true})
  }
})
