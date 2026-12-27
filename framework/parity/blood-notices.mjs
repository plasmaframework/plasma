// Two independent documents. The reference runs only in the test browser.
const byId = id => document.getElementById(id)
const ensure = (ok, message) => { if (!ok) throw new Error(message) }
const fail = fn => { try { fn() } catch (error) { return error.name } throw Error('Expected a refusal') }
const attrs = (el, ...names) => names.map(name => el.getAttribute(name))

// Drive the manager even with no attached view. A view owns a timeout, not the manager.
export function store(create) {
  const m = create(), changes = []
  const records = []
  const view = () => m.items.map(row => ({ ...row }))
  m.addEventListener('change', e => {
    ensure(e.target === m && e instanceof Event && !e.bubbles, 'Unexpected change event')
    changes.push(view())
  })
  const add = entry => {
    const id = m.add(entry)
    records.push(id)
    return id
  }
  const badge = { label: 'Follow' }
  add({ id:'toast-1', title:'First', data:badge, announcement:'Listen', timeout:30 })
  const old = m.items
  ensure(Object.isFrozen(old) && Object.isFrozen(old[0]), 'Mutable snapshot')
  ensure(old[0].data === badge, 'Lost application data')
  const generated = add({ title:'Second' })
  add({ id:'toast-1', description:'Only this' })
  add({ id:'toast-1', description:'Only this' })
  m.close('absent')
  m.close(generated)
  const invalid = [-1, NaN, Infinity, -Infinity, '10', null].map(timeout =>
    fail(() => m.add({ title:'Invalid', timeout })))
  ensure(old[0].revision === 0 && old[0].title === 'First', 'Mutated historical row')
  m.closeAll()
  m.closeAll()
  add({ id:'toast-1', timeout:0 })
  m.close('toast-1')
  add({ title:'Independent', timeout:1.25 })
  const other = create()
  ensure(other.items.length === 0 && m.items.length === 1, 'Shared manager')
  return { records, changes, invalid }
}

function fixture() {
  const css = document.createElement('style')
  css.textContent = `
    #triggers {position:fixed;top:110px;left:120px;display:flex;gap:42px}
    #triggers button {width:60px;height:40px;padding:0}
    .hint {box-sizing:border-box;background:Canvas;color:CanvasText;width:92px!important;height:36px}
    [data-arrow] {width:8px;height:8px}
    main {margin:32px}
    [data-toast] {padding:6px}
    [data-toast] h3, [data-toast] p {margin:0}
  `
  document.head.append(css)
  const host = document.querySelector('main')
  host.innerHTML = '<input id="before" aria-label="Before"><div id="scene"></div><input id="after" aria-label="After">'
  return byId('scene')
}

function toastReference(host, component, jsx, t, manager, options, errors) {
  const { createRoot, createElement:h } = component
  const app = createRoot(host)
  if (errors) app.addEventListener('error',event=>errors.push(event.error.name))
  const row = data => h(t.ItemContext,{key:data.id, value:data.id},
    h('article',{'data-entry':data.id, mix:t.item({countdown:options.countdown})},
      h('h3',{mix:t.title()},data.title),h('p',{mix:t.description()},data.description),
      h('button',{id:'action-'+data.id,type:'button'},'Undo'),
      h('button',{id:'close-'+data.id,mix:t.close()},h('span',null,'Dismiss'))))
  function draw() {
    app.render(jsx(t.Context,{manager,limit:options.limit,
      children(items) {
        return h('section',{id:'region',mix:t.root({label:options.label})},items.map(row))
      }}))
    app.flush()
  }
  draw()
  return { refresh:draw, flush:()=>app.flush(), dispose:()=>app.dispose() }
}

function toastLocal(host, t, manager, options) {
  const region = document.createElement('section')
  region.id = 'region'
  host.append(region)
  const controller = t.toastRegion(region,{...options,manager,render(item) {
    const el = document.createElement('article')
    el.dataset.entry = item.id
    el.innerHTML = '<h3 data-toast-title></h3><p data-toast-description></p>' +
      '<button type="button">Undo</button><button data-toast-close><span>Dismiss</span></button>'
    el.querySelector('h3').textContent = item.title ?? ''
    el.querySelector('p').textContent = item.description ?? ''
    el.querySelector('button').id = 'action-'+item.id
    el.querySelector('[data-toast-close]').id = 'close-'+item.id
    return el
  }})
  return { refresh:()=>controller.update({...options}), flush(){}, dispose:()=>controller.dispose() }
}

function tooltipReference(host, component, tip, entries, group, capture, bubble) {
  const { createRoot,createElement:h } = component
  const app = createRoot(host)
  const pair = ([name,options]) => h(tip.Context,{key:name,...options},
    h('button',{id:name,'aria-describedby':name+'-tip',mix:tip.trigger()},name),
    h('aside',{id:name+'-tip',role:'tooltip',className:'hint',mix:tip.popup({placement:'top',offset:10})},
      'Details', h('span',{'data-arrow':'',mix:tip.arrow()})))
  function draw(){
    const nodes = Object.entries(entries).map(pair)
    app.render(h('div',{id:'triggers',mix:[tip.onTooltipOpenChange(capture,true),tip.onTooltipOpenChange(bubble)]},
      ...(group ? [h(tip.GroupContext,group,...nodes)] : nodes)))
    app.flush()
  }
  draw()
  return {refresh:draw,flush:()=>app.flush(),dispose:()=>app.dispose()}
}

function tooltipLocal(host, tip, entries, group, capture, bubble) {
  const triggers = document.createElement('div')
  triggers.id = 'triggers'
  host.append(triggers)
  const off = [tip.onTooltipOpenChange(triggers,capture,true),tip.onTooltipOpenChange(triggers,bubble)]
  const scope = group && tip.tooltipGroup(group)
  const pairs = Object.entries(entries).map(([name,options])=>{
    const trigger = document.createElement('button')
    trigger.id = trigger.textContent = name
    const popup = document.createElement('aside')
    popup.id = name+'-tip'
    popup.className = 'hint'
    popup.innerHTML = 'Details<span data-arrow></span>'
    triggers.append(trigger,popup)
    const ctl = tip.tooltip(trigger,popup,{...options,group:scope,side:'top',offset:10,arrow:popup.lastChild})
    return {refresh:()=>ctl.update({...options}),dispose:()=>ctl.dispose()}
  })
  return {refresh:()=>pairs.forEach(x=>x.refresh()),flush(){},dispose() {
    pairs.forEach(x=>x.dispose())
    off.forEach(fn=>fn())
    scope?.dispose()
  }}
}

export async function open({which,kind,settings={}}) {
  const host = fixture()
  const ref = which === 'remix'
  const component = ref ? await import('@remix-run/component') : null
  const jsx = ref ? (await import('@remix-run/component/jsx-runtime')).jsx : null
  const app = ref ? null : await import('/notices.js')
  const t = ref ? await import('@remix-run/ui/toast') : app
  const tip = ref ? await import('@remix-run/ui/tooltip') : app
  const manager = t.createToastManager()
  let changes = 0, events = [], signals = [], keys = []
  const options = {label:'Updates', ...settings}
  const entries = {first:{},second:{},fixed:{open:false},off:{disabled:true}}
  Object.assign(entries,settings.entries)
  for (const [name,config] of Object.entries(entries)) {
    config.onOpenChange = (value,reason) => events.push(['callback',name,value,reason])
  }
  const listener = phase => (event,signal) => {
    events.push([phase,event.target.id,event.currentTarget.id,event.open,event.reason,
      event instanceof tip.TooltipOpenChangeEvent,event.bubbles,event.cancelable])
    signal.addEventListener('abort',()=>signals.push([phase,signal.reason.name]))
  }
  const h = [listener('capture'),listener('bubble')]
  for (const data of settings.initial ?? []) manager.add(data)
  manager.addEventListener('change',()=>changes++)
  let view
  function mount() {
    if (kind === 'toasts') return ref
      ? toastReference(host,component,jsx,t,manager,options)
      : toastLocal(host,t,manager,options)
    return ref ? tooltipReference(host,component,tip,entries,settings.group,...h)
      : tooltipLocal(host,tip,entries,settings.group,...h)
  }
  view = mount()
  host.addEventListener('click',e => {
    if (e.target.id.startsWith('action-')) events.push(['action',e.target.id])
  })
  const stop = id => byId(id).addEventListener('click',event=>event.preventDefault(),{capture:true,once:true})
  function dispatch([method,id,arg,extra]) {
    const el = byId(id)
    switch(method) {
      case 'add':manager.add(id);break
      case 'close':manager.close(id);break
      case 'all':manager.closeAll();break
      case 'click':(el.querySelector('span') || el).click();break
      case 'veto':stop(id);break
      case 'region':Object.assign(options,id);view.refresh();break
      case 'edit':Object.assign(entries[id],arg);view.refresh();break
      case 'focus':el.focus();break
      case 'text':document.querySelector(id).textContent=arg;break
      case 'attr':extra===null ? el.removeAttribute(arg) : el.setAttribute(arg,extra);break
      case 'child':{
        const node = document.createElement(arg)
        node.setAttribute(arg === 'img' ? 'alt' : 'aria-label','Editor icon')
        document.querySelector(id).append(node)
        break
      }
      case 'onFocus':el.closest('article').addEventListener('focus',()=>manager.close(arg),{once:true});break
      case 'position':Object.assign(byId('triggers').style,{left:id+'px',top:arg+'px'});break
      case 'window':window.dispatchEvent(new Event(id));break
      case 'hide':
        Object.defineProperty(document,'hidden',{configurable:true,get:()=>id})
        document.dispatchEvent(new Event('visibilitychange'));break
      case 'key':{
        const e = new KeyboardEvent('keydown',{key:id,bubbles:true,cancelable:true,composed:true,...arg})
        if (arg?.cancel) e.preventDefault()
        document.activeElement.dispatchEvent(e)
        keys.push([id,e.defaultPrevented]); break
      }
      case 'pointer': {
        const rect = el.getBoundingClientRect()
        const {x=0.5, y=1.2, related, type='mouse', primary=true} = extra || {}
        el.dispatchEvent(new PointerEvent('pointer'+arg,{bubbles:arg==='down'||arg==='move',
          pointerType:type,isPrimary:primary,button:0,clientX:rect.left+x*rect.width,
          clientY:rect.top+y*rect.height,relatedTarget:related?byId(related):null,composed:true}))
        break
      }
      case 'dispose':view.dispose();view=null;host.replaceChildren();break
      case 'mount':view=mount();break
      default:throw new Error(method)
    }
  }
  const readToasts = () => {
    const region = byId('region'), live = host.querySelector('[aria-live]')
    return {
      entries:manager.items.map(x=>[x.id,x.revision]),changes,
      region:region && attrs(region,'role','aria-label','tabindex','data-expanded'),
      live:live && [attrs(live,'aria-live','aria-atomic','aria-relevant'),
        ...[...live.children].map(n=>[n.textContent,n.getAttribute('aria-atomic')])],
      rows:[...host.querySelectorAll('[data-entry]')].map(row=>({
        row:row.dataset.entry, title:row.querySelector('h3').textContent,
        description:row.querySelector('p').textContent,
        state:attrs(row,'role','tabindex','data-toast','data-limited','aria-modal','aria-hidden'),
        labels:['aria-labelledby','aria-describedby'].map(attr=>{
          const key = row.getAttribute(attr)
          if (!key) return null
          const part = byId(key)
          ensure(part && row.contains(part),'Broken toast label')
          return part.textContent
        }),
        inert:row.inert, close:row.lastElementChild.type,
        animations:row.getAnimations().map(a=>[a.effect.getTiming().duration,a.playState]),
      })),
    }
  }
  const readHints = () => Object.keys(entries).map(name=>{
    const trigger = byId(name), popup = byId(name+'-tip')
    if (!trigger || !popup) return null
    const arrow = popup.lastElementChild
    const rect = popup.getBoundingClientRect(), target = trigger.getBoundingClientRect()
    const visible = popup.getClientRects().length !== 0
    return {name,trigger:attrs(trigger,'data-state','aria-describedby'),
      tip:attrs(popup,'role','tabindex','data-state','data-instant','data-open'),
      visible, placement:visible && popup.dataset.anchorPlacement,
      arrow:[arrow.ariaHidden,visible && arrow.dataset.side,visible && arrow.hasAttribute('data-uncentered')],
      aligned:visible && Math.abs(popup.dataset.anchorPlacement === 'bottom'
        ? rect.top-10-target.bottom : rect.bottom+10-target.top)<1.1 &&
        Math.abs(rect.left-Math.max(16,(target.left+target.right-rect.width)/2))<1.1}
  })
  function read() {
    view?.flush()
    const active = document.activeElement
    const record = {focus:active.dataset.entry || active.id || active.nodeName,events,signals,keys,
      ...(kind==='toasts' ? readToasts() : {hints:readHints()})}
    events=[];signals=[];keys=[]
    return record
  }
  window.probe={
    step:dispatch,read,manager:()=>store(t.createToastManager),
    flush:()=>view?.flush(),dispose(){view?.dispose()}
  }
}

// Extra DOM lifecycle checks. These are Plasma options, outside the paired mixins.
export async function inline() {
  const {toastRegion,createToastManager} = await import('/notices.js')
  const host = fixture()
  host.setAttribute('aria-live','assertive')
  const manager = createToastManager()
  let actions = 0
  const view = toastRegion(host,{
    manager,limit:1,label:'Recent changes',inlineAnnouncements:true,
    render(item) {
      const node = document.createElement('div')
      node.innerHTML = '<span data-toast-title></span><button type="button">Undo</button><button data-toast-close>Dismiss</button>'
      node.firstChild.textContent = item.title
      node.querySelector('button').onclick = () => {
        actions++
        manager.close(item.id)
      }
      return node
    }
  })
  manager.add({id:'old',title:'Hidden'})
  manager.add({id:'current',title:'Archived'})
  function check(focused) {
    ensure(host.getAttribute('aria-live') === (focused ? 'off' : 'polite'),'Incorrect visibility of live root')
    ensure(!host.querySelector('[aria-live]'),'Duplicate inline announcement')
    const [first,second] = host.querySelectorAll('[data-toast]')
    ensure(first && !first.inert && !first.hasAttribute('aria-hidden'),'Unavailable inline toast')
    if (second) ensure(second.inert && second.ariaHidden === 'true','Exposed unavailable toast')
  }
  check(false)
  byId('before').focus()
  window.demo = {check,finish() {
    ensure(actions===1 && manager.items.length===1,'Action should consume just its own toast')
    view.update({inlineAnnouncements:false})
    ensure(host.getAttribute('aria-live')===null && host.querySelector('[aria-live=polite]')?.textContent==='Hidden',
      'Default announcements failed to resume')
    view.update({inlineAnnouncements:true})
    check(false)
    view.dispose()
    view.dispose()
    ensure(host.getAttribute('aria-live')==='assertive' && !host.hasChildNodes(),'Leaked announcement state')
    return true
  }}
}

export async function invalid(which) {
  const ref = which === 'remix'
  const component = ref ? await import('@remix-run/component') : null
  const jsx = ref ? (await import('@remix-run/component/jsx-runtime')).jsx : null
  const t = ref ? await import('@remix-run/ui/toast') : await import('/notices.js')
  const errors = []
  const options = [undefined, null, '', '  ', 0].map(label=>({label}))
  for (const limit of [0, -1, .5, NaN, Infinity, '3', null]) options.push({label:'Messages',limit})
  for (const item of options) {
    const slot = document.createElement('div')
    document.body.append(slot)
    const manager = t.createToastManager()
    if (ref) {
      const app = toastReference(slot,component,jsx,t,manager,item,errors)
      app.dispose()
    } else errors.push(fail(()=>t.toastRegion(slot,{manager,...item})))
    slot.remove()
  }
  return errors
}

export async function lifecycle() {
  const lib = await import('/notices.js')
  const scene = fixture()
  const before = byId('before')
  const append = (tag,parent=scene) => parent.appendChild(document.createElement(tag))
  const root = append('section'), other = append('section')
  const collision = append('span')
  collision.id = 'plasma-title-1'
  ensure(fail(()=>lib.toastRegion(document.createElement('div'),{label:'Missing'}))==='TypeError',
    'Mounted an unconnected region')
  root.setAttribute('role','status')
  root.setAttribute('aria-label','Archived')
  const view = lib.toastRegion(root)
  const manager = view.manager
  const mirror = lib.toastRegion(other,{manager,label:'Also archived',limit:1})
  ensure(fail(()=>lib.toastRegion(root))==='Error','Competing region owner')
  ensure(fail(()=>view.update({limit:0}))==='RangeError','Accepted invalid update')
  const text = '<b>Notes</b> & "Tasks"'
  manager.add({id:'first',title:text,description:'<i>Restorable</i>'})
  const one = root.querySelector('[data-toast]')
  const copy = other.querySelector('[data-toast]')
  ensure(one.querySelector('h3').textContent===text && !scene.querySelector('b,i'),'Markup injection')
  ensure(byId(one.getAttribute('aria-labelledby'))===one.querySelector('h3'),'Invalid name')
  ensure(one.getAttribute('aria-labelledby')!==copy.getAttribute('aria-labelledby'),'Aliased labels')
  const close = one.querySelector('button')
  before.focus()
  close.focus()
  manager.add({id:'first',title:'Updated'})
  ensure(document.activeElement===close && root.querySelector('[data-toast]')===one,'Replacement stole focus')
  ensure(!one.hasAttribute('aria-describedby') && !copy.hasAttribute('aria-describedby'),'Stale description')
  manager.add({id:'second',title:'Next'})
  ensure(!one.inert && copy.inert,'Shared limits')
  before.focus()
  close.click()
  ensure(!one.isConnected && !copy.isConnected,'Shared removal failed')
  view.dispose()
  ensure(root.role==='status' && root.ariaLabel==='Archived' && !root.hasChildNodes(),'Unrestored root')
  manager.add({id:'third',title:'Next'})
  ensure(!root.hasChildNodes() && other.querySelectorAll('[data-toast]').length===2,'Leaked manager listener')
  ensure(fail(()=>lib.toastRegion(root,{manager,render:()=>other}))==='TypeError','Adopted a live element')
  ensure(root.role==='status' && !root.hasChildNodes() && other.isConnected,'Failed mount leaked')
  const rebound = lib.toastRegion(root)
  rebound.destroy()
  mirror.dispose()
  const orphan = lib.toastRegion(other,{label:'One shot'})
  orphan.manager.add({title:'Timed',timeout:20})
  other.remove()
  await Promise.resolve()
  ensure(!other.hasChildNodes() && !other.hasAttribute('role'),'Abandoned region retained')
  const trigger = append('button'), popup = append('aside'), arrow = append('span', popup)
  trigger.setAttribute('aria-describedby','before after')
  trigger.dataset.state = 'initial'
  popup.hidden = true
  popup.style.position = 'absolute'
  arrow.style.top = '7px'
  const events = []
  const controller = new AbortController()
  const off = lib.onTooltipOpenChange(trigger,(event,signal)=>{
    events.push(event.reason)
    signal.addEventListener('abort',()=>events.push(signal.reason.name))
  },{signal:controller.signal})
  const api = lib.tooltip(trigger,popup,{arrow,delay:0})
  ensure(fail(()=>lib.tooltip(trigger,append('span')))==='Error','Competing trigger')
  ensure(fail(()=>lib.tooltip(append('button'),popup))==='Error','Competing popup')
  ensure(fail(()=>api.update({delay:Infinity}))==='RangeError','Invalid tooltip delay')
  ensure(popup.id && byId(popup.id)===popup &&
    trigger.getAttribute('aria-describedby')==='before after '+popup.id,'Discarded existing description')
  const pointer = type => trigger.dispatchEvent(new PointerEvent(type,{pointerType:'mouse'}))
  pointer('pointerenter')
  ensure(api.open && !popup.hidden && arrow.dataset.side,'No popup on hover')
  controller.abort()
  off()
  const exit = popup.animate([{opacity:1},{opacity:0}],60000)
  api.update({open:false})
  ensure(!api.open && !popup.hidden,'Skipped finite exit')
  api.update({open:true})
  exit.finish()
  await exit.finished
  await Promise.resolve()
  ensure(api.open && !popup.hidden,'Stale exit hid a reopened popup')
  ensure(events.join(',')==='trigger-hover,AbortError','Subscription lifetime')
  api.dispose()
  api.destroy()
  ensure(popup.hidden && popup.id==='' && !popup.hasAttribute('role') && popup.style.position==='absolute' &&
    !arrow.dataset.side && arrow.style.top==='7px' && trigger.dataset.state==='initial' &&
    trigger.getAttribute('aria-describedby')==='before after','Unrestored tooltip attributes')
  let callbacks = 0
  const pending = {delay:40,onOpenChange(){ callbacks++ }}
  const second = lib.tooltip(trigger,popup,pending)
  pointer('pointerenter')
  second.dispose()
  const third = lib.tooltip(trigger,popup,pending)
  trigger.remove()
  scene.append(trigger)
  await Promise.resolve()
  ensure(popup.id && popup.hasAttribute('role'),'Same-tree move unexpectedly disposed the controller')
  pointer('pointerenter')
  trigger.remove()
  await Promise.resolve()
  ensure(!third.open && popup.hidden && !popup.id,'Detached trigger still owns popup')
  window.checkDetached = () => {
    ensure(orphan.manager.items.length===1,'Detached timer deleted a notice')
    ensure(!callbacks && popup.hidden && !popup.id,'A detached delayed tooltip fired')
    return true
  }
  return true
}
