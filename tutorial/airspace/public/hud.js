export const el = id => document.getElementById(id)
export const show = (id,visible) => { el(id).hidden = !visible }
export const text = (id,value) => {
  if (el(id).textContent !== String(value)) el(id).textContent = value
}
export const on = (id,fn) => el(id).addEventListener('click',fn)
export const pressed = (id,value) => el(id).setAttribute('aria-pressed',String(value))
const numbers = new Intl.NumberFormat('en-AU',{maximumFractionDigits:0})
const dates = new Intl.DateTimeFormat('en-AU',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'})
export const format = number => numbers.format(number)
export const time = (ms,short=false) => new Date(ms).toISOString().slice(11,short?16:19)
export const date = ms => dates.format(ms)
export const coordinate = (n,positive,negative) => Math.abs(n).toFixed(1)+'°'+(n>=0?positive:negative)
export const uses = name => {
  const icon = document.createElementNS('http://www.w3.org/2000/svg','svg')
  const use = document.createElementNS(icon.namespaceURI,'use')
  icon.setAttribute('class','icon')
  icon.setAttribute('aria-hidden','true')
  use.setAttribute('href','#i-'+name)
  icon.append(use)
  return icon
}
export function choice(title,value,action) {
  const button = document.createElement('button')
  button.className = 'choice'
  const span = document.createElement('span')
  span.textContent = value
  button.append(title,span)
  button.addEventListener('click',action)
  return button
}

// The clipboard API can be unavailable on a plain HTTP LAN address.
export async function copyAddress(field,status) {
  try { await navigator.clipboard.writeText(field.value) }
  catch {
    field.select()
    try {
      if (document.execCommand('copy')) { text(status,'Link copied');return }
    } catch {}
    text(status,'Select and copy the link above.')
    return
  }
  text(status,'Link copied')
}

let timeout, imageWarning
export function warnImagery(message) {
  imageWarning=message
  if (el('status').hidden) note('')
}
export function note(message,retry) {
  clearTimeout(timeout)
  if (!message && imageWarning) {
    message=imageWarning
    retry=()=>location.reload()
  }
  text('notice',message)
  show('status',!!message)
  show('retry',!!retry)
  el('retry').onclick = retry || null
  if (message && !retry) timeout = setTimeout(() => note(''),4200)
}
export function busy(message) {
  el('busy').querySelector('span').textContent = message
  show('busy',!!message)
}

export function menu(lesson,scene,settings,commit,interrupt) {
  document.querySelectorAll('[data-stage]').forEach(node => {node.hidden = Number(node.dataset.stage)>lesson})
  document.querySelectorAll('dialog').forEach(dialog => {
    dialog.querySelectorAll('[data-close]').forEach(node => node.onclick=()=>dialog.close())
    dialog.addEventListener('click',e=>{
      if (e.target!==dialog) return
      const b=dialog.getBoundingClientRect()
      if (e.clientX<b.left || e.clientX>b.right || e.clientY<b.top || e.clientY>b.bottom) dialog.close()
    })
  })
  for (const key of ['credits','info']) on(key,()=>el('aboutDialog').showModal())
  if (document.fullscreenEnabled) {
    show('full',true)
    on('full',async()=>{
      try {
        if (document.fullscreenElement) await document.exitFullscreen()
        else await document.documentElement.requestFullscreen()
      } catch { note('Full screen is unavailable in this browser') }
    })
    document.addEventListener('fullscreenchange',()=>{
      const label = document.fullscreenElement?'Exit full screen':'Enter full screen'
      el('full').setAttribute('aria-label',label)
      el('full').title=label
    })
  }
  on('layers',()=>el('layerDialog').showModal())
  function illuminate(enabled) {
    settings.lightTrails=enabled
    el('pathsLayer').checked=enabled
    pressed('paths',enabled)
    scene.redraw()
  }
  on('paths',()=>illuminate(!settings.lightTrails))
  el('pathsLayer').onchange=e=>illuminate(e.target.checked)
  for (const key of ['lighting','grid','hubs','links','aircraftLayer','trails','floor']) {
    const input=el(key)
    input.onchange=()=>{
      settings[key==='aircraftLayer'?'aircraft':key] = input.type==='checkbox'?input.checked:Number(input.value)
      scene.settings(settings)
    }
  }
  function fly(destination) {
    interrupt()
    scene.fly(destination)
    commit()
  }
  for (const [title,lat,lon,zoom] of [
    ['North America',36,-101,1.65],['South America',-17,-59,1.65],['Europe',47,12,2.55],
    ['Africa',4,20,1.55],['Middle East',26,48,2.8],['South Asia',23,79,2.4],
    ['East Asia',31,121,2.35],['South-East Asia',5,109,2.3],['Oceania',-24,143,1.75],
    ['Pacific',16,180,1],['Arctic',88,-15,1.5],['Antarctica',-89,135,1.5]
  ]) {
    el('destinations').append(choice(title,coordinate(lat,'N','S')+' '+coordinate(lon,'E','W'),()=>{
      el('regionDialog').close()
      fly({lat,lon,zoom})
    }))
  }
  on('regions',()=>el('regionDialog').showModal())
  for (const [key,factor] of [['plus',1.55],['minus',1/1.55]]) {
    on(key,()=>{
      interrupt()
      const current=scene.target()
      scene.fly({...current,zoom:current.zoom*factor},320)
      commit()
    })
  }
  on('theatre',()=>{
    const active = el('sky').classList.toggle('focus')
    pressed('theatre',active)
    el('theatre').querySelector('span').textContent=active?'Show panels':'Focus'
    el('theatre').title=active?'Show panels':'Hide panels for an unobstructed view'
  })
  if (lesson<8) {
    show('lesson',true)
    el('lesson').querySelector('span').textContent=`Lesson ${lesson} of 8`
  }
}

export function playback(state,getTime,change,commit,tour) {
  const track = el('seek')
  const scrub = el('scrub')
  const plot = el('activity')
  const ctx = plot.getContext('2d')
  const scale = Math.min(2,devicePixelRatio)
  let prev='',last=0,dragging=false
  function draw(ratio) {
    const w = plot.clientWidth,h = plot.clientHeight
    if (!w || !h) return
    const values = state.day?.timeline||[]
    const max = Math.max(1,...values)
    const n = Math.min(288,Math.floor(w/3))
    const key = [w,h,Math.floor(ratio*n),max].join('/')
    if (last===key) return
    last=key
    plot.width=w*scale
    plot.height=h*scale
    ctx.scale(scale,scale)
    const step = w/n
    for (let i=0;i<n;i++) {
      const count=values[Math.floor(i*values.length/n)] || 0
      const bar=Math.max(2,count/max*(h-3))
      ctx.fillStyle=i/n<ratio?'#ff8d48':'#506c8d'
      ctx.fillRect(Math.round(i*step),h-bar,Math.max(1,Math.floor(step-1)),bar)
    }
  }
  function toggle() {
    change(getTime(),!state.playing,state.rate)
    commit()
  }
  on('play',toggle)
  el('rate').onchange=()=>{
    change(getTime(),state.playing,Number(el('rate').value))
    commit()
  }
  on('dayRun',tour)
  track.onpointerdown=()=>{ dragging=true }
  track.oninput=()=>{ change(Number(track.value)*1000,state.playing,state.rate) }
  track.onchange=()=>{ dragging=false;commit() }
  track.onpointerup=track.onpointercancel=()=>{dragging=false}
  track.onpointermove=e=>{
    const b=scrub.getBoundingClientRect()
    const ratio=Math.min(1,Math.max(0,(e.clientX-b.left)/b.width))
    text('peek',time(ratio*86399000))
    el('peek').style.left=Math.min(94,Math.max(6,ratio*100))+'%'
    show('peek',true)
  }
  track.onpointerleave=()=>show('peek',false)
  return (at,utc)=>{
    const replay=state.mode==='replay'
    const key=[replay,state.playing,state.rate,!!state.day,state.tour].join('/')
    if (prev!==key) {
      prev=key
      el('playback').classList.toggle('snapshot',!replay)
      show('play',replay)
      show('scrub',replay)
      show('liveMessage',!replay)
      el('rateLabel').parentElement.hidden=!replay
      show('saved',state.lesson>=6 && !replay)
      const word=state.playing?'Pause replay':'Play replay'
      el('play').replaceChildren(uses(state.playing?'pause':'play'))
      el('play').setAttribute('aria-label',word)
      el('play').title=word
      el('rate').value=String(state.rate)
      text('rateText',state.rate+'×')
      const fast=state.tour
      show('rateLabel',!fast)
      pressed('dayRun',fast)
      el('dayRun').setAttribute('aria-label',fast?'End tour':'Play 24 hours in 60 seconds')
      el('dayRun').querySelector('span').textContent=fast?'End tour':'Day in 60s'
      el('dayRun').title=fast?'End tour':'Play 24 hours in 60 seconds'
    }
    text('now',utc?time(utc):'—')
    text('date',utc?date(utc):'No position reports')
    if (!replay) return
    const ratio=at/86400000
    if (!dragging) track.value=String(Math.floor(at/1000))
    track.setAttribute('aria-valuetext',time(at)+' UTC')
    scrub.style.setProperty('--at',ratio*100+'%')
    draw(ratio)
  }
}
