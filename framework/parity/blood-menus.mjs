// Independent documents. Only scenarios, inputs and recording code are shared.
const pick = key => document.querySelector('[data-part="' + key + '"]')
const keyOf = node => node?.dataset?.part || node?.tagName || null
const press = (node, type, init={}) =>
  node.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerType:'mouse',...init}))

function entries(settings, child) {
  if (child) return [
    ['local','Local file'], ['network','Network', {disabled:true}], ['cloud','Cloud']
  ]
  if (settings.empty) return [
    ['locked','Unavailable', {disabled:true}], ['grid','Grid', {hidden:true}],
    ['line'], ['export','Export', {branch:true, disabled:true}]
  ]
  return [
    ['open','Open'],
    ['locked','Archive', {disabled:!settings.unlocked}],
    ['hidden','All files', {hidden:true}],
    ['sort','Display   by name', {type:'radio', value:'asc', checked:true, searchValue:['Order','Sort']}],
    ['grid','Grid', {type:'checkbox', value:'grid', checked:!!settings.grid, label:'Show grid'}],
    ['line'], ['export','Export', {branch:true, disabled:!!settings.lockedBranch}],
    ['share','Share'],
    ...(settings.extra ? [['more', 'More']] : [])
  ]
}

async function reference(host, outlet, s, handlers) {
  const {createElement:h,createRoot,on} = await import('@remix-run/component')
  const m = await import('@remix-run/ui/menu')
  const p = await import('@remix-run/ui/popover')
  const tree = createRoot(host)
  const part = id => ({'data-part':id})
  const button = (id,label,mix) => h('button',{type:'button',mix,...part(id)},label)
  function menu(child=false) {
    const name = child ? 'sub' : 'list'
    const label = child ? 'Formats' : s.label
    const rows = entries(s,child).map(([key,text,props={}]) => {
      if (props.branch) return menu(true)
      if (key === 'line') return h('hr',{role:'separator'})
      const {hidden,...opts} = props
      return h('button',{...part(key),type:'button',hidden,mix:m.item({name:key,...opts})},text)
    })
    const list = h('div',{...part(name),mix:[m.list(),m.onMenuSelect(handlers.select)]},...rows)
    const element = h(m.PopoverContext,{},
      h('section',{...part(child?'child':'surface'),mix:m.popover()},list))
    const trigger = child
      ? button('export','Export',m.submenuTrigger({disabled:!!s.lockedBranch || !!s.empty}))
      : button('trigger','File',s.context ? m.contextTrigger() : m.trigger())
    return h(m.Context,{label},trigger,
      child || s.portal ? h(m.Portal,{container:outlet},element) : element)
  }
  function panel() {
    const trigger = button('trigger','Filter',[
      p.anchor({placement:'bottom-start',...s.box}),p.focusOnHide(),on('click',() => show(!s.open))])
    const content = h(p.SurfaceContext,{},h('section',{...part('surface'),mix:p.surface({
      open:!!s.open, onHide(request) { handlers.dismiss(request); show(false) },
      restoreFocusOnHide:s.restore, closeOnAnchorClick:false,
      stopOutsideClickPropagation:s.stop, ignoreOutsideClick:handlers.ignore
    })},h('input',{...part('query'),mix:p.focusOnShow()}),
      button('finish','Done',on('click',() => show(false)))))
    return h(p.Context,{},trigger,s.portal ? h(p.Portal,{container:outlet},content) : content)
  }
  function show(open) { s.open=open; render() }
  function render() {
    tree.render(h('div',{},h('input',part('before')),s.panel ? panel() : menu(),
      h('input',part('after'))))
    tree.flush()
  }
  render()
  return {Select:m.MenuSelectEvent,update:render,show,dispose:() => tree.dispose()}
}

async function candidate(host,outlet,s,handlers) {
  const m = await import('/menus.js')
  const make = (tag,key,text) => {
    const el=document.createElement(tag)
    el.dataset.part=key
    if (text) el.textContent=text
    if (tag==='button') el.type='button'
    return el
  }
  const trigger=make('button','trigger',s.panel?'Filter':'File')
  const surface=make('section','surface')
  host.append(make('input','before'),trigger,surface,make('input','after'))
  const common={anchor:trigger,portal:s.portal?outlet:null,placement:'bottom-start',...s.box}
  if (s.panel) {
    const query=make('input','query'),finish=make('button','finish','Done')
    surface.append(query,finish)
    const settings=()=>({
      restoreFocusOnHide:s.restore, stopOutsideClickPropagation:s.stop,
      onHide:handlers.dismiss, ignoreOutsideClick:handlers.ignore, closeOnAnchorClick:false
    })
    const handle=m.popover(surface,{...common,open:!!s.open,initialFocus:query,...settings()})
    finish.onclick=()=>handle.close()
    return {update:()=>handle.update(settings()),show:flag=>flag?handle.open():handle.close(),
      dispose:()=>handle.dispose()}
  }
  const controls = [], subscriptions = []
  function buildMenu(child=false) {
    const panel=child?make('section','child'):surface
    const list=make('div',child?'sub':'list')
    panel.append(list)
    if (child) surface.append(panel)
    function add([key,label,props={}]) {
      if (key==='line') return list.append(make('hr','line'))
      const item=make('button',key,label)
      item.dataset.name=key
      if (props.label) item.dataset.label=props.label
      if (props.type) {
        item.dataset.type=props.type
        item.dataset.value=props.value
        item.setAttribute('aria-checked',String(props.checked))
      }
      if (props.hidden) item.hidden=true
      if (props.disabled) item.setAttribute('aria-disabled','true')
      list.append(item)
    }
    for (const entry of entries(s,child)) add(entry)
    const api=m.menu(panel,{
      ...common,list,label:child?'Formats':s.label,
      anchor:child?pick('export'):trigger, context:!child && !!s.context,
      parent:child?controls[0]:undefined, portal:child?outlet:common.portal,
      placement:child?'right-start':'bottom-start',
      searchValue:node=>keyOf(node)==='sort'?['Order','Sort']:undefined
    })
    controls.push(api)
    subscriptions.push(m.onMenuSelect(list,handlers.select))
    return add
  }
  const append=buildMenu()
  buildMenu(true)
  function update() {
    for (const [key,val] of [['locked',!s.unlocked],['export',s.lockedBranch]]) {
      if (val) pick(key).setAttribute('aria-disabled','true')
      else pick(key).removeAttribute('aria-disabled')
    }
    if (s.extra && !pick('more')) append(['more','More'])
    if (!s.extra) pick('more')?.remove()
    pick('grid').setAttribute('aria-checked',String(!!s.grid))
    controls[0].update({label:s.label})
  }
  function dispose() {
    for (const off of subscriptions) off()
    for (const api of controls.reverse()) api.dispose()
  }
  return {Select:m.MenuSelectEvent,update,dispose}
}

export async function mount(which,settings) {
  const host=document.querySelector('main')
  const outlet=document.body.appendChild(document.createElement('aside'))
  const css=document.head.appendChild(document.createElement('style'))
  css.textContent='body{margin:56px} main{width:580px} [data-part=trigger]{width:80px;height:32px} '+
    'section{background:Canvas;width:154px} section button,section input{display:block;width:144px;height:26px}'
  const events=[]
  let api,animation
  const handlers={
    select(event,signal) {
      const {id,label,name,type,checked,value}=event.item
      events.push(['selected',keyOf(event.target),keyOf(event.currentTarget),
        event instanceof api.Select,id===event.target.id,!!id,event.bubbles,event.cancelable,
        label,name,type,checked??null,value,signal.aborted])
    },
    dismiss(event) { events.push(['dismiss',event.reason,keyOf(event.target)]) },
    ignore(node) { return node===pick('ignore') }
  }
  for (const key of ['outside','ignore','live']) {
    const node=document.createElement('button')
    node.dataset.part=key
    node.type='button'
    node.textContent=key
    node.addEventListener('click',()=>events.push(['bubbled',key]))
    if (key==='live') node.setAttribute('role','status')
    document.body.appendChild(node)
  }
  api=await (which==='remix'?reference:candidate)(host,outlet,settings,handlers)
  function view(child=false) {
    const trigger=pick(child?'export':'trigger')
    const panel=pick(child?'child':'surface')
    const list=pick(child?'sub':'list')
    const state={shown:panel.hasAttribute('data-open'),state:panel.dataset.state,
      visible:getComputedStyle(panel).display!=='none',portal:outlet.contains(panel),
      popover:panel.hasAttribute('data-popover')}
    if (state.shown && !child) {
      const a=trigger.getBoundingClientRect(),p=panel.getBoundingClientRect()
      if (settings.box) state.anchorSide=panel.dataset.anchorPlacement
      state.placement=settings.context?[Math.round(p.left),Math.round(p.top)]:
        [Math.round(p.left-a.left),Math.round(p.top-a.bottom)]
    }
    if (settings.panel) return {...state,role:panel.getAttribute('role')}
    return {...state,
      trigger:[trigger.getAttribute('aria-haspopup'),trigger.getAttribute('aria-controls')===list.id,
        !!list.id,trigger.getAttribute('aria-expanded')],
      menu:[list.getAttribute('role'),list.tabIndex,list.getAttribute('aria-label'),
        list.getAttribute('aria-labelledby')===trigger.id,!!trigger.id],
      separators:list.querySelectorAll(':scope > hr').length,
      items:[...list.children].filter(n=>n.hasAttribute('data-part') && n.localName!=='hr').map(node=>[
        keyOf(node),node.getAttribute('role'),node.tabIndex,node.hidden,
        node.getAttribute('aria-disabled'),node.getAttribute('aria-checked'),
        node.dataset.highlighted??null,node.dataset.menuFlash??null
      ])}
  }
  function read() {
    const result={focus:keyOf(document.activeElement),messages:events.splice(0),
      overflow:getComputedStyle(document.documentElement).overflow,root:view()}
    if (!settings.panel) result.child=view(true)
    return result
  }
  function command(step) {
    if (typeof step==='object') {
      Object.assign(settings,step)
      api.update()
      return
    }
    const [op,key]=step.split(':')
    const node=pick(key)
    switch(op) {
      case 'anchor': {
        const [x,y]={middle:[405,320],top:[405,18],bottom:[405,632],left:[18,320],right:[810,320]}[key]
        Object.assign(pick('trigger').style,{position:'fixed',left:x+'px',top:y+'px'})
        window.dispatchEvent(new Event('resize'))
        break
      }
      case 'show': api.show(true);break
      case 'close':api.show(false);break
      case 'focus':node.focus();break
      case 'click':node.click();break
      case 'move':press(node,'pointermove');break
      case 'leave':press(node,'pointerleave',{bubbles:false,relatedTarget:pick('outside')});break
      case 'context':node.dispatchEvent(new MouseEvent('contextmenu',{
        clientX:248,clientY:155,bubbles:true,cancelable:true,button:2}));break
      case 'drag':press(pick('surface'),'pointerdown');press(node,'pointerup');node.click();break
      case 'right':press(node,'click',{button:2});break
      case 'repeat':
      case 'ime':
      case 'consumed': {
        const e=new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true,
          repeat:op==='repeat',isComposing:op==='ime'})
        if (op==='consumed') e.preventDefault()
        document.activeElement.dispatchEvent(e)
        events.push(['key',e.defaultPrevented])
        break
      }
      case 'pause':
        animation=pick('surface').animate([{opacity:1},{opacity:0}],{duration:60000})
        animation.pause()
        break
      case 'cancel':animation.cancel();break
      case 'finish':animation.finish();break
      default:throw Error('Unknown command '+op)
    }
  }
  globalThis.probe={read,command,dispose:()=>api.dispose()}
}

// DOM-controller contracts that do not exist on the component mixins.
export async function lifecycle() {
  const {menu,popover,onMenuSelect,MenuSelectEvent}=await import('/menus.js')
  const host=document.querySelector('main')
  function check(ok,message) { if (!ok) throw Error(message) }
  function rejects(work,kind=TypeError) {
    try { work() } catch (e) {
      check(e instanceof kind,'Unexpected exception '+e)
      return
    }
    throw Error('Expected rejection of '+work)
  }
  const append=(tag,parent=host)=>parent.appendChild(document.createElement(tag))
  const key=(node,value,init={})=>node.dispatchEvent(new KeyboardEvent('keydown',
    {key:value,bubbles:true,cancelable:true,...init}))
  const unlocked=()=>getComputedStyle(document.documentElement).overflow!=='hidden'
  const current=node=>node===document.activeElement
  const trigger=append('button'), before=append('input')
  const panel=append('section'), input=append('input',panel), after=append('input')
  panel.hidden=true
  const first=host.innerHTML
  const detached=document.createElement('div')
  const foreign=document.implementation.createHTMLDocument().body
  for (const options of [
      {}, {anchor:input}, {anchor:detached}, {anchor:foreign}, {anchor:trigger,portal:panel},
      {anchor:trigger,portal:foreign}, {anchor:trigger,offset:Infinity}, {anchor:trigger,open:'true'},
      {anchor:trigger,initialFocus:'input'}, {anchor:trigger,finalFocus:1}, {anchor:trigger,label:[]},
      {manual:true,anchor:{x:NaN,y:2}}, {anchor:trigger,placement:'above'}, {anchor:trigger,onOpen:42}
  ]) rejects(()=>popover(panel,options))
  rejects(()=>popover(detached,{anchor:trigger}))
  rejects(()=>menu(panel,{anchor:trigger,list:host}))
  rejects(()=>menu(panel,{anchor:trigger,parent:{}}))
  check(host.innerHTML===first,'Failed setup left changes')
  const requests=[]
  let allow=false
  const api=popover(panel,{anchor:trigger,portal:true,initialFocus:()=>input,
    finalFocus:before,onHide:request=>{requests.push(request.reason);return allow}})
  rejects(()=>menu(panel,{anchor:after}))
  rejects(()=>menu(append('div'),{anchor:trigger}))
  host.lastElementChild.remove()
  rejects(()=>api.update({portal:host}))
  rejects(()=>api.update({anchor:after}))
  rejects(()=>api.update({offsetX:NaN}))
  rejects(()=>api.open({strategy:'invalid'}))
  check(!api.isOpen && !api.close(),'Initial closed state')
  check(api.open() && current(input) && !unlocked(),'Initial focus and lock')
  key(input,'Escape')
  check(api.isOpen && requests.join()==='escape-key','Veto')
  allow=true
  api.update({lockScroll:false,placement:'top-end',offset:4})
  check(api.isOpen && unlocked(),'Lock update')
  after.focus()
  check(input.tabIndex===-1,'Duplicate destination tab stop')
  const added=append('input',panel)
  input.tabIndex=3
  await Promise.resolve()
  check(input.tabIndex===-1 && added.tabIndex===-1,'Portal edits')
  added.focus()
  check(added.tabIndex===0 && input.tabIndex===3,'Restore edited tab order')
  added.remove()
  input.removeAttribute('tabindex')
  input.focus()
  key(input,'Escape')
  check(!api.isOpen && current(before) && unlocked(),'Final focus')
  api.update({open:true,lockScroll:true,stopOutsideClickPropagation:false,closeOnAnchorClick:true})
  trigger.click()
  check(!api.isOpen && requests.at(-1)==='outside-click','Trigger cannot reopen on dismissal')
  api.update({open:true})
  api.dispose()
  api.dispose()
  trigger.click()
  check(!api.open() && host.innerHTML===first && unlocked(),'Dispose restores markup and listeners')

  const dir=append('div')
  dir.hidden=true
  dir.setAttribute('aria-label','Authored')
  const group=append('div',dir)
  group.setAttribute('role','group')
  group.setAttribute('aria-label','Actions')
  const a=append('button',group), b=append('button',group)
  a.disabled=true
  b.textContent='Pin'
  b.dataset.type='checkbox'
  append('hr',dir)
  const link=append('a',dir)
  link.href='#archive'
  link.textContent='Archive'
  const original=dir.cloneNode(true)
  const commands=menu(dir,{anchor:trigger,label:'Override',portal:true})
  check(dir.getAttribute('aria-label')==='Override','Menu name')
  commands.update({label:null})
  check(dir.getAttribute('aria-label')==='Authored','Restore authored menu name')
  trigger.disabled=true
  check(!commands.open(),'Disabled trigger')
  trigger.disabled=false
  commands.open({strategy:'first'})
  check(commands.activeItem===b && current(b),'Skip disabled item')
  key(b,'ArrowDown')
  check(current(link),'Link navigation')
  link.remove()
  commands.update()
  check(current(dir) && !commands.activeItem && !link.hasAttribute('role'),'Item removal')
  dir.append(link)
  commands.update()
  key(dir,'Home')
  const controller=new AbortController(), signals=[]
  const stop=onMenuSelect(dir,(event,signal)=>{
    check(event instanceof MenuSelectEvent && event.target===b && event.item.checked,'Selection payload')
    signals.push(signal)
  },{signal:controller.signal})
  b.click()
  commands.close()
  commands.open()
  b.click()
  check(signals.length===2 && signals[0].aborted && !signals[1].aborted,'Abort replaced selection')
  controller.abort()
  stop()
  check(signals[1].aborted,'Abort active selection')
  commands.dispose()
  check(dir.isEqualNode(original) && unlocked(),'Dispose while selecting')
  const limit=append('div')
  for (let i=0;i<=1024;i++) append('button',limit)
  const untouched=limit.outerHTML
  rejects(()=>menu(limit,{anchor:trigger,portal:true}),RangeError)
  check(limit.outerHTML===untouched && !trigger.hasAttribute('aria-controls'),'Rollback failed mount')
  limit.remove()

  const outer=append('section')
  const innerTrigger=append('button',outer)
  const inner=append('div',outer)
  const action=append('button',inner)
  const parent=menu(outer,{anchor:trigger,portal:true})
  const child=menu(inner,{anchor:innerTrigger,parent,portal:true})
  check(!child.open(),'Child of closed menu')
  parent.open({strategy:'first'})
  child.open({strategy:'first'})
  check(current(action) && !unlocked(),'Open child')
  trigger.remove()
  await Promise.resolve()
  check(!parent.isOpen && !child.isOpen && unlocked() && host.contains(outer) &&
    outer.contains(inner) && !innerTrigger.hasAttribute('aria-expanded'),'Detached trigger cleanup')
  parent.dispose()
  child.dispose()
  const replacement=append('button')
  const detachedPanel=popover(panel,{anchor:replacement,portal:true,open:true})
  panel.remove()
  await Promise.resolve()
  check(!detachedPanel.isOpen && !panel.isConnected && unlocked(),'Detached panel stays detached')
  check(!document.querySelector('[data-popover]'),'Leaked controller')
  return true
}

// Exercise the same manual mounting pattern used by an editor toolbar.
export async function editor() {
  const {menu,popover}=await import('/menus.js')
  const dialog=document.body.appendChild(document.createElement('dialog'))
  dialog.innerHTML='<button>Actions</button><input><div data-toast><button>Undo</button></div>'
  dialog.showModal()
  const [trigger,outside,toast]=dialog.children
  const commands=document.createElement('section')
  commands.innerHTML='<div role="group" aria-label="Style"><button>Heading</button>'+
    '<button disabled>Hidden</button></div><hr><button>Quote</button>'
  dialog.append(commands)
  const [heading,disabled,quote]=commands.querySelectorAll('button')
  const events=[]
  const options={anchor:trigger,manual:true,position:false,lockScroll:false,
    stopOutsideClickPropagation:false,closeOnFocusOut:true}
  const choices=menu(commands,{...options,onClose({reason}) {events.push(reason)}})
  quote.onclick=()=>events.push('quote')
  disabled.onclick=()=>events.push('disabled')
  const form=document.createElement('form')
  form.innerHTML='<input aria-label="Search"><button type="button">Apply</button>'
  dialog.append(form)
  const filter=popover(form,{...options,anchor:outside,initialFocus:form.firstElementChild,
    onClose({reason}) {events.push(reason)}})
  const open=()=>{
    if (!choices.open() || document.activeElement!==heading || commands.style.position || commands.hidden)
      throw Error('Manual synchronous open')
    Object.assign(commands.style,{left:'4px',top:'2px'})
  }
  const rectangle=document.createElement('div')
  dialog.append(rectangle)
  rectangle.innerHTML='<input>'
  const rect=popover(rectangle,{...options,anchor:trigger.getBoundingClientRect(),
    initialFocus:rectangle.firstElementChild,onClose({reason}) {
      events.push(reason)
      rect.dispose()
      rectangle.remove()
    }})
  const read=()=>[dialog.open,choices.isOpen,filter.isOpen,rect.isOpen,events.splice(0),
    [trigger,outside,toast.firstElementChild,heading,disabled,quote,form.firstElementChild,
      rectangle.firstElementChild].indexOf(document.activeElement)]
  globalThis.editor={open,read,trigger,commands,form,choices,filter,rect,outside,toast,
    dispose() {
      choices.dispose()
      filter.dispose()
      rect.dispose()
      dialog.close()
      dialog.remove()
    }}
}
