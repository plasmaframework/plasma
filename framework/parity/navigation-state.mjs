// Use real history entries and viewport layout. Fetch is confined to a test
// resolver so a delayed response can be released after the first flush.
const paint=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
const page=path=>'<!doctype html><html><head><style>body{margin:0}#anchor{margin-top:900px}</style></head>'+
  '<body><input id="query"><div id="content" style="height:'+(path==='/short'?1450:4600)+'px">'+path+
  '<a id="link" href="/linked">next</a><h1 id="anchor">Anchor</h1></div></body></html>'
const pathname=url=>new URL(url,document.baseURI).pathname
const active=()=>document.activeElement?.id
const scroll=top=>window.scrollTo({top,behavior:'instant'})
const focus=()=>document.getElementById('query').focus({preventScroll:true})
async function bounded(work){
  let timer
  try{
    return await Promise.race([work,new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('Navigation failed to settle')),3000)
    })])
  }finally{clearTimeout(timer)}
}

// A caller may release its request as soon as history changes. Once the
// entry commits, its state and the active frame must agree with the URL.
export async function urlCommit({run,updateUrl}){
  const app=run({loadModule(){throw Error('Unexpected module')},resolveFrame(){throw Error('Unexpected fetch')}})
  await app.ready()
  try{
    const rows=[]
    const cancelled=new AbortController()
    cancelled.abort('before')
    const result=await updateUrl('/skipped',{signal:cancelled.signal})
    rows.push([result.aborted,result.reason,location.pathname])
    for(const history of ['push','replace']){
      const ctrl=new AbortController()
      navigation.updateCurrentEntry({state:{$rmx:true,src:'/earlier',target:'detail',custom:history}})
      navigation.addEventListener('currententrychange',()=>ctrl.abort('committed'),{once:true})
      const signal=await bounded(updateUrl('/'+history,{history,signal:ctrl.signal}))
      const state=navigation.currentEntry.getState()
      rows.push([ctrl.signal.aborted,signal.aborted,location.href,app.frames.top.src,
        state?.src,state?.target??null,state?.custom])
    }
    // A second update from the same listener does supersede the first.
    let next
    navigation.addEventListener('currententrychange',()=>{next=updateUrl('/latest')},{once:true})
    const prior=await bounded(updateUrl('/obsolete'))
    const latest=await bounded(next)
    rows.push([prior.aborted,prior.reason?.name,latest.aborted,location.href,app.frames.top.src,
      navigation.currentEntry.getState()?.custom])
    return rows
  }finally{app.dispose()}
}

export async function compare({run,navigate,updateUrl,defaultResolveFrame,Frame,createElement:h}){
  const rows={},requests=[],events=[],errors=[]
  const base=history.length
  const failure=Error('Failed to render')
  const loading=Promise.withResolvers(),release=Promise.withResolvers()
  const failed=Promise.withResolvers(),reject=Promise.withResolvers()
  const streamOpen=Promise.withResolvers()
  const afterCommit=Promise.withResolvers(),allowFinish=Promise.withResolvers()
  let sender,completion
  const app=run({
    loadModule(){throw Error('unexpected import')},
    async resolveFrame(src,options){
      const path=pathname(src)
      if(path==='/broken')throw failure
      if(path==='/error'){
        failed.resolve()
        return reject.promise
      }
      if(path==='/first'||path==='/second'){
        requests.push([path,options.navigationType,options.from?.url])
        return h('section',null,h(Frame,{src:path+'/child',name:'inner'}))
      }
      if(path==='/pending'){
        loading.resolve()
        await release.promise
      }
      return defaultResolveFrame(src,{...options},{
        fetch(url,init){
          requests.push([path,options.navigationType,options.from?.url,init.referrer,options.target])
          if(path.endsWith('/child')){
            return new Promise(resolve=>setTimeout(()=>resolve(new Response('<b>'+path+'</b>')),35))
          }
          let html=path==='/piece'?'<b>Detail</b>':page(path)
          if(path==='/delayed'){
            html=new ReadableStream({
              start(controller){
                sender=controller
                controller.enqueue(new TextEncoder().encode(page(path)+'<!-- rmx:flush document -->'))
                streamOpen.resolve()
              }
            })
          }
          return new Response(html,{headers:{'Content-Type':'text/html'}})
        },
        commit:path==='/callback'?async (commit,context)=>{
          const first=commit()
          const second=commit()
          await first
          afterCommit.resolve([first===second,context.to,context.signal.aborted,Math.round(window.scrollY),active()])
          await allowFinish.promise
        }:path==='/fallback'?()=>{throw Error('No animation')}:undefined
      })
    }
  })
  app.addEventListener('error',event=>errors.push(event.error.message))
  const watch=new AbortController()
  window.addEventListener('rmx:navigation',e=>{
    events.push([e.navigationType,e.to,e.from.url,e.frameSrc,e.frameTarget,e.element?.id])
    completion=e.finished.then(signal=>signal.aborted?'cancelled':'done',error=>error.message)
  },{signal:watch.signal})
  const initialSheets=document.adoptedStyleSheets.length
  async function snapshot(name){
    await paint()
    const state=navigation.currentEntry.getState()
    rows[name]=[location.href,app.frames.top.src,Math.round(scrollY),active(),history.length-base,
      state,events.splice(0),requests.splice(0),errors.splice(0),document.adoptedStyleSheets.length-initialSheets]
  }
  try{
    await bounded(app.ready())
    await app.frames.top.replace(page('/'))
    await paint()
    focus()
    scroll(2850)
    await snapshot('initial')
    await bounded(navigate('/short'))
    await snapshot('short')
    scroll(270)
    await paint()
    await bounded(navigation.back().finished)
    await snapshot('back')
    await bounded(navigation.forward().finished)
    await snapshot('forward')
    focus()
    scroll(360)
    await bounded(navigate('/manual',{resetScroll:false,resetFocus:'manual'}))
    await snapshot('manual')
    await bounded(navigate('/hash#anchor'))
    await snapshot('anchor')
    await bounded(navigate('/form'))
    await paint()
    focus()
    scroll(335)
    await paint()
    try{await bounded(navigate('/broken'))}catch(error){events.push(['failed',error.message])}
    await snapshot('failed')
    await bounded(navigate('/recovered'))
    await snapshot('recovered')

    focus()
    scroll(1520)
    const delayed=navigate('/delayed')
    await bounded(streamOpen.promise)
    try{
      await paint()
      rows.firstFlush=[!!navigation.transition,document.getElementById('content').textContent,Math.round(scrollY)]
    }finally{sender.close()}
    await bounded(delayed)
    await snapshot('delayed')
    focus()
    scroll(450)
    const wrapped=navigate('/callback')
    try{
      rows.callback=await bounded(afterCommit.promise)
      await bounded(wrapped)
      rows.finished=await bounded(completion)
    }finally{allowFinish.resolve()}
    await snapshot('postCommit')
    document.querySelector('#link').click()
    await bounded(completion)
    await snapshot('link')

    // When two local updates wait on one transition, keep only the newest.
    const pending=navigate('/pending')
    await bounded(loading.promise)
    const first=updateUrl('?query=first')
    const cancel=new AbortController()
    const second=updateUrl('?query=second',{signal:cancel.signal})
    cancel.abort('cancel update')
    const old=await bounded(first),cancelled=await bounded(second)
    const last=updateUrl('?query=last',{history:'push'})
    release.resolve()
    await bounded(pending)
    const latest=await bounded(last)
    rows.updates=[old.aborted,old.reason?.name,old.reason?.message,cancelled.aborted,cancelled.reason,latest.aborted]
    await snapshot('local')
    const marker='<!-- rmx:f:fabc12345 --><b>Start</b><!-- /rmx:f -->'
    const data='<script type="application/json" id="rmx-data">{"f":{"fabc12345":{"name":"detail","src":"/start","status":"resolved"}}}</script>'
    await app.frames.top.replace(page('/local').replace('</body>',marker+data+'</body>'))
    await bounded(navigate('/public',{target:'detail',src:'/piece'}))
    await snapshot('named')
    await bounded(app.frames.get('detail').reload())
    await snapshot('independent')
    await updateUrl('?display=compact')
    await snapshot('resetTarget')
    // A plain object carrying "from" is insufficient to set a referrer.
    await defaultResolveFrame('/plain',{from:{url:'https://app.invalid/private'}},{
      fetch(url,init){rows.referrer=init.referrer??null;return new Response('ok')}
    })
    await bounded(navigate('/fallback'))
    await snapshot('commitFailure')
    const broken=navigate('/error').catch(error=>error.message)
    await bounded(failed.promise)
    const waiting=updateUrl('?ignored').catch(error=>error.message)
    reject.reject(failure)
    rows.rejectedUpdate=[await bounded(broken),await bounded(waiting),location.href]
    for(const path of ['/first','/second']){
      await bounded(navigate(path))
      rows[path]=[document.body.innerText,requests.splice(0),app.frames.get('inner')?.src]
    }
    return rows
  }finally{
    release.resolve()
    allowFinish.resolve()
    watch.abort()
    app.dispose()
  }
}

// An input's creation time determines whether a pending history traversal
// should apply saved coordinates. Delay delivery independently of creation.
export async function restoration({run,navigate}){
  const cases={},explicit=[]
  const original=window.scrollTo
  const wide=path=>page(path).replace('height:', 'width:2400px;height:')
  let started,resume,input
  // WebKit may restore the native offset or its interim layout snapshot
  // during a slow traversal. Supply the same final user scroll immediately
  // after the native action, before either runtime can correct that offset.
  const nativeScroll=NavigateEvent.prototype.scroll
  NavigateEvent.prototype.scroll=function(){
    nativeScroll.call(this)
    if(input){
      input()
      original.call(window,{left:123,top:456,behavior:'instant'})
    }
  }
  const app=run({
    loadModule(){throw Error('unexpected import')},
    async resolveFrame(src,options){
      if(options.navigationType==='traverse'&&started){
        started.resolve()
        await resume.promise
      }
      return wide(pathname(src))
    }
  })
  window.scrollTo=function(...args){
    if(args[0]?.behavior==='instant')explicit.push([args[0].left,args[0].top])
    return original.apply(this,args)
  }
  try{
    await bounded(app.ready())
    await app.frames.top.replace(wide('/'))
    for(const mode of ['auto','manual','wheel','pointerdown','touchmove','keydown','old-wheel','out-of-order']){
      await bounded(navigate('/source-'+mode))
      // Restoration belongs to the entry we will traverse back to.
      history.scrollRestoration=mode==='manual'?'manual':'auto'
      await paint()
      original.call(window,{left:450,top:2850,behavior:'instant'})
      await paint()
      await bounded(navigate('/short'))
      await paint()
      original.call(window,{left:75,top:120,behavior:'instant'})
      const old=new Event('wheel')
      await paint()
      history.scrollRestoration=mode==='manual'?'manual':'auto'
      started=Promise.withResolvers()
      resume=Promise.withResolvers()
      explicit.length=0
      const traversal=navigation.back()
      await bounded(started.promise)
      await paint()
      if(mode==='old-wheel')window.dispatchEvent(old)
      else if(!['auto','manual'].includes(mode))input=()=>{
        window.dispatchEvent(new Event(mode==='out-of-order'?'wheel':mode))
        if(mode==='out-of-order')window.dispatchEvent(old)
      }
      resume.resolve()
      await bounded(traversal.finished)
      await paint()
      cases[mode]=[location.pathname,explicit.splice(0),Math.round(scrollX),Math.round(scrollY)]
      input=undefined
      history.scrollRestoration='auto'
      started=undefined
    }
    return cases
  }finally{
    resume?.resolve()
    NavigateEvent.prototype.scroll=nativeScroll
    window.scrollTo=original
    app.dispose()
  }
}
