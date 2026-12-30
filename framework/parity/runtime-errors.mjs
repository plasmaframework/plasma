// Browser error ownership. Check error identity separately from the result
// of ready() or reload(), and never access the network.
export async function compare({component:{run,createElement:h,Frame,ref}}){
  const rows=[]
  for(const mode of ['load','setup','render','task','ref','normal','late','failure','lazy','abort','stale','stream',
      'retry-setup','retry-render']){
    const failure=Error('failed '+mode)
    const errors=[]
    const logger=console.error
    if(mode==='load')console.error=(message,e)=>errors.push(['console',message,e===failure])
    const capture=e=>{if(e.error===failure){errors.push(['window',true,e.error.message]);e.preventDefault()}}
    window.addEventListener('error',capture)
    const rejects=[]
    const signals=[]
    const gate=Promise.withResolvers()
    const start=Promise.withResolvers()
    const calls=[]
    const markup='<!-- rmx:h:h11111111 --><b>Previous</b><!-- /rmx:h -->'
    const data={h:{h11111111:{moduleUrl:'/ui',exportName:'View',props:{}}}}
    const body=mode==='lazy'?'<!-- rmx:f:f22222222 --><!-- /rmx:f -->':markup
    const descriptor=mode==='lazy'?{f:{f22222222:{src:'/failure',name:'box',status:'lazy',fallback:false}}}:data
    const initial=body+'<script type="application/json" id="rmx-data">'+JSON.stringify(descriptor)+'</script>'
    document.body.innerHTML=initial
    function View(handle){
      signals.push(handle.signal)
      if(mode==='setup'||(mode==='retry-setup'&&signals.length===1))throw failure
      if(mode==='task')handle.queueTask(()=>{throw failure})
      return ()=>{
        if(mode==='render'||(mode==='retry-render'&&signals.length===1))throw failure
        return h('b',{mix:mode==='ref'?[ref(()=>{throw failure})]:[]},'Ready')
      }
    }
    const app=run({async loadModule(){
        if(mode==='load')throw failure
        return View
      },async resolveFrame(src,{signal}){
        calls.push(src)
        if(src==='/failure')throw failure
        if(src==='/wait'){
          start.resolve(signal)
          await gate.promise
          throw failure
        }
        if(src==='/stream')return new ReadableStream({start(c){c.error(failure)}})
        if(src==='/retry')return '<html><head><title>Retry</title></head><body>'+initial+'</body></html>'
        return '<html><head><title>Next</title></head><body><b>Recovered</b></body></html>'
      }})
    app.addEventListener('error',e=>errors.push([e.type,e.error===failure,e.error?.message]))
    const observe=async promise=>{try{await promise}catch(e){rejects.push([e===failure,e.message])}}
    await observe(app.ready())
    const top=app.frames.top
    if(mode.startsWith('retry-'))await observe(top.reload({src:'/retry'}))
    if(mode==='failure'||mode==='stream')await observe(top.reload({src:'/'+mode}))
    if(mode==='abort'||mode==='stale'){
      const old=observe(top.reload({src:'/wait'}))
      const signal=await start.promise
      if(mode==='abort')app.dispose()
      else await observe(top.reload({src:'/ok'}))
      gate.resolve()
      await old
      if(!signal.aborted)throw Error('failed to stop previous request')
    }
    if(mode==='late')await observe(top.reload({src:'/ok'}))
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
    window.removeEventListener('error',capture)
    const row=[mode,errors,rejects,calls,document.querySelector('b')?.textContent,signals.map(s=>s.aborted)]
    app.dispose()
    console.error=logger
    rows.push([...row,signals.map(s=>s.aborted)])
  }
  for(const mode of ['setup','render','nested','late','task','success'])rows.push(await failedMount(run,h,mode))
  return rows
}

// A failed first render has no committed handle that a later app.dispose()
// can find. Exercise the failure guide's immediate fallback with real listeners.
async function failedMount(run,h,mode){
  const failure=Error(mode)
  const emitter=new EventTarget()
  const handles=[],ticks=[],aborts=[],errors=[],updates=[],effects=[]
  function watch(handle,name){
    handles.push(handle)
    if(mode==='late')return
    const {signal}=handle
    emitter.addEventListener('tick',()=>ticks.push(name),{signal})
    signal.addEventListener('abort',()=>aborts.push(name))
    handle.queueTask(()=>effects.push(name))
    if(mode==='success')handle.queueTask(()=>queueMicrotask(()=>effects.push('before')))
    if(mode==='setup'||mode==='success')handle.update().then(result=>{
      updates.push(result.aborted)
      if(mode==='success')effects.push('resolved')
    })
    if(mode==='success')handle.queueTask(()=>queueMicrotask(()=>effects.push('after')))
  }
  function Child(handle){
    watch(handle,'child')
    return ()=>{throw failure}
  }
  function View(handle){
    watch(handle,'view')
    if(mode==='setup'||mode==='late')throw failure
    if(mode==='task')handle.queueTask(()=>{throw failure})
    return ()=>{
      if(mode==='render')throw failure
      return mode==='nested'?h(Child,{}):h('b',{},'Ready')
    }
  }
  document.body.innerHTML='<!-- rmx:h:h11223344 --><b>Previous</b><!-- /rmx:h -->'+
    '<script type="application/json" id="rmx-data">{"h":{"h11223344":{"moduleUrl":"/ui","exportName":"View","props":{}}}}</script>'
  const app=run({async loadModule(){return View}})
  app.addEventListener('error',event=>{
    errors.push([event.error===failure,document.querySelector('b')?.textContent])
    app.dispose()
    document.body.textContent='Unable to continue. Reload the page.'
  })
  await app.ready()
  await new Promise(resolve=>requestAnimationFrame(resolve))
  app.dispose()
  emitter.dispatchEvent(new Event('tick'))
  return ['dispose '+mode,errors,document.body.textContent,effects,handles.map(h=>h.signal.aborted),ticks,aborts,updates]
}
