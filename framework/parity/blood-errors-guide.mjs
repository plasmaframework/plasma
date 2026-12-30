// Turn every heading of the outline into a public application boundary.
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {test} from 'node:test'
import {setImmediate as turn} from 'node:timers/promises'
import {chapter,compareBrowsers,local,pinned,usingPage} from './blood-workflows.mjs'

const project = chapter('12-errors-and-cancellation.md',
  '2a10ac4bb28d454779eede4f28b9111e3a604b9062cc789134332df250d2b31c',0,8)
const site = 'https://records.test'

async function boundary(dir) {
  const p = project(dir)
  p.complete()
  const {createRequestListener} = p.load('node-fetch-server')
  const {createRouter} = p.load('router')
  const {render} = p.load('middleware/render')
  const {createElement:h,Frame} = p.load('component')
  const errors = [], history = [], trace = []
  const failure = Error('private detail')
  function Problem(){return ()=>{throw failure}}
  const observe = name => async (c,next)=>{
    const path = c.url.pathname
    if (path==='/middleware'&&name==='outer') throw failure
    try {
      const response = await next()
      history.push([path,name,'response'])
      if (name==='inner' && path==='/replacement') return new Response('Replacement',{status:202})
      return response
    } catch (error) {
      history.push([path,name,'rejected',error===failure])
      throw error
    }
  }
  const router = createRouter({middleware:[observe('outer'),
    render({onError:error=>errors.push(['render',error===failure])}),observe('inner')]})
  for (const status of [400,401,403,409,422]) router.get('/expected/'+status,()=>
    Response.json({status},{status,headers:{'Cache-Control':'no-store'}}))
  router.get('/album/:id',()=>new Response('Album unavailable',{status:404}))
  router.get('/middleware',()=>assert.fail('middleware reached action'))
  router.get('/action',()=>{throw failure})
  router.get('/root',c=>c.render(h(Problem)))
  router.get('/blocking',c=>c.render(h(Frame,{src:'/child'})))
  router.get('/replacement',c=>c.render(h(Problem)))
  router.get('/child',()=>new Response('Private child',{status:500}))
  const server = createServer(createRequestListener(router.fetch,{onError:error=>{
    errors.push(['server',error===failure])
    return new Response('Something went wrong',{status:500})
  }}))
  try {
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    const origin = 'http://127.0.0.1:'+server.address().port
    for (const path of ['/expected/400','/expected/401','/expected/403','/expected/409','/expected/422',
      '/album/17','/unmatched','/middleware','/action','/root','/blocking','/replacement']) {
      const res = await fetch(origin+path)
      const body = await res.text()
      await turn()
      if (path.startsWith('/expected/')) {
        assert.equal(res.status,Number(path.split('/').at(-1)))
        assert.deepEqual(JSON.parse(body),{status:res.status})
        assert.equal(res.headers.get('Cache-Control'),'no-store')
        assert.equal(errors.length,0)
      } else if (path==='/album/17' || path==='/unmatched') {
        assert.equal(res.status,404)
        assert.equal(body==='Album unavailable',path==='/album/17')
      } else if (path==='/replacement') {
        assert.equal(res.status,202)
        assert.equal(body,'Replacement')
        assert.deepEqual(errors,[['render',true]])
      } else {
        assert.equal(res.status,500,path)
        assert.equal(body,'Something went wrong')
        assert.equal(errors.at(-1)[0],'server')
        if(path!=='/blocking') assert.equal(errors.at(-1)[1],true)
        if(path==='/root'||path==='/blocking') {
          assert.ok(history.some(([url,name,stage])=>url===path&&name==='outer'&&stage==='rejected'))
          assert.ok(history.some(([url,name,stage])=>url===path&&name==='inner'&&stage==='response'))
        }
      }
      trace.push([path,res.status,body,history.splice(0),errors.splice(0)])
    }
  } finally {
    server.closeAllConnections()
    await new Promise(resolve=>server.close(resolve))
  }
  return trace
}

async function aborted(dir) {
  const {createRouter} = project(dir).load('router')
  const trace=[]
  for (const stage of ['before','enter','handler']) {
    const controller=new AbortController(), entered=Promise.withResolvers(), finish=Promise.withResolvers()
    const reason=new Error('client closed')
    const steps=[]
    const delayed=async c=>{
      c.request.signal.addEventListener('abort',()=>steps.push(c.request.signal.reason===reason),{once:true})
      entered.resolve()
      await finish.promise
      steps.push('settled')
    }
    const router=createRouter({middleware:[async(c,next)=>{
      steps.push('entered')
      if(stage==='enter')await delayed(c)
      return next()
    }]})
    router.get('/album',async c=>{
      steps.push('handler')
      if(stage==='handler')await delayed(c)
      return new Response('done')
    })
    if (stage==='before')controller.abort(reason)
    const pending=router.fetch(site+'/album',{signal:controller.signal})
    let settled=false
    const rejection=assert.rejects(pending,error=>{settled=true;return error===reason})
    if (stage!=='before') {
      await entered.promise
      controller.abort(reason)
      await turn()
      assert.equal(settled,false)
      finish.resolve()
    }
    await rejection
    const expected=stage==='before'?[]:['entered',...(stage==='handler'?['handler']:[]),true,'settled']
    assert.deepEqual(steps,expected)
    trace.push(steps)
  }
  return trace
}

async function late(dir) {
  const p = project(dir)
  const {createElement:h,Frame} = p.load('component')
  const {renderToStream} = p.load('component/server')
  const trace=[]
  for (const phase of ['lookup','tail','fallback']) {
    const errors=[], failure=Error('private data')
    const lookup=Promise.withResolvers()
    const request = new Request(site+'/record')
    const stream=renderToStream(h('main',{},'Album ',h(Frame,{src:'/details',fallback:'Loading'})),{
      signal:request.signal,onError:e=>errors.push(e===failure),
      async resolveFrame(){
        const reply=await lookup.promise
        if (reply.status===404) return '<i>Details unavailable</i>'
        if (!reply.ok) throw failure
        return reply.body
      }
    })
    const reader=stream.getReader(), decoder=new TextDecoder()
    let text=''
    while(!text.includes('Loading')){
      const {value,done}=await reader.read()
      assert.ok(!done)
      text+=decoder.decode(value,{stream:true})
    }
    if(phase==='lookup')lookup.resolve(new Response('Sensitive',{status:500}))
    else if(phase==='fallback')lookup.resolve(new Response('Missing',{status:404}))
    else {
      const started=Promise.withResolvers()
      let controller
      lookup.resolve(new Response(new ReadableStream({
        start(c){controller=c;c.enqueue(new TextEncoder().encode('<b>Partial</b>'))},
        pull(){started.resolve()},
      })))
      await started.promise
      controller.error(failure)
    }
    for(;;) {
      const {value,done}=await reader.read()
      if(done)break
      text+=decoder.decode(value,{stream:true})
    }
    text+=decoder.decode()
    assert.ok(!text.includes('private data')&&!text.includes('Sensitive'))
    assert.equal(text.includes('Details unavailable'),phase==='fallback')
    assert.deepEqual(errors,phase==='fallback'?[]:[true])
    const ids=new Map()
    trace.push([phase,errors,text.replace(/\bf[\da-f]{8}\b/g,x=>{
      if(!ids.has(x))ids.set(x,'frame'+ids.size)
      return ids.get(x)
    })])
  }
  return trace
}

for (const fn of [boundary,aborted,late]) test('12 '+fn.name+' server behaviour',async()=>{
  const expected = await fn(pinned)
  assert.deepEqual(await fn(local),expected)
})

compareBrowsers('12 report hydration errors once, recover, and release owned work',async(browser,dir)=>{
  const p=project(dir)
  const {createElement:h,Frame}=p.load('component')
  const {renderToStream}=p.load('component/server')
  const html = await new Response(renderToStream(h('html',{},h('body',{},h('main',{},
    h(Frame,{src:'/child',name:'album'})),h('section'))),{resolveFrame:()=>'<p>Saved</p>'})).text()
  p.write('work',`import {on,ref,createRoot,createElement,run} from 'remix/component'
    export async function recover(){
      const problem=Error('unavailable')
      const reported=[]
      let blocked=true
      const app=run({
        loadModule(){throw Error('Unexpected entry')},
        async processClientEntryPreloads(){
          if(blocked)throw problem
          return []
        },
        resolveFrame(){return '<p>Recovered</p>'}
      })
      app.addEventListener('error',e=>reported.push(e.error===problem))
      try {
        const first=await app.ready().then(()=>false,e=>e===problem)
        const before=document.querySelector('main').textContent
        blocked=false
        await app.frames.get('album').reload()
        return {reported,first,before,after:document.querySelector('main').textContent}
      } finally {app.dispose()}
    }
    export async function lifetimes(){
      const area=document.querySelector('section')
      const root=createRoot(area)
      const tasks=[],events=[],refs=[],updates=[]
      let owner
      function Editor(handle){
        owner=handle
        const change=on('click',(_,signal)=>{
          const job=Promise.withResolvers()
          events.push({signal,job})
          return job.promise.then(value=>{if(!signal.aborted)updates.push(value)})
        })
        const mounted=ref((node,signal)=>refs.push(signal))
        return ()=><button mix={[change,mounted]}>Edit</button>
      }
      const tick=async()=>{
        owner.queueTask(signal=>tasks.push(signal))
        const promise=owner.update()
        root.flush()
        await promise
      }
      try {
        root.render(createElement(Editor,{}))
        root.flush()
        const life=owner.signal
        const button=area.querySelector('button')
        button.click()
        button.click()
        events[1].job.resolve('latest')
        events[0].job.resolve('old')
        await Promise.resolve()
        const handlers=events.map(e=>e.signal.aborted)
        await tick()
        await tick()
        const active=[life,...refs,...tasks].map(s=>s.aborted)
        root.render(null)
        root.flush()
        const disposed=[life,...refs,...tasks].map(s=>s.aborted)
        return {handlers,active,disposed,updates}
      } finally {root.dispose()}
    }`)
  const script=p.bundle("export * from './work.mjs'")
  return usingPage(browser,{html,script},async page=>{
    const result=await page.evaluate(async()=>[await window.guide.recover(),await window.guide.lifetimes()])
    assert.deepEqual(result[0],{reported:[true],first:true,before:'Saved',after:'Recovered'})
    assert.deepEqual(result[1],{handlers:[true,false],active:[false,false,true,false],
      disposed:[true,true,true,true],updates:['latest']})
    return result
  })
})
