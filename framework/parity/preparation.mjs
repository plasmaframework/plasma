// Use an inert response and intercept native hints before they reach the network.
export async function compare({component:{run,defaultPrefetch:prepare,prefetch}}){
  const rows=[],calls=[],hints=[],tokens=[]
  const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
  const snapshot=label=>rows.push([label,calls.splice(0),tokens.map(t=>t.aborted),hints.splice(0)])
  document.body.innerHTML=`
    <a id="intent" data-rmx-prefetch="intent" href="/view#intro" data-rmx-target="albums" data-rmx-src="/region#hash"><b>Open</b></a>
    <!-- rmx:f:f22222222 --><strong>Now</strong><!-- /rmx:f -->
    <script type="application/json" id="rmx-data">{"f":{"f22222222":{"name":"albums","status":"resolved","src":"/region"}}}</script>`
  const app=run({loadModule(){throw Error('unexpected')},prefetch(...args){
    const [src,opts]=args
    calls.push([src,args.length,opts?.target,opts?.element?.id,opts?.signal?.aborted])
    if(opts?.signal)tokens.push(opts.signal)
  }})
  await app.ready()
  for(const url of ['/one#x','#about','/','?q=a','https://outside.invalid/','http://[','mailto:a@b','//app.invalid/one']){
    prefetch(url)
    snapshot(url)
  }
  prefetch('/',{target:'not-registered'})
  prefetch('/two',{signal:AbortSignal.abort()})
  snapshot('explicit')
  const anchor=document.querySelector('#intent'),text=anchor.firstElementChild
  for(const [name,value] of [['target','_blank'],['download',''],['data-rmx-document',''],['rel','author NoReferrer'],['referrerpolicy','origin'],['data-rmx-target','absent'],['data-rmx-src','https://other.invalid/'],['href','https://other.invalid/']]){
    const saved=anchor.getAttribute(name)
    anchor.setAttribute(name,value)
    prefetch(anchor)
    if(saved===null)anchor.removeAttribute(name)
    else anchor.setAttribute(name,saved)
    snapshot(name)
  }
  const manual=new AbortController()
  prefetch(anchor,{signal:manual.signal})
  prefetch(anchor)
  manual.abort()
  snapshot('one caller')
  anchor.dataset.rmxSrc='/another'
  await pause(0)
  snapshot('new source')
  const pointer=(name,extra={})=>text.dispatchEvent(new PointerEvent('pointer'+name,{bubbles:true,pointerType:'mouse',isPrimary:true,...extra}))
  pointer('down',{shiftKey:true})
  pointer('over',{pointerType:'touch'})
  pointer('over')
  pointer('out')
  await pause(135)
  snapshot('no intent')
  pointer('over')
  anchor.focus()
  await pause(140)
  pointer('down')
  snapshot('focus and pointer')
  anchor.removeAttribute('data-rmx-prefetch')
  await pause(0)
  snapshot('unmarked')
  anchor.blur()
  anchor.removeAttribute('data-rmx-target')
  anchor.dataset.rmxPrefetch='viewport'
  for(let n=0;n<100&&!calls.length;n++)await pause(15)
  snapshot('viewport')
  anchor.remove()
  await pause(0)
  snapshot('removed')
  app.dispose()
  snapshot('disposed')

  const sample=`<base href="/theme/">
    <link rel="stylesheet" href="main.css" integrity="sha256-x" referrerpolicy="origin">
    <link rel="modulepreload" href="init.js">
    <link rel="preload" as="font" href="a.woff2" crossorigin>
    <link rel="preload" as="image" href="photo" imagesrcset="a 1x">
    <link rel="icon" href="x.ico"><link rel="preload" as="style" href="print.css" media="print">
    <script src="start.js"></script><script>window.__ran=1</script><img src="cover.jpg">
    <template><link rel="stylesheet" href="main.css" integrity="sha256-x" referrerpolicy="origin">
    <script id="rmx-data" type="application/json">{"f":{"a":{"name":"b","src":"child#x","status":"lazy"},"b":{"src":"/second","status":"pending"},"c":{"src":"//other.invalid/private"},"d":{"src":"x","name":5}}}</script></template>`
  const spy=new MutationObserver(records=>{
    for(const r of records)for(const link of r.addedNodes){
      if(link.rel!=='prefetch')continue
      hints.push([link.href,link.as,link.fetchPriority,link.crossOrigin,link.integrity,link.referrerPolicy])
      link.dispatchEvent(new Event('load'))
    }
  })
  spy.observe(document.head,{childList:true})
  const response=(html=sample)=>new Response(html,{headers:{'content-type':'text/html;charset=utf-8'}})
  const record=(src,init)=>calls.push([src,init.priority,init.method,init.mode,[...init.headers],init.signal.aborted])
  for(const test of ['normal','select','inert','error','bad-mime','failure','cross','already-aborted','malformed']){
    let after
    const overrides={fetch(src,init){
      record(src,init)
      if(test==='failure')throw Error('offline')
      if(test==='bad-mime')return new Response('text')
      if(test==='error')return new Response('private',{status:403})
      return response(src.endsWith('/entry')?sample:'<p>child</p>')
    }}
    if(test==='select'||test==='inert')overrides.processFrame=async(select,ctx)=>{
      calls.push([ctx.src,ctx.target,ctx.element?.id,ctx.fragment.isConnected,ctx.response.bodyUsed,
        ctx.assets.map(a=>a.getAttribute('href')),ctx.frames,Object.isFrozen(ctx.frames),Object.isFrozen(ctx.assets)])
      if(!ctx.frames.length)return
      after=select
      if(test==='select'){
        await select({assets:[...ctx.fragment.querySelectorAll('script,img'),document.createElement('link')],frames:[ctx.frames[0],ctx.frames[0],{src:'/entry',target:'box'}]})
        await select({assets:[],frames:[ctx.frames[1]]})
      }
    }
    await prepare(test==='cross'?'//other.invalid/':test==='malformed'?'https://[':'/entry#part',
      {target:'box',element:anchor,signal:test==='already-aborted'?AbortSignal.abort():undefined},overrides)
    if(after)await after({frames:[{src:'/late'}]})
    if(window.__ran||document.head.querySelector('link[rel=prefetch]'))throw Error('prefetch leaked')
    snapshot(test)
  }
  for(const cancel of [true,false]){
    const first=new AbortController(),second=new AbortController(),gate=Promise.withResolvers()
    const fetch=(src,init)=>{tokens.push(init.signal);record(src,init);return gate.promise}
    const a=prepare('/shared',{signal:first.signal},{fetch})
    const b=prepare('/shared#second',{signal:second.signal},{fetch})
    const c=prepare('/shared',{target:'b'},{fetch})
    first.abort()
    await a
    snapshot('still pending')
    if(cancel){second.abort();await b}
    snapshot('last observer')
    gate.resolve(response('done'))
    await Promise.all([b,c])
    await prepare('/shared',undefined,{fetch:()=>{calls.push('again');return response('done')}})
    snapshot('completed')
  }
  const cycle={fetch:(url,init)=>{record(url,init);return response('')},
    processFrame:(select,{src})=>select({frames:[{src:src.endsWith('a')?'/b':'/a'}]})}
  await Promise.all([prepare('/a',{},cycle),prepare('/b',{},cycle)])
  calls.sort()
  snapshot('mutual references')
  spy.disconnect()
  return rows
}
