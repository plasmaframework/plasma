// Each run owns its roots and listeners. Deliberately restart on the same page.
export async function compare({run,render,component:{spaResponse,createElement:h}}){
  const results=[]
  for(const value of [undefined,h('aside',null,'Loading'),h('div',null,'Retry')]){
    for(const kind of ['default','throw','plain','redirect','cancel']){
      const calls=[],errors=[]
      const entered=Promise.withResolvers(),finish=Promise.withResolvers()
      let signal
      const app=run({async fetch(url,init){
        signal=init.signal
        calls.push(url.pathname)
        entered.resolve()
        await finish.promise
        if(kind==='plain')return new Response('no')
        if(kind==='throw')throw Error('broken')
        if(kind==='redirect'&&url.pathname==='/')return Response.redirect(new URL('/new',url))
        return spaResponse.create(h('b',null,kind))
      }},{fallback:value})
      app.addEventListener('error',e=>errors.push(e.error.message))
      const same=app.ready()===app.ready()
      await Promise.race([entered.promise,app.ready()])
      const before=document.body?.innerHTML
      if(kind==='cancel')app.dispose()
      finish.resolve()
      let error
      try{await app.ready()}catch(e){error=[e.name,e.message]}
      results.push([kind,before,same,document.body?.innerHTML,location.href,app.frames.top.src,calls,errors,error,signal.aborted])
      app.dispose()
      if(!document.documentElement)document.append(document.createElement('html'))
      if(!document.head)document.documentElement.append(document.createElement('head'))
      if(!document.body)document.documentElement.append(document.createElement('body'))
      document.body.replaceChildren()
    }
  }
  return results
}
