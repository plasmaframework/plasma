import { choreography, directControllers, exitRecovery } from './ui-motion.mjs'

const pinned = location.hostname === 'reference.invalid'
const [component, test, motion] = pinned ? await Promise.all([
  import('remix/component'), import('remix/component/test'), import('@remix-run/ui/animation')
]) : await Promise.all([
  import('/modules/component.js'), import('/modules/component-test.js'), import('/modules/ui-animation.js')
])

export const choreographyRows = () => choreography(component,motion)
export const recoveryRows = () => exitRecovery(motion)
export const direct = async () => [await directControllers(motion),await exitRecovery(motion,true)]

const failure = fn => {try { fn(); return 'unexpected success' } catch(error) {return error.name} }
const number = value => Number.isFinite(value) ? Math.round(value*1e10)/1e10 : String(value)

export function observations() {
  const {spring, tween, easings} = motion
  const rows = [Object.keys(motion),spring.presets,easings]
  for (const args of [[], [null], [false], ['smooth'], ['snappy'], ['bouncy'],
       ['smooth',{velocity:-2.5,duration:417}],['bouncy',{duration:135}],
       [{duration:0}], [{duration:-1}], [{duration:115,velocity:6,bounce:4}], [{duration:890,bounce:-.91}],
       [{velocity:3.5,bounce:.22}], [{bounce:-2}], [{duration:100,bounce:NaN}]]) {
    const result = spring(...args)
    rows.push([{...result},String(result),spring.transition('color',...args),
      spring.transition(['width','opacity'],...args),[...result].map(number)])
  }
  rows.push(failure(()=>spring('unknown')),failure(()=>tween({from:1,to:2,duration:40}).next()))
  for (const curve of [...Object.values(easings),{x1:0,y1:-.7,x2:.9,y2:1.38}]) {
    for(const duration of [0,120,380,-20]) {
      const it=tween({from:2,to:-25,duration,curve})
      rows.push([undefined,10,15,11,28,140,210,355,402,500].map(time=>{
        const {done,value}=it.next(time)
        return [done,number(value)]
      }))
    }
  }
  const saved=window.matchMedia
  try {
    window.matchMedia=undefined
    rows.push(motion.prefersReducedMotion())
  } finally { window.matchMedia=saved }
  return rows
}

const h=component.createElement
const wait=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))
const load=name=>import('/guide-'+name+'.mjs')
async function mount(name, child) {
  const type=Object.values(await load(name))[0]
  const root=test.render(h(type,{},...(child?[child]:[])))
  await wait()
  return root
}
function finish(node) {for(const effect of node.getAnimations({subtree:true}))effect.finish()}
const timing=node=>node.getAnimations().map(a=>[a.effect.getTiming().duration,a.effect.getTiming().fill])

export async function media(){
  const rows=[motion.prefersReducedMotion(),(await load('preference')).prefersReducedMotion()]
  for (const name of ['card','panel']) {
    const ctx=await mount(name,'Panel')
    const el=ctx.container.firstElementChild
    el.focus()
    const style=getComputedStyle(el)
    rows.push([el.localName,el.textContent,style.transitionProperty,style.transitionDuration])
    ctx.cleanup()
  }
  return rows
}

export async function guide(){
  const rows=[]
  const press=await mount('press')
  const button=press.$('[tabindex]')
  for (const [type,key,repeat=false] of [['keydown','x'],['keydown','Enter'],['keyup','Enter'],
              ['keydown',' ',true],['keydown',' '],['blur'],['pointerdown'],['pointerleave']]) {
    const init={bubbles:true,cancelable:true,key,repeat,isPrimary:true}
    const event=type.startsWith('pointer')?new PointerEvent(type,init):new KeyboardEvent(type,init)
    await press.act(()=>button.dispatchEvent(event))
    rows.push([type,button.textContent,event.defaultPrevented])
  }
  press.cleanup()

  for(const name of ['notice','presence']){
    const root=await mount(name)
    const initial=root.$('p')
    rows.push([name,initial.textContent,timing(initial)])
    finish(root.container)
    await wait()
    const toggle=async()=>root.act(()=>root.$('button').click())
    await toggle()
    const leaving=root.$('p')
    rows.push(['leaving',leaving===initial,timing(leaving)])
    for(const a of leaving.getAnimations())a.currentTime=a.effect.getTiming().duration/2
    await toggle()
    rows.push(['reclaim',root.$('p')===initial,timing(initial)])
    finish(root.container)
    await wait()
    await toggle()
    finish(root.container)
    await wait()
    rows.push(['detached',initial.isConnected,!!root.$('p')])
    await toggle()
    rows.push(['re-enter',root.$('p')!==initial,timing(root.$('p'))])
    finish(root.container)
    root.cleanup()
  }

  const list=await mount('list')
  const items=[...list.$$('li')]
  await list.act(()=>list.$('button').click())
  rows.push(['layout',[...list.$$('li')].map(el=>[el.textContent,items.indexOf(el),timing(el)])])
  finish(list.container)
  list.cleanup()

  // Drive the example's scheduled shuffle with a deterministic permutation.
  const timer=window.setTimeout, random=Math.random
  let pending,shuffle
  try {
    window.setTimeout=(fn,ms,...args)=>{
      if(ms!==1000)return timer(fn,ms,...args)
      pending=fn
      return -1
    }
    shuffle=await mount('shuffle')
    const tiles=[...shuffle.$$('li')]
    Math.random=()=>.1
    await pending()
    await wait()
    rows.push(['shuffle',[...shuffle.$$('li')].map(el=>[tiles.indexOf(el),timing(el)])])
    finish(shuffle.container)
    shuffle.cleanup()
    await pending()
    rows.push(['shuffle disposed',tiles.some(el=>el.isConnected)])
  } finally {window.setTimeout=timer; Math.random=random}

  for(const name of ['switch','bounce']){
    const root=await mount(name)
    const toggle=root.$('button')
    const lever=root.$('span')
    for(let i=0;i<3;i++) {
      rows.push([name,toggle.getAttribute('aria-pressed'),lever.style.transform,getComputedStyle(lever).transitionDuration])
      await root.act(()=>toggle.click())
    }
    root.cleanup()
  }
  const {countUp}=await load('count')
  const samples=[]
  const raf=window.requestAnimationFrame
  try {
    let next
    window.requestAnimationFrame=fn=>{next=fn;return 1}
    countUp(2,12,x=>samples.push(number(x)))
    for(const stamp of [10,50,130,200,310]){
      const invoke=next
      next=null
      invoke(stamp)
    }
    rows.push(['count',samples,!!next])
  } finally {window.requestAnimationFrame=raf}
  const {release}=await load('velocity')
  const card=document.createElement('div')
  for (const speed of [0,-180,360]){
    release(card,speed,100)
    rows.push(['velocity',speed,card.style.transform,card.style.transitionDuration,card.style.transitionTimingFunction])
  }
  const ripple=await mount('ripple')
  const trigger=ripple.$('button')
  const start=()=>trigger.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))
  start()
  const first=trigger.getAnimations()[0]
  start()
  rows.push(['ripple',first.playState,first!==trigger.getAnimations()[0],timing(trigger)])
  finish(trigger)
  ripple.cleanup()
  return rows
}

let drag
export async function mountDrag() {
  drag=await mount('drag')
  await drag.act(()=>drag.$('input[value="snappy"]').click())
}
export function dot() {
  const el=drag.$('[role="button"]')
  const {left,top,transitionDuration,transitionProperty}=el.style
  return [left,top,transitionDuration,transitionProperty,drag.$(':checked').value]
}
export function cleanup(){
  drag.cleanup()
  return document.querySelectorAll('button,[role="button"],li').length
}
