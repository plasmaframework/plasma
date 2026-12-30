export async function compare({createRoot,createMixin,Portal},{jsx:h}){
  const states={}
  for(const mode of ['finish','reclaim','replace','unkeyed','dispose','second']){
    const box=document.createElement('main')
    document.body.append(box)
    const root=createRoot(box)
    const events=[],signals=[],tasks=[]
    const behavior=createMixin(handle=>{
      const id=signals.push(handle.signal)
      const log=kind=>events.push(kind+id)
      for(const kind of ['insert','reclaimed','remove','beforeUpdate','commit'])handle.addEventListener(kind,e=>log(kind))
      handle.signal.addEventListener('abort',()=>log('abort'))
      handle.addEventListener('beforeRemove',event=>{
        log('before')
        for(const phase of ['a','b']){
          event.persistNode(signal=>{
            log(phase)
            const task=Promise.withResolvers()
            tasks.push({...task,signal})
            signal.addEventListener('abort',()=>log('cancel'+phase))
            return task.promise
          })
        }
      })
      return ()=>null
    })
    const render=node=>{root.render(node);root.flush()}
    const show=(label,tag='div')=>render(h(tag,{mix:[behavior()],children:label},mode==='unkeyed'?undefined:'row'))
    const settle=async()=>{await new Promise(r=>setTimeout(r,0));root.flush()}
    show('A')
    const node=box.firstChild
    function note(name){
      states[mode+' '+name]=[box.innerHTML,node.isConnected,box.firstChild===node,events.splice(0),signals.map(s=>s.aborted),tasks.map(t=>t.signal.aborted)]
    }
    note('mounted')
    render(null)
    note('sync')
    await settle()
    note('pending')
    if(mode==='reclaim'||mode==='second'||mode==='unkeyed')show('B')
    if(mode==='replace')show('C','p')
    if(mode==='dispose')root.dispose()
    if(mode==='second'){render(null);await settle()}
    note('changed')
    tasks[0].reject(Error('deliberate'))
    await settle()
    note('rejected')
    tasks[1].resolve()
    await settle()
    note('finished')
    for(const task of tasks.slice(2))task.resolve()
    await settle()
    note('late')
    root.dispose()
    await settle()
    for(const task of tasks)task.resolve()
    await settle()
    box.remove()
  }
  for(const mode of ['list','portal','component','nested','swap']){
    const box=document.createElement('main'),target=document.createElement('aside')
    document.body.append(box,target)
    target.innerHTML='<b>X</b>'
    const root=createRoot(box)
    const signals=[],events=[],tasks=[]
    let n=0
    const persist=createMixin(handle=>{
      const id=++n
      signals.push(handle.signal)
      for(const kind of ['reclaimed','insert','remove'])handle.addEventListener(kind,e=>events.push([kind,id,e.key]))
      handle.addEventListener('beforeRemove',e=>e.persistNode(signal=>{
        const task=Promise.withResolvers()
        tasks.push({...task,signal})
        return task.promise
      }))
      return ()=>null
    })
    const row=k=>h('span',{mix:persist(),children:k},k)
    function Wrap(handle){return ()=>row(handle.props.value)}
    function render(keys){
      let list=keys.map(k=>mode==='component'?h(Wrap,{value:k},k):row(k))
      if(mode==='portal')list=h(Portal,{container:target,children:list})
      if(mode==='nested')list=h('section',{children:list})
      root.render(list)
      root.flush()
    }
    const wait=async()=>{await new Promise(r=>setTimeout(r,0));root.flush()}
    const note=k=>states[mode+' '+k]=[box.innerHTML,target.innerHTML,events.splice(0),signals.map(s=>s.aborted),tasks.map(t=>t.signal.aborted)]
    render(['a','b','c']);note('mounted')
    render(mode==='swap'?['d','c','b']:['a','c'])
    await wait();note('leaving')
    render(mode==='swap'?['b','a','d']:['c','a'])
    await wait();note('reorder')
    render(['a','b','c']);await wait();note('reclaim')
    for(const task of tasks)task.resolve()
    await wait();note('settled')
    root.dispose()
    await wait();note('disposed')
    for(const task of tasks)task.resolve()
    await wait();note('removed')
    box.remove()
    target.remove()
  }
  for(const mode of ['pending','cancel','alternate','siblings','portalMove','portalHide','parent']){
    const box=document.createElement('main'),a=document.createElement('aside'),b=document.createElement('aside')
    document.body.append(box,a,b)
    const root=createRoot(box)
    const events=[],tasks=[],updates=[],signals=[]
    const track=createMixin(handle=>{
      const id=signals.push(handle.signal)
      updates.push(handle.update)
      for(const kind of ['insert','reclaimed','remove','beforeUpdate','commit'])handle.addEventListener(kind,e=>events.push([kind,id,e.key]))
      handle.addEventListener('beforeRemove',e=>{
        events.push(['exit',id])
        e.persistNode(signal=>{
          const task=Promise.withResolvers()
          tasks.push({...task,signal})
          return task.promise
        })
      })
      return ()=>null
    })
    const alt=createMixin(handle=>{
      for(const kind of ['insert','reclaimed','remove','beforeUpdate','commit'])handle.addEventListener(kind,e=>events.push(['alt '+kind]))
      return ()=>null
    })
    const row=(label,mix=track)=>h('b',{mix:mix(),children:label},'shared')
    function view(value){
      const first=value===0,second=value===1
      const left=first?row('A'):second?null:row('B',mode==='alternate'?alt:track)
      if(mode==='siblings')return [h('div',{children:left},'one'),h('div',{children:second?row('C'):null},'two')]
      if(mode==='parent')return second?null:h('section',{children:left})
      if(mode==='portalMove')return h(Portal,{container:second?b:a,children:second?row('C'):left})
      if(mode==='portalHide')return second?null:h(Portal,{container:a,children:left})
      return left
    }
    const draw=v=>{root.render(view(v));root.flush()}
    const settle=async()=>{await new Promise(r=>setTimeout(r,0));root.flush()}
    const note=k=>states[mode+' '+k]=[box.innerHTML,a.innerHTML,b.innerHTML,events.splice(0),signals.map(s=>s.aborted),tasks.map(t=>t.signal.aborted)]
    draw(0)
    draw(1)
    if(mode==='cancel')draw(2)
    await settle()
    note('leaving')
    if(mode==='pending'){
      let done=false
      updates[0]().then(()=>done=true)
      await settle()
      events.push(['update',done])
    }
    if(mode!=='cancel')draw(2)
    await settle()
    note('restored')
    for(const task of tasks)task.resolve()
    await settle();note('settled')
    root.dispose()
    await settle()
    for(const task of tasks)task.resolve()
    await settle()
    box.remove();a.remove();b.remove()
  }
  for(const mode of ['range','nestedRange','portalRange','splitRange']){
    const box=document.createElement('main'),target=document.createElement('aside')
    document.body.append(box,target)
    const root=createRoot(box)
    const events=[],tasks=[],signals=[]
    const persist=createMixin(handle=>{
      const id=signals.push(handle.signal)
      for(const kind of ['insert','reclaimed','remove'])handle.addEventListener(kind,e=>events.push([kind,id,e.key]))
      handle.addEventListener('beforeRemove',event=>{
        events.push(['exit',id])
        event.persistNode(signal=>{
          const task=Promise.withResolvers()
          tasks.push({...task,signal})
          return task.promise
        })
      })
      return ()=>null
    })
    const row=(key,label)=>h('i',{mix:persist(),children:label},key)
    function Pair(handle){
      return ()=>[row('left',handle.props.value+'L'),row('right',handle.props.value+'R')]
    }
    function Nest(handle){
      return ()=>h(Pair,{value:handle.props.value},'pair')
    }
    function view(value){
      if(value==null)return null
      const pair=h(mode==='nestedRange'?Nest:Pair,{value},'range')
      return mode==='portalRange'?h(Portal,{container:target,children:pair}):pair
    }
    const draw=value=>{root.render(view(value));root.flush()}
    const settle=async()=>{await new Promise(resolve=>setTimeout(resolve,0));root.flush()}
    const note=key=>states[mode+' '+key]=[box.innerHTML,target.innerHTML,events.splice(0),signals.map(s=>s.aborted),tasks.map(t=>t.signal.aborted)]
    draw('A');note('mounted')
    draw(null);await settle();note('leaving')
    if(mode==='splitRange'){
      tasks[0].resolve()
      await settle();note('split')
    }
    draw('B');await settle();note('reclaimed')
    for(const task of tasks)task.resolve()
    await settle();note('settled')
    root.dispose();await settle()
    for(const task of tasks)task.resolve()
    await settle();note('disposed')
    box.remove();target.remove()
  }
  return states
}
