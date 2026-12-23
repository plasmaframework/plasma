import './sections.js'

const $ = (s) => document.querySelector(s)
const all = (s) => [...document.querySelectorAll(s)]
const home = $('#home'),
  theatre = $('#theatre'),
  seek = $('#seek'),
  launch = $('#launch')
const motion = $('#motion'),
  toggle = $('#toggle'),
  fs = $('#fullscreen')
const targets = [$('#sky'), $('#movie')].map((el) => el.getContext('2d', { alpha: false }))
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const colours = ['#ff94eb', '#91deff', '#ebddff', '#fff']
let seed = 6751
function rand() {
  seed = (seed * 16807) % 2147483647
  return seed / 2147483647
}
for (let i = 0; i < 205; i++) {
  const star = document.createElement('i'),
    plus = i % 19 === 0
  star.style.cssText =
    'left:' +
    rand() * 100 +
    '%;top:' +
    rand() * 76 +
    '%;color:' +
    colours[i % 4] +
    ';--o:' +
    (rand() * 0.64 + 0.25) +
    ';--lag:-' +
    rand() * 6 +
    's;--d:' +
    (plus ? 7 + rand() * 10 : 1 + rand() * 1.5) +
    'px'
  if (plus) star.className = 'cross'
  $('#stars').append(star)
}

// The two modes share one worker, but keep independent time and quality budgets.
let ready = false,
  busy = false,
  warm = false,
  failed = false,
  visible = true,
  paused = reduced.matches
let epoch = 0,
  dirty = true,
  mode = 0,
  recycle,
  worker,
  playing = false,
  scrubbing = false
let ambient = 0,
  position = 0,
  lastTick = performance.now(),
  lastFrame = -100,
  timer = 0
let pixels = [211000, 111744],
  costs = [0, 0],
  samples = [0, 0],
  skyAspect = 1
const pointer = [0, 0, 0],
  aim = [0, 0, 0]
const guide = $('#guide')
const explore = $('#explore')
// WebKit can leave focus on the document after a pointer-opened dialog.
for (const [dialog, opener] of [
  [theatre, launch],
  [guide, explore],
]) {
  dialog.addEventListener('close', () => opener.focus({ preventScroll: true }))
}
const active = () => !document.hidden && !guide.open && (mode || visible)
const running = () => active() && (mode ? warm && playing && !scrubbing : !paused)
const label = (b, text) => {
  b.setAttribute('aria-label', text)
  b.title = text
}
const pressed = (b, on) => b.setAttribute('aria-pressed', String(on))
function playIcon(button, pause, text) {
  button.querySelector('use').setAttribute('href', pause ? '#pause' : '#play')
  label(button, text)
}
function setPaused(value) {
  paused = value
  home.classList.toggle('paused', value)
  playIcon(motion, !paused, (paused ? 'Resume' : 'Pause') + ' animation')
  resetClock()
  schedule()
}
motion.onclick = () => setPaused(!paused)
reduced.onchange = () => setPaused(reduced.matches)
// Use the scene clock so the highlights also stop when the hero is off screen.
const benefits = all('.benefit'),
  strip = $('.benefits')
let highlight = 0,
  held = 0,
  hovering = false
function changeHighlight(step, automatic = false) {
  benefits[highlight].hidden = true
  highlight = (highlight + step + benefits.length) % benefits.length
  benefits[highlight].classList.toggle('enter', automatic)
  benefits[highlight].hidden = false
  held = 0
}
strip.onpointerenter = (e) => {
  hovering = e.pointerType === 'mouse'
}
strip.onpointerleave = () => {
  hovering = false
}
$('#previous').onclick = () => changeHighlight(-1)
$('#next').onclick = () => changeHighlight(1)
function openGuide() {
  guide.showModal()
  guide.querySelector('.guide-list').scrollTop = 0
  syncAudio()
}
guide.onclose = () => {
  resetClock()
  syncAudio()
  schedule()
}
function resetClock() {
  lastTick = performance.now()
}
function schedule() {
  if (!active() || failed || !ready || busy || timer) return
  // Build the six demo textures only when requested. Leave the animation clock
  // stopped during this one-time operation so no opening beats are missed.
  if (mode && !warm) {
    busy = true
    worker.postMessage({ type: 'warmup' })
    return
  }
  if (!dirty && !running()) return
  // Pace the next frame from worker completion. This avoids a second frame of
  // latency when rendering takes longer than the browser refresh interval.
  const delay = (mode ? 1000 / 60 : 1000 / 48) - (performance.now() - lastFrame)
  if (!dirty && delay > 1) {
    timer = setTimeout(() => tick(performance.now()), Math.ceil(delay))
  } else tick(performance.now())
}
function redraw() {
  dirty = true
  epoch++
  schedule()
}
function resize() {
  skyAspect = Math.min(8, Math.max(0.18, home.clientWidth / home.clientHeight))
  redraw()
}
new ResizeObserver(resize).observe(home)
new IntersectionObserver(([entry]) => {
  visible = entry.isIntersecting
  home.classList.toggle('still', !visible)
  if (!mode) {
    resetClock()
    schedule()
    syncAudio()
  }
}).observe(home)
document.addEventListener('visibilitychange', () => {
  resetClock()
  schedule()
  syncAudio()
})
function point(e) {
  if (paused || mode || e.target.closest('a,button')) {
    aim[2] = 0
    return
  }
  const bounds = home.getBoundingClientRect()
  aim[0] = (2 * (e.clientX - bounds.left)) / bounds.width - 1
  aim[1] = (2 * (e.clientY - bounds.top)) / bounds.height - 1
  if (!pointer[2]) {
    pointer[0] = aim[0]
    pointer[1] = aim[1]
  }
  aim[2] = e.buttons || e.pointerType === 'touch' ? 1 : 0.36
}
home.addEventListener('pointermove', point)
home.addEventListener('pointerdown', point)
for (const event of ['pointerup', 'pointerleave', 'pointercancel'])
  home.addEventListener(event, () => {
    aim[2] = 0
  })
function adjustQuality(ms) {
  // Average over several frames to avoid a resize on each expensive shot.
  costs[mode] += ms
  if (++samples[mode] < 16) return
  let ratio = ((mode ? 24 : 17) * samples[mode]) / costs[mode]
  samples[mode] = costs[mode] = 0
  if (ratio > 0.81 && ratio < 1.28) return
  const gain = Math.max(0.72, Math.min(1.18, ratio))
  pixels[mode] = Math.max(
    mode ? 57600 : 78000,
    Math.min(mode ? 372000 : 502000, pixels[mode] * gain),
  )
}
function tick(now) {
  timer = 0
  if (!active() || failed || busy) return
  if (mode && !warm) {
    schedule()
    return
  }
  const delta = Math.max(0, (now - lastTick) / 1000)
  lastTick = now
  if (running()) {
    if (mode) {
      position = Math.min(30, position + delta)
      if (position === 30) {
        playing = false
        savePosition()
        dirty = true
        showControls()
        syncAudio()
      }
      transport()
    } else {
      ambient += delta
      if (!hovering && !strip.contains(document.activeElement)) {
        held += delta
        if (held >= (12 * 60) / 128) changeHighlight(1, true)
      }
      for (let i = 0; i < 3; i++) pointer[i] += (aim[i] - pointer[i]) * (1 - Math.exp(-delta * 12))
      if (!aim[2] && pointer[2] < 0.004) pointer[2] = 0
    }
  }
  if (dirty || running()) {
    const aspect = mode ? 16 / 9 : skyAspect
    const w = 16 * Math.max(7, Math.round(Math.sqrt(pixels[mode] * aspect) / 16))
    const h = mode ? (w * 9) / 16 : Math.min(1200, Math.max(70, Math.round(w / aspect)))
    const time = mode ? Math.min(position, 29.5) : 1.7 + ambient * 0.62
    busy = true
    dirty = false
    lastFrame = now
    worker.postMessage(
      { w, h, time, mode, theme: 0, pointer, epoch, recycle },
      recycle ? [recycle] : [],
    )
    recycle = null
  }
  schedule()
}
function unavailable(message) {
  console.warn(message)
  failed = true
  worker?.terminate()
  if (mode) theatre.close()
  motion.disabled = true
  launch.setAttribute('aria-disabled', 'true')
  launch.removeAttribute('href')
  $('#notice').textContent = 'The live demo needs WebAssembly and web workers.'
}
try {
  worker = new Worker('/engine.js')
  worker.onerror = (e) => unavailable(e.message)
  worker.onmessage = ({ data: d }) => {
    if (d.type === 'error') return unavailable(d.message)
    if (d.type === 'ready') {
      ready = true
      resize()
      return
    }
    if (d.type === 'warm') {
      busy = false
      warm = true
      $('#loading').hidden = true
      resetClock()
      syncAudio()
      schedule()
      return
    }
    busy = false
    if (d.epoch === epoch && d.mode === mode) {
      const ctx = targets[mode]
      if (ctx.canvas.width !== d.w || ctx.canvas.height !== d.h) {
        ctx.canvas.width = d.w
        ctx.canvas.height = d.h
      }
      ctx.putImageData(new ImageData(d.pixels, d.w, d.h), 0, 0)
      if (running()) adjustQuality(d.ms)
    }
    recycle = d.pixels.buffer
    schedule()
  }
} catch (e) {
  unavailable(e)
}
setPaused(paused)

// Decode the original score only on request. Audio and graphics follow
// the same timeline, including seeking, background tabs and the end hold.
let sound = false,
  context,
  track,
  loading,
  source
const sounds = all('.sound')
function syncAudio() {
  source?.stop()
  source = null
  if (!track || !sound || !active() || (mode && (!playing || scrubbing || !warm))) return
  source = context.createBufferSource()
  source.buffer = track
  source.loop = !mode
  source.connect(context.destination)
  source.start(0, (mode ? position : ambient) % 30)
}
function soundLabels() {
  for (const button of sounds) {
    pressed(button, sound)
    button.querySelector('span').textContent = sound ? 'Sound on' : 'Sound off'
  }
}
async function toggleAudio() {
  sound = !sound
  soundLabels()
  if (!sound) {
    syncAudio()
    return
  }
  try {
    context ??= new AudioContext()
    await context.resume()
    loading ??= fetch('/assets/copper-spill.mp3')
      .then((r) => r.arrayBuffer())
      .then((b) => context.decodeAudioData(b))
    track = await loading
    syncAudio()
  } catch (e) {
    loading = null
    sound = false
    soundLabels()
    for (const b of sounds) b.querySelector('span').textContent = 'Retry audio'
  }
}
sounds.forEach((b) => (b.onclick = toggleAudio))
function transport() {
  seek.value = String(position)
  $('#elapsed').textContent = '0:' + String(Math.floor(position)).padStart(2, '0')
  if (toggle.dataset.play !== String(playing) + '/' + (position === 30)) {
    playIcon(
      toggle,
      playing,
      position === 30 ? 'Replay demo' : playing ? 'Pause demo' : 'Play demo',
    )
    toggle.dataset.play = String(playing) + '/' + (position === 30)
  }
}
function togglePlay() {
  if (position >= 30) position = 0
  playing = !playing
  savePosition()
  lastTick = performance.now()
  transport()
  syncAudio()
  redraw()
  showControls()
}
function openIntro() {
  mode = 1
  const params = new URLSearchParams(location.search)
  const time = Number(params.get('t'))
  position = Number.isFinite(time) ? Math.min(30, Math.max(0, time)) : 0
  playing = position < 30 && !params.has('paused')
  scrubbing = false
  $('#loading').hidden = warm
  targets[1].clearRect(0, 0, targets[1].canvas.width, targets[1].canvas.height)
  theatre.showModal()
  resetClock()
  transport()
  syncAudio()
  redraw()
  showControls()
}
theatre.onclose = () => {
  if (document.fullscreenElement === theatre) document.exitFullscreen()
  mode = 0
  playing = false
  scrubbing = false
  resetClock()
  syncAudio()
  redraw()
}
$('#exit').onclick = () => theatre.close()
toggle.onclick = togglePlay
$('.stage').onclick = () => {
  if (theatre.classList.contains('hide')) showControls()
  else togglePlay()
}
seek.oninput = () => {
  scrubbing = true
  position = Number(seek.value)
  syncAudio()
  transport()
  redraw()
}
seek.onchange = () => {
  scrubbing = false
  lastTick = performance.now()
  if (position === 30) playing = false
  savePosition()
  syncAudio()
  transport()
  redraw()
  showControls()
}
fs.hidden = !document.fullscreenEnabled
fs.onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await theatre.requestFullscreen()
  } catch {
    fs.hidden = true
  }
}
theatre.onkeydown = (e) => {
  if (e.key === ' ' && !e.target.matches('button:focus-visible:not(#exit)')) {
    e.preventDefault()
    togglePlay()
  } else if (e.key === 'm') toggleAudio()
}
let hideTimer
function showControls() {
  theatre.classList.remove('hide')
  clearTimeout(hideTimer)
  if (playing)
    hideTimer = setTimeout(() => {
      if (playing && !scrubbing) theatre.classList.add('hide')
    }, 2400)
}
theatre.onpointermove = theatre.onpointerdown = theatre.onfocusin = showControls

// Path and query are sufficient to reconstruct a fresh tab. Ordinary links
// still support opening a new tab and copying the current destination.
function savePosition() {
  if (!theatre.open) return
  const url = new URL('/intro/', location.origin)
  if (position > 0) url.searchParams.set('t', String(Math.round(position * 100) / 100))
  if (!playing) url.searchParams.set('paused', '1')
  history.replaceState(history.state, '', url)
}

function currentPage() {
  return location.pathname.replace(/\/(?:index\.html)?$/, '') || '/'
}

function showRoute() {
  const path = currentPage()
  if (theatre.open && path !== '/intro') theatre.close()
  if (guide.open && path !== '/guide') guide.close()
  if (path === '/intro' && !theatre.open && !failed) openIntro()
  if (path === '/guide' && !guide.open) openGuide()
}

for (const [link, dialog, path] of [
  [launch, theatre, '/intro'],
  [explore, guide, '/guide'],
]) {
  link.addEventListener('click', (event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return
    event.preventDefault()
    if (!link.hasAttribute('href')) return
    history.pushState({ fromHome: true }, '', link.href)
    showRoute()
  })
  dialog.addEventListener('close', () => {
    if (currentPage() !== path || dialog.open) return
    if (history.state?.fromHome) history.back()
    else history.replaceState(null, '', '/')
  })
}
window.addEventListener('popstate', showRoute)
showRoute()
