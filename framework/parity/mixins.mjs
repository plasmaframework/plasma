export async function compare(api,{jsx:h}){
  const {createMixin,attrs,createRoot,on,ref,toMixin,link}=api
  const box=document.createElement('main')
  document.body.append(box)
  const root=createRoot(box)
  const result={},events=[],signals=[],refs=[],seen=[]
  root.addEventListener('error',ev=>events.push(['error',ev.message]))
  const note=name=>{
    result[name]=[box.innerHTML,events.splice(0),signals.map(s=>s.aborted),refs.map(s=>s.aborted)]
  }
  let update,queued
  let count=0,ownerRenders=0
  const track=createMixin((handle,type)=>{
    const index=signals.push(handle.signal)
    seen.push(handle.id)
    events.push(['setup',index,type,handle.context.get(Owner)])
    handle.signal.addEventListener('abort',()=>events.push(['abort',index]))
    for(const kind of ['insert','beforeUpdate','commit','beforeRemove','remove']){
      handle.addEventListener(kind,e=>events.push([kind,index,e.node?.isConnected,e.node?.getAttribute('data-value')]))
    }
    handle.queueTask((node,signal)=>{events.push(['task',index,node.isConnected,signal.aborted]);queued=signal})
    update=handle.update
    return (value,props)=>{
      events.push(['render',index,value,props.title,props.children===undefined,props.mix===undefined])
      return h(handle.element,{'data-value':value+count,mix:[
        attrs({'aria-label':'test'}),
        on('click',(event,signal)=>{
          refs.push(signal)
          count++
          event.currentTarget.dispatchEvent(new CustomEvent('card:select',{bubbles:true,detail:value}))
        })
      ]})
    }
  })
  const stamp=createMixin(handle=>{
    const index=signals.push(handle.signal)
    handle.addEventListener('insert',e=>events.push(['stamp',index,e.node.tagName]))
    return (props)=>[attrs({'data-stamp':props['data-value']}),on('card:select',e=>events.push(['select',e.detail]))]
  })
  function Owner(handle){
    handle.context.set('library')
    return ()=>{
      ownerRenders++
      const {value,active}=handle.props
      const behavior={[toMixin](){return [track(value),[null,stamp()]]}}
      return h('button',{title:'original',mix:[attrs({title:'default'}),active&&behavior],children:'Select'})
    }
  }
  function show(v){root.render(v);root.flush()}
  show(h(Owner,{value:'A',active:true}))
  note('mount')
  box.firstChild.click()
  box.firstChild.click()
  note('twice')
  const one=update(),two=update()
  root.flush()
  events.push(['update',one===two,(await one)===queued,ownerRenders])
  note('local')
  show(h(Owner,{value:'B',active:true}))
  note('change')
  box.firstChild.click()
  note('changed event')
  show(h(Owner,{value:'C',active:false}))
  note('disabled')
  box.firstChild.click()
  note('no handlers')
  show(h(Owner,{value:'D',active:true}))
  note('again')
  show(null)
  note('remove')
  const send=createMixin(handle=>{
    let el,armed=false
    handle.addEventListener('insert',e=>el=e.node)
    handle.addEventListener('remove',()=>{armed=false})
    return ()=>h(handle.element,{mix:[
      on('pointerdown',()=>armed=true),on('pointercancel',()=>armed=false),
      on('pointerup',()=>{if(armed)el.dispatchEvent(new Event('choose',{bubbles:true}));armed=false})
    ]})
  })
  show(h('div',{mix:on('choose',e=>events.push(e.target.tagName)),children:h('button',{mix:send(),children:'Press'})}))
  for(const type of ['pointerdown','pointercancel','pointerup','pointerdown','pointerup']){
    box.querySelector('button').dispatchEvent(new PointerEvent(type))
    note('semantic '+Object.keys(result).length)
  }
  for(const host of ['a','area','div','button','article']){
    for(const disabled of [false,true]){
      show(h(host,{disabled,mix:link('/records',{history:'replace',target:'edit',src:'/partial',resetScroll:false,resetFocus:true})}))
      if(disabled){
        for(const event of [new MouseEvent('click',{cancelable:true}),new KeyboardEvent('keydown',{key:'Enter',cancelable:true})])
          {
            // Observe cancellation after the mixin, before native activation.
            box.firstChild.addEventListener(event.type,e=>{
              events.push([event.type,!e.defaultPrevented])
              e.preventDefault()
            },{once:true})
            box.firstChild.dispatchEvent(event)
          }
      }
      note(host+' '+disabled)
    }
  }
  root.dispose()
  note('final')
  return result
}
