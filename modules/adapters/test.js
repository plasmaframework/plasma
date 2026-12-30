// Browser and Node testing for Plasma client modules. Use the Rust test
// client for request handlers. Test registries are local to a module realm.
import {installClock} from './test-clock.js'
import {createMockTracker} from './test-mock.js'
export {mock} from './test-mock.js'
const later=globalThis.setTimeout.bind(globalThis)
const cancel=globalThis.clearTimeout.bind(globalThis)
const lifecycle=['beforeAll','beforeEach','afterEach','afterAll']
const pending=flag=>flag===true||typeof flag==='string'
function validate(ms){
  if(ms!==undefined&&(!Number.isFinite(ms)||ms<0))throw new RangeError('Test timeout must be a non-negative finite number')
}
function waitFor(fn,options={},signal){
  if(typeof fn!=='function')throw new TypeError('condition must be a function')
  if(!options||typeof options!=='object'||Array.isArray(options))throw new TypeError('options must be an object')
  const {interval=50,timeout=1000}=options
  for(const [key,n] of Object.entries({interval,timeout})){
    if(typeof n!=='number')throw new TypeError('options.'+key+' must be a number')
    if(!Number.isFinite(n)||n<0||n>2147483647)throw new RangeError('options.'+key+' must be between 0 and 2147483647')
  }
  const {promise,resolve,reject}=Promise.withResolvers()
  let complete=false,retry,deadline,failure
  function finish(send,value){
    if(complete)return
    complete=true
    cancel(retry);cancel(deadline)
    signal.removeEventListener('abort',abort)
    send(value)
  }
  function abort(){
    // Teardown owns this cancellation. An abandoned wait must not crash
    // the worker, but callers awaiting it still receive the abort reason.
    void promise.catch(()=>{})
    finish(reject,signal.reason)
  }
  async function attempt(){
    if(complete)return
    try{finish(resolve,await fn())}
    catch(cause){
      if(complete)return
      failure={cause}
      retry=later(attempt,interval)
    }
  }
  if(signal.aborted)abort()
  else{
    signal.addEventListener('abort',abort)
    deadline=later(()=>finish(reject,new Error('waitFor() timed out',failure)),timeout)
    void attempt()
  }
  return promise
}
async function execute(label,job,fn,controller=new AbortController(),inherited){
  const {promise,reject}=Promise.withResolvers()
  let timer
  const subscriptions=new AbortController()
  function fail(name,message){
    const reason=new Error(message)
    reason.name=name
    controller.abort(reason)
    reject(reason)
  }
  try{
    // A cancelled test takes precedence over a cancelled beforeEach hook.
    for(const signal of new Set([inherited,job.signal])){
      if(!signal)continue
      const abort=()=>fail('AbortError',label+' aborted: '+(signal.reason instanceof Error
        ?signal.reason.message:String(signal.reason??'This operation was aborted')))
      if(signal.aborted){abort();return await promise}
      signal.addEventListener('abort',abort,{signal:subscriptions.signal})
    }
    if(job.timeout)timer=later(()=>fail('TimeoutError',label+' timed out after '+job.timeout+'ms'),job.timeout)
    return await Promise.race([promise,Promise.resolve().then(fn)])
  }finally{cancel(timer);subscriptions.abort()}
}
function failed(label,error){
  const cause=error instanceof Error?error:Error(String(error))
  return new Error(label+' failed: '+cause.message,{cause})
}
// A test can fail independently of cleanup and afterEach. Preserve each
// original trace before sending a plain result across a worker boundary.
class TestFailures extends AggregateError {}
function diagnostic(error){
  const failures=error instanceof TestFailures?error.errors:[error]
  const traces=[]
  for(const failure of failures){
    const seen=new Set(),pending=[failure]
    while(pending.length){
      const item=pending.pop()
      if(!(item instanceof Error)||seen.has(item))continue
      seen.add(item)
      if(item.stack)traces.push(item.stack)
      if(item instanceof AggregateError){
        for(let i=item.errors.length-1;i>=0;i--)pending.push(item.errors[i])
      }
      pending.push(item.cause)
    }
  }
  let message
  for(const failure of failures){
    if(failure===undefined)continue
    const text=failure instanceof Error?failure.message:String(failure)
    message=message?message+'\n'+text:text
  }
  return {
    message:message??'Test failed',
    stack:traces.length?traces.join('\n\n'):undefined
  }
}
function historyQuota(error){
  return typeof error==='object'&&error!==null&&error.name==='SecurityError'&&
    typeof error.message==='string'&&
    /^Attempt to use history\.(?:pushState|replaceState)\(\) more than \d+ times per 10 seconds$/.test(error.message)
}
const fullName=(suite,name)=>name?suite+' > '+name:suite
async function invoke(entry,suite,options,canRetry=true){
  const abort=new AbortController(),polls=new AbortController()
  // Reuse the first abort reason even for a poll started during cleanup.
  const polling=AbortSignal.any([abort.signal,polls.signal])
  const cleanup=[],spies=[],errors=[]
  let clock,finished=false
  const expiry=AbortSignal.any([abort.signal])
  function stopClock(){
    finished=true
    try{clock?.restore()}catch(error){errors.push(error)}
  }
  expiry.addEventListener('abort',stopClock,{once:true})
  const t={
    signal:abort.signal,
    useFakeTimers(options){
      if(finished||abort.signal.aborted)throw Error('This test context has already finished')
      clock?.restore()
      clock=installClock(options)
      if(finished||abort.signal.aborted){
        clock.restore()
        throw Error('This test context has already finished')
      }
      return clock
    },
    mock:createMockTracker(f=>spies.push(f),f=>cleanup.push(f)),
    after:fn=>{cleanup.push(fn)},
    waitFor:(fn,opts)=>waitFor(fn,opts,polling),
    async serve(server){
      if(!options.browser)throw new Error('t.serve() is only available in E2E test suites')
      const settings=options.playwrightPageOptions
      const expired=()=>abort.signal.reason??Error('This test context has already finished')
      if(finished){
        await server.close()
        throw expired()
      }
      // A test can time out while either Playwright operation is pending.
      // Take responsibility for the server before yielding to newPage().
      let page,ready=false
      const release=async()=>{
        try{if(!ready||!options.open)await page?.close()}catch(error){errors.push(error)}
        await server.close()
      }
      cleanup.push(release)
      const created=await options.browser.newPage({...settings,baseURL:server.baseUrl})
      if(finished){
        await created.close()
        throw expired()
      }
      page=created
      if(options.echo)page.on('console',message=>console.log(message.text()))
      if(settings.navigationTimeout!=null)page.setDefaultNavigationTimeout(settings.navigationTimeout)
      if(settings.actionTimeout!=null)page.setDefaultTimeout(settings.actionTimeout)
      const collect=options.coverage&&options.browser.browserType().name()==='chromium'
      if(collect){
        await page.coverage.startJSCoverage({resetOnNavigation:false})
        if(finished)throw expired()
      }
      // Replace the provisional cleanup at readiness. Concurrent pages
      // complete in any order, interleaved with user t.after callbacks.
      cleanup.splice(cleanup.indexOf(release),1)
      if(collect)cleanup.push(async()=>{
        options.entries.push({entries:await page.coverage.stopJSCoverage(),baseUrl:server.baseUrl})
      })
      cleanup.push(release)
      ready=true
      return page
    }
  }
  const failures=[]
  const pause=options.onHistoryQuotaExceeded
  let retry=false
  try{
    for(const hook of suite.beforeEach)await execute('beforeEach',hook,hook.fn,abort,entry.signal)
    await execute('Test',entry,()=>entry.fn(t),abort)
  }catch(e){
    failures.push(e)
    if(pause&&historyQuota(e)){
      abort.abort(e)
      try{
        await pause(fullName(suite.name,entry.name))
        retry=canRetry&&!entry.signal?.aborted
      }catch(error){failures.push(failed('history recovery',error))}
    }
  }
  polls.abort()
  expiry.removeEventListener('abort',stopClock)
  stopClock()
  for(const fn of cleanup){
    try{await fn()}catch(e){errors.push(e)}
  }
  // Restoring an observed property may itself register another observer.
  while(spies.length){
    try{spies.pop()()}catch(e){errors.push(e)}
  }
  if(errors.length){
    if(pause&&errors.some(historyQuota)){
      try{await pause(fullName(suite.name,entry.name+' cleanup'))}
      catch(error){errors.push(error)}
    }
    const cause=errors.length===1?errors[0]:new AggregateError(errors,errors.map(e=>e instanceof Error?e.message:String(e)).join('\n'))
    failures.push(failed('cleanup',cause))
  }
  for(const hook of suite.afterEach.slice().reverse()){
    try{await execute('afterEach',hook,hook.fn)}catch(e){
      failures.push(failed('afterEach',e))
      if(pause&&historyQuota(e)){
        try{await pause(fullName(suite.name,entry.name+' afterEach'))}
        catch(error){failures.push(failed('history recovery',error))}
      }
      break
    }
  }
  // Complete the first attempt's cleanup and hooks before creating a fresh
  // context. A teardown failure must never be hidden by a successful retry.
  if(retry&&failures.length===1&&!entry.signal?.aborted)return invoke(entry,suite,options,false)
  if(failures.length===1)throw failures[0]
  if(failures.length)throw new TestFailures(failures)
}

export function createSuiteRegistry(){
  const list=[],root=Object.fromEntries(lifecycle.map(k=>[k,[]]))
  let parent,implicit
  function suiteFor(name,flags){
    const source=parent??root
    const record={name,tests:[],...flags}
    for(const kind of lifecycle)record[kind]=source[kind].slice()
    for(const key of ['skip','todo','only'])if(pending(source[key]))record[key]=source[key]
    list.push(record)
    return record
  }
  function describe(name,flags,body){
    if(typeof flags==='function'){body=flags;flags={}}
    const path=parent?parent.name+' > '+name:name
    if(list.some(s=>s.name===path))throw new Error('Duplicate suite name: "'+path+'"')
    const previous=parent,offset=list.length
    parent=suiteFor(path,flags)
    try{body()}catch(e){list.splice(offset);throw e}finally{parent=previous}
  }
  function it(name,flags,body){
    if(typeof flags==='function'){body=flags;flags={}}
    const group=parent??(implicit??=suiteFor('',{}))
    if(group.tests.some(t=>t.name===name))throw new Error('Duplicate test name: "'+name+'" in suite "'+(group.name||'Global')+'"')
    validate(flags?.timeout)
    group.tests.push({...flags,name,fn:body})
  }
  for(const register of [describe,it]){
    register.only=(name,fn)=>register(name,{only:true},fn)
    register.todo=(name,reason)=>register(name,{todo:reason??true},()=>{})
    register.skip=(name,reason,fn)=>{
      const body=typeof reason==='function'?reason:fn
      if(!body&&register===describe)throw new TypeError('describe.skip requires a function')
      register(name,{skip:typeof reason==='string'?reason:true},body??(()=>{}))
    }
  }
  function hook(kind){
    return (fn,opts)=>{
      if(!fn)throw new TypeError(kind+' requires a function')
      validate(opts?.timeout)
      ;(parent??root)[kind].push({...opts,fn})
    }
  }
  async function runTests(options={}){
    const {only=[]}=options
    if(options.browser&&[options.open,options.coverage,options.playwrightPageOptions].includes(undefined))
      throw new Error('Incomplete E2E test options')
    const entries=[]
    const selectors=only.map(re=>new RegExp(re.source,re.flags))
    const matches=name=>selectors.some(re=>{re.lastIndex=0;return re.test(name)})
    const focus=selectors.length>0||list.some(s=>s.only||s.tests.some(t=>t.only))
    const results={passed:0,failed:0,skipped:0,todo:0,tests:[]}
    for(const suite of list){
      if(options.signal?.aborted)break
      const suiteName=suite.name
      // Match the same flattened name the reporters print. A global test
      // has an empty suite prefix and an unnamed test uses the suite alone.
      const active=t=>!focus||suite.only||t.only||matches(suiteName)||matches(fullName(suiteName,t.name))
      const row=(name,status,details={})=>{
        results[status]++
        results.tests.push({name,suiteName,status,duration:0,...details})
      }
      function skip(entry,name){
        const key=pending(entry.todo)?'todo':pending(entry.skip)?'skip':null
        if(!key)return false
        const reason=entry[key]
        row(name,key==='skip'?'skipped':'todo',typeof reason==='string'&&reason?{reason}:{})
        return true
      }
      async function measure(name,fn){
        const start=performance.now()
        try{await fn();return performance.now()-start}
        catch(e){
          row(name,'failed',{duration:performance.now()-start,error:diagnostic(e)})
          return null
        }
      }
      if(focus&&!suite.only&&!matches(suiteName)&&!suite.tests.some(active)){
        for(const t of suite.tests)row(t.name,'skipped')
        continue
      }
      if(pending(suite.skip)||pending(suite.todo)){
        for(const t of suite.tests.length?suite.tests:[{name:''}])skip(suite,t.name)
        continue
      }
      const runHooks=async(kind,hooks)=>measure(kind,async()=>{
        const signal=kind==='beforeAll'?options.signal:undefined
        for(const h of hooks){
          for(let attempt=0;;attempt++){
            try{await execute(kind,h,h.fn,undefined,signal);break}
            catch(error){
              if(options.onHistoryQuotaExceeded&&historyQuota(error)){
                await options.onHistoryQuotaExceeded(fullName(suiteName,kind))
                if(kind==='beforeAll'&&!attempt&&!signal?.aborted)continue
              }
              throw failed(kind,error)
            }
          }
        }
      })
      if(await runHooks('beforeAll',suite.beforeAll)===null)continue
      for(const t of suite.tests){
        if(options.signal?.aborted)break
        if(!active(t)){row(t.name,'skipped');continue}
        if(skip(t,t.name))continue
        const signal=options.signal&&t.signal?AbortSignal.any([options.signal,t.signal]):options.signal??t.signal
        const entry=signal===t.signal?t:{...t,signal}
        const duration=await measure(t.name,()=>invoke(entry,suite,{...options,entries}))
        if(duration!==null)row(t.name,'passed',{duration})
      }
      await runHooks('afterAll',suite.afterAll.slice().reverse())
    }
    if(entries.length)results.e2eBrowserCoverageEntries=entries
    return results
  }
  const before=hook('beforeAll'),after=hook('afterAll')
  return {describe,suite:describe,it,test:it,before,after,beforeAll:before,afterAll:after,beforeEach:hook('beforeEach'),afterEach:hook('afterEach'),runTests}
}
export const {describe,suite,it,test,before,after,beforeAll,afterAll,beforeEach,afterEach,runTests}=createSuiteRegistry()
