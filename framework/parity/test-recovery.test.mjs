import assert from 'node:assert/strict'
import {test} from 'node:test'
import {mkdtempSync,rmSync,symlinkSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {spawnSync} from 'node:child_process'
import {chromium,firefox,webkit} from 'playwright'
import * as reference from 'remix/test'
import {runTests} from './node_modules/@remix-run/test/dist/lib/executor.js'
import {createSuiteRegistry} from '../src/test.js'
import {browserSuite} from '../src/test-coverage.mjs'

// No wall clock assumptions. Check the entire order of quota notification,
// abort, teardown and retry for each location that can throw.
async function recovery(api,execute) {
  const log=[]
  const quota=(op='pushState')=>new DOMException(
    'Attempt to use history.'+op+'() more than 100 times per 10 seconds','SecurityError')
  for(const mode of ['beforeAll','beforeAll twice','beforeEach','test','test twice','test and cleanup',
    'test and afterEach','cleanup','afterEach','afterAll','invalid name','invalid operation','invalid duration',
    'nested','cancelled','normal']) {
    api.describe(mode,()=>{
      let before=0,attempt=0
      const ctrl=new AbortController()
      api.before(()=>log.push([mode,'enter']))
      api.before(()=>{
        log.push([mode,'setup',++before])
        if((mode==='beforeAll'&&before===1)||mode==='beforeAll twice')throw quota()
      })
      api.after(()=>{log.push([mode,'exit']);if(mode==='afterAll')throw quota()})
      api.beforeEach(()=>{
        log.push([mode,'begin',++attempt])
        if(mode==='beforeEach'&&attempt===1)throw quota()
      })
      api.afterEach(()=>{
        log.push([mode,'end'])
        if(mode==='afterEach')throw quota()
        if(mode==='test and afterEach')throw Error('teardown')
      })
      api.it('visit',{signal:ctrl.signal},t=>{
        log.push([mode,'body',t.signal.aborted])
        t.signal.addEventListener('abort',()=>log.push([mode,'abort',t.signal.reason.name]))
        t.after(()=>{
          log.push([mode,'cleanup',t.signal.aborted])
          if(mode==='cleanup')throw quota()
          if(mode==='test and cleanup')throw Error('secondary')
        })
        if(mode==='test twice'||(mode.startsWith('test')&&attempt===1))throw quota('replaceState')
        if(mode==='invalid name')throw new Error(quota().message)
        if(mode==='invalid operation')throw quota('replace')
        if(mode==='invalid duration')throw new DOMException(quota().message.replace('10 seconds','5 seconds'),'SecurityError')
        if(mode==='nested')throw Error('primary',{cause:quota()})
        if(mode==='cancelled'){ctrl.abort(Error('stop'));throw quota()}
      })
    })
  }
  const {tests}=await execute({onHistoryQuotaExceeded:async name=>log.push(['reset',name])})
  return {log,results:tests.map(row=>[row.suiteName,row.name,row.status,row.error?.message])}
}

test('history backoff retries only recoverable operations and preserves lifecycle order',async()=>{
  const expected=await recovery(reference,runTests)
  const local=createSuiteRegistry()
  const actual=await recovery(local,local.runTests)
  assert.deepEqual(expected.results.filter(row=>row[2]==='passed').map(row=>row[0]),
    ['beforeAll','beforeEach','test','afterAll','normal'])
  assert.deepEqual(actual,expected)
})

function outcomes(api,run) {
  const log=[]
  api.describe('',()=>{api.before(()=>log.push('empty hook'));api.it('overlap',()=>log.push('empty'))})
  api.it('overlap',()=>log.push('global'))
  api.it('pre-cancelled',{signal:AbortSignal.abort({message:'a structured reason'})},()=>log.push('bad'))
  api.it('timeout',{timeout:10},t=>{
    t.signal.addEventListener('abort',()=>log.push([t.signal.reason.name,t.signal.reason.message]))
    return new Promise(()=>{})
  })
  api.it('cancel',t=>{t.after(()=>log.push('cleanup'))})
  api.it('undefined',()=>{throw undefined})
  api.it('null',()=>{throw null})
  return run().then(({tests})=>({log,results:tests.map(r=>[r.suiteName,r.name,r.status,r.error?.message??null])}))
}

test('an empty named suite and an implicit global suite do not share tests or hooks',async()=>{
  const child=spawnSync(process.execPath,['--input-type=module','-e',`
    import * as api from 'remix/test'
    import {runTests} from './node_modules/@remix-run/test/dist/lib/executor.js'
    console.log(JSON.stringify(await (${outcomes})(api,runTests)))
  `],{cwd:import.meta.dirname,encoding:'utf8'})
  assert.equal(child.status,0,child.stderr)
  const local=createSuiteRegistry(),expected=JSON.parse(child.stdout)
  assert.equal(expected.results.length,7)
  assert.deepEqual(await outcomes(local,local.runTests),expected)
})

test('a failed history recovery still releases mocks and runs every teardown',async()=>{
  const api=createSuiteRegistry(),log=[],owner={method:()=>1}
  api.afterEach(()=>log.push(owner.method()))
  api.after(()=>log.push('finished'))
  api.it('fails',t=>{
    t.mock.method(owner,'method',()=>2)
    t.after(()=>log.push('released'))
    throw new DOMException('Attempt to use history.pushState() more than 100 times per 10 seconds','SecurityError')
  })
  const result=await api.runTests({onHistoryQuotaExceeded:async()=>{throw Error('runner offline')}})
  assert.equal(result.failed,1)
  assert.match(result.tests[0].error.message,/SecurityError|Attempt to use history/)
  assert.match(result.tests[0].error.message,/runner offline/)
  assert.deepEqual(log,['released',1,'finished'])
})

test('the browser runner retires stalled pages and rejects linked external scripts',async t=>{
  const dir=mkdtempSync(join(import.meta.dirname,'.page-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const file=join(dir,'timeout.test.browser.ts')
  const api=resolve(import.meta.dirname,'../src/test.js')
  const previous=process.cwd()
  const browser=await chromium.launch()
  const context=await browser.newContext()
  try{
    process.chdir(import.meta.dirname)
    symlinkSync(api,join(dir,'linked.ts'))
    writeFileSync(file,`
      import {it} from ${JSON.stringify(api)}
      it('confined',async()=>{
        const path=new URL('./linked.ts',import.meta.url)
        if((await fetch(path)).status!==404)throw Error('linked source leaked')
        try{await import(path.href)}catch{return}
        throw Error('external module loaded')
      })
    `)
    const checked=await browserSuite(browser,file,api,{},[],context)
    assert.equal(checked.passed,1,JSON.stringify(checked))
    assert.equal(context.pages().length,0)
    writeFileSync(file,`import {it} from ${JSON.stringify(api)}
      it('stalled',async()=>new Promise(()=>{}))`)
    // Accelerate just the host deadline, leaving page time and the browser
    // transport alone. Verify the real page has been closed before rejection.
    const timeout=globalThis.setTimeout
    t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>timeout(fn,ms===90000?250:ms,...args))
    await assert.rejects(browserSuite(browser,file,api,{},[],context),
      {message:'Timed out waiting 90000ms for browser test progress'})
    assert.equal(context.pages().length,0)
  }finally{process.chdir(previous);await browser.close()}
})

for(const engine of [chromium,firefox,webkit]){
  test(engine.name()+' reserves real history recovery for WebKit browser tests',{timeout:45000},async t=>{
    const dir=mkdtempSync(join(import.meta.dirname,'.quota-'))
    t.after(()=>rmSync(dir,{recursive:true,force:true}))
    const file=join(dir,'history.test.browser.mjs')
    const api=resolve(import.meta.dirname,'../src/test.js')
    writeFileSync(file,`
      import {it} from ${JSON.stringify(api)}
      let attempts=0,clean=false
      it('history',t=>{
        if(++attempts===1){
          t.useFakeTimers()
          t.after(()=>{clean=t.signal.aborted})
          if(${engine!==webkit})throw new DOMException(
            'Attempt to use history.replaceState() more than 100 times per 10 seconds','SecurityError')
          for(let i=0;i<101;i++)history.replaceState(null,'','#'+i)
          throw Error('Expected WebKit to enforce its history limit')
        }
        if(!clean||t.signal.aborted||attempts!==2)throw Error('Invalid retry lifecycle')
        history.replaceState(null,'','#recovered')
      })
    `)
    const warnings=[]
    t.mock.method(console,'warn',message=>warnings.push(message))
    const browser=await engine.launch()
    const previous=process.cwd()
    try{
      process.chdir(import.meta.dirname)
      const result=await browserSuite(browser,file,api,{},[])
      assert.equal(result.tests.length,1)
      if(engine===webkit){
        assert.equal(result.passed,1,JSON.stringify(result.tests))
        assert.equal(warnings.length,1)
        assert.match(warnings[0],/history\.test\.browser\.mjs.*history.*11 seconds/)
      }else{
        assert.equal(result.failed,1)
        assert.match(result.tests[0].error.message,/Attempt to use history\.replaceState/)
        assert.deepEqual(warnings,[])
      }
    }finally{process.chdir(previous);await browser.close()}
  })
}
