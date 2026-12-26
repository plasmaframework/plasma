import { HOME, clamp, view, wrap, earth } from './earth.js'

const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const blend = (a,b,t) => a+(b-a)*t
const cameraAt = c => ({lat: clamp(c.lat,-89.99,89.99), lon: wrap(c.lon), zoom: clamp(c.zoom,1,24)})

function stars(canvas,w,h) {
  const scale = Math.min(2,devicePixelRatio)
  canvas.width = Math.round(w*scale)
  canvas.height = Math.round(h*scale)
  const ctx = canvas.getContext('2d')
  ctx.scale(scale,scale)
  let seed = 1225
  const rand = () => ((seed = Math.imul(1664525,seed)+1013904223>>>0)/4294967296)
  for (let i=0; i<w*h/800; i++) {
    const x = rand()*w, y = rand()*h, a = rand()**3
    ctx.globalAlpha = .09 + .52*a
    ctx.fillStyle = rand() > .5 ? '#a2d4ff' : '#d4e9ff'
    ctx.beginPath()
    ctx.arc(x,y,.26+.68*rand(),0,Math.PI*2)
    ctx.fill()
    if (a>.97) {
      ctx.globalAlpha = .14
      ctx.beginPath()
      ctx.arc(x,y,2.4,0,Math.PI*2)
      ctx.fill()
    }
  }
}

function pointerInput(canvas,camera) {
  const points = new Map()
  let gesture, wheelTimer, zoomTarget
  function pair() {
    const [p,q=p] = [...points.values()]
    return { x:(p.x+q.x)*.5, y:(p.y+q.y)*.5, dist:Math.hypot(p.x-q.x,p.y-q.y) }
  }
  function start(moved) {
    gesture = { ...pair(), time:performance.now(), camera:camera.get(), moved, velocity:0 }
  }
  canvas.addEventListener('pointerdown',e => {
    if (e.button !== 0) return
    canvas.setPointerCapture(e.pointerId)
    points.set(e.pointerId, {x:e.clientX,y:e.clientY})
    start(points.size>1)
    canvas.classList.add('down')
    camera.hover(null)
    camera.stop()
  })
  canvas.addEventListener('pointermove',e => {
    if (!points.has(e.pointerId)) {
      if (!points.size && e.pointerType === 'mouse') camera.hover({x:e.clientX,y:e.clientY})
      return
    }
    points.set(e.pointerId, {x:e.clientX,y:e.clientY})
    const now = performance.now()
    const {x,y,dist} = pair()
    const dx = x-gesture.x, dy = y-gesture.y
    if (!gesture.moved && Math.hypot(dx,dy)<4) return
    if (!gesture.moved || !gesture.started) camera.interrupt()
    gesture.started = gesture.moved = true
    const speed = 63 / (camera.size().radius * gesture.camera.zoom)
    const next = {lat:gesture.camera.lat + dy*speed, lon:gesture.camera.lon - dx*speed,
      zoom:gesture.dist ? gesture.camera.zoom*dist/gesture.dist : gesture.camera.zoom}
    const vx = (x - (gesture.prev ?? gesture.x))*speed / Math.max(10,now-gesture.time)
    gesture.velocity = blend(gesture.velocity,vx,.5)
    gesture.prev = x
    gesture.time = now
    camera.set(next,true)
  })
  function finish(e) {
    if (!points.delete(e.pointerId)) return
    if (points.size) { start(true); return }
    canvas.classList.remove('down')
    if (e.type === 'pointerup' && !gesture.moved) {
      camera.pick(e.clientX,e.clientY,e.pointerType !== 'mouse')
      return
    }
    const current = camera.get()
    const coast = performance.now() - gesture.time < 70 && !reduced.matches
      ? clamp(gesture.velocity*95,-35,35) : 0
    if (Math.abs(coast)>.6) camera.fly({...current,lon:current.lon-coast},410)
    else camera.set(current,false)
    camera.commit()
  }
  for (const name of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(name,finish)
  canvas.addEventListener('pointerleave',() => camera.hover(null))
  canvas.addEventListener('wheel',event => {
    event.preventDefault()
    camera.interrupt()
    const {clientX:x,clientY:y} = event
    const from = zoomTarget || camera.get()
    const change = clamp(event.deltaY*(event.deltaMode ? 17 : 1),-240,240)
    const zoom = clamp(from.zoom*Math.exp(-change*.00185),1,24)
    const before = view(from,camera.size()).invert(x,y)
    const to = {...from,zoom}
    const after = view(to,camera.size()).invert(x,y)
    if (before && after && zoom > 1) {
      to.lat += clamp(before.lat-after.lat,-12,12)
      to.lon += clamp(wrap(before.lon-after.lon),-25,25)
    }
    zoomTarget = cameraAt(to)
    camera.fly(zoomTarget,150)
    clearTimeout(wheelTimer)
    wheelTimer = setTimeout(() => {zoomTarget=null;camera.commit()},200)
  },{passive:false})
  canvas.addEventListener('keydown',e => {
    const c = camera.get(), amount = 12/c.zoom
    if (e.key === 'ArrowLeft') c.lon -= amount
    else if (e.key === 'ArrowRight') c.lon += amount
    else if (e.key === 'ArrowUp') c.lat += amount
    else if (e.key === 'ArrowDown') c.lat -= amount
    else if (e.key === '+' || e.key === '=') c.zoom *= 1.45
    else if (e.key === '-') c.zoom /= 1.45
    else if (e.key === 'Home') Object.assign(c,HOME)
    else return
    e.preventDefault()
    camera.interrupt()
    camera.fly(c,240)
    camera.commit()
  })
}

// All drawing uses the same screen-space centre. The responsive layout moves
// that centre above the phone controls without changing the world projection.
export function scene({frame,interrupt,commit,hover,pick,fail}) {
  const el = id => document.getElementById(id)
  const canvas = el('traffic'), ctx = canvas.getContext('2d')
  const bounds = el('bounds')
  let layers = {lighting:0,grid:true}
  let camera = {...HOME}, size, tween, draw, dragging = false, dirty = true
  let lastFrame = -Infinity, delay = 0
  function resize() {
    const rect = bounds.getBoundingClientRect()
    const width = canvas.clientWidth, height = canvas.clientHeight
    const scale = Math.min(2,devicePixelRatio)
    const w = Math.round(width*scale), h = Math.round(height*scale)
    if (!size || canvas.width!==w || canvas.height!==h) {
      canvas.width = w
      canvas.height = h
      stars(el('stars'),width,height)
    }
    ctx.setTransform(scale,0,0,scale,0,0)
    size = {width,height,radius:Math.max(1,Math.min(rect.width,rect.height)/2),
      x:rect.left+rect.width/2, y:rect.top+rect.height/2}
    dirty = true
  }
  resize()
  new ResizeObserver(resize).observe(bounds)
  window.addEventListener('resize',resize)
  const controls = {
    get: () => ({...camera}),
    target: () => ({...(tween?.to || camera)}),
    size: () => size,
    stop() { tween = null; dragging = false; dirty = true },
    set(c,active = false) {
      camera = cameraAt(c)
      tween = null
      dragging = active
      dirty = true
    },
    fly(target,duration=850) {
      dragging = false
      if (reduced.matches || !duration) return controls.set(target)
      tween = {start:performance.now(),from:camera,to:cameraAt(target),duration}
      dirty = true
    },
    redraw() { dirty = true },
    settings(value) { layers = value; dirty = true },
    interrupt,commit,hover,pick
  }
  pointerInput(canvas,controls)
  controls.ready=earth(el('earth'),fail).then(renderer => { draw = renderer; dirty = true }).catch(fail)

  function next(now) {
    requestAnimationFrame(next)
    if (document.hidden || !dirty && !tween && !dragging && now-lastFrame<delay) return
    if (tween) {
      const {start,from,to,duration} = tween
      const p = clamp((now-start)/duration,0,1), f = 1-(1-p)**3
      camera = {lat:blend(from.lat,to.lat,f),lon:wrap(from.lon+wrap(to.lon-from.lon)*f),
        zoom:Math.exp(blend(Math.log(from.zoom),Math.log(to.zoom),f))}
      if (p>=1) { camera = to; tween = null }
      dirty = true
    }
    const state = frame(now)
    if (state.camera && !tween && !dragging) camera = cameraAt(state.camera)
    const moving = !!tween || dragging || !!state.moving
    // Idle screens check the snapshot clock at low frequency. A user
    // interaction, new data or a camera transition always paints immediately.
    delay = moving ? 0 : state.running ? 32 : 220
    lastFrame = now
    const v = view(camera,size)
    el('sky').classList.toggle('near',v.zoom>1.12)
    if (draw) draw(v, state.utc, layers, moving)
    ctx.clearRect(0,0,size.width,size.height)
    state.paint(ctx,v)
    dirty = false
  }
  requestAnimationFrame(next)
  return controls
}
