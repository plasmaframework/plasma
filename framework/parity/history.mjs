// Observe actual history entries rather than simulating navigation events.
export async function compare({run,component:{createElement:h,navigate,updateUrl,spaResponse}}){
  const records=[],requests=[],events=[],settled=[]
  const base=history.length
  const router={async fetch(url,opts){
    const req=new Request(url,opts)
    requests.push([url.href,req.method,await req.text()])
    if(url.pathname==='/leave')return Response.redirect(new URL('/result',url),303)
    if(url.pathname==='/bad')throw new Error('contact failed')
    return spaResponse.create(h('main',null,
      h('b',null,url.pathname),
      h('a',{id:'go',href:'/link','data-rmx-src':'/partial'},'Link'),
      h('a',{id:'again',href:'/next','data-rmx-history':'replace'},'Another'),
      h('form',{id:'edit',method:'post',action:'/post'},
        h('input',{name:'name',value:'Alice'}),
        h('button',{id:'ok',name:'save',value:'yes'},'Send'),
        h('button',{id:'leave',formaction:'/leave'},'Leave'))))
  }}
  const app=run(router)
  await app.ready()
  window.addEventListener('rmx:navigation',event=>{
    events.push([event.to,event.from.url,event.frameSrc,event.frameTarget,event.method,event.encType,event.navigationType,event.element?.id,event.submitter?.id,event.target.id??'window',event.bubbles,event.composed,event.cancelable,event.formData?[...event.formData]:null])
    const item=[]
    settled.push(item)
    event.finished.then(signal=>item.push('success',signal.aborted),error=>item.push(error.name,error.message))
  })
  app.addEventListener('error',e=>events.push(['error',e.error.message]))
  app.frames.top.addEventListener('reloadStart',e=>events.push(['reload',e.src,e.method]))
  async function snapshot(label){
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
    await navigation.transition?.finished?.catch(()=>{})
    const state=navigation.currentEntry.getState()
    records.push([label,location.href,app.frames.top.src,document.querySelector('b')?.textContent,
      history.length-base,state,events.splice(0),requests.splice(0),settled.splice(0)])
  }
  await snapshot('initial')
  async function click(id){
    const started=Promise.withResolvers()
    window.addEventListener('rmx:navigation',e=>started.resolve(e.finished),{once:true})
    document.getElementById(id).click()
    await started.promise
    await snapshot(id)
  }
  for(const id of ['go','again','ok','leave'])await click(id)
  for(const step of ['back','back','forward','forward']){
    await navigation[step]().finished
    await snapshot(step)
  }
  for(const [path,opts] of [['/code',{history:'push'}],['/changed',{history:'replace',resetScroll:false,resetFocus:'manual',src:'/other'}],['/plain',{}]]){
    await navigate(path,opts)
    await snapshot('navigate')
  }
  for(const [url,options] of [['?view=one',{}],['?view=two',{history:'push'}],['#ok',{}],['',{}],['/ignored',{signal:AbortSignal.abort('stop')}],['https://other.invalid/',{}]]){
    try{
      const signal=await updateUrl(url,options)
      events.push(['update',signal.aborted,signal.reason])
    }catch(e){events.push(['update',e.name])}
    await snapshot('local')
  }
  await navigation.back().finished
  await snapshot('back')
  try{await navigate('/bad')}catch(e){events.push(['rejected',e.message])}
  await snapshot('error')
  await navigate('/recovered')
  await snapshot('recovery')
  app.dispose()
  return records
}
