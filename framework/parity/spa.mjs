// The same browser code runs with an upstream bundle and with Plasma.
// Only local Fetch routers handle these requests.
export async function compare(api) {
  const {run,render,Renderer,component:{spaResponse,createElement:h}}=api
  const rows=[],requests=[],events=[]
  const record=(...values)=>rows.push(values)
  const context=url=>{
    const values=new Map()
    return {url,get:k=>values.get(k),set(k,v,{property}){
      this[property]=v
      values.set(k,v)
    }}
  }
  const install=render((node,ctx)=>h('main',{'data-path':ctx.url.pathname},node))
  async function page(url,node,init){
    const ctx=context(url)
    return install(ctx,()=>{
      if(ctx.render!==ctx.get(Renderer))throw Error('unregistered renderer')
      return ctx.render(node,init)
    })
  }
  const init={status:404,statusText:'Gone',headers:{'x-test':'present'}}
  for(const node of [null,false,0,'<b>text</b>',h('p',null,'safe')]){
    const ctx=context(new URL(location.href))
    const response=await render()(ctx,()=>ctx.render(node,init))
    record('metadata',response.status,response.statusText,response.headers.get('x-test'),
      response.body===null,spaResponse.finalize(response,'/start')===response,
      spaResponse.finalize(response)===response)
    try{spaResponse.finalize(response.clone());throw Error('accepted a clone')}catch(e){record('clone',e.name,e.message)}
  }
  const gate=Promise.withResolvers(),opening=Promise.withResolvers()
  const slow=Promise.withResolvers(),release=Promise.withResolvers()
  const router={async fetch(url,opts){
    const request=new Request(url,opts)
    const path=url.pathname+url.search
    const mime=request.headers.get('content-type')?.split(';')[0]??null
    const body=mime==='multipart/form-data'?[...(await request.formData())].map(([key,v])=>[key,typeof v==='string'?v:[v.name,v.type,v.size]]):await request.text()
    requests.push([path,request.method,mime,body,opts.signal.aborted])
    if(path==='/'){opening.resolve();await gate.promise}
    if(path==='/slow'){slow.resolve(opts.signal);await release.promise}
    if(path==='/foreign')return Response.redirect('https://foreign.invalid/',302)
    if(path==='/ordinary')return new Response('<b>plain</b>')
    if(path.startsWith('/chain/')){
      const n=Number(path.slice(7))
      if(n)return new Response(null,{status:302,headers:{location:String(n-1)}})
    }
    if(path.startsWith('/redirect/')){
      const code=Number(url.pathname.slice(10))
      return new Response(null,{status:code,headers:{location:'../saved?via='+code}})
    }
    if(path==='/missing')return new Response(null,{status:307})
    if(path==='/no-content')return spaResponse.create(null,{status:204})
    if(path==='/fail')throw new RangeError('route failed')
    return page(url,h('p',null,request.method+' '+path),init)
  }}
  const app=run(router,{fallback:h('aside',null,'Loading…')})
  const frame=app.frames.top
  app.addEventListener('error',e=>events.push(['error',e.error?.message]))
  frame.addEventListener('reloadStart',e=>{events.push(['start',e.src,e.method,e.encType]);e.finished.catch(()=>{})})
  frame.addEventListener('reloadComplete',()=>events.push(['done']))
  function snap(label,err=null){
    record(label,err,frame.src,document.body?.innerHTML,location.href,requests.splice(0),events.splice(0))
  }
  await opening.promise
  snap('initial')
  gate.resolve()
  await app.ready()
  snap('ready')
  const form=new FormData()
  form.append('name\nx','café\rtea\n🍵')
  form.append('name\nx','two & =')
  form.append('blob',new File(['xyz'],'cup.txt',{type:'text/plain'}))
  async function visit(src,opts={}){
    let error=null
    try{await frame.reload({src,...opts})}catch(e){error=[e.name,e.message]}
    snap(src,error)
  }
  for(const path of ['/ok','/no-content','/ordinary','/fail','/missing','/foreign','/chain/10','/chain/11','/after'])
    await visit(path)
  for(const encType of ['application/x-www-form-urlencoded','text/plain','multipart/form-data','other']){
    for(const method of ['get','post']){
      for(const code of [301,302,303,307,308]){
        await visit('/redirect/'+code,{method,body:form,encType})
      }
    }
  }
  const first=frame.reload({src:'/slow'})
  const previous=await slow.promise
  await visit('/current')
  release.resolve()
  const obsolete=await first
  snap('superseded',[previous.aborted,obsolete.aborted])
  app.dispose()
  return rows
}
