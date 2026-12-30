import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import fs from 'node:fs'
import {syncBuiltinESMExports} from 'node:module'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test} from 'node:test'
import {setTimeout as pause} from 'node:timers/promises'
import {run} from '../src/node-hmr.mjs'

test('a save during registration survives the first asynchronous polling sample',{timeout:10000},async()=>{
  const cwd=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'plasma-initial-poll-')))
  const original=fs.watchFile
  const runtime=new URL('../src/node-hmr-runtime.mjs',import.meta.url).href
  const dependency=join(cwd,'song.mjs'),log=join(cwd,'events')
  let runner,registrations=0
  try{
    fs.writeFileSync(dependency,'export const song="first"')
    fs.writeFileSync(join(cwd,'entry.mjs'),[
      'import {appendFileSync} from "node:fs"',
      'import {emitServerReady} from '+JSON.stringify(runtime),
      'import {song} from "./song.mjs"',
      'const record=value=>appendFileSync("events",value+"\\n")',
      'import.meta.hot.accept("./song.mjs",next=>record(next.song))',
      'record(song);emitServerReady();setInterval(()=>{},10000)'
    ].join('\n'))
    // The child has already read its module. Hold the first native stat
    // until the save so it sees the new contents as its initial baseline.
    fs.watchFile=(file,options,listener)=>{
      if(file===dependency&&++registrations===1)fs.writeFileSync(file,'export const song="second"')
      return original(file,options,listener)
    }
    syncBuiltinESMExports()
    runner=run('./entry.mjs',{cwd,watch:{poll:true,pollInterval:25},browserHmrChannel:false})
    await runner.ready()
    assert.equal(registrations,1)
    const until=performance.now()+3000
    while(!fs.readFileSync(log,'utf8').includes('second')&&performance.now()<until)await pause(20)
    await runner.ready()
    assert.equal(fs.readFileSync(log,'utf8'),'first\nsecond\n')
    assert.equal(runner.generation,1)
  }finally{
    await runner?.close()
    fs.watchFile=original
    syncBuiltinESMExports()
    fs.rmSync(cwd,{recursive:true,force:true})
  }
})

test('a failed directory watch falls back to polling and every subscription is closed',{timeout:15000},async()=>{
  // This test's process owns the substituted backend. The isolated child
  // still launches a real Node server and observes ordinary module edits.
  const original={watch:fs.watch,watchFile:fs.watchFile,unwatchFile:fs.unwatchFile}
  const opened=[],polling=new Set()
  const cwd=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'plasma-watch-')))
  const write=(name,text)=>fs.writeFileSync(join(cwd,name),text)
  const runtime=new URL('../src/node-hmr-runtime.mjs',import.meta.url).href
  const log=join(cwd,'events')
  const wait=async value=>{
    const until=performance.now()+5000
    while(!fs.existsSync(log)||!fs.readFileSync(log,'utf8').includes(value)){
      if(performance.now()>until)throw Error('No module update for '+value)
      await pause(20)
    }
  }
  let runner
  try{
    fs.watch=dir=>{
      const handle=new EventEmitter()
      handle.close=()=>{handle.closed=true}
      opened.push({dir,handle})
      return handle
    }
    fs.watchFile=(file,options,listener)=>{
      polling.add(file)
      return original.watchFile(file,options,listener)
    }
    fs.unwatchFile=(file,listener)=>{
      polling.delete(file)
      return original.unwatchFile(file,listener)
    }
    syncBuiltinESMExports()
    write('entry.mjs',[
      'import {appendFileSync} from "node:fs"',
      'import {emitServerReady} from '+JSON.stringify(runtime),
      'import "./left.mjs";import "./right.mjs"',
      'import.meta.hot.accept(["./left.mjs","./right.mjs"],values=>{',
      '  appendFileSync("events",values.map(item=>item?.value).join("|")+"\\n")',
      '})',
      'emitServerReady();setInterval(()=>{},10000)'
    ].join('\n'))
    write('left.mjs','export const value=1')
    write('right.mjs','export const value=2')
    runner=run('./entry.mjs',{cwd,watch:{poll:false,pollInterval:25},browserHmrChannel:false})
    await runner.ready()
    assert.deepEqual(opened.map(record=>record.dir),[cwd])
    const {handle}=opened[0]
    handle.emit('error',Object.assign(Error('no more descriptors'),{code:'EMFILE'}))
    assert.equal(handle.closed,true)
    assert.equal(polling.size,3)
    await pause(100)
    write('left.mjs','export const value=33')
    await wait('33|')
    write('right.mjs','export const value=44')
    await wait('|44')
    await runner.ready()
    assert.equal(runner.generation,2)
    await runner.close()
    assert.equal(polling.size,0)
  }finally{
    await runner?.close()
    Object.assign(fs,original)
    syncBuiltinESMExports()
    fs.rmSync(cwd,{recursive:true,force:true})
  }
})

test('the Node validator only needs the parser peer in an isolated project',{timeout:10000},async()=>{
  const cwd=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'plasma-accept-')))
  const runtime=new URL('../src/node-hmr-runtime.mjs',import.meta.url).href
  let runner
  try{
    fs.mkdirSync(join(cwd,'node_modules'))
    fs.symlinkSync(join(import.meta.dirname,'node_modules/oxc-parser'),join(cwd,'node_modules/oxc-parser'),'junction')
    fs.writeFileSync(join(cwd,'invalid.mjs'),[
      'const name="./other.mjs"',
      'globalThis.executed=true',
      'import.meta.hot.accept(name)'
    ].join('\n'))
    fs.writeFileSync(join(cwd,'entry.mjs'),[
      'import {emitServerReady} from '+JSON.stringify(runtime),
      'import {writeFileSync} from "node:fs"',
      'try { import.meta.resolve("remix"); throw Error("Reference leaked into project") }',
      'catch(error) { if(error.code!=="ERR_MODULE_NOT_FOUND")throw error }',
      'try { await import("./invalid.mjs") }',
      'catch(error) { writeFileSync("diagnostic",JSON.stringify([error.name,!!globalThis.executed])) }',
      'emitServerReady();setInterval(()=>{},10000)'
    ].join('\n'))
    runner=run('./entry.mjs',{cwd,watch:{poll:true},browserHmrChannel:false})
    await runner.ready()
    assert.deepEqual(JSON.parse(fs.readFileSync(join(cwd,'diagnostic'),'utf8')),['TypeError',false])
  }finally{
    await runner?.close()
    fs.rmSync(cwd,{recursive:true,force:true})
  }
})
