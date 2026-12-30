// The same consumer markup is bundled separately against both installations.
export function toasts(component,jsx,ui) {
  const {createElement:h}=component
  const manager=ui.createToastManager()
  const options={manager,limit:2,label:'Updates',countdown:true}
  const trace=[]
  let rendered
  function row(entry,attrs={}){
    return h(ui.ItemContext,{key:entry.id,value:entry.id},
      h('article',{'data-id':entry.id,mix:ui.item({countdown:options.countdown}),...attrs},
        h('h3',{mix:ui.title()},entry.title),
        h('p',{mix:ui.description()},entry.description),
        h('button',{mix:ui.close()},'Dismiss')))
  }
  function view(props={},children){
    return jsx(ui.Context,{manager:options.manager,limit:options.limit,children:children??(items=>{
      rendered??=items.map(x=>x.id)
      return h('section',{mix:ui.root({label:options.label}),...props},items.map(entry=>row(entry)))
    })})
  }
  function ssr(){
    manager.add({title:'Server secret'})
    return [
      view(),view({role:'feed',tabIndex:4,'aria-label':'Custom'}),
      view({},()=>h('section',{mix:ui.root({label:'All'})},
        row({id:'static',title:'A',description:'Details'}),row({id:'other'},{role:'alert',tabIndex:2}))),
      view({},()=>h(ui.ItemContext,{value:'demo'},h('button',{type:'reset',mix:ui.close()},'Reset'),
        h('h2',{id:'specific',mix:ui.title()},'Title'))),
      h('section',{mix:ui.root({label:'Now'})}),
      h(ui.ItemContext,{value:'outside'}),
      ...['item','description','title','close'].map(name=>view({},()=>h('button',{mix:ui[name]()}))),
      ...[{},null,{label:'  '},{label:1}].map(options=>view({},()=>h('section',{mix:ui.root(options)}))),
      ...[-1,0,NaN,Infinity,1.25,'3'].map(limit=>jsx(ui.Context,{manager,limit,children:()=>''}))
    ]
  }
  function mount(shadow=false){
    const parent=document.body.appendChild(document.createElement('div'))
    const tree=shadow?parent.attachShadow({mode:'open'}):parent
    const before=document.createElement('button'),box=document.createElement('main')
    tree.append(before,box)
    const app=component.createRoot(box)
    const render=patch=>{Object.assign(options,patch);app.render(view())}
    const region=()=>box.querySelector('section')
    const items=()=>Array.from(box.querySelectorAll('article'))
    const active=()=>{
      let node=document.activeElement
      while(node?.shadowRoot?.activeElement)node=node.shadowRoot.activeElement
      return node
    }
    const key=(name,opts={})=>{
      const event=new KeyboardEvent('keydown',{key:name,bubbles:true,cancelable:true,composed:true,...opts})
      active().dispatchEvent(event)
      trace.push(['key',name,event.defaultPrevented])
    }
    const pointer=(target,type,pointerType='mouse')=>target.dispatchEvent(new PointerEvent(type,
      {pointerType,isPrimary:true,button:0,bubbles:type==='pointerdown',composed:true}))
    const seen=[]
    const identity=node=>{
      if(!seen.includes(node))seen.push(node)
      return seen.indexOf(node)
    }
    const attrs=(n,...names)=>names.map(name=>n.getAttribute(name))
    let changes=0
    manager.addEventListener('change',()=>changes++)
    async function snapshot(name){
      await Promise.resolve()
      app.flush()
      const r=region(),current=active()
      const messages=box.querySelector('[aria-live]')
      trace.push([name,changes,manager.items.map(x=>[x.id,x.revision,x.timeout]),rendered,
        r&&[...attrs(r,'role','aria-label','tabindex','data-expanded'),current===r?'region':
          current===before?'outside':current.tagName,items().findIndex(n=>n===current||n.contains(current))],
        items().map(n=>[identity(n),n.dataset.id,n.inert,...attrs(n,'data-toast','aria-hidden','data-limited',
          'role','aria-modal','tabindex'),n.querySelector('button').type,
          ...['aria-labelledby','aria-describedby'].map(name=>{
            const id=n.getAttribute(name)
            const part=id&&tree.querySelector('#'+CSS.escape(id))
            return part?[n.contains(part),part.textContent,part.querySelector('img')?.alt]:null
          }),n.getAnimations().map(a=>[a.effect.getTiming().duration,a.playState])]),
        Array.from(box.querySelectorAll('[data-rmx-focus-guard]'),
          n=>[n.tabIndex,...attrs(n,'role','aria-hidden'),getComputedStyle(n).position]),
        messages&&[...attrs(messages,'aria-live','aria-atomic','aria-relevant'),getComputedStyle(messages).position,
          ...Array.from(messages.children,n=>[identity(n),n.textContent,n.getAttribute('aria-atomic'),n.childElementCount])]
      ])
    }
    function dispose(){
      app.dispose()
      parent.remove()
    }
    return {snapshot,render,app,items,region,before,active,key,pointer,dispose}
  }
  async function interact(shadow=false){
    const {snapshot,render,items,region,before,active,key,pointer,dispose}=mount(shadow)
    manager.add({id:'early',title:'Waiting'})
    render()
    before.focus()
    await snapshot('presented')
    key('F6',{shiftKey:true})
    await snapshot('modified')
    manager.add({id:'second',title:['Count ',h('b',{},2)],description:'Notes'})
    manager.add({id:'third',title:h('img',{alt:'Done'}),announcement:'Read only'})
    await snapshot('overflow')
    const first=items()[0]
    const heading=first.querySelector('h3')
    heading.id='changed'
    await snapshot('id')
    heading.firstChild.removeAttribute('alt')
    await snapshot('empty')
    heading.firstChild.setAttribute('aria-label','Marked')
    await snapshot('relabel')
    manager.add({id:'second',title:'Updated',announcement:''})
    await snapshot('replace')
    render({limit:1,label:'Latest'})
    await snapshot('narrower')
    render({limit:3})
    pointer(region(),'pointerenter')
    await snapshot('hover')
    pointer(region(),'pointerleave')
    pointer(region(),'pointerdown','touch')
    await snapshot('touch')
    pointer(before,'pointerdown','touch')
    await snapshot('outside')
    before.focus()
    key('F6')
    await snapshot('enter')
    key('Tab',{shiftKey:true})
    await snapshot('back')
    key('F6')
    await snapshot('reenter')
    region().querySelector('[data-rmx-focus-guard]').focus()
    await snapshot('guard')
    const shadowButton=document.createElement('button')
    items()[0].querySelector('h3').attachShadow({mode:'open'}).append(shadowButton)
    shadowButton.focus()
    await snapshot('action')
    key('Escape')
    await snapshot('next')
    key('F6')
    await snapshot('restore')
    const trigger=items()[0].querySelector('button')
    trigger.addEventListener('click',event=>event.preventDefault(),{capture:true,once:true})
    trigger.click()
    await snapshot('cancel')
    trigger.click()
    await snapshot('close')
    manager.add({id:'second',title:'New'})
    await snapshot('reuse')
    trigger.click()
    await snapshot('stale')
    render({manager:ui.createToastManager()})
    await snapshot('manager identity')
    manager.closeAll()
    await snapshot('empty list')
    manager.add({title:'Last'})
    await snapshot('last')
    const stale=items()[0].querySelector('button')
    dispose()
    stale.click()
    await snapshot('disposed')
    return trace
  }
  function timed(){
    const m=mount()
    const {snapshot,render,region,pointer,dispose}=m
    render()
    const actions={
      start:()=>manager.add({id:'first',timeout:60000,title:'First'}),
      pause:()=>pointer(region(),'pointerenter'),
      blur:()=>window.dispatchEvent(new Event('blur')),
      leave:()=>pointer(region(),'pointerleave'),
      focus:()=>window.dispatchEvent(new Event('focus')),
      replace:()=>manager.add({id:'first',timeout:45000,title:'Replaced'}),
      disable:()=>render({countdown:false}),
      enable:()=>render({countdown:true}),
      zero:()=>manager.add({id:'zero',timeout:0}),
      dispose
    }
    return async(name)=>{
      actions[name]?.()
      await snapshot(name)
      return trace.at(-1)
    }
  }
  function duplicate(){
    const box=document.body.appendChild(document.createElement('div'))
    const app=component.createRoot(box)
    app.render(view({},()=>['A','B'].map(label=>h('div',{mix:ui.root({label})}))))
    app.dispose()
    box.remove()
  }
  return {ssr,interact,timed,duplicate}
}
