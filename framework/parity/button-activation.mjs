// Runs unchanged inside both packed browser consumers. A user listener or
// ref can move independently of the button while a key is still down.
export function activation(component, button, toggle){
  const {createElement:h,createRoot,on,ref}=component
  const container=document.createElement('main')
  document.body.append(container)
  const records={}
  for(const control of ['button','toggle'])for(const tag of ['span','button']){
    for(const disabled of [false,true]){
      const groups=['','down','up','click','capture','cancelDown','cancelUp','ref',
        'down click up','ref cancelUp']
      if(control==='button')groups.push('toggle','toggle down')
      for(const group of groups){
        const siblings=group?group.split(' '):[]
        const before=[control,...siblings]
        const cases=[before,[control],[control,'down','up'],[control,'cancelDown','cancelUp'],
          [...siblings,control],siblings]
        if(control==='button')cases.push([control,'toggle','down'])
        for(const next of new Set(cases.map(keys=>keys.join(' ')))){
          const root=createRoot(container),events=[]
          const descriptor=name=>{
            if(name==='button')return button.button({disabled,focusableWhenDisabled:true})
            if(name==='toggle')return toggle.toggle({disabled,onCheckedChange:value=>events.push(['toggle',value])})
            if(name==='ref')return ref((node,signal)=>{
              for(const kind of ['keydown','keyup','click']){
                node.addEventListener(kind,e=>events.push(['ref',kind,e.defaultPrevented]),{signal})
              }
            })
            const type={down:'keydown',up:'keyup',click:'click',capture:'click',cancelDown:'keydown',cancelUp:'keyup'}[name]
            return on(type,event=>{
              events.push([name,event.defaultPrevented])
              if(name.startsWith('cancel'))event.preventDefault()
            },name==='capture')
          }
          const render=keys=>{
            root.render(h(tag,{mix:keys.map(descriptor)},'Action'))
            root.flush()
          }
          render(before)
          const node=container.firstElementChild
          node.addEventListener('click',e=>events.push(['external',e.defaultPrevented]))
          const send=(key,type)=>{
            events.push(node.dispatchEvent(new KeyboardEvent(type,{key,bubbles:true,cancelable:true})))
            root.flush()
          }
          send(' ','keydown')
          render(next?next.split(' '):[])
          send(' ','keyup')
          send('Enter','keydown')
          send(' ','keydown')
          send(' ','keyup')
          node.click()
          root.flush()
          records[[control,tag,disabled,group,next].join('/')]=events
          root.dispose()
        }
      }
    }
  }

  const trace=[]
  let root,node,tag,action
  for(const type of ['keydown','keyup','pointerdown','mousedown','click','rmx:toggle-change']){
    document.addEventListener(type,event=>{
      if(event.target!==node)return
      trace.push([type,event.isTrusted,event.defaultPrevented,event.key??event.checked??event.detail])
      if(type==='click'&&tag==='a')event.preventDefault()
    })
  }
  function draw(mode){
    if(mode==='dispose'){root.dispose();return}
    if(mode==='blur'){node.blur();return}
    const disabled=mode==='disabled'
    const control=action==='button'?button.button({disabled,focusableWhenDisabled:true})
      :toggle.toggle({disabled,onCheckedChange:value=>trace.push(['toggle',value])})
    const mix=[control]
    if(mode==='cancel')for(const type of ['keydown','keyup']){
      mix.push(on(type,event=>{trace.push(['cancel',type,event.defaultPrevented]);event.preventDefault()}))
    }
    root.render(h(tag,{id:'action',mix,href:tag==='a'?'#action':undefined},
      tag==='input'?undefined:'Action'))
    root.flush()
  }
  globalThis.prepare=([name,host])=>{
    action=name
    tag=host
    root=createRoot(container)
    draw()
    node=container.firstElementChild
    node.focus()
    const box=node.getBoundingClientRect()
    return [box.x+box.width/2,box.y+box.height/2]
  }
  globalThis.change=async mode=>{
    trace.push(['change',mode])
    draw(mode==='reenable'?'disabled':mode)
    if(mode==='disabled'||mode==='reenable'){
      // Removing tabindex can move focus after layout. Give each engine a
      // complete paint cycle before sending keyup to its current target.
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
      trace.push(['focused',document.activeElement===node])
      if(mode==='reenable')draw()
    }
  }
  globalThis.finish=()=>{
    trace.push(['after',node.isConnected,node.getAttribute('aria-checked'),node.checked??null])
    if(node.isConnected)root.dispose()
    // A detached node must no longer synthesise keyboard clicks.
    trace.push(['detached',node.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',cancelable:true}))])
    return trace.splice(0)
  }
  return records
}
