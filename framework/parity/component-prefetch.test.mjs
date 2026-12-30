import assert from 'node:assert/strict'
import {test} from 'node:test'
import {buildSync} from 'esbuild'
import {chromium,firefox,webkit} from 'playwright'
import {local,pinned,host} from './ui-fixture.mjs'

function build(cwd,names){
  return buildSync({absWorkingDir:cwd,format:'esm',target:'es2022',platform:'browser',
    bundle:true,minify:true,treeShaking:true,write:false,
    stdin:{contents:`export {${names}} from '${host(cwd)}'`,resolveDir:cwd}
  }).outputFiles[0].text
}

test('root-only imports omit the prefetch request machinery',()=>{
  // The standalone renderer still supports frameInit. Only explicit prefetch
  // or document navigation needs the request pool and discovery machinery.
  const roots=build(local,'createRoot,createRangeRoot')
  assert.ok(!roots.includes('X-Remix-Prefetch'))
  for(const names of ['defaultPrefetch','run'])assert.ok(build(local,names).includes('X-Remix-Prefetch'))
})

async function callers(){
  const {defaultPrefetch:prepare,run}=await import('/app.js')
  const requests=[],rows=[]
  const capture=label=>rows.push([label,requests.map(job=>job.signal.aborted)])
  const start=(path,signal)=>prepare(path,{signal},{
    fetch(url,{headers,signal}){
      const gate=Promise.withResolvers()
      requests.push({url,header:headers.get('X-Remix-Prefetch'),signal,...gate})
      return gate.promise
    }
  })
  await start('https://other.invalid/private')
  await start('/shared',AbortSignal.abort())
  capture('skipped')
  const a=new AbortController(),b=new AbortController()
  const first=start('/shared#a',a.signal),second=start('/shared#b',b.signal)
  capture('shared')
  const app=run({loadModule(){throw Error('unexpected import')}})
  await app.ready()
  const inApp=start('/shared')
  capture('owned by runtime')
  app.dispose()
  capture('dispose')
  const joined=start('/shared#c')
  a.abort()
  b.abort()
  await Promise.all([first,second])
  capture('one left')
  for(const job of requests)job.reject(Error('offline'))
  await Promise.all([inApp,joined])
  const retry=start('/shared')
  capture('retry')
  requests.at(-1).resolve(new Response(null,{status:204}))
  await retry
  return [rows,requests.map(({url,header})=>[url,header])]
}

async function anchorOwners(){
  const {prefetch,run}=await import('/app.js')
  const rows=[],requests=[],watching=new Set()
  // Observe the lifetime of link subscriptions, including the gap between
  // two explicit calls when there is no document runtime.
  const Observer=window.MutationObserver,fetch=window.fetch
  window.MutationObserver=class extends Observer{
    observe(node,options){
      if(node===document&&options.attributeFilter?.includes('href'))watching.add(this)
      super.observe(node,options)
    }
    disconnect(){watching.delete(this);super.disconnect()}
  }
  window.fetch=(url,{signal})=>{
    const gate=Promise.withResolvers()
    requests.push({url,signal,...gate})
    return gate.promise
  }
  const snapshot=async label=>{
    await Promise.resolve()
    rows.push([label,watching.size,...requests.map(job=>job.signal.aborted)])
  }
  for(const phase of ['standalone','mounted','disposed']){
    const app=phase==='mounted'?run({loadModule(){throw Error('unexpected import')}}):undefined
    await app?.ready()
    const group=document.body.appendChild(document.createElement('nav'))
    const a=document.createElement('a'),b=document.createElement('a')
    a.href='/city#a'
    prefetch(a)
    group.append(a,b)
    prefetch(a,{signal:AbortSignal.abort()})
    b.href='https://other.invalid/private'
    prefetch(b)
    await snapshot(phase)
    b.href='/city#b'
    prefetch(a)
    prefetch(b)
    a.href='/updated'
    await snapshot('retarget one')
    b.remove()
    await snapshot('remove last')
    prefetch(a)
    a.hash='fragment'
    await snapshot('same destination')
    a.download='report'
    await snapshot('ineligible')
    a.removeAttribute('download')
    const last=new AbortController()
    prefetch(a,{signal:last.signal})
    last.abort()
    await snapshot('abort last')
    const caller=new AbortController()
    prefetch(a,{signal:caller.signal})
    prefetch(a)
    caller.abort()
    await snapshot('one caller')
    group.remove()
    await snapshot('subtree removed')
    document.body.append(group)
    prefetch(a)
    for(const job of requests)job.resolve(new Response(null,{status:204}))
    await new Promise(done=>setTimeout(done,0))
    group.remove()
    await snapshot('settled')
    requests.length=0
    app?.dispose()
  }
  window.MutationObserver=Observer
  window.fetch=fetch
  return rows
}

for(const engine of [chromium,firefox,webkit])test(engine.name()+' prefetch owners before run, during navigation and after disposal',async()=>{
  const browser=await engine.launch()
  try{
    async function trace(cwd){
      const page=await browser.newPage(),errors=[]
      page.on('pageerror',error=>errors.push(error.message))
      const code=build(cwd,'run,defaultPrefetch,prefetch')
      await page.route('**/*',route=>route.fulfill(route.request().url()==='https://app.invalid/app.js'?
        {contentType:'text/javascript',body:code}:{contentType:'text/html',body:'<!doctype html><body></body>'}))
      await page.goto('https://app.invalid/')
      const check=fn=>Promise.race([
        page.evaluate(fn),
        page.waitForTimeout(5000).then(()=>assert.fail('prefetch callers did not settle'))
      ])
      const result={anchors:await check(anchorOwners),owners:await check(callers)}
      await page.close()
      assert.deepEqual(errors,[])
      return result
    }
    const expected=await trace(pinned)
    assert.deepEqual(expected.anchors,['standalone','mounted','disposed'].flatMap(phase=>{
      const idle=phase==='mounted'?1:0
      return [[phase,idle],['retarget one',1,false],['remove last',idle,true],
        ['same destination',1,true,false],['ineligible',idle,true,true],
        ['abort last',idle,true,true,true],['one caller',1,true,true,true,false],
        ['subtree removed',idle,true,true,true,true],['settled',idle,true,true,true,true,false]]
    }))
    assert.deepEqual(expected.owners,[[
      ['skipped',[]],['shared',[false]],['owned by runtime',[false,false]],
      ['dispose',[false,true]],['one left',[false,true]],['retry',[false,true,false]]
    ],Array(3).fill(['https://app.invalid/shared','true'])])
    assert.deepEqual(await trace(local),expected)
  }finally{await browser.close()}
})
