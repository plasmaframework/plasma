// Each subscription owns its current invocation. Share the reasons so a
// retained signal cannot retain a dispatch stack or the detached control.
const uiReentry = new DOMException('', 'EventReentry')
const uiDetached = new DOMException('', 'AbortError')
function subscribeUiEvent(node, type, listener, options) {
  const owner = options?.signal
  const capture = typeof options === 'boolean' ? options : !!options?.capture
  let current
  function invoke(event) {
    current?.abort(uiReentry)
    current = new AbortController()
    if (typeof listener === 'function') listener.call(node, event, current.signal)
    else listener?.handleEvent(event, current.signal)
  }
  function stop() {
    node.removeEventListener(type, invoke, capture)
    owner?.removeEventListener('abort', stop)
    current?.abort(uiDetached)
    current = undefined
  }
  node.addEventListener(type, invoke, options)
  if (!owner?.aborted) owner?.addEventListener('abort', stop, {once:true})
  return stop
}

// All collision arithmetic uses viewport coordinates. Translate to the
// positioned ancestor's coordinates only once, when applying the result.
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
const opposite = {left:'right', right:'left', top:'bottom', bottom:'top'}
const fixedParents=new WeakMap()
function supportsFixedParent(doc) {
  if (fixedParents.has(doc)) return fixedParents.get(doc)
  const parent=doc.createElement('div'), child=doc.createElement('div')
  parent.style.cssText='all:initial!important;position:absolute!important;left:-10000px!important;transform:translateX(0)!important'
  child.style.cssText='all:initial!important;position:fixed!important'
  parent.append(child)
  doc.documentElement.append(parent)
  const block=child.offsetParent
  parent.style.setProperty('transform','none','important')
  const supported=block===parent && child.offsetParent===null
  parent.remove()
  fixedParents.set(doc,supported)
  return supported
}

function measure(node, selector, natural=false) {
  if (!natural && node.offsetWidth) return dimensions(node,selector)
  const style=node.style, saved={}
  if (natural) {
    saved.maxWidth=style.maxWidth
    saved.maxHeight=style.maxHeight
    style.maxWidth=style.maxHeight=''
  }
  if (!node.offsetWidth) {
    Object.assign(saved,{position:style.position, left:style.left, display:style.display})
    Object.assign(style,{position:'absolute',left:'-9999px',display:'block'})
  }
  try { return dimensions(node,selector) }
  finally { Object.assign(style,saved) }
}
function dimensions(node, selector) {
  const match = selector && node.querySelector(selector)
  const item = match instanceof HTMLElement ? match : null
  let scroller = node
  let relative = [0,0]
  let origin = [0,0]
  if (item) {
    for (let parent=item.parentElement; parent && parent!==node; parent=parent.parentElement) {
      const css=getComputedStyle(parent)
      if (/auto|scroll|overlay/.test(css.overflowX+' '+css.overflowY)) { scroller=parent; break }
    }
    const outer=node.getBoundingClientRect()
    const inner=scroller.getBoundingClientRect()
    const rect=item.getBoundingClientRect()
    origin=[inner.left-outer.left,inner.top-outer.top]
    relative=[rect.left-inner.left+scroller.scrollLeft,rect.top-inner.top+scroller.scrollTop]
  }
  const size=[node.offsetWidth,node.offsetHeight]
  const align=[item?.offsetWidth || size[0],item?.offsetHeight || size[1]]
  return {item, size, align, scroller, relative, origin, visible:[scroller.offsetWidth,scroller.offsetHeight],
    room:[Math.max(0,scroller.scrollWidth-scroller.offsetWidth),Math.max(0,scroller.scrollHeight-scroller.offsetHeight)]}
}

export function anchor(node, target, options={}) {
  if (!(node instanceof HTMLElement)) throw new TypeError('anchor() expected a floating HTMLElement')
  const element=target instanceof HTMLElement
  if (!element && (!target || typeof target!=='object' || typeof target.x!=='number' || typeof target.y!=='number' ||
    [target.width,target.height].some(v=>v!==undefined && typeof v!=='number'))) {
    throw new TypeError('anchor() expected an anchor HTMLElement or coordinates')
  }
  const box=()=>element ? target.getBoundingClientRect() : new DOMRect(target.x,target.y,target.width,target.height)
  const {inset=false,placement='bottom',relativeTo,preferStablePlacement=false,offset,offsetX,offsetY}=options
  const local=element && getComputedStyle(target).position!=='fixed' && !node.hasAttribute('popover')
  const fixed=!local || (getComputedStyle(node).position==='fixed' && supportsFixedParent(node.ownerDocument))
  const css=node.style
  let remembered=placement
  let last
  function signature(a,m) {
    const b=node.getBoundingClientRect()
    return [a.left,a.top,a.right,a.bottom,b.left,b.top,b.right,b.bottom,...m.size,...m.visible,
      ...m.align,...m.room,...m.relative,...m.origin,Number(!!m.item)]
  }
  const resolve=value=>typeof value==='function' ? value(node) : value ?? 0
  function position(rect=box(), natural=measure(node,relativeTo,true)) {
    const start=[rect.left,rect.top], span=[rect.width,rect.height]
    const gap=resolve(offset), offsets=[resolve(offsetX),resolve(offsetY)]
    const viewport=[innerWidth,innerHeight]
    const [side,align]=remembered.split('-')
    const main=side==='left'||side==='right' ? 0 : 1
    const offStart=start[main]+span[main]<=0
    const offEnd=start[main]>=viewport[main]
    const point=(edge,m,score=false)=>start.map((at,i)=>{
      const forward=edge==='right'||edge==='bottom'
      const d=m.align[i]
      const shift=i===main ?
        (forward?span[i]:0) - (forward===inset?d:0) + (forward?1:-1)*gap :
        (span[i]-d)*(align==='start'?0:align==='end'?1:0.5)
      return at+shift+offsets[i]-m.relative[i]-(score?0:m.origin[i])
    })
    function penalty(edge) {
      const p=point(edge,natural,true)
      const clipped=p.flatMap((x,i)=>[16-x,x+natural.size[i]+16-viewport[i]]).filter(n=>n>0)
      return [clipped.length,clipped.reduce((a,b)=>a+b,0)]
    }
    const a=penalty(side), b=penalty(opposite[side])
    const keepTop=remembered===placement && !fixed && scrollY>0 && side==='top' && rect.top<natural.align[1]
    const flip=!keepTop && (a[0]>b[0] || a[0]===b[0] && a[1]>b[1])
    const edge=flip ? opposite[side] : side
    node.dataset.anchorPlacement=align ? edge+'-'+align : edge
    if (preferStablePlacement && !offStart && !offEnd) remembered=node.dataset.anchorPlacement
    const wanted=point(edge,natural)
    for (const i of [0,1]) {
      const room=i!==main ? viewport[i]-32 :
        (edge==='top'||edge==='left' ? wanted[i]+natural.size[i]-16 : viewport[i]-16-wanted[i])
      css[i?'maxHeight':'maxWidth']=room<natural.size[i] ? Math.max(0,Math.floor(room))+'px' : ''
    }
    const actual=measure(node,relativeTo)
    const p=point(edge,actual)
    if (local && main===1 && scrollY>0) p[1]=Math.max(16,p[1])
    for (const i of [0,1]) {
      if (i===main && !relativeTo) continue
      const end=Math.max(16,viewport[i]-16-actual.size[i])
      if (actual.item) {
        const key=i?'scrollTop':'scrollLeft'
        const delta=clamp(clamp(actual.scroller[key],16-p[i],end-p[i]),0,actual.room[i])
        actual.scroller[key]=delta
        p[i]+=delta
      }
      p[i]=clamp(p[i],16,end)
    }
    if (offStart) p[main]=16
    else if (offEnd) p[main]=viewport[main]-16-actual.size[main]
    css.position=fixed?'fixed':'absolute'
    css.inset='auto'
    const parent=node.offsetParent
    if (local && parent && (parent!==document.body || getComputedStyle(parent).position!=='static')) {
      const r=parent.getBoundingClientRect()
      p[0]+=parent.scrollLeft-parent.clientLeft-r.left
      p[1]+=parent.scrollTop-parent.clientTop-r.top
    } else if (!fixed) {
      p[0]+=scrollX
      p[1]+=scrollY
    }
    css.left=p[0]+'px'
    css.top=p[1]+'px'
    last=signature(rect,actual)
  }
  position()
  let frame
  function watch() {
    const rect=box(), dimensions=measure(node,relativeTo)
    if (signature(rect,dimensions).some((n,i)=>Math.abs(last[i]-n)>=(i>=4 && i<8 ? 0.01 : 1))) {
      position(rect,dimensions)
    }
    frame=requestAnimationFrame(watch)
  }
  frame=requestAnimationFrame(watch)
  const abort=new AbortController()
  for (const type of ['resize','scroll']) window.addEventListener(type,()=>position(),{passive:true,signal:abort.signal})
  return ()=>{ cancelAnimationFrame(frame); abort.abort() }
}

// A document has a single dismissal stack even when surfaces are portaled.
const stacks=new WeakMap()
function ownsFocus(root,node) {
  for(let current=node;current;current=current.getRootNode()?.host)if(root.contains(current))return true
  return false
}
const implicitStops='[contenteditable=""],[contenteditable=true i],[contenteditable=plaintext-only i],audio[controls],video[controls],details'
const focusable='a[href],area[href],button,input,select,textarea,[tabindex]:not(slot),details>summary:first-of-type,'+implicitStops
// Editors and native media controls can participate in sequential focus while
// reporting tabIndex=-1. Preserve an explicit opt-out and only suspend nodes
// that actually report a non-negative index while a portal is inactive.
export function tabStop(node,suspending=false) {
  if(!node.matches(focusable)||node.matches(':disabled,input[type=hidden]'))return false
  if(node.tabIndex<0&&(suspending||!node.matches(implicitStops)||
    !Number.isNaN(Number.parseInt(node.getAttribute('tabindex'),10))))return false
  if(node.localName==='details'&&node.querySelector(':scope > summary'))return false
  // The browser groups radios by form owner, name and tree. An unchecked
  // radio is indeterminate until a peer is selected. Suspend every peer
  // while outside the portal in case that selection changes.
  if(!suspending&&node.type==='radio'&&node.name&&!node.checked&&!node.matches(':indeterminate'))return false
  return !!node.getClientRects().length&&getComputedStyle(node).visibility!=='hidden'
}
function stops(root) {
  return Array.from(root.querySelectorAll(focusable)).filter(n=>!n.hasAttribute('data-rmx-focus-guard')&&
    !n.closest('[inert]')&&tabStop(n))
}
function stack(doc) {
  if (stacks.has(doc)) return stacks.get(doc)
  const controller=new AbortController()
  const {signal}=controller
  const bind=(type,fn,capture=true)=>doc.addEventListener(type,fn,{signal,capture})
  const view=doc.defaultView
  const sheet=new view.CSSStyleSheet()
  const gutter=view.innerWidth>doc.documentElement.clientWidth &&
    getComputedStyle(doc.documentElement).scrollbarGutter==='auto' ? 'scrollbar-gutter:stable!important' : ''
  sheet.replaceSync('@layer plasma { :root{overflow:hidden!important;'+gutter+'} }')
  let locked=false
  let left,top
  const layers=[]
  const current=()=>layers.at(-1)
  const clickable=()=>layers.findLast(l=>!l.options.passThroughClicks)
  function sync(){
    layers.forEach((l,i)=>l.surface.style.setProperty('--rmx-layer-order',String(2*i+2)))
    layers.forEach((l,i)=>l.backdrop?.style.setProperty('--rmx-layer-order',String(2*i+1)))
    for(const l of layers)l.refresh?.()
    if(layers.some(l=>!l.options.passThroughClicks&&l.options.lockScroll!==false)===locked)return
    locked=!locked
    if(locked){
      left=view.scrollX
      top=view.scrollY
      doc.adoptedStyleSheets=[...doc.adoptedStyleSheets,sheet]
    }else{
      doc.adoptedStyleSheets=doc.adoptedStyleSheets.filter(s=>s!==sheet)
      if(view.scrollX!==left || view.scrollY!==top)view.scrollTo(left,top)
    }
  }
  let down, timer
  function reset() { clearTimeout(timer); down=null }
  bind('pointerdown',e=>{
    reset()
    const layer=clickable()
    down={layer,inside:layer?.inside(e)}
  })
  bind('pointerup',()=>{down??={}; timer=setTimeout(reset,0)})
  bind('pointercancel',reset)
  bind('keydown',e=>{
    if (e.key!=='Escape' || e.repeat || e.defaultPrevented || e.isComposing || e.keyCode===229 || !current()?.open || current()?.options.closeOnEscape===false) return
    e.preventDefault()
    e.stopPropagation()
    current().dismiss({reason:'escape-key'},e)
  },false)
  bind('click',e=>{
    const layer=clickable(), origin=down
    reset()
    if (!layer?.open || layer.options.closeOnOutsideClick===false || e.button!==0 || layer.inside(e) ||
        origin && (origin.layer!==layer || origin.inside)) return
    if (e.composedPath().some(n=>n.matches?.('[aria-live]:not([aria-live=off]),[role=status],[role=alert],[role=log],[data-plasma-notices]'))) return
    if (layer.options.stopOutsideClickPropagation!==false) e.stopPropagation()
    layer.dismiss({reason:'outside-click',target:e.composedPath()[0]},e)
  })
  function branch(layer){
    const owned=[layer]
    for(const l of layers)if(owned.includes(l.parent))owned.push(l)
    return owned.map(l=>l.surface)
  }
  function release(layer) {
    const i=layers.indexOf(layer)
    if (i<0) return
    for (const child of layers.slice(i+1).reverse()) {
      if (child.parent===layer) child.detach()
    }
    layers.splice(i,1)
    layer.backdrop?.style.removeProperty('--rmx-layer-order')
    if(layer.previousOrder)layer.surface.style.setProperty('--rmx-layer-order',layer.previousOrder)
    else layer.surface.style.removeProperty('--rmx-layer-order')
    sync()
    if (layers.length===0) {
      reset()
      controller.abort()
      stacks.delete(doc)
    }
  }
  const state={layers,release,sync,branch}
  stacks.set(doc,state)
  return state
}

// A component-managed surface shares this document's dismissal stack and
// scroll lock. Its renderer owns the authored attributes and stylesheet.
export function popover(surface, options, managed=null, boundary) {
  const o={...options}
  const doc=surface.ownerDocument
  const marker=doc.createComment('popup origin')
  const portal=o.container
  const controller=new AbortController()
  const {signal}=controller
  if (portal) {
    if (portal.getRootNode()!==doc || surface.getRootNode()!==doc || surface.contains(portal))
      throw new Error('A portal needs a light DOM origin and destination')
    surface.before(marker)
    portal.append(surface)
  }
  let release,untrack,revision=0
  const layer={
    surface,boundary,options:o,open:false,leavePortal:portal?leave:null,
    inside(e) {
      if (managed) {
        const branch=stacks.get(doc)?.branch(layer)??[surface]
        return e.composedPath().some(node=>node instanceof doc.defaultView.Node && (
          branch.some(panel=>ownsFocus(panel,node)) ||
          (o.closeOnAnchorClick===false && o.target?.contains?.(node)) ||
          o.ignoreOutsideClick?.(node)===true))
      }
      return e.composedPath().includes(surface) ||
        (o.closeOnAnchorClick===false && e.composedPath().includes(o.source ?? o.target)) ||
        o.ignoreOutsideClick?.(e.composedPath()[0])===true
    },
    dismiss(request) { if (o.onHide) o.onHide(request); else hide() },
    detach() {
      layer.open=false
      revision++
      if (!managed) surface.dataset.state='closed'
      finish(false)
      queueMicrotask(()=>{ if(!signal.aborted && (!managed||o.open)) o.onHide?.() })
    }
  }
  if(!managed){
    surface.dataset.popover=''
    surface.dataset.state='closed'
    surface.hidden=true
    Object.assign(surface.style,{position:'fixed',width:'max-content'})
  }
  function show() {
    if (signal.aborted || layer.open) return
    if (!o.target) throw Error('A popover needs an anchor before opening')
    revision++
    layer.open=true
    if(managed&&surface.hasAttribute('data-open'))return
    if(!managed){
      surface.hidden=false
      surface.dataset.state='open'
    }
    surface.setAttribute('data-open','')
    if (!release) {
      if(!managed)surface.style.zIndex='calc(var(--rmx-layer-base, 0) + var(--rmx-layer-order, 0))'
      try { untrack=anchor(surface,o.target,o.position) }
      catch(error){layer.open=false;surface.removeAttribute('data-open');throw error}
      const state=stack(doc)
      layer.previousOrder=surface.style.getPropertyValue('--rmx-layer-order')
      layer.reference=o.source ?? (o.target instanceof Node ? o.target : null)
      layer.parent=state.layers.findLast(l=>ownsFocus(l.surface,layer.reference))
      // Nested, initially open portals can mount before their enclosing
      // surface. Insert the owner ahead of its existing branch in that case.
      let index=state.layers.length
      for(const [i,child] of state.layers.entries()){
        if(child===layer.parent||!ownsFocus(surface,child.reference))continue
        if(child.parent&&!ownsFocus(child.parent.surface,surface))continue
        child.parent=layer
        index=Math.min(i,index)
      }
      state.layers.splice(index,0,layer)
      release=()=>state.release(layer)
      state.sync()
    }
    queueMicrotask(()=>{if(layer.open) (managed?.showFocusTarget??o.focusOnShow)?.focus()})
  }
  function finish(restore) {
    const focus=doc.activeElement
    const owned=stacks.get(doc)?.branch(layer)??[surface]
    const returnFocus=!focus||focus===doc.body||owned.some(n=>ownsFocus(n,focus))
    const target=managed?.hideFocusTarget??o.focusOnHide
    if(release)doc.dispatchEvent(new CustomEvent('plasma:scope-close',{detail:{owned,target:target??o.source??o.target}}))
    untrack?.()
    release?.()
    untrack=release=null
    surface.removeAttribute('data-open')
    if (!managed) surface.hidden=true
    if (restore && returnFocus && (!managed||o.restoreFocusOnHide!==false)) target?.focus()
  }
  function hide(restore=o.restoreFocusOnHide!==false) {
    if (!layer.open) return
    layer.open=false
    const token=++revision
    if (!managed) surface.dataset.state='closed'
    const running=surface.getAnimations().filter(a=>a.effect?.getComputedTiming().endTime!==Infinity)
    if (!running.length) finish(restore)
    else Promise.allSettled(running.map(a=>a.finished)).then(()=>{if(revision===token) finish(restore)})
  }
  function leave(reverse) {
    const origin=portal?marker:surface
    const elements=stops(doc).filter(n=>!surface.contains(n))
    const target=reverse ? elements.findLast(n=>origin.compareDocumentPosition(n)&Node.DOCUMENT_POSITION_PRECEDING)
      : elements.find(n=>origin.compareDocumentPosition(n)&Node.DOCUMENT_POSITION_FOLLOWING)
    target?.focus()
  }
  if (portal) {
    doc.addEventListener('keydown',e=>{
      if (!layer.open || e.key!=='Tab' || e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return
      const inside=stops(surface)
      if (!inside.length) return
      if (surface.contains(e.target)) {
        if (e.target===inside[e.shiftKey?0:inside.length-1]) {
          e.preventDefault()
          leave(e.shiftKey)
        }
      } else {
        const external=stops(doc).filter(n=>!surface.contains(n))
        const from=e.shiftKey ? external.find(n=>marker.compareDocumentPosition(n)&4)
          : external.findLast(n=>marker.compareDocumentPosition(n)&2)
        if (e.target===from) {
          e.preventDefault()
          inside.at(e.shiftKey?-1:0).focus()
        }
      }
    },{signal})
  }
  if (o.open) show()
  return {
    show,hide,leave,get open(){return layer.open},
    update(patch) {
      const previous=o.open
      Object.assign(o,patch)
      if ('open' in patch && (!managed||o.open!==previous)) { if(o.open) show(); else hide(managed?true:undefined) }
    },
    destroy() {
      if (signal.aborted) return
      controller.abort()
      revision++
      layer.open=false
      if (!managed) surface.dataset.state='closed'
      finish(false)
      if (portal) marker.replaceWith(surface)
    }
  }
}

export function typeahead(node,search,signal,accept) {
  let prefix='',timer
  function clear() {clearTimeout(timer); prefix=''}
  signal.addEventListener('abort',clear,{once:true})
  node.addEventListener('focusout',e=>{if (!(e.relatedTarget instanceof Node && node.contains(e.relatedTarget))) clear()},{signal})
  node.addEventListener('keydown',e=>{
    if (accept&&!accept(e)) return
    if (e.key==='Escape') return clear()
    if (e.key==='Backspace' && prefix) prefix=prefix.slice(0,-1)
    else if (e.key.length===1 && !e.metaKey && !e.altKey && !e.ctrlKey) prefix+=e.key.toLowerCase()
    else return
    clearTimeout(timer)
    timer=setTimeout(clear,750)
    search(prefix)
  },{signal})
}

// Component contexts and the imperative controller have different option
// lifetimes. Both navigate the current registrations with identical rules.
export function listboxModel(items,current,notify) {
  const find=value=>items().find(option=>option.value===value)
  const visible=item=>item?.node?.isConnected&&!item.hidden
  const available=item=>visible(item)&&!item.disabled
  function scroll(item) {
    if(visible(item))item.node.scrollIntoView({block:'nearest',inline:'nearest'})
  }
  function move(item) {
    if (!item) return
    notify('onHighlight',item.value,item)
    scroll(item)
  }
  function navigate(direction) {
    const all=items().filter(available)
    const i=all.findIndex(item=>item.value===current().activeValue)
    if (direction==='first') move(all[0])
    if (direction==='last') move(all.at(-1))
    if (direction==='next') move(all[i+1] ?? all[0])
    // Up at the first option stays put. Up from no selection goes to the last.
    if (direction==='previous') move(i<0 ? all.at(-1) : all[i-1])
  }
  function matchSearchText(text,from=current().activeValue) {
    if (!text) return null
    const prefix=text.toLowerCase()
    const match=label=>label.toLowerCase().startsWith(prefix)
    const all=items().filter(available)
    const start=all.findIndex(item=>item.value===from)+1
    for(let i=0;i<all.length;i++){
      const option=all[(start+i)%all.length]
      const labels=option.textValue??option.label
      if(Array.isArray(labels)?labels.some(match):match(labels))return option
    }
    return null
  }
  function select(value) {
    const option=find(value)
    if (available(option)) notify('onSelect',value,option)
  }
  const ref={
    get active(){return find(current().activeValue)},get selected(){return find(current().value)},get options(){return items()},
    highlight:value=>notify('onHighlight',value,find(value)),
    matchSearchText,select,selectActive:()=>select(current().activeValue),
    navigateFirst:()=>navigate('first'),navigateLast:()=>navigate('last'),
    navigatePrevious:()=>navigate('previous'),navigateNext:()=>navigate('next'),
    highlightSearchMatch:text=>move(matchSearchText(text)),
    scrollActiveOptionIntoView:()=>scroll(find(current().activeValue))
  }
  return {ref,navigate}
}

export function bindListboxKeys(node,api,signal) {
  node.addEventListener('focus',api.scrollActiveOptionIntoView,{signal})
  const commands=new Map([['ArrowDown',api.navigateNext],['ArrowUp',api.navigatePrevious],
    ['Home',api.navigateFirst],['End',api.navigateLast],['Tab',api.navigateFirst],
    ['Enter',api.selectActive],[' ',api.selectActive]])
  node.addEventListener('keydown',e=>{
    const action=commands.get(e.key)
    if(action){e.preventDefault();action()}
  },{signal})
  typeahead(node,api.highlightSearchMatch,signal)
}

export function listbox(node,settings={}) {
  const controller=new AbortController()
  const {signal}=controller
  // All lookups and callbacks in one render use the same option objects.
  // A caller can edit the DOM and navigate before the observer's next turn.
  let registered
  const observer=new MutationObserver(refresh)
  function items() {
    if (observer.takeRecords().length || !registered) refresh()
    return registered
  }
  const o={value:node.querySelector('[aria-selected=true]')?.dataset.value ?? null,
    activeValue:node.querySelector('[data-highlighted=true]')?.dataset.value ?? null,...settings}
  function update(patch={}) {
    if (signal.aborted) return
    Object.assign(o,patch)
    observer.takeRecords()
    refresh()
  }
  function refresh() {
    // If malformed alias JSON throws, later lookups must not use stale options.
    registered=undefined
    registered=Array.from(node.querySelectorAll('[role=option]'),el=>({
      node:el,id:el.id,value:el.dataset.value,label:el.dataset.label ?? el.textContent,
      textValue:el.dataset.aliases ? JSON.parse(el.dataset.aliases) : undefined,
      get disabled(){return el.getAttribute('aria-disabled')==='true'},
      get hidden(){return el.hidden}
    }))
    for (const item of registered) {
      item.node.setAttribute('aria-selected',String(item.value===o.value))
      item.node.setAttribute('aria-disabled',String(item.disabled))
      item.node.dataset.highlighted=String(item.value===o.activeValue)
    }
  }
  const {ref:api}=listboxModel(items,()=>o,(name,value,item)=>{
    if(o[name])o[name](value,item)
    else update(name==='onSelect'?{value}:{activeValue:value})
  })
  api.update=update
  api.destroy=()=>controller.abort()
  const {select,highlight}=api
  // Fail before installing listeners if the initial markup is invalid.
  refresh()
  if (!node.hasAttribute('tabindex')) node.tabIndex=-1
  if (!node.hasAttribute('role')) node.role='listbox'
  bindListboxKeys(node,api,signal)
  for (const type of ['click','mousemove','mouseleave']) node.addEventListener(type,e=>{
    const el=e.target.closest('[role=option]')
    if (!el || el.getAttribute('aria-disabled')==='true') return
    const key=el.dataset.value
    if (type==='click') select(key)
    if (type==='mousemove' && key!==o.activeValue) highlight(key)
    if (type==='mouseleave' && key===o.activeValue && e.target===el) highlight(null)
  },{signal,capture:type==="mouseleave"})

  observer.observe(node,{childList:true,subtree:true,characterData:true,
    attributeFilter:['role','id','data-value','data-label','data-aliases']})
  signal.addEventListener('abort',()=>{
    observer.disconnect()
    registered??=[]
  })
  o.ref?.(api)
  return api
}

export class SelectChangeEvent extends Event {
  constructor({label,optionId,value}) {
    super('rmx:select-change',{bubbles:true})
    Object.assign(this,{label,optionId,value})
  }
}
export function onSelectChange(node,fn,options) {
  return subscribeUiEvent(node,'rmx:select-change',fn,options)
}
export function select(root,{container}={}) {
  const trigger=root.querySelector('button')
  const input=root.querySelector('input[type=hidden]')
  const surface=root.querySelector('[data-popover]')
  const list=surface.querySelector('[role=listbox]')
  const life=new AbortController(), {signal}=life
  let value=root.dataset.value ?? null, selecting=false
  const popup=popover(surface,{target:trigger,focusOnShow:list,focusOnHide:trigger,container,onHide:()=>close()})
  const options=listbox(list,{
    onHighlight(activeValue,item) {
      if(!popup.open) return
      options.update({activeValue})
      if(item) list.setAttribute('aria-activedescendant',item.id)
      else list.removeAttribute('aria-activedescendant')
    },
    onSelect(_,item) {if(popup.open) commit(item)}
  })
  function open() {
    if (popup.open || selecting || trigger.disabled || signal.aborted) return
    options.update({activeValue:value})
    surface.style.minWidth=trigger.offsetWidth+'px'
    popup.update({position:{placement:'left',inset:true,relativeTo:options.selected ?
      '#'+CSS.escape(options.selected.id) : '[role=option]'}})
    trigger.setAttribute('aria-expanded','true')
    popup.show()
  }
  function close(restore=true) {
    popup.hide(restore)
    trigger.setAttribute('aria-expanded','false')
  }
  function commit(item) {
    if (!item || signal.aborted || selecting) return
    const changed=value!==item.value
    value=item.value
    root.dataset.value=value
    options.update({value,activeValue:value})
    trigger.setAttribute('aria-describedby',item.id)
    list.setAttribute('aria-activedescendant',item.id)
    if (input) input.value=value
    if (popup.open) {
      selecting=true
      popup.hide()
      requestAnimationFrame(()=>requestAnimationFrame(async()=>{
        await Promise.allSettled(surface.getAnimations().filter(a=>a instanceof CSSTransition).map(a=>a.finished))
        if (!signal.aborted) {selecting=false; close()}
      }))
    }
    if (changed) queueMicrotask(()=>{
      if (!signal.aborted) trigger.dispatchEvent(new SelectChangeEvent({label:item.label,optionId:item.id,value:item.value}))
    })
  }
  trigger.addEventListener('click',open,{signal})
  trigger.addEventListener('keydown',e=>{
    if (['ArrowDown','ArrowUp'].includes(e.key)) {e.preventDefault();open()}
  },{signal})
  typeahead(trigger,text=>{
    if (!trigger.disabled && !popup.open) commit(options.matchSearchText(text,value))
  },signal)
  list.addEventListener('keydown',e=>{
    if(e.key!=='Tab'||e.target!==list||!popup.open||e.defaultPrevented||e.metaKey||e.altKey||e.ctrlKey) return
    e.stopImmediatePropagation()
    if(container){e.preventDefault();popup.leave(e.shiftKey)}
    if (container) close(false)
    else queueMicrotask(()=>close(false))
  },{capture:true,signal})
  return {open,close,options,get value(){return value},get expanded(){return popup.open||selecting},
    update({disabled}){if(disabled!==undefined){trigger.disabled=disabled;if(input)input.disabled=disabled}},
    destroy(){life.abort();options.destroy();popup.destroy()}}
}

export class ComboboxChangeEvent extends Event {
  constructor({label,value,optionId}) {
    super('rmx:combobox-change',{bubbles:true})
    Object.assign(this,{label,value,optionId})
  }
}
export function onComboboxChange(node,fn,options) {
  return subscribeUiEvent(node,'rmx:combobox-change',fn,options)
}

export function combobox(root,{container,ref}={}) {
  const field=root.querySelector('[role=combobox]')
  const input=root.querySelector('[type=hidden]')
  const surface=root.querySelector('[data-popover]')
  const list=surface.querySelector('[role=listbox]')
  const life=new AbortController(),{signal}=life
  const popup=popover(surface,{target:field,position:{placement:'bottom-start',preferStablePlacement:true},
    container,closeOnAnchorClick:false,onHide:close})
  let active=null, value=root.dataset.value ?? null, query=field.value
  let filter='', generation=0
  const options=listbox(list,{onHighlight(_,item){
    if (!popup.open) return
    active=item ?? null
    if (active) surface.dataset.showReason='nav'
    paint()
  },onSelect(_,item){
    if (!popup.open) return
    const changed=value!==item.value
    value=item.value
    query=field.value=item.label
    active=item
    if (field.ownerDocument.activeElement===field) field.select()
    surface.dataset.showReason='nav'
    paint()
    if (changed) queueMicrotask(()=>{if(!signal.aborted) notify(item)})
    close()
  }})
  const originalHidden=new WeakSet(options.options.filter(i=>i.hidden).map(i=>i.node))
  const choices=()=>options.options.filter(i=>!originalHidden.has(i.node))
  const matches=(i,text,exact=false)=>[i.textValue ?? i.label].flat().some(alias=>{
    const a=alias.toLowerCase(),q=text.toLowerCase()
    return exact ? q!=='' && a===q : a.startsWith(q)
  })
  const exact=()=>choices().find(i=>!i.disabled && matches(i,query,true))
  function notify(item) {
    field.dispatchEvent(new ComboboxChangeEvent({label:item?.label??null,value:item?.value??null,optionId:item?.id??null}))
  }
  function paint() {
    field.setAttribute('aria-expanded',String(popup.open))
    if(active) field.setAttribute('aria-activedescendant',active.id)
    else field.removeAttribute('aria-activedescendant')
    if(input) input.value=value??''
    options.update({value,activeValue:active?.value??null})
    for (const i of choices()) i.node.hidden=!matches(i,filter)
    if(field.offsetWidth) surface.style.minWidth=field.offsetWidth+'px'
  }
  function show() {
    generation++
    field.dataset.surfaceVisible='true'
    paint()
    popup.show()
    paint()
  }
  function close(){
    if (!popup.open) return
    const token=++generation
    popup.hide(false)
    field.setAttribute('aria-expanded','false')
    const finish=()=>{
      if (signal.aborted || token!==generation) return
      delete field.dataset.surfaceVisible
      active=null
      filter=''
      paint()
    }
    if (surface.dataset.showReason==='nav') {
      requestAnimationFrame(()=>requestAnimationFrame(async()=>{
        await Promise.allSettled(surface.getAnimations().filter(a=>a instanceof CSSTransition).map(a=>a.finished))
        finish()
      }))
    } else finish()
  }
  async function open(strategy='selected'){
    if (field.disabled || signal.aborted || !choices().length) return
    const match=exact()
    filter=match || !choices().some(i=>matches(i,query)) ? '' : query
    const enabled=choices().filter(i=>!i.disabled && matches(i,filter))
    const selected=enabled.find(i=>i.value===value)
    active=({'selected-or-none':selected,'selected':match??selected??enabled[0],
      'last':enabled.at(-1),'first':enabled[0]})[strategy] ?? null
    surface.dataset.showReason='nav'
    show()
    options.scrollActiveOptionIntoView()
  }
  function invalidate(){
    const changed=value!==null
    value=null
    active=null
    if (changed) notify(null)
  }
  function endText() {field.setSelectionRange(field.value.length,field.value.length)}
  if (field.value) endText()
  function cancel() {
    if (!exact()) {
      query=field.value=''
      if (!popup.open) filter=''
      invalidate()
    }
    paint()
    close()
  }
  field.addEventListener('input',()=>{
    generation++
    query=field.value
    surface.dataset.showReason='hint'
    invalidate()
    const wasOpen=popup.open
    if(query || !wasOpen) filter=query
    if(query && choices().some(i=>matches(i,query))) show()
    else {
      if (!wasOpen) filter=''
      popup.hide(false)
      delete field.dataset.surfaceVisible
      paint()
    }
  },{signal})
  field.addEventListener('blur',()=>{
    const item=exact()
    if (!item) return cancel()
    const changed=value!==item.value
    value=item.value
    active=item
    if (changed) notify(item)
    if (popup.open) paint()
    close()
  },{signal})
  field.addEventListener('click',()=>{
    if(!popup.open) {endText(); open('selected-or-none')}
  },{signal})
  field.addEventListener('keydown',e=>{
    if (e.isComposing || e.keyCode===229) return
    const down=e.key==='ArrowDown'
    if (down || e.key==='ArrowUp') {
      e.preventDefault()
      endText()
      if (!popup.open) open(exact() ? 'selected' : down?'first':'last')
      else if (down) options.navigateNext()
      else options.navigatePrevious()
    } else if (e.key==='Enter' && popup.open) {
      e.preventDefault()
      options.selectActive()
    } else if(e.key==='Escape' && (popup.open || query)) {
      e.preventDefault()
      cancel()
    }
  },{signal})
  list.addEventListener('pointerdown',e=>{
    if(e.button===0 && e.target.closest('[role=option]')) e.preventDefault()
  },{signal})
  paint()
  const api={open,close,get id(){return list.id}, get activeOptionId(){return active?.id??null},
    get isOpen(){return popup.open},get value(){return value},get label(){return options.selected?.label||null},
    get inputText(){return query},destroy(){life.abort(); options.destroy(); popup.destroy()}}
  ref?.(api)
  return api
}

// Group timing is independent from the lifetimes of individual triggers.
export function tooltipGroup(options={}){
  const {delay=600,closeDelay=0}=options
  let current,previous,timer
  return {
    delay,closeDelay,
    get warm(){return !!(current||previous)},
    join(tip){
      if(current===tip)return
      clearTimeout(timer)
      const old=current??previous
      previous=null
      current=tip
      if(old&&old!==tip)old.replace()
    },
    leave(tip){
      if(current!==tip)return
      current=null
      previous=tip
      timer=setTimeout(()=>{previous=null},options.timeout??400)
    },
    destroy(){clearTimeout(timer);current=previous=null}
  }
}
export class TooltipOpenChangeEvent extends Event{
  constructor(open,reason){
    super('rmx:tooltip-open-change',{bubbles:true})
    Object.assign(this,{open,reason})
  }
}
export function onTooltipOpenChange(node,fn,options){
  return subscribeUiEvent(node,'rmx:tooltip-open-change',fn,options)
}

// A point is in the approach corridor if the ray beyond it from the
// pointer's initial position intersects the padded destination rectangle.
function approaching(start,point,box){
  if(point.x===start.x&&point.y===start.y)return true
  let min=1,max=Infinity
  for(const [axis,lo,hi] of [['x',box.left-8,box.right+8],['y',box.top-8,box.bottom+8]]){
    const d=point[axis]-start[axis]
    if(!d){
      if(start[axis]<lo||start[axis]>hi)return false
    }else{
      const a=(lo-start[axis])/d,b=(hi-start[axis])/d
      min=Math.max(min,Math.min(a,b))
      max=Math.min(max,Math.max(a,b))
    }
  }
  return min<=max
}
export function watchApproach(from,to,e,close,menu=false){
  if(e.pointerType&&e.pointerType!=='mouse'||!from.isConnected||!to.isConnected)return close()
  if(e.relatedTarget instanceof Node&&to.contains(e.relatedTarget))return
  const src=from.getBoundingClientRect(),box=to.getBoundingClientRect()
  const dx=box.x+box.width/2-src.x-src.width/2,dy=box.y+box.height/2-src.y-src.height/2
  const horizontal=Math.abs(dx)>=Math.abs(dy)
  const distance=p=>Math.hypot(Math.max(0,box.left-p.x,p.x-box.right),Math.max(0,box.top-p.y,p.y-box.bottom))
  if(!src.width||!src.height||!box.width||!box.height||!distance(e)||
    (horizontal?(e.x-src.x-src.width/2)*(dx>=0?1:-1):(e.y-src.y-src.height/2)*(dy>=0?1:-1))<0)return close()
  const listen=new AbortController()
  const max=setTimeout(expire,300)
  let stall=setTimeout(expire,120),last=e,misses=0
  function stop(){clearTimeout(stall);clearTimeout(max);listen.abort()}
  function expire(){stop();close()}
  function track(move){
    if(move===last||listen.signal.aborted)return
    if(move.type!=='pointermove')return expire()
    if(menu&&move.target instanceof Node&&to.contains(move.target))return expire()
    if(!menu&&(move.composedPath().includes(to)||move.composedPath().includes(from))){stop();return}
    if(move.pointerType&&move.pointerType!=='mouse')return expire()
    if(!to.isConnected||!distance(move)||!approaching(e,move,box))return expire()
    if(last.x!==move.x||last.y!==move.y){
      clearTimeout(stall)
      stall=setTimeout(expire,120)
    }
    misses=distance(last)-distance(move)>=.5?0:misses+1
    last=move
    if(misses>=2)expire()
  }
  from.ownerDocument.addEventListener('pointermove',track,{capture:true,signal:listen.signal})
  if(menu)stop.accepts=move=>{track(move);return listen.signal.aborted}
  return stop
}
function pointArrow(tip,trigger,arrow,padding){
  const side=(tip.dataset.anchorPlacement??'top').split('-')[0]
  const vertical=side==='top'||side==='bottom'
  const [axis,len]=vertical?['left','width']:['top','height']
  const box=tip.getBoundingClientRect(),ref=trigger.getBoundingClientRect()
  const size=vertical?'Width':'Height'
  const scale=tip['offset'+size]?box[len]/tip['offset'+size]:1
  const extent=arrow['offset'+size]
  const ideal=(ref[axis]+ref[len]/2-box[axis])/scale-tip[vertical?'clientLeft':'clientTop']-extent/2
  const at=Math.max(padding,Math.min(ideal,tip['client'+size]-extent-padding))
  arrow.dataset.side=side
  arrow.style[axis]=at+'px'
  arrow.style[vertical?'top':'left']=''
  arrow.toggleAttribute('data-uncentered',Math.abs(ideal-at)>.5)
}

// One open session owns the geometry observers and the layer registration.
// Both the standalone controller and component host retain it through exit.
function mountHint(trigger,popup,config,owner){
  const doc=popup.ownerDocument
  popup.setAttribute('data-open','')
  const position={...config.position,placement:config.position?.placement??'top'}
  let clear
  try { clear=anchor(popup,trigger,position) }
  catch(error){popup.removeAttribute('data-open');throw error}
  function point(){
    const arrow=config.arrow
    if(arrow&&popup.hasAttribute('data-open'))pointArrow(popup,trigger,arrow,config.padding??5)
  }
  const resized=new ResizeObserver(point),changed=new MutationObserver(point)
  resized.observe(popup)
  changed.observe(popup,{attributeFilter:['data-anchor-placement','style']})
  point()
  const state=stack(doc)
  const layer={
    surface:popup,reference:trigger,options:{passThroughClicks:true},
    previousOrder:popup.style.getPropertyValue('--rmx-layer-order'),
    parent:state.layers.findLast(l=>ownsFocus(l.surface,trigger)),
    get open(){return owner.open},
    dismiss:owner.dismiss,detach:owner.detach
  }
  state.layers.push(layer)
  state.sync()
  const outside=e=>{
    if(!e.composedPath().includes(trigger)&&!e.composedPath().includes(popup))owner.outside()
  }
  doc.addEventListener('pointerdown',outside,true)
  return {
    approach:(event,close)=>watchApproach(trigger,popup,event,close),
    destroy(){
      clear()
      resized.disconnect()
      changed.disconnect()
      doc.removeEventListener('pointerdown',outside,true)
      state.release(layer)
    }
  }
}

export function tooltip(trigger,popup,options={},owner){
  if(owner)return mountHint(trigger,popup,options,owner)
  const config={...options}
  const {group,arrow}=config
  const doc=trigger.ownerDocument
  const controller=new AbortController(),{signal}=controller
  const listen=(n,type,fn)=>n.addEventListener(type,fn,{signal})
  let value=config.defaultOpen===true,shown=false,instant=false,timer,stop,teardown,epoch=0
  let hovered=false,suppress=false,returning=false
  popup.tabIndex=-1
  popup.hidden=true
  Object.assign(popup.style,{position:'fixed',width:'max-content',zIndex:'calc(var(--rmx-layer-base, 0) + var(--rmx-layer-order, 0))'})
  if(arrow){
    arrow.setAttribute('aria-hidden','true')
    Object.assign(arrow.style,{position:'absolute',pointerEvents:'none'})
  }
  const layer={
    get open(){return shown},
    replace(){if(shown)request(false,'group',true);else {instant=true;finish()}},
    dismiss(){dismiss('escape-key')},
    outside(){request(false,'outside-press')},
    detach(){
      finish()
      if(shown)request(false,trigger.contains(doc.activeElement)?'trigger-focus':'trigger-hover')
    }
  }
  function cancel(){clearTimeout(timer);stop?.();stop=null}
  function finish(){
    epoch++
    teardown?.destroy()
    teardown=null
    popup.removeAttribute('data-open')
    popup.hidden=true
  }
  function display(){
    if(teardown)return
    popup.hidden=false
    teardown=mountHint(trigger,popup,config,layer)
  }
  function render(){
    const next=!config.disabled&&(config.open??value)
    popup.dataset.state=trigger.dataset.state=next?'open':'closed'
    popup.toggleAttribute('data-instant',instant)
    if(next===shown)return
    shown=next
    const id=++epoch
    if(shown){
      group?.join(layer)
      display()
    }else{
      group?.leave(layer)
      const pending=instant?[]:popup.getAnimations().filter(a=>Number.isFinite(a.effect?.getComputedTiming().endTime))
      if(!pending.length)finish()
      else Promise.allSettled(pending.map(a=>a.finished)).then(()=>{if(epoch===id)finish()})
    }
  }
  function request(open,reason,quick=false,force=false){
    cancel()
    if(signal.aborted||open&&config.disabled||!force&&open===shown)return
    if(config.open===undefined)value=open
    instant=quick
    render()
    config.onOpenChange?.(open,reason)
    trigger.dispatchEvent(new TooltipOpenChangeEvent(open,reason))
  }
  function dismiss(reason){
    if(hovered||trigger.contains(doc.activeElement))suppress=true
    request(false,reason)
  }
  function schedule(open){
    cancel()
    const delay=open?config.delay??group?.delay??600:config.closeDelay??group?.closeDelay??0
    if(delay>0)timer=setTimeout(()=>request(open,'trigger-hover'),delay)
    else request(open,'trigger-hover')
  }
  function blur(e){
    if(e.relatedTarget instanceof Node&&(trigger.contains(e.relatedTarget)||popup.contains(e.relatedTarget)))return
    suppress=false
    request(false,'trigger-focus')
  }
  for(const target of [trigger,popup]){
    listen(target,'pointerenter',e=>{
      if(e.pointerType==='touch')return
      hovered=true
      if(suppress||config.disabled)return
      if(shown)cancel()
      else if(group?.warm)request(true,'trigger-hover',true)
      else schedule(true)
    })
    listen(target,'pointerleave',e=>{
      if(e.pointerType==='touch')return
      if(target===popup&&e.relatedTarget instanceof Node&&trigger.contains(e.relatedTarget))return
      hovered=suppress=false
      cancel()
      if(!shown)return
      if(target===popup)schedule(false)
      else stop=watchApproach(trigger,popup,e,()=>schedule(false))
    })
  }
  listen(doc.defaultView,'blur',()=>{if(doc.activeElement===trigger&&!shown)returning=true})
  listen(trigger,'focus',()=>{
    if(returning){returning=false;return}
    if(trigger.matches(':focus-visible')&&!suppress)request(true,'trigger-focus')
  })
  listen(trigger,'blur',blur)
  listen(popup,'focusout',blur)
  listen(trigger,'pointerdown',e=>e.pointerType==='touch'?request(false,'trigger-press'):dismiss('trigger-press'))
  render()
  return {
    get open(){return shown},
    get instant(){return instant},
    show:reason=>request(true,reason),hide:reason=>request(false,reason),dismiss,
    update(props){
      if(signal.aborted)return
      const before=shown
      Object.assign(config,props)
      if(config.disabled)cancel()
      render()
      if(before&&config.disabled&&(config.open??value))queueMicrotask(()=>{
        if(config.disabled&&(config.open??value))request(false,'disabled',false,true)
      })
    },
    destroy(){
      controller.abort()
      cancel()
      if(shown)group?.leave(layer)
      shown=false
      finish()
    }
  }
}

// Focus and background ownership follow the open dialog branch. A shared
// document stack also knows about detached popups within that branch.
export class DialogChangeEvent extends Event{
  constructor(open,reason,sourceEvent){
    super('rmx:dialog-change',{bubbles:true,cancelable:true})
    Object.assign(this,{open,reason,sourceEvent})
  }
}
export function onDialogChange(node,fn,options){
  return subscribeUiEvent(node,'rmx:dialog-change',fn,options)
}
const shields=new WeakMap()
const ownedGuards=new WeakMap()
// Let the browser perform sequential navigation (including shadow trees
// and controls it skips). Redirect only once a boundary is crossed.
function syncGuards(doc,guards,branch){
  const surfaces=branch.map(l=>l.surface).filter(n=>n.isConnected)
  for(const [root,pair] of guards)if(!surfaces.includes(root)){
    const release=ownedGuards.get(pair)
    if(release)release()
    else for(const guard of pair)guard.remove()
    guards.delete(root)
  }
  for(const root of surfaces){
    if(!guards.has(root)){
      // Component surfaces already have guards at their rendered boundary.
      // Install the same focus routing without moving or duplicating the DOM.
      const boundary=branch.find(l=>l.surface===root)?.boundary
      const life=boundary&&new AbortController()
      const pair=[true,false].map(before=>{
        const guard=boundary?.guards[before?0:1]??doc.createElement('span')
        if(!boundary){
          guard.tabIndex=0
          guard.dataset.rmxFocusGuard=''
          const view=doc.defaultView
          if(/^(Mac|iP|iOS)/.test(view.navigator.platform)&&view.CSS.supports('-webkit-backdrop-filter','none'))
            guard.setAttribute('role','button')
          else guard.setAttribute('aria-hidden','true')
          guard.style.cssText='position:fixed;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);pointer-events:none'
        }
        guard.addEventListener('focus',e=>{
          // A nested portal can already have routed focus to its origin.
          if(boundary&&doc.activeElement!==guard)return
          const layers=stacks.get(doc)?.layers??[]
          const index=layers.findLastIndex(l=>l.dialog&&l.modal)
          if(index<0)return
          const exiting=dialogContains(root,e.relatedTarget)
          // Native Tab navigation can skip controls inside a portal. Return
          // to its declaration before wrapping through the modal's controls.
          if(exiting){
            layers.find(l=>l.surface===root)?.leavePortal?.(before)
            if(doc.activeElement!==guard)return
          }
          const backwards=before===exiting
          const nodes=dialogStops(doc,true)
          if(backwards)nodes.reverse()
          const at=nodes.indexOf(guard)
          // The portal has its own place in the order at its declaration.
          // Do not count its transported buttons again at the destination.
          const inline=layers.slice(index).filter(layer=>!layer.leavePortal)
          const inside=n=>!n.hasAttribute('data-rmx-focus-guard')&&
            inline.some(l=>dialogContains(l.surface,n))
          const destination=nodes.slice(at+1).find(inside)??nodes.find(inside)??layers[index].surface
          destination.focus()
          destination.scrollIntoView({block:'nearest',inline:'nearest'})
        },{signal:life?.signal})
        return guard
      })
      if(boundary){
        boundary.trap(true)
        ownedGuards.set(pair,()=>{life.abort();boundary.trap(false)})
      }
      guards.set(root,pair)
    }
    if(ownedGuards.has(guards.get(root)))continue
    const [left,right]=guards.get(root)
    if(root.previousSibling!==left)root.before(left)
    if(root.nextSibling!==right)root.after(right)
  }
}
function syncBackground(doc){
  let state=shields.get(doc)
  const layers=stacks.get(doc)?.layers??[]
  const trap=layers.findLastIndex(l=>l.dialog&&l.modal)
  const block=layers.findLastIndex(l=>l.dialog&&l.modal===true)
  if(!state){
    if(trap<0)return
    state={guards:new Map(),observer:new MutationObserver(()=>syncBackground(doc)),restore:new Map()}
    shields.set(doc,state)
  }
  const {restore,observer}=state
  observer.disconnect()
  syncGuards(doc,state.guards,trap<0?[]:layers.slice(trap))
  function attr(node,name,value){
    if(value==null)node.removeAttribute(name)
    else node.setAttribute(name,value)
  }
  const roots=[doc.body]
  for(const root of roots)for(const n of root.querySelectorAll('*'))if(n.shadowRoot)roots.push(n.shadowRoot)
  const exemptions=roots.flatMap(root=>[...root.querySelectorAll('[aria-live]:not([aria-live=off]),[role=alert],[role=status],[role=log],[data-plasma-notices]')])
  function outside(start){
    const excluded=new Set()
    if(start<0)return excluded
    const allowed=new Set([...exemptions,...[...state.guards.values()].flat(),...layers.slice(start).flatMap(l=>[l.surface,l.backdrop]).filter(Boolean)])
    const ancestors=new Set()
    for(let node of allowed){
      while(node){
        node=node.parentNode??node.host
        if(node)ancestors.add(node)
      }
    }
    function walk(parent){
      for(const node of parent.children){
        if(allowed.has(node))continue
        if(!ancestors.has(node))excluded.add(node)
        else{
          walk(node)
          if(node.shadowRoot)walk(node.shadowRoot)
        }
      }
    }
    walk(doc.body)
    return excluded
  }
  const hidden=outside(trap),inert=block===trap?hidden:outside(block)
  for(const [node,[prev,aria]] of restore){
    if(hidden.has(node)||inert.has(node))continue
    attr(node,'inert',prev)
    attr(node,'aria-hidden',aria)
    restore.delete(node)
  }
  for(const node of new Set([...hidden,...inert])){
    if(!restore.has(node))restore.set(node,[node.getAttribute('inert'),node.getAttribute('aria-hidden')])
    attr(node,'inert',inert.has(node)?'':restore.get(node)[0])
    attr(node,'aria-hidden','true')
  }
  if(trap<0)shields.delete(doc)
  else for(const root of roots)observer.observe(root,{subtree:true,childList:true,attributeFilter:['aria-hidden','inert']})
}
// A focus event is retargeted to the shadow host outside its tree.
// Keep the actual control so Tab, dismissal and focus recovery agree.
function dialogFocus(doc){
  let active=doc.activeElement
  while(active?.shadowRoot?.activeElement)active=active.shadowRoot.activeElement
  return active
}
function dialogContains(root,node){
  for(let current=node;current;current=current.assignedSlot??current.parentNode??current.host){
    if(current===root)return true
  }
  return false
}
function focusCandidates(root,all=false,observe) {
  // Shadow roots and slots each own a tab order. Visit distributed children
  // at their slot and keep positive indices local to that scope.
  function scope(stack) {
    const items=[],priority=[]
    function add(node,value) {
      if (!all&&node.tabIndex>0) priority.push([node.tabIndex,value])
      else items.push(value)
    }
    while (stack.length) {
      const node=stack.pop()
      if (node.inert) continue
      if (node!==root&&tabStop(node,all)) add(node,node)
      const shadow=node.shadowRoot
      if (shadow&&(all||(Number.parseInt(node.getAttribute('tabindex'),10)||0)>=0)) {
        observe?.(shadow)
        add(node,scope(Array.from(shadow.children).reverse()))
      } else if (node.localName==='slot'&&node.assignedElements) {
        const slot=node.assignedElements()
        add(node,scope((slot.length?slot:Array.from(node.children)).reverse()))
      } else {
        for (let child=node.lastElementChild;child;child=child.previousElementSibling) stack.push(child)
      }
    }
    if (priority.length) return priority.sort((a,b)=>a[0]-b[0]).map(pair=>pair[1]).concat(items).flat()
    return items.flat()
  }
  observe?.(root)
  return scope([root])
}
function dialogStops(root,includeGuards=false){
  const nodes=focusCandidates(root)
  return includeGuards?nodes:nodes.filter(node=>!node.hasAttribute('data-rmx-focus-guard'))
}
const dialogLayers=new WeakMap()
export function dialog(surface,options={},managed){
  const context=managed?.owner
  const doc=surface.ownerDocument
  const settings={...options}
  const requested=surface.dataset.dialog
  settings.modal??=requested==='false'?false:requested==='trap-focus'?'trap-focus':true
  const parent=context?undefined:dialogLayers.get(settings.parent)??dialogLayers.get(surface.parentElement?.closest('[role=dialog]'))
  let backdrop=context?context.backdrop:settings.backdrop??doc.getElementById(surface.id+'-backdrop')
  const triggers=context?[]:settings.triggers??[...doc.querySelectorAll('[aria-haspopup=dialog]')].filter(n=>n.getAttribute('aria-controls')===surface.id)
  const children=new Set()
  const controller=new AbortController(),{signal}=controller
  const bind=(node,type,fn)=>node.addEventListener(type,fn,{signal})
  const homes=[]
  let targets=[surface,backdrop].filter(Boolean)
  if(settings.container){
    if(targets.some(node=>node.contains(settings.container)||node.getRootNode()!==doc)||settings.container.getRootNode()!==doc)
      throw Error('A dialog portal requires a connected light DOM destination')
    for(const node of targets){
      const mark=doc.createComment('dialog origin')
      node.before(mark)
      homes.push([node,mark])
      settings.container.append(node)
    }
  }
  const origin=homes[0]?.[1]??surface
  let internal=settings.defaultOpen??false,open=false,previous,opener,closing,stackState,version=0,last,depth=0
  function nested(){
    depth=0
    if(open)for(const child of children)if(child.open)depth=Math.max(depth,child.depth+1)
    surface.style.setProperty('--dialog-open-descendant-depth',String(depth))
    surface.toggleAttribute('data-child-dialog-open',!!depth)
    parent?.nested()
  }
  function focus(node){
    if(!node?.isConnected||node.closest('[inert]'))return false
    node.focus({preventScroll:true})
    return dialogFocus(doc)===node
  }
  function resolve(option){
    const value=typeof option==='function'?option():option
    return value===false||value instanceof doc.defaultView.HTMLElement?value:null
  }
  function branch(){
    const all=stackState?.layers??[]
    return all.slice(all.indexOf(layer)).map(l=>l.surface)
  }
  const contains=node=>branch().some(root=>dialogContains(root,node))
  const owner=()=>stackState?.layers.findLast(l=>l.dialog)
  const trap=()=>stackState?.layers.findLast(l=>l.dialog&&l.modal)
  // Returning focus to the panel when a focused control disappears also
  // applies to non-modal dialogs, which have no background shield observer.
  let activeModal
  const removed=context&&new doc.defaultView.MutationObserver(()=>{
    if(!open||!last||contains(last)||owner()!==layer)return
    const active=dialogFocus(doc)
    if(!active||active===doc.body||contains(active))focus(surface)
  })
  const layer={
    dialog:true,surface,get backdrop(){return backdrop},options:settings,children,nested,
    boundary:managed?.boundary,
    get depth(){return depth},get open(){return open},get modal(){return settings.modal},
    inside:e=>e.composedPath().includes(surface)||context?.isTrigger(e.target)||triggers.some(t=>e.composedPath().includes(t))||e.composedPath().includes(opener),
    dismiss:({reason},e)=>request(false,reason,e),
    detach(){if(open)request(false,'programmatic');finish(false)},
    refresh(){if(owner()===layer)syncBackground(doc)},
    render
  }
  dialogLayers.set(surface,layer)
  parent?.children.add(layer)
  function finish(restore){
    if(!stackState)return
    removed?.disconnect()
    const scope=stackState
    const owned=contains(dialogFocus(doc))||dialogFocus(doc)===doc.body
    const returning=restore&&closing!=='focus-out'&&!(settings.modal===false&&closing==='outside-click')
    const target=returning?(resolve(settings.finalFocus)??context?.hideFocusTarget??settings.focusOnHide):false
    doc.dispatchEvent(new CustomEvent('plasma:scope-close',{
      detail:{owned:scope.branch(layer),target:target??opener??previous}
    }))
    stackState=null
    scope.release(layer)
    syncBackground(doc)
    for(const node of targets){
      if(!context)node.hidden=true
      node.removeAttribute('data-open')
    }
    if(target!==false&&(owned||target))focus(target??opener??previous)
  }
  function paint(){
    settings.lockScroll=settings.stopOutsideClickPropagation=settings.modal===true
    if(context)return
    for(const node of [...targets,...triggers])node.dataset.state=open?'open':'closed'
    for(const t of triggers){
      t.setAttribute('aria-controls',surface.id)
      t.setAttribute('aria-haspopup','dialog')
      t.setAttribute('aria-expanded',String(open))
    }
    for(const node of targets)node.toggleAttribute('data-nested',!!parent)
    if(settings.modal===false)surface.removeAttribute('aria-modal')
    else surface.setAttribute('aria-modal','true')
    nested()
  }
  function render(event){
    if(signal.aborted)return
    if(context){
      if(backdrop!==context.backdrop){
        backdrop?.style.removeProperty('--rmx-layer-order')
        backdrop=context.backdrop
        targets=[surface,backdrop].filter(Boolean)
        if(surface.hasAttribute('data-open'))backdrop?.setAttribute('data-open','')
      }
      opener=context.trigger
      event=context.openingEvent
      closing=context.closingReason
    }
    if(parent&&!parent.open&&open)internal=false
    const next=(settings.open??internal)&&(!parent||parent.open)
    const changed=next!==open,modeChanged=activeModal!==settings.modal
    activeModal=settings.modal
    open=next
    paint()
    if(!changed){
      stackState?.sync()
      if(open&&(!context||modeChanged)&&trap()===layer&&!contains(dialogFocus(doc))&&!doc.activeElement?.closest('[data-plasma-notices]')){
        if(!contains(last)||!focus(last))focus(surface)
      }
      return
    }
    const revision=++version
    if(open){
      for(const node of targets){
        if(!context)node.hidden=false
        node.setAttribute('data-open','')
      }
      if(!stackState){
        previous=dialogFocus(doc)
        last=null
        removed?.observe(surface,{childList:true,subtree:true})
        stackState=stack(doc)
        layer.previousOrder=surface.style.getPropertyValue('--rmx-layer-order')
        layer.parent=parent??stackState.layers.findLast(l=>dialogContains(l.surface,opener??context?.parentSurface))
        stackState.layers.push(layer)
        stackState.sync()
        const initial=resolve(settings.initialFocus)??context?.showFocusTarget??settings.focusOnShow
        if(initial!==false){
          const target=initial??(event?.pointerType==='touch'?surface:dialogStops(surface)[0])
          focus(target??surface)
          if(!contains(dialogFocus(doc)))focus(surface)
        }
      }
    }
    for(const child of children)child.render()
    const pending=targets.flatMap(node=>node.getAnimations()).filter(a=>Number.isFinite(a.effect?.getComputedTiming().endTime))
    Promise.allSettled(pending.map(a=>a.finished)).then(()=>{
      if(signal.aborted||revision!==version)return
      if(!open)finish(true)
      if(!parent||parent.open)settings.onOpenChangeComplete?.(open)
    })
  }
  function request(next,reason,source,trigger){
    if(context)return context.request(next,reason,source,trigger)
    if(next===open||signal.aborted)return false
    const event=new DialogChangeEvent(next,reason,source)
    surface.dispatchEvent(event)
    settings.onOpenChange?.(next,event)
    if(event.defaultPrevented)return false
    closing=next?null:reason
    if(next)opener=trigger
    if(settings.open===undefined){internal=next;render(source)}
    return true
  }
  if(!context)for(const node of targets){
    node.hidden=true
    node.style.zIndex='calc(var(--rmx-layer-base, 0) + var(--rmx-layer-order, 0))'
  }
  const enabled=(node,event)=>!event.defaultPrevented&&!node.disabled&&node.getAttribute('aria-disabled')!=='true'
  for(const t of triggers)bind(t,'click',e=>{if(enabled(t,e))request(!open,'trigger',e,t)})
  if(!context)bind(surface,'click',e=>{
    const close=e.target.closest('[data-close]')
    if(close&&close.closest('[role=dialog],[role=alertdialog]')===surface&&enabled(close,e))request(false,'close',e)
  })
  bind(doc,'focusin',e=>{
    if(!open||e.target.closest('[data-plasma-notices]'))return
    const active=dialogFocus(doc)
    if(contains(active)){last=active;return}
    if(trap()===layer){
      if(!contains(last)||!focus(last))focus(surface)
    }else if(owner()===layer&&!settings.modal&&settings.closeOnOutsideClick!==false&&!context?.isTrigger(e.target)&&!triggers.some(t=>t.contains(e.target))){
      request(false,'focus-out',e)
    }
  })
  bind(doc,'keydown',e=>{
    if(!open||e.key!=='Tab'||e.altKey||e.ctrlKey||e.metaKey||e.defaultPrevented||e.target.closest('[data-plasma-notices]'))return
    const active=dialogFocus(doc)
    if(trap()===layer){
      const choices=dialogStops(doc).filter(contains)
      if(!choices.length){
        e.preventDefault()
        focus(surface)
      }
    }else if(owner()===layer&&homes.length&&!settings.modal){
      const choices=dialogStops(surface)
      const external=dialogStops(doc).filter(n=>!contains(n))
      const left=external.findLast(n=>origin.compareDocumentPosition(n)&2)
      const right=external.find(n=>origin.compareDocumentPosition(n)&4)
      if(active===choices.at(e.shiftKey?0:-1)){
        e.preventDefault()
        focus(e.shiftKey?left:right)
      }else if(active===(e.shiftKey?right:left)){
        e.preventDefault()
        focus(choices.at(e.shiftKey?-1:0)??surface)
      }
    }
  })
  render()
  const api={
    get open(){return open},show(trigger){request(true,'programmatic',undefined,trigger)},
    close(){request(false,'programmatic')},update(patch){Object.assign(settings,patch);render()},
    destroy(){
      if(signal.aborted)return
      controller.abort()
      version++
      open=internal=false
      paint()
      finish(true)
      parent?.children.delete(layer)
      dialogLayers.delete(surface)
      for(const [node,mark] of homes)mark.replaceWith(node)
    }
  }
  settings.ref?.(api)
  return api
}

// Free text stays a valid value even when no suggestion matches. The query
// lifetime belongs to the edit, not the visibility of the popup.
export class AutocompleteValueChangeEvent extends Event{
  constructor({value,reason}){
    super('rmx:autocomplete-value-change',{bubbles:true})
    Object.assign(this,{value,reason})
  }
}
export class AutocompleteQueryChangeEvent extends Event{
  constructor({query,signal}){
    super('rmx:autocomplete-query-change',{bubbles:true})
    Object.assign(this,{query,signal})
  }
}
export function onAutocompleteValueChange(node,fn,options){
  return subscribeUiEvent(node,'rmx:autocomplete-value-change',fn,options)
}
export function onAutocompleteQueryChange(node,fn,options){
  return subscribeUiEvent(node,'rmx:autocomplete-query-change',fn,options)
}
export function autocomplete(root,options={}){
  const o={...options}
  const field=root.querySelector('[role=combobox]')
  const clear=root.querySelector('[data-clear]')
  const surface=root.querySelector('[data-popover]')
  const list=surface.querySelector('[role=listbox]')
  const status=root.querySelector('[role=status]')
  const lifetime=new AbortController(),{signal}=lifetime
  const listen=(node,type,fn)=>node?.addEventListener(type,fn,{signal})
  let local=o.defaultValue??field.defaultValue,visible=o.defaultOpen??false
  let highlighted=null,preview=null,query='',search,composing=false
  let pending=false,auto=false,strategy=null,back=false
  const blocked=()=>field.disabled||field.readOnly
  const value=()=>o.value??local
  const open=()=>!blocked()&&(o.open??visible)
  const popup=popover(surface,{target:field,container:o.container,position:{
    placement:'bottom-start',preferStablePlacement:true,...o.position},
    closeOnAnchorClick:false,ignoreOutsideClick:n=>clear?.contains(n),
    onHide:req=>close(req?.reason==='escape-key'?'escape-key':'outside-click')})
  const box=listbox(list,{value:null,onHighlight(_,item){
    if(!open())return
    preview=null
    mark(item,'pointer')
    sync()
  },onSelect(next){
    if(!open()||blocked())return
    abort('AbortError')
    commit(next,'option-select')
    close('option-select')
  }})
  const items=()=>box.options.filter(i=>i.node.isConnected&&!i.hidden)
  const enabled=()=>items().filter(i=>!i.disabled)
  const canShow=()=>!blocked()&&(items().length>0||
    [...surface.children].some(c=>c!==list&&!c.hidden&&c.textContent.trim()))
  function abort(name){
    search?.abort(new DOMException('',name))
    search=null
  }
  function setQuery(text){
    if(text===query)return
    query=text
    abort('EventReentry')
    search=new AbortController()
    const event=new AutocompleteQueryChangeEvent({query,signal:search.signal})
    o.onQueryChange?.(text,event.signal)
    field.dispatchEvent(event)
  }
  function commit(text,reason){
    const changed=value()!==text
    preview=null
    if(o.value===undefined)local=text
    if(field.value!==text)field.value=text
    if(changed){
      o.onValueChange?.(text,reason)
      field.dispatchEvent(new AutocompleteValueChangeEvent({value:text,reason}))
    }
  }
  function mark(item,reason){
    const before=highlighted?.value??null
    highlighted=item??null
    if(highlighted)back=false
    const after=highlighted?.value??null
    if(before!==after)o.onHighlightChange?.(after,reason)
  }
  function activate(which){
    const all=enabled()
    const item=which==='last'?all.at(-1):which==='first'||o.autoHighlight==='always'?all[0]:null
    mark(item,which!=='none'?'keyboard':item?'auto':'none')
    if(item&&which!=='none'&&o.inlinePreview)preview=item.value
  }
  function cancel(){pending=auto=false;strategy=null}
  function close(reason='programmatic'){
    if(reason!=='empty')cancel()
    if(open()){
      if(reason!=='option-select')preview=null
      back=false
      if(o.open===undefined)visible=false
      o.onOpenChange?.(false,reason)
    }
    sync()
  }
  function show(which='none',reason='programmatic'){
    if(!canShow()||signal.aborted)return
    const was=open()
    back=false
    if(o.open===false){
      strategy=which
      o.onOpenChange?.(true,reason)
      return
    }
    if(o.open===undefined)visible=true
    activate(which)
    if(!was)o.onOpenChange?.(true,reason)
    sync()
    box.scrollActiveOptionIntoView()
  }
  function width(){
    if(field.offsetWidth)surface.style.setProperty('--autocomplete-input-width',field.offsetWidth+'px')
  }
  function side(){
    if(open())field.dataset.popoverSide=surface.dataset.anchorPlacement?.split('-')[0]??'bottom'
    else delete field.dataset.popoverSide
  }
  let inactive=blocked()
  function sync(){
    if(signal.aborted)return
    if(!inactive&&blocked()){
      cancel()
      preview=null
      mark(null,'none')
      if(o.open??visible){
        if(o.open===undefined)visible=false
        o.onOpenChange?.(false,field.disabled?'disabled':'programmatic')
      }
    }
    inactive=blocked()
    if(pending&&!open()&&canShow()){
      pending=false
      if(o.open===undefined)visible=true
      else strategy='none'
      o.onOpenChange?.(true,'input')
    }
    if(open()&&!canShow()&&o.open===undefined){
      mark(null,'none')
      if(value()!=='')pending=true
      visible=false
      o.onOpenChange?.(false,'empty')
    }
    if(open()){
      if(strategy!==null){activate(strategy);strategy=null}
      const all=enabled()
      if(highlighted){
        const found=all.find(i=>i.value===highlighted.value)
        if(!found)preview=null
        mark(found,'none')
      }
      if((auto||o.autoHighlight==='always'&&!back)&&!highlighted&&all.length){
        mark(all[0],'auto')
        auto=false
      }
      width()
      popup.show()
    }else{
      mark(null,'none')
      preview=null
      popup.hide(false)
    }
    if(!composing&&field.value!==(preview??value()))field.value=preview??value()
    field.setAttribute('aria-expanded',String(open()))
    field.setAttribute('aria-autocomplete',o.inlinePreview?'both':'list')
    if(highlighted)field.setAttribute('aria-activedescendant',highlighted.id)
    else field.removeAttribute('aria-activedescendant')
    if(clear){clear.hidden=value()==='';clear.disabled=inactive}
    list.toggleAttribute('data-empty',!items().length)
    box.update({activeValue:highlighted?.value??null,value:null})
    if(status&&o.announcement!==undefined&&status.textContent!==o.announcement)status.textContent=o.announcement
    side()
  }
  function navigate(step){
    const all=enabled()
    if(!all.length)return
    const index=all.findIndex(i=>i.value===highlighted?.value)
    const next=index<0&&step<0?all.at(-1):all[index+step]
    if(!next&&o.loopHighlight===false)return
    back=!next
    mark(next,'keyboard')
    if(o.inlinePreview)preview=next?.value??null
    sync()
    box.scrollActiveOptionIntoView()
  }
  listen(field,'input',()=>{
    if(blocked()){field.value=value();return}
    const text=field.value
    auto=o.autoHighlight==='always'||o.autoHighlight===true&&text!==''
    back=false
    mark(null,'none')
    setQuery(text)
    commit(text,'input')
    if(!text&&!o.openOnInputClick)return close('input')
    pending=!open()||!canShow()
    if(!canShow()&&open())return close('empty')
    if(o.open===false&&canShow()){
      pending=false
      strategy="none"
      o.onOpenChange?.(true,"input")
      return
    }
    sync()
  })
  listen(field,'click',()=>{if(o.openOnInputClick&&!open())show('none','input-click')})
  listen(field,'blur',()=>close('focus-out'))
  listen(field,'compositionstart',()=>{
    if(preview!==null)field.value=value()
    composing=true
    preview=null
  })
  listen(field,'compositionend',()=>{composing=false})
  listen(field,'keydown',e=>{
    if(e.isComposing||e.keyCode===229||blocked())return
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return
      const down=e.key==='ArrowDown'
      if(!open()&&!canShow())return
      e.preventDefault()
      if(open())navigate(down?1:-1)
      else show(down?'first':'last','arrow-key')
    }else if(e.key==='Escape'){
      if(open())e.preventDefault()
      close('escape-key')
    }else if(e.key==='Enter'&&open()){
      if(highlighted&&enabled().some(i=>i.value===highlighted.value)){
        e.preventDefault()
        box.select(highlighted.value)
      }else close('enter-key')
    }
  })
  for(const n of [list,clear])listen(n,'pointerdown',e=>{
    if(!e.button&&(n===clear||e.target.closest('[role=option]')))e.preventDefault()
  })
  listen(clear,'click',()=>{
    if(blocked())return
    cancel()
    mark(null,'none')
    setQuery('')
    commit('','clear')
    field.focus()
    close('clear')
  })
  listen(field.form,'reset',()=>{
    cancel()
    preview=null
    setQuery('')
    local=o.defaultValue??field.defaultValue
    close()
    queueMicrotask(sync)
  })
  const resize=new ResizeObserver(()=>{if(open())width()})
  resize.observe(field)
  const edits=new MutationObserver(sync)
  edits.observe(surface,{childList:true,subtree:true,characterData:true,attributeFilter:['hidden','id','data-value']})
  edits.observe(field,{attributeFilter:['disabled','readonly']})
  const placement=new MutationObserver(side)
  placement.observe(surface,{attributeFilter:['data-anchor-placement']})
  function update(patch){
    if('value' in patch&&patch.value!==o.value)preview=null
    Object.assign(o,patch)
    if(o.disabled)field.disabled=true
    sync()
  }
  const api={
    get value(){return value()},get isOpen(){return open()},get listId(){return list.id},
    get highlightedOptionId(){return highlighted?.id??null},
    async open(which){show(which)},close(){close()},update,
    destroy(){
      lifetime.abort()
      abort('AbortError')
      edits.disconnect()
      placement.disconnect()
      resize.disconnect()
      box.destroy()
      popup.destroy()
    }
  }
  update(o)
  o.ref?.(api)
  return api
}

export class MenuSelectEvent extends Event{
  constructor(item){super('rmx:menu-select',{bubbles:true});this.item=item}
}
export function onMenuSelect(node,fn,options){
  return subscribeUiEvent(node,'rmx:menu-select',fn,options)
}
export function menu(root,{context=false,container,position,label}={}){
  const controller=new AbortController(),{signal}=controller
  const listen=(n,type,fn)=>n.addEventListener(type,fn,{signal})
  const trigger=root.querySelector('[aria-haspopup=menu]')
  const doc=root.ownerDocument
  const point={x:0,y:0,width:0,height:0}
  const labelOf=n=>(n.dataset.label??n.textContent).replace(/\s+/g,' ').trim()
  let selecting=false,serial=0
  function make(button,parent){
    const life=new AbortController(),{signal}=life
    const listen=(n,type,fn)=>n.addEventListener(type,fn,{signal})
    const list=doc.getElementById(button.getAttribute('aria-controls'))
    const surface=list.parentElement
    if(!parent&&label){
      list.setAttribute('aria-label',label)
      list.removeAttribute('aria-labelledby')
    }
    let active=null,task,grace,skipLeave=false
    const children=new Map()
    const all=()=>[...list.querySelectorAll(':scope > [role^=menuitem]')]
    const enabled=()=>all().filter(n=>!n.hidden&&n.getAttribute('aria-disabled')!=='true')
    const popup=popover(surface,{
      target:context&&!parent?point:button,source:button,container,
      closeOnAnchorClick:false,restoreFocusOnHide:false,stopOutsideClickPropagation:false,
      position:parent?{placement:'right-start',relativeTo:'[role="menu"] > [role^="menuitem"]'}:{placement:'bottom-start',...position},
      onHide(req){
        if(parent&&req?.reason==='outside-click'&&main.surface.contains(req.target))hide(false)
        else dismiss()
      }
    })
    function mark(item,focus=false){
      if(selecting||item&&!enabled().includes(item))return
      if(active!==item){
        children.get(active)?.hide(false)
        active?.removeAttribute('data-highlighted')
        active=item
        active?.setAttribute('data-highlighted','true')
      }
      if(focus&&item&&doc.activeElement!==item){
        item.focus()
        item.scrollIntoView({block:'nearest',inline:'nearest'})
      }
    }
    function open(strategy='list'){
      if(selecting||signal.aborted)return
      for(const child of children.values())child.hide(false)
      const next=strategy==='first'?enabled()[0]:strategy==='last'?enabled().at(-1):null
      mark(next??null)
      popup.show()
      button.setAttribute('aria-expanded','true')
      if(strategy!=='none')(next??list).focus()
    }
    function hide(fade){
      cancelOpen()
      grace?.()
      grace=null
      for(const child of children.values())child.hide(fade)
      if(fade&&popup.open)surface.removeAttribute('data-close-animation')
      else surface.dataset.closeAnimation='none'
      button.setAttribute('aria-expanded','false')
      popup.hide(false)
      if(!fade)reset()
    }
    function reset(){
      for(const child of children.values())child.reset()
      active?.removeAttribute('data-highlighted')
      active=null
      surface.dataset.closeAnimation='none'
      button.removeAttribute('data-submenu-state')
    }
    function activate(n){
      if(!enabled().includes(n)||selecting||!popup.open)return
      if(children.has(n)){children.get(n).open('first');return}
      mark(n)
      selecting=true
      const kind=n.getAttribute('role').slice(8)||'item'
      const before=n.getAttribute('aria-checked')
      const checked=kind==='item'?undefined:kind==='radio'||before!=='true'
      n.dataset.menuFlash='true'
      if(parent)button.dataset.submenuState='selecting'
      if(checked!==undefined)n.setAttribute('aria-checked',String(checked))
      n.dispatchEvent(new MenuSelectEvent({id:n.id,type:kind,name:n.dataset.name,
        checked,value:n.dataset.value??null,label:labelOf(n)}))
      function clear(){
        clearTimeout(flash)
        controller.signal.removeEventListener('abort',clear)
        n.removeAttribute('data-menu-flash')
        if(before!==null)n.setAttribute('aria-checked',before)
      }
      const flash=setTimeout(()=>{
        clear()
        if(!controller.signal.aborted)dismiss()
      },60)
      controller.signal.addEventListener('abort',clear,{once:true})
    }
    const part={list,surface,popup,open,hide,reset,mark,
      suppress(){skipLeave=true},
      dispose(){
        observer.disconnect()
        life.abort()
        clearTimeout(task)
        grace?.()
        for(const child of children.values())child.dispose()
        children.clear()
        popup.destroy()
      }}
    function reconcile(){
      const items=all()
      if(active&&!items.includes(active)){
        clearTimeout(task)
        grace?.()
        grace=null
        active.removeAttribute('data-highlighted')
        active=null
      }
      for(const [n,child] of children){
        if(items.includes(n)&&n.getAttribute('aria-haspopup')==='menu'&&
            n.getAttribute('aria-controls')===child.list.id)continue
        child.dispose()
        children.delete(n)
      }
      for(const n of items){
        if(n.getAttribute('aria-haspopup')!=='menu'||children.has(n))continue
        const target=doc.getElementById(n.getAttribute('aria-controls'))
        if(!target||target===list||target.contains(n))continue
        children.set(n,make(n,part))
      }
    }
    // Delegate commands to the current list. An item can be inserted,
    // enabled or replaced while the popup is mounted.
    const observer=new MutationObserver(reconcile)
    reconcile()
    observer.observe(list,{childList:true,subtree:true,attributes:true,attributeFilter:['aria-controls','aria-haspopup','role']})
    function onItem(name,fn,capture=false){
      list.addEventListener(name,e=>{
        const n=e.target.closest?.('[role^=menuitem]')
        if(n?.parentElement!==list||!enabled().includes(n))return
        if(name==='pointerleave'&&n!==e.target)return
        fn(n,children.get(n),e)
      },{capture,signal})
    }
    function cancelOpen(){clearTimeout(task);task=null}
    function later(n,child){
      if(!child||child.popup.open)return
      cancelOpen()
      task=setTimeout(()=>{
        task=null
        if(active===n&&enabled().includes(n)&&children.get(n)===child)child.open('none')
      },300)
    }
    onItem('focusin',(n,child,e)=>{
      mark(n)
      if(!(e.relatedTarget instanceof Node&&child?.surface.contains(e.relatedTarget)))later(n,child)
    })
    onItem('focusout',cancelOpen)
    onItem('click',(n,child)=>{
      if(child){mark(n,true);child.open('none')}
      else activate(n)
    })
    onItem('pointermove',(n,child)=>{
      if(grace)return
      const focused=doc.activeElement===n
      mark(n,true)
      if(focused&&!task)later(n,child)
    })
    onItem('pointerleave',(n,child,e)=>{
      cancelOpen()
      if(active!==n||e.relatedTarget instanceof Node&&n.contains(e.relatedTarget))return
      if(child?.popup.open){
        grace?.()
        if(e.relatedTarget instanceof Node&&child.surface.contains(e.relatedTarget)){grace=null;return}
        // Ending the approach just releases pointer targeting. It does
        // not itself select a sibling or close the open submenu.
        grace=watchApproach(n,child.surface,e,()=>{grace=null},true)
        if(grace)return
      }
      if(e.relatedTarget?.closest?.('[role^=menuitem]')?.closest('[role=menu]')!==list)mark(null)
    },true)
    listen(list,'pointerleave',e=>{
      if(e.relatedTarget instanceof Node&&list.contains(e.relatedTarget))return
      if(skipLeave){skipLeave=false;return}
      if(!children.get(active)?.popup.open)mark(null)
    })
    listen(list,'keydown',e=>{
      if(e.target.closest('[role=menu]')!==list)return
      if(e.key==='Tab'){
        if(container){
          e.preventDefault()
          main.popup.leave(e.shiftKey)
        }
        dismiss(false)
        return
      }
      if((e.key.length===1&&!e.ctrlKey&&!e.altKey&&!e.metaKey)||e.key==='Backspace'){e.stopPropagation();return}
      const nodes=enabled(),i=nodes.indexOf(active)
      if(!['ArrowUp','ArrowDown','Home','End','ArrowLeft','ArrowRight','Enter',' '].includes(e.key))return
      if(!parent&&e.key==='ArrowLeft')return
      e.preventDefault()
      e.stopPropagation()
      if(e.key==='Enter'||e.key===' ')return activate(active)
      if(e.key==='ArrowLeft'){
        hide(false)
        parent.suppress()
        button.focus()
        return
      }
      if(e.key==='ArrowRight'){children.get(active)?.open('first');return}
      const item=({Home:nodes[0],End:nodes.at(-1),ArrowUp:i<0?nodes.at(-1):nodes[i-1],ArrowDown:nodes[i+1]})[e.key]
      if(item)mark(item,true)
    })
    typeahead(list,prefix=>{
      if(!prefix)return
      const items=enabled(),i=items.indexOf(active)+1
      const match=[...items.slice(i),...items.slice(0,i)].find(n=>
        [n.dataset.aliases?JSON.parse(n.dataset.aliases):labelOf(n)].flat().some(s=>s.toLowerCase().startsWith(prefix)))
      if(match)mark(match,true)
    },signal)
    return part
  }
  const main=make(trigger)
  async function dismiss(focusRoot=true){
    const id=++serial
    selecting=true
    main.hide(true)
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
    await Promise.allSettled(main.surface.getAnimations().filter(a=>a instanceof CSSTransition).map(a=>a.finished))
    if(id!==serial||signal.aborted)return
    main.reset()
    selecting=false
    if(focusRoot)trigger.focus()
  }
  function at(e,rect){
    e.preventDefault()
    e.stopPropagation()
    Object.assign(point,{x:rect.x,y:rect.y,width:rect.width??0,height:rect.height??0})
    main.open()
  }
  if(context)listen(trigger,'contextmenu',e=>at(e,{x:e.clientX,y:e.clientY}))
  else listen(trigger,'click',()=>main.popup.open?dismiss():main.open())
  listen(trigger,'keydown',e=>{
    if(context){
      if(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10')at(e,trigger.getBoundingClientRect())
    }else if(['ArrowDown','ArrowUp','Enter',' '].includes(e.key)){
      e.preventDefault()
      e.stopPropagation()
      main.open(e.key==='ArrowDown'?'first':e.key==='ArrowUp'?'last':'list')
    }
  })
  return {destroy(){
    controller.abort()
    main.hide(false)
    main.dispose()
  }}
}
