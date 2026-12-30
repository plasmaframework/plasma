import {test} from 'node:test'
import fs from 'node:fs'
import {EventEmitter} from 'node:events'
import {syncBuiltinESMExports} from 'node:module'
import {strict as assert} from 'node:assert'
import {mkdtempSync,writeFileSync,readFileSync,rmSync,renameSync,unlinkSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {setTimeout as delay} from 'node:timers/promises'
import {runPlasmaTest} from '../src/test-cli.mjs'
import {createSuiteRegistry} from '../src/test.js'

const lib=new URL('../src/test.js',import.meta.url).href
function fixture(t){
  const cwd=mkdtempSync(join(tmpdir(),'runner cancel '))
  const path=name=>join(cwd,name)
  const put=(name,body)=>writeFileSync(path(name),body)
  const trace=()=>readFileSync(path('events'),'utf8').trim().split('\n').filter(Boolean)
  const until=async fn=>{
    const deadline=Date.now()+12000
    while(!fn(trace())){
      if(Date.now()>deadline)assert.fail('Timed out with '+JSON.stringify(trace()))
      await delay(15)
    }
  }
  const record="import {appendFileSync} from 'node:fs';const log=x=>appendFileSync('events',x+'\\n');\n"
  put('events','')
  put('hooks.mjs',record+"export function globalSetup(){log('start')} export function globalTeardown(){log('end')}")
  const suite=code=>record+"import {it} from '"+lib+"';it('sample',async t=>{"+code+"})"
  const controller=new AbortController()
  t.after(()=>{controller.abort();rmSync(cwd,{recursive:true,force:true})})
  return {cwd,path,put,trace,until,suite,controller,options:{cwd,signal:controller.signal,setup:'hooks.mjs'}}
}
for(const pool of ['threads','forks'])test('cancel active '+pool+' and do not start queued files',async t=>{
  const original=process.cwd()
  const before=process.listenerCount('SIGINT')
  const f=fixture(t)
  f.put('a.test.mjs',f.suite("log('active');await new Promise(r=>setTimeout(r,30000))"))
  f.put('b.test.mjs',f.suite("log('unexpected')"))
  const task=runPlasmaTest({...f.options,pool,concurrency:1})
  try{await f.until(lines=>lines.includes('active'))}finally{f.controller.abort();assert.equal(await task,1)}
  assert.deepEqual(f.trace(),['start','active','end'])
  assert.equal(process.cwd(),original)
  assert.equal(process.listenerCount('SIGINT'),before)
  assert.equal(await runPlasmaTest(f.options),1)
  assert.deepEqual(f.trace(),['start','active','end'])
})

test('a pre-cancelled start never opens a missing configuration file',async t=>{
  const f=fixture(t)
  f.controller.abort()
  assert.equal(await runPlasmaTest({...f.options,config:'missing.json'}),1)
  assert.deepEqual(f.trace(),[])
})

for(const pool of ['threads','forks']){
  test('concurrent '+pool+' cancel before teardown and skip queued work',async t=>{
    const f=fixture(t)
    for(const name of ['a','b','c'])f.put(name+'.test.mjs',f.suite(`
      const timer=setInterval(()=>{},30000)
      t.after(async()=>{
        clearInterval(timer)
        await new Promise(resolve=>setTimeout(resolve,20))
        log('${name} cleaned '+t.signal.aborted)
      })
      log('${name} active')
      await new Promise(()=>{})
    `))
    const task=runPlasmaTest({...f.options,pool,concurrency:2})
    try{await f.until(lines=>lines.includes('a active')&&lines.includes('b active'))}
    finally{f.controller.abort();assert.equal(await task,1)}
    const lines=f.trace()
    assert.equal(lines[0],'start')
    assert.deepEqual(lines.slice(1,3).sort(),['a active','b active'])
    assert.deepEqual(lines.slice(3,-1).sort(),['a cleaned true','b cleaned true'])
    assert.equal(lines.at(-1),'end')
  })
}

for(const phase of ['import','setup','project']){
  test('cancel during '+phase+' without waiting on an unresponsive starter',async t=>{
    const cwd=process.cwd()
    const before=['SIGINT','SIGTERM'].map(name=>process.listenerCount(name))
    const f=fixture(t)
    const stalled=`
      import {appendFileSync} from 'node:fs'
      appendFileSync('events','pending\\n')
      await new Promise(()=>{})
    `
    if(phase==='import')f.put('hooks.mjs',stalled)
    if(phase==='setup')f.put('hooks.mjs',`
      import {appendFileSync} from 'node:fs'
      const record=s=>appendFileSync('events',s+'\\n')
      export async function globalSetup({signal}={}){
        record('pending')
        signal?.addEventListener('abort',()=>record('cancel'))
        await new Promise(()=>{})
      }
      export async function globalTeardown(){
        await new Promise(done=>setTimeout(done,15))
        record('end')
      }
    `)
    if(phase==='project')f.put('devices.mjs',stalled)
    f.put('a.test.browser.mjs',f.suite("log('unexpected')"))
    const task=runPlasmaTest({...f.options,watch:true,playwrightConfig:'devices.mjs',type:['browser']})
    try{await f.until(lines=>lines.includes('pending'))}finally{f.controller.abort()}
    assert.equal(await Promise.race([task,delay(2000,'timed out',{ref:false})]),1)
    const expected={import:['pending'],setup:['pending','cancel','end'],project:['start','pending','end']}
    assert.deepEqual(f.trace(),expected[phase])
    assert.equal(process.cwd(),cwd)
    assert.deepEqual(['SIGINT','SIGTERM'].map(name=>process.listenerCount(name)),before)
  })
}

for(const stage of ['page','coverage']){
  test('abort while opening E2E '+stage+' releases the server and any late page exactly once',async()=>{
    const api=createSuiteRegistry()
    const events=[]
    const start=Promise.withResolvers(),ready=Promise.withResolvers(),done=Promise.withResolvers()
    const controller=new AbortController()
    const page={
      async close(){events.push('page')},
      coverage:{
        async startJSCoverage(){start.resolve();await ready.promise},
        async stopJSCoverage(){events.push('stop')}
      }
    }
    const browser={
      browserType:()=>({name:()=>'chromium'}),
      async newPage(){
        if(stage==='page'){start.resolve();await ready.promise}
        return page
      }
    }
    api.it('opening',{signal:controller.signal},async t=>{
      try{
        await t.serve({baseUrl:'http://127.0.0.1',async close(){events.push('server')}})
        events.push('used')
      }finally{done.resolve()}
    })
    const task=api.runTests({browser,playwrightPageOptions:{},open:false,coverage:true})
    await start.promise
    controller.abort(Error('stop opening'))
    const report=await task
    assert.equal(report.failed,1)
    assert.match(report.tests[0].error.message,/Test aborted: stop opening/)
    assert.deepEqual(events,stage==='page'?['server']:['page','server'])
    ready.resolve()
    await done.promise
    assert.deepEqual(events,stage==='page'?['server','page']:['page','server'])
    assert.equal(report.e2eBrowserCoverageEntries,undefined)
  })
}

test('failed E2E startup and failed cleanup both appear in the report',async()=>{
  const api=createSuiteRegistry()
  const browser={async newPage(){throw Error('cannot open page')}}
  api.it('opening',t=>t.serve({baseUrl:'http://127.0.0.1',async close(){throw Error('cannot close server')}}))
  const report=await api.runTests({browser,playwrightPageOptions:{},open:false,coverage:false})
  assert.equal(report.failed,1)
  assert.match(report.tests[0].error.message,/cannot open page\ncleanup failed: cannot close server/)
})

test('watch an empty directory through creation, replacement, deletion and another creation',async t=>{
  const f=fixture(t)
  const task=runPlasmaTest({...f.options,pool:'threads',watch:true})
  const rounds=n=>f.until(lines=>lines.filter(x=>x==='end').length===n)
  try{
    await rounds(1)
    f.put('unrelated.txt','x')
    f.put('a.test.mjs',f.suite("log('one')"))
    await rounds(2)
    f.put('scratch',f.suite("log('two')"))
    renameSync(f.path('scratch'),f.path('a.test.mjs'))
    await rounds(3)
    unlinkSync(f.path('a.test.mjs'))
    await rounds(4)
    f.put('b.test.mjs',f.suite("log('three')"))
    await rounds(5)
  }finally{f.controller.abort();assert.equal(await task,1)}
  assert.deepEqual(f.trace(),['start','end','start','one','end','start','two','end','start','end','start','three','end'])
})

test('empty watch recovers atomic creation even when the file system drops all events',async t=>{
  const f=fixture(t)
  const handles=new Set()
  const mock=t.mock.method(fs,'watch',()=>{
    const handle=new EventEmitter()
    handles.add(handle)
    handle.close=()=>handles.delete(handle)
    return handle
  })
  syncBuiltinESMExports()
  const task=runPlasmaTest({...f.options,pool:'threads',watch:true,glob:{exclude:'ignore*'}})
  try{
    await f.until(rows=>rows.includes('end'))
    assert.ok(handles.size)
    f.put('ignore.test.mjs',f.suite("log('excluded')"))
    f.put('note.txt','unrelated')
    await delay(1250)
    assert.deepEqual(f.trace(),['start','end'])
    f.put('pending',f.suite("log('recovered')"))
    renameSync(f.path('pending'),f.path('new.test.mjs'))
    await f.until(rows=>rows.filter(row=>row==='end').length===2)
    assert.deepEqual(f.trace(),['start','end','start','recovered','end'])
  }finally{
    f.controller.abort()
    mock.mock.restore()
    syncBuiltinESMExports()
    assert.equal(await task,1)
    assert.equal(handles.size,0)
  }
})
