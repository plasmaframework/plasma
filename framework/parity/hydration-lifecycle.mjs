// One set of JSX definitions is used by Node and both browser runtimes.
export function entries({clientEntry,on},h,events){
  const Outer=clientEntry('/entries.js#Outer',function Outer(handle){
    let label='initial'
    handle.context.set(label)
    return ()=>h('section',{children:[
      h('button',{id:'change',mix:on('click',()=>{
        handle.context.set(label='updated')
        handle.update()
      }),children:label}),
      handle.props.children
    ]})
  })
  const Child=clientEntry('/entries.js#Child',function Child(handle){
    let count=0
    if(events){
      events.push(['setup',handle.frame.src,document.querySelector('[data-child]')?.id===handle.id,handle.context.get(Outer)??null])
      handle.signal.addEventListener('abort',()=>events.push('abort'))
    }
    return ()=>h('button',{id:handle.id,'data-child':'',mix:on('click',()=>{count++;handle.update()}),
      children:'Child '+count})
  })
  const Upload=clientEntry('/entries.js#Upload',function Upload(handle){
    events?.push('setup')
    let label='No files'
    function picked(event){
      const names=Array.from(event.target.files,file=>file.name)
      events.push([event.type,event.target.name,names])
      if(event.type==='change'){
        label=names.join(', ')
        handle.update()
      }
    }
    return ()=>h('form',{
      mix:[on('input',picked),on('change',picked)],
      children:[
        ...['empty','chosen','cleared'].map(name=>h('input',{type:'file',name,multiple:true})),
        h('span',{children:label})
      ]
    })
  })
  return {Outer,Child,Upload}
}

const turn=()=>new Promise(resolve=>setTimeout(resolve))
async function bounded(work){
  let timer
  try{
    return await Promise.race([work,new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('Frame operation did not settle')),2000)
    })])
  }finally{clearTimeout(timer)}
}
// Keep the real server inputs available while Playwright chooses files
// and the client entry is still downloading.
export async function pendingUpload(api,h,markup){
  document.body.innerHTML=markup
  const inputs=[...document.querySelectorAll('input')]
  const events=[]
  const {Upload}=entries(api,h,events)
  const loading=Promise.withResolvers(),release=Promise.withResolvers()
  const app=api.run({
    async loadModule(url,name){
      if(url!=='/entries.js'||name!=='Upload')throw Error('Unexpected entry')
      loading.resolve()
      await release.promise
      return Upload
    }
  })
  const ready=app.ready()
  await bounded(loading.promise)
  return async cancel=>{
    try{
      if(cancel){
        app.dispose()
        await bounded(ready)
      }
      release.resolve()
      await bounded(ready)
      await turn()
      if(!cancel)app.flush()
      return {
        events, label:document.querySelector('span')?.textContent,
        fields:inputs.map(input=>[input.isConnected,...Array.from(input.files,file=>file.name)])
      }
    }finally{release.resolve();app.dispose()}
  }
}

// Replace the enclosing frame or dispose its root before reading the
// child's signal. Its own child has already read a signal during setup.
export async function frameSignals(api,h,entries,policy){
  const rows=[]
  for(const range of [false,true])for(const mode of ['jsx','reference','plasma'])for(const replace of [false,true]){
    const target=document.body.appendChild(document.createElement('section'))
    const mounted=Promise.withResolvers()
    let parent,child,early,reads=0
    function Ready(handle){
      early=handle.signal
      handle.queueTask(()=>mounted.resolve())
      return ()=>h('button',{id:handle.props.id,'data-child':'',children:'Child 0'})
    }
    const Child=api.clientEntry('/entries.js#Child',function Child(handle){
      child=handle
      return ()=>h(Ready,{id:handle.id})
    })
    function Parent(handle){
      parent=handle
      return ()=>h(api.Frame,{src:'/outer',name:'outer'})
    }
    const options={frameInit:{
      loadModule(){return Child},
      resolveFrame(src){
        if(src==='/outer')return h(api.Frame,{src:'/leaf',name:'leaf'})
        return mode==='jsx'?h(Child,{}):entries[mode]
      }
    }}
    let version=policy==='legacy'?'remix-3.5.0':undefined
    if(policy!=='pinned')Object.defineProperty(options,'compatibility',{
      enumerable:true,get(){reads++;return version}
    })
    if(range)target.innerHTML='<!-- rmx:h:h12345678 --><!-- /rmx:h -->'
    const root=range?api.createRangeRoot([target.firstChild,target.lastChild],options):api.createRoot(target,options)
    version=version?undefined:'remix-3.5.0'
    root.addEventListener('error',event=>mounted.reject(event.error))
    try{
      root.render(h(Parent,{}))
      root.flush()
      await bounded(mounted.promise)
      const before=[target.textContent,!!parent.frames.get('leaf'),early.aborted]
      if(replace)await bounded(parent.frames.get('outer').replace('<em>Released</em>'))
      else root.dispose()
      const signal=child.signal
      const after=[target.textContent,!!parent.frames.get('leaf'),early.aborted,
        signal.aborted,signal===child.signal,(await bounded(child.update())).aborted]
      if(replace)root.dispose()
      if(policy!=='pinned'&&reads!==1)throw Error('Compatibility policy was read '+reads+' times')
      rows.push([range,mode,replace,before,after,parent.signal.aborted])
    }finally{root.dispose();target.remove()}
  }
  return rows
}

export async function compare(api,h,pages){
  const output={}
  output.readiness=await readiness(api,h,pages)
  output.handles=await handles(api,pages)
  output.failures=await preloadFailures(api,pages)
  output.preloadOrder=await preloadOrder(api,h,pages)
  for(const [page,delay,reject] of [['entry'],['frame'],['nested'],['nested','Child'],['nested','Outer'],
      ['embedded'],['nested',null,'Child'],['nested',null,'Outer']]){
    const events=[]
    const lib=entries(api,h,events)
    document.body.innerHTML=pages[page]
    const original=document.querySelector('[data-child]')
    const failure=Error('Entry unavailable')
    const log=console.error
    const diagnostics=[]
    if(reject)console.error=(message,error)=>{
      if(error!==failure)return log(message,error)
      diagnostics.push(message.startsWith('[createFrame] Failed to load module for h'))
    }
    const app=api.run({
      async loadModule(url,name){
        if(url!=='/entries.js'||!Object.hasOwn(lib,name))throw Error('Unexpected module')
        if(name===delay)await turn()
        if(name===reject)throw failure
        return lib[name]
      },
      resolveFrame(src){events.push(['fetch',src]);return '<b>Unexpected load</b>'}
    })
    try{
      const query=()=>document.querySelector('[data-child]')
      const snapshot=()=>events.push([query()===original,query()?.id===original.id,query()?.textContent])
      await bounded(app.ready())
      await turn()
      snapshot()
      query()?.click()
      app.flush()
      snapshot()
      document.querySelector('#change')?.click()
      app.flush()
      await turn()
      snapshot()
    }finally{app.dispose();console.error=log}
    if(reject){
      if(diagnostics.length!==1||!diagnostics[0])throw Error('Missing or duplicate import diagnostic')
      output['reject'+reject]=events
    }else output[page+(delay??'')]=events
  }

  // Hold the import until after the obsolete operation has finished. If it
  // still owns the frame, the test fails on the deadline instead of hanging.
  for(const mode of ['dispose','supersede','independent','replace','duplicates','preserve','multiple','trailing','string','document']){
    const events=output[mode]=[]
    const lib=entries(api,h,events)
    document.body.innerHTML=mode==='dispose'?pages.entry:mode==='independent'?pages.siblings:pages.container
    const loading=Promise.withResolvers(),release=Promise.withResolvers()
    const marker='<!-- rmx:flush fragment -->'
    const batches='<strong>First</strong>'+marker+'<strong>Last 🍵</strong>'+(mode==='trailing'?'':marker)
    const app=api.run({
      async loadModule(url,name){
        loading.resolve()
        await release.promise
        return lib[name]
      },
      resolveFrame(src){
        if(src==='/load')return pages.entry
        if(src==='/other')return '<b>Replacement</b>'
        if(mode==='string')return batches
        const bytes=new TextEncoder().encode(batches)
        return new Response(new ReadableStream({start(c){
          for(const byte of bytes)c.enqueue(Uint8Array.of(byte))
          c.close()
        }}))
      }
    })
    try{
      const start=app.ready()
      if(mode==='dispose'){
        await bounded(loading.promise)
        app.dispose()
        await bounded(start)
        events.push('ready')
      }else{
        await bounded(start)
        const frame=app.frames.get('item')
        if(mode==='independent'){
          const loadingFrame=frame.reload({src:'/load'})
          await bounded(loading.promise)
          const side=await bounded(app.frames.get('aside').reload({src:'/other'}))
          events.push(side.aborted,document.body.innerText)
          release.resolve()
          events.push((await bounded(loadingFrame)).aborted)
        }else if(mode==='supersede'){
          const old=frame.reload({src:'/load'})
          await bounded(loading.promise)
          const latest=frame.reload({src:'/other'})
          const signals=await bounded(Promise.all([old,latest]))
          events.push(signals.map(s=>s.aborted),document.body.innerText)
        }else if(mode==='replace'){
          const started=Promise.withResolvers()
          const done=frame.replace(new ReadableStream({
            pull(){started.resolve()},cancel(){events.push('cancel')}
          }))
          await bounded(started.promise)
          app.dispose()
          await bounded(done)
          events.push('settled')
        }else if(mode==='duplicates'){
          for(const html of [pages.duplicates,pages.single]){
            await bounded(frame.replace(html))
            events.push(app.frames.get('dup')?.src)
          }
        }else if(mode==='preserve'){
          const original=document.querySelector('b')
          for(const html of ['<b data-rmx-preserve-dom title="server">Other</b>','<b>Updated</b>']){
            await bounded(frame.replace(html))
            events.push([original===document.querySelector('b'),original.outerHTML])
          }
        }else if(mode==='document'){
          document.head.innerHTML='<title>Original</title><meta name="theme-color" content="old">'
          const doc='<!doctype html><html lang="fr"><head><title>Bonjour</title><meta name="theme-color" content="new"></head><body class="changed">Salut</body></html>'
          await bounded(app.frames.top.replace(doc))
          events.push(document.documentElement.lang,document.body.className,
            document.querySelector('meta[name="theme-color"]')?.content,document.title,document.body.innerText)
        }else{
          await bounded(frame.reload())
          events.push(document.body.innerText)
        }
      }
    }finally{
      release.resolve()
      await turn()
      app.dispose()
    }
  }
  return output
}

async function readiness(api,h,pages){
  // Wait for the loader, not an arbitrary sleep. The same pending import
  // belongs to initial hydration in the first run and a reload in the second.
  const rows=[]
  for(const initial of [true,false]){
    document.body.innerHTML=initial?pages.frame:pages.container
    const entered=Promise.withResolvers(),release=Promise.withResolvers()
    const lib=entries(api,h)
    const app=api.run({
      async loadModule(url,name){entered.resolve();await release.promise;return lib[name]},
      resolveFrame(){return pages.entry}
    })
    const start=app.ready()
    let done=false,loaded=false
    start.then(()=>done=true)
    try{
      if(!initial)await bounded(start)
      const load=initial?start:app.frames.get('item').reload({src:'/load'})
      load.then(()=>loaded=true)
      await bounded(entered.promise)
      const during=app.ready()
      let settled=false
      during.then(()=>settled=true)
      await turn()
      const row=[start===during,done,settled,loaded]
      release.resolve()
      await bounded(Promise.all([start,during,load]))
      row.push(start===app.ready(),done,settled,loaded)
      rows.push(row)
    }finally{release.resolve();app.dispose()}
    rows.at(-1).push(app.ready()===start)
  }
  return rows
}

async function handles(api,pages){
  document.body.innerHTML=pages.duplicates
  const app=api.run({loadModule(){throw Error('unexpected import')}})
  const events=[]
  try{
    await bounded(app.ready())
    // The replacement owns the whole document, including the flush boundary.
    const html=body=>'<!doctype html><html><head></head><body>'+
      body.replace('<!-- rmx:flush fragment -->','')+'</body></html>'
    const {top,get}=app.frames
    const latest=get('dup')
    const describe=frame=>[frame.src,frame instanceof api.TypedEventTarget,Object.keys(frame)]
    events.push(describe(top),describe(latest),get('top')===undefined,get('constructor')===undefined)
    await bounded(top.replace(html(pages.single)))
    const first=get('dup')
    events.push(describe(first),first!==latest)
    await bounded(latest.replace('<b>stale</b>'))
    const signal=await bounded(latest.reload({src:'/discarded'}))
    events.push(signal.aborted,latest.src,document.body.innerText,get('dup')===first)
    await bounded(top.replace(html(pages.duplicates)))
    events.push(get('dup')!==latest,get('dup')!==first,get('dup')?.src)
    app.dispose()
    events.push(get('dup')===undefined,(await top.reload()).aborted)
    return events
  }finally{app.dispose()}
}

async function preloadFailures(api,pages){
  const rows=[]
  for(const mode of ['initial','reload','child','nested']){
    const initial=mode!=='reload'
    const fault=Error('preload rejected')
    const events=[]
    let fail=initial
    document.body.innerHTML=mode==='nested'?pages.frame:mode==='child'?pages.direct:pages.container
    const app=api.run({
      loadModule(){events.push(['loaded']);return ()=>()=>null},
      async processClientEntryPreloads(links){
        events.push(['preload',links])
        if(fail)throw fault
        return []
      },
      resolveFrame(){return '<b>new</b>'}
    })
    app.addEventListener('error',e=>events.push(['error',e.error===fault,e.message]))
    const ready=app.ready()
    const result=work=>bounded(work).then(()=>'ok',e=>e===fault?'fault':e.message)
    try{
      const first=await result(ready)
      if(!initial){
        fail=true
        events.push(['reload',await result(app.frames.get('item').reload())])
      }
      const second=await result(app.ready())
      fail=false
      const nested=mode==='nested'
      if(nested)events.push(['inner',!!app.frames.get('inner')])
      const name=nested?'outer':mode==='child'?'inner':'item'
      const recovered=await result(app.frames.get(name).reload())
      rows.push([first,second,recovered,ready===app.ready(),events,document.body.innerText])
    }finally{app.dispose()}
  }
  return rows
}

async function preloadOrder(api,h,pages){
  const rows=[]
  for(const dispose of [false,true]){
    document.body.innerHTML=pages.frame
    const events=[]
    const gates=[Promise.withResolvers(),Promise.withResolvers()]
    const starts=[Promise.withResolvers(),Promise.withResolvers()]
    const lib=entries(api,h)
    let index=0
    const app=api.run({
      loadModule(url,name){events.push(name);return lib[name]},
      async processClientEntryPreloads(){
        const current=index++
        events.push(current)
        starts[current].resolve()
        await gates[current].promise
        return []
      }
    })
    const ready=app.ready()
    const names=()=>events.push([!!app.frames.get('outer'),!!app.frames.get('inner')])
    try{
      await bounded(starts[0].promise)
      names()
      app.flush()
      document.body.append(document.createComment('unrelated mutation'))
      await turn()
      names()
      if(dispose)app.dispose()
      gates[0].resolve()
      if(!dispose){
        await bounded(starts[1].promise)
        names()
        app.flush()
      }
      gates[1].resolve()
      await bounded(ready)
      names()
      rows.push(events)
    }finally{
      for(const gate of gates)gate.resolve()
      app.dispose()
    }
  }
  return rows
}
