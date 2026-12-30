import {scene} from './controls.js'
import {HOME,clamp,wrap} from './earth.js'
import {el,on,show,text,date,format,coordinate,menu,playback,busy,note,pressed,warnImagery} from './hud.js'

const replayOnly=document.documentElement.hasAttribute('data-replay-only')
const DAY = 86400000, START = 52200000
const sunrise = Date.UTC(2026,11,25)
const localTime = t => ((t%DAY)+DAY)%DAY
const initialFlight = 'UAL2441'
const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches
const settings = {lighting:0,grid:true,lightTrails:false,aircraft:true,links:true,trails:true,hubs:false,floor:0}
const state = {
  lesson:1, mode:'replay', tour:false, at:START, stamp:Date.now(), rate:60, playing:!reduced,
  current:null, follow:false, day:null, airports:{}, archive:null, rows:[],
  snapshot:null, loading:true, buffering:false, floor:0, mapProblem:''
}
let globe, exposure, traffic, data, finder, player, source, pair, routes, orbit, connections
let lastRows=-Infinity, lastHud=-Infinity, lastFloor=0, selection=initialFlight, started=false
let pendingReplay=false, pendingTour=false, earthReady=false
let snapRows=[], liveProblem='', collecting=null, loadingWorld=false
let interrupted=false, resumeFrame=0
const replayRows=[], altitudeSample={}

function clock(now=Date.now()) {
  return pair?.active() || (started && !state.buffering) ? localTime(data.replayTime(state,now)) : state.at
}

function change(at,playing=state.playing,rate=state.rate) {
  if (state.buffering) busy('')
  state.buffering=false
  state.at=localTime(at)
  state.playing=playing
  state.rate=rate
  state.stamp=Date.now()
  lastRows=lastHud=-Infinity
  globe?.redraw()
}
function interrupt() {
  state.follow=false
  lastHud=-Infinity
}

function commit() {
  if (state.mode!=='recording') pair?.send()
}

function cinematic(active) {
  if (state.tour===active) return
  state.tour=active
  show('tourHud',active)
  el('sky').classList.toggle('tour',active)
  if (active) {
    clear()
    traffic.pointer=null
    el('detail').classList.remove('more')
    globe.stop()
    globe.fly(orbit(0),600)
  }
  lastRows=lastHud=-Infinity
}

function endTour() {
  cinematic(false)
  selection=initialFlight
  choosePending(START)
  change(START,false,60)
  globe.fly(HOME,700)
}

function tour() {
  pendingTour=pendingReplay=false
  if (state.tour) endTour()
  else {
    cinematic(true)
    change(0,true,1440)
  }
  commit()
}

function read() {
  const c=globe.target()
  const p=state.current && state.follow?data.position(state.current,clock()):c
  return {
    at:Math.floor(clock()),mode:state.tour?'tour':state.mode,rate:state.rate,playing:state.playing,
    selected:state.current?.view ? `${state.current.flight}.${state.current.id}` : selection || '',
    follow:state.follow,lat:p.lat.toFixed(6),lon:p.lon.toFixed(6),zoom:c.zoom.toFixed(4)
  }
}

function shared(s) {
  pendingTour=pendingReplay=false
  const inTour=s.mode==='tour'
  const target=inTour?'replay':s.mode
  if (state.mode!==target) mode(target)
  const raw=data.replayTime(s,Date.now())
  if (inTour && raw>=DAY) { endTour();return }
  cinematic(inTour)
  const at=localTime(raw)
  change(at,s.playing,s.rate)
  if (inTour) return
  selection=s.selected
  choosePending(at)
  state.follow=s.follow
  const c=globe.target()
  if (Math.abs(c.lat-s.lat)+Math.abs(wrap(c.lon-s.lon))+Math.abs(c.zoom-s.zoom)>.001)
    globe.fly(s,360)
}

function choosePending(at) {
  if (!selection) { state.current=null;return }
  if (state.mode==='replay') state.current=state.archive?.find(selection,at)||null
  else {
    const previous=state.current
    const matches=snapRows.filter(r=>r.flight===selection)
    if (previous && !previous.view && matches.length>1)
      matches.sort((a,b)=>data.distance(a,previous)-data.distance(b,previous))
    state.current=matches[0]||null
  }
}

function clear() {
  state.current=null
  selection=''
  interrupt()
  globe.redraw()
}

function choose(r,move=false) {
  if (!r) return
  pendingReplay=pendingTour=false
  state.follow=false
  state.current=r
  selection=r.view ? r.flight+"."+r.id : r.flight
  let at=clock()
  if (r.view && (at<r.start || at>r.end)) {
    at=r.start+Math.floor((r.end-r.start)*.35)
    change(at)
  }
  if (move) {
    const position=data.position(r,at)
    globe.fly({lat:position.lat,lon:position.lon,zoom:Math.max(1.25,Math.min(3,globe.get().zoom))})
  }
  lastHud=-Infinity
  globe.redraw()
  commit()
}

function restart() {
  const r=state.current
  if (!r?.view) return
  const p=data.fix(r,0)
  change(r.start,true)
  state.follow=true
  globe.fly({lat:p.lat,lon:p.lon,zoom:3.2})
  commit()
}

function follow() {
  const r=state.current
  if (!r) return
  if (r.view && (clock()<r.start || clock()>r.end)) return restart()
  state.follow=!state.follow
  if (state.follow) {
    const p=data.position(r,clock())
    globe.fly({lat:p.lat,lon:p.lon,zoom:Math.max(2.45,globe.get().zoom)})
  } else globe.stop()
  lastHud=-Infinity
  commit()
}

function mode(name) {
  const replay=name==='replay'
  if (name===state.mode) {
    if (name==='live') source?.refresh()
    return
  }
  source?.stop()
  if (!replay) {
    pendingReplay=pendingTour=false
    cinematic(false)
  }
  if (state.mode==='replay') change(clock())
  state.mode=name
  snapRows=[]
  state.snapshot=null
  liveProblem=''
  state.rows=[]
  clear()
  note('')
  finder?.reset()
  el('sky').classList.toggle('liveMode',!replay)
  pressed('replay',replay)
  show('paths',replay && state.lesson>=4)
  el('pathsLayer').disabled=!replay
  el('links').disabled=!replay
  pressed('live',name==='live')
  show('playback',!replay || !!state.day && state.lesson>=4)
  if (name==='live') {
    busy('Requesting live positions…')
    source.start()
  } else if (replay) {
    busy('')
    if (!pair?.active()) state.stamp=Date.now()
    if (!state.day) load()
    else if (state.lesson>=4 && state.archive.loaded.size<state.day.parts) collect()
    else if (state.mapProblem) note(state.mapProblem,load)
  }
  lastRows=lastHud=-Infinity
}

function accept(frame) {
  state.snapshot=frame
  liveProblem=''
  snapRows=frame.aircraft.map((p,i)=>({...p,id:i,from:'',to:''}))
  choosePending(clock())
  lastRows=lastHud=-Infinity
  finder?.reset()
  busy('')
  note('')
  globe.redraw()
}
function unavailable(message) {
  busy('')
  liveProblem=message
  lastHud=-Infinity
  note(message,source.refresh)
  globe.redraw()
}

function refreshRows(at) {
  const all=state.mode==='replay' ? state.archive?.active(at,replayRows)||[] : snapRows
  state.floor=settings.floor
  state.rows=state.floor ? all.filter(r=>data.position(r,at,altitudeSample).alt>=state.floor) : all
}

function liveSummary(utc) {
  const output=el('liveMessage')
  const age=utc?Math.max(0,Math.floor((Date.now()-utc)/1000)):0
  const saved=state.mode==='recording'
  const old=!saved && !!(state.snapshot?.stale || liveProblem || age>300)
  const desc=saved?'Saved snapshot':old?'Last known snapshot':utc?'Latest live snapshot':'Live feed'
  const detail=saved?'Recorded on this server · Positions at capture':liveProblem ||
    state.snapshot?.error || (utc?`${Math.floor(age/60)}m ${age%60}s old · Refreshes every 4 min`:'Waiting for a report…')
  const key=desc+detail
  if (output.dataset.key!==key) {
    output.dataset.key=key
    const label=document.createElement('strong')
    label.textContent=desc
    output.replaceChildren(label,detail)
  }
  text('scope',saved?'Recorded positions':old?'Last reported':'Global snapshots')
}

function frame(now) {
  const wall=Date.now()
  if (state.tour && state.day) {
    const waiting=state.buffering
    if (data.advanceTour(state,wall,pair?.active())) endTour()
    if (waiting!==state.buffering) {
      busy(state.buffering?'Waiting for the next part of the replay…':'')
      lastRows=lastHud=-Infinity
    }
  }
  const replay=state.mode==='replay', at=clock(wall)
  const camera=state.tour?orbit(at/DAY):null
  const r=state.current
  const active=r && (!r.view || at>=r.start && at<=r.end)
  const location=r?data.position(r,at):null
  const utc=replay?(state.day?.day||sunrise)+at:state.snapshot?.asOf
  // During a tour a single render step can cross many take-offs and
  // landings. Reuse the array but always match this frame's UTC time.
  if (lastFloor!==settings.floor || lastRows===-Infinity ||
      replay && state.playing && started && !state.buffering) {
    if (state.buffering) state.rows=[]
    else refreshRows(at)
    if (lastFloor!==settings.floor) finder?.reset()
    lastFloor=settings.floor
    lastRows=now
  }
  settings.exposure=replay && !state.buffering && (!state.loading || state.tour) && exposure && (settings.lightTrails || state.tour)
    ? exposure.read(state.archive,at,state.floor):null
  if (state.follow && r && !active) state.follow=false
  if (now-lastHud>=80) {
    lastHud=now
    const c=globe.get()
    text('camera',coordinate(c.lat,'N','S')+' '+coordinate(c.lon,'E','W'))
    el('plus').disabled=c.zoom>=23.995
    el('minus').disabled=c.zoom<=1.005
    const indexOnly=replay && state.lesson<4
    if (camera) {
      text('tourRegion',camera.region)
      text('tourCount',state.buffering?'—':format(state.rows.length))
    }
    show('exposureKey',state.tour && !!settings.exposure)
    show('traceLegend',!!settings.exposure)
    show('linkLegend',!!routes && settings.links && replay && c.zoom<3.4)
    text('total',format(indexOnly?Object.keys(state.airports).length:state.rows.length))
    text('unit',indexOnly?'airports':state.floor?'filtered':state.rows.length===1?'flight':'flights')
    if (indexOnly) text('scope','Airport catalogue')
    else if (replay) {
      const partial=state.mapProblem || state.archive?.loaded.size<state.day?.parts
      text('scope',state.loading?'Loading tracks':!state.day?'Replay unavailable':partial?'Partial coverage':'Global air traffic')
    }
    else liveSummary(utc)
    finder?.update(r,location,active)
    finder?.renderList()
    player?.(at,utc)
  }
  const locked=state.follow && active
  return {
    utc:utc||Date.now(),running:replay&&state.playing&&started&&!state.buffering,
    moving:(locked || state.tour) && state.playing && replay && !state.buffering,
    camera:camera || (locked?{lat:location.lat,lon:location.lon,zoom:globe.get().zoom}:null),
    paint(ctx,v) {
      if (!traffic) return
      if (settings.exposure && (exposure.fallback || el('earth').dataset.renderer==='canvas')) exposure.cpu(ctx,v)
      if (replay && settings.links && routes) routes(ctx,v,state.tour)
      traffic.paint(ctx,v,{rows:state.rows,at,current:r,location,layers:settings,airports:state.airports,active})
      el('traffic').classList.toggle('hit',!!traffic.near)
    }
  }
}

function pauseDownloads() {
  cancelAnimationFrame(resumeFrame)
  if (!collecting) return
  interrupted=true
  collecting.abort()
  collecting=null
}

function resumeDownloads() {
  if (!interrupted) return
  interrupted=false
  collect()
}

async function collect() {
  if (collecting || !state.day) return
  const task=new AbortController()
  collecting=task
  state.loading=true
  // WebKit can reject pending fetches before pagehide. Stop the queue before
  // those failures start more downloads in the departing document.
  const leaving=()=>{
    if (collecting!==task) return
    pauseDownloads()
    // A cancelled navigation keeps painting. A real pagehide cancels this
    // frame and leaves pageshow to resume the missing parts on return.
    resumeFrame=requestAnimationFrame(resumeDownloads)
  }
  window.addEventListener('beforeunload',leaving,{once:true})
  try {
    const failed=await data.loadReplay(state.day,state.archive,()=>{
      if (!started) {
        started=true
        if (!pair?.active()) state.stamp=Date.now()
      }
      if (state.mode!=='replay') return
      if (!state.current && selection) choosePending(clock())
      if (pendingTour) openTour()
      if (pendingReplay) openReplay()
      if (!state.buffering && !pendingTour) busy('')
      lastRows=lastHud=-Infinity
      globe.redraw()
    },{tour:pendingTour || state.tour,at:clock(),earth:globe.ready,signal:task.signal})
    if (failed.length>0 && state.mode==='replay') {
      const count=failed.length
      note(`${count} replay ${count===1?'part':'parts'} unavailable. Retry for full coverage.`,collect)
    } else if (!failed.length) {
      if (state.archive.rows.length!==state.day.legs || state.archive.fixes!==state.day.fixes)
        throw Error('The local data does not match this day')
      if (state.mode==='replay') note(state.mapProblem,state.mapProblem?load:null)
    }
  } catch(e) {
    if (!task.signal.aborted && state.mode==='replay') note(e.message,collect)
  } finally {
    window.removeEventListener('beforeunload',leaving)
    if (collecting===task) collecting=null
    if (!task.signal.aborted) state.loading=false
    if (!task.signal.aborted && state.mode==='replay') {
      if (!state.buffering) busy('')
      if (!state.buffering) refreshRows(clock())
      finder?.reset()
      if (!state.current && selection && !pair?.active() && state.archive.loaded.size===state.day.parts) selection=''
      show('playback',true)
      if (pendingReplay) openReplay()
    }
    if (!task.signal.aborted) {
      lastRows=lastHud=-Infinity
      globe.redraw()
    }
  }
}

async function load() {
  if (loadingWorld) return
  loadingWorld=state.loading=true
  if (state.mode==='replay') busy('Opening the world index…')
  try {
    const {day,airports,links}=await data.world(replayOnly)
    routes=links.length && Object.keys(airports).length?connections(links,airports):null
    state.day=day
    state.airports=airports
    state.mapProblem=!Object.keys(airports).length?'Airport index unavailable. Showing positions without place names.':
      !links.length?'Airport links unavailable. Other layers still work.':''
    if (!day) throw Error('Replay index unavailable')
    if (state.lesson===2 || state.lesson===3) {
      state.loading=false
      if (state.mode!=='replay') return
      busy('')
      settings.hubs=true
      el('hubs').checked=true
      globe.settings(settings)
      text('total',format(Object.keys(airports).length))
      text('unit','airports')
      if (state.mapProblem) note(state.mapProblem,load)
      else note('Airport catalogue loaded. Open the layers to show or hide major hubs.')
      return
    }
    text('dataset',`${format(day.fixes)} sampled ADS-B positions across ${format(day.legs)} segments on ${date(day.day)} UTC. Positions between reports are interpolated. Gaps split tracks. Airports are near observed endpoints, not scheduled routes.`)
    show('playback',true)
    await collect()
  } catch (e) {
    state.loading=false
    if (state.mode==='replay') {
      busy('')
      note(e.message,load)
    }
  } finally {
    loadingWorld=false
    lastHud=-Infinity
    globe.redraw()
  }
}

// Direct links and history navigation use the same playback rules.
function openTour() {
  pendingReplay=pendingTour=false
  if (pair?.active()) { note('Leave the shared view to open the tour.'); return }
  if (!state.archive.loaded.has(0) || !earthReady) {
    pendingTour=true
    if (state.mode!=='replay') mode('replay')
    return
  }
  if (state.mode!=='replay') mode('replay')
  busy('')
  cinematic(true)
  change(0,!reduced,1440)
}

// A link identifies one observed segment, even when its callsign flew
// another leg later on the same day. Opening it never starts a live request.
function openReplay() {
  pendingTour=pendingReplay=false
  if (!location.hash.startsWith('#flight/')) return
  if (pair?.active()) { note('Leave the shared view to open a flight link.'); return }
  const fields=/^#flight\/(\d{4}-\d{2}-\d{2})\/([A-Z0-9]{1,8}\.(?:0|[1-9]\d{0,6}))\/(0|[1-9]\d{0,7})$/.exec(location.hash)
  const at=fields && Number(fields[3])
  const valid=fields && at<DAY && (!state.day || state.day.date===fields[1])
  const r=valid && state.archive.find(fields[2],at)
  if (valid && !r && state.day?.parts!==state.archive.loaded.size) {
    // Progress callbacks only resolve a link in Replay. Enter it now so a
    // later switch to Live or a recording can cancel this pending choice.
    pendingReplay=true
    if (state.mode!=='replay') mode('replay')
    return
  }
  if (!r || at<r.start || at>r.end) {
    if (state.mode==='replay' && !state.current) { selection=initialFlight; choosePending(clock()) }
    note('This observation is unavailable. Try a flight search.')
    return
  }
  if (state.mode!=='replay') mode('replay')
  cinematic(false)
  change(at,false,60)
  choose(r,true)
}

async function run() {
  if (replayOnly) state.lesson=5
  else {
    const lessonReq=await fetch('/api/lesson')
    state.lesson=await lessonReq.json()
  }
  const n=state.lesson
  el('sky').classList.toggle('early',n<4)
  globe=scene({
    frame,interrupt,commit,
    hover(point){ if(traffic && finder){traffic.pointer=point;globe.redraw()} },
    pick(x,y,touch){
      if (!finder) return
      const hit=traffic.closest(x,y,touch?21:13)
      if (hit) choose(hit.row)
      else if (el('detail').classList.contains('more')) el('detail').classList.remove('more')
    },
    fail:message=>warnImagery(typeof message==='string'?message:'Could not load Earth imagery.')
  })
  globe.settings(settings)
  menu(n,globe,settings,commit,interrupt)
  on('home',()=>{interrupt();globe.fly(HOME);commit()})
  if (replayOnly) {
    show('lesson',false)
    show('guideLink',true)
  }
  if (n===1) {busy('');return}
  const [replay, {Traffic}, paths, orbitModule, search] = await Promise.all([
    import('./replay.js'), import('./planes.js'), n>=4 && import('./exposure.js'),
    import('./orbit.js'), n>=5 && import('./flight.js')
  ])
  data=replay
  if (n>=4) {
    exposure=new paths.Exposure()
  }
  ;({orbit,connections}=orbitModule)
  traffic=new Traffic()
  state.archive=new data.Replay()
  show('overview',true)
  if (n>=3 && !replayOnly) {
    const {feed}=await import('./feed.js')
    source=feed(accept,unavailable)
    show('modes',true)
    if (n===3) el('replay').replaceChildren('Airports')
    on('live',()=>{mode('live');commit()})
    on('replay',()=>{mode('replay');commit()})
    window.addEventListener('pagehide',()=>source.stop())
    window.addEventListener('pageshow',e=>{if(e.persisted && state.mode==='live')source.start()})
  }
  player=playback(state,clock,change,commit,tour)
  if (n>=5) {
    finder=search.explorer(state,{
      choose,follow,restart,close:()=>{clear();commit()},currentTime:clock,redraw:globe.redraw
    })
  } else selection=''
  if (n>=6) {
    const {recordings}=await import('./recordings.js')
    recordings(frame=>{
      if (pair?.active()) { pair.leave();note('Viewing this recording locally') }
      mode('recording')
      accept(frame)
    })
  }
  if (n>=7) {
    const {pairing}=await import('./pair.js')
    pair=pairing(read,shared,()=>{
      if (state.mode==='replay') change(clock())
    })
  }
  document.addEventListener('keydown',e=>{
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]') ||
        e.target.closest('input,select,textarea')) return
    if (e.key.toLowerCase()==='l' && exposure && !state.tour && state.mode==='replay') {
      e.preventDefault()
      el('paths').click()
    }
    if (e.key==='/' && finder && !state.tour) {e.preventDefault();finder.search(true)}
    if (e.code==='Space' && started && state.mode==='replay' && !e.target.closest('button,a')) {
      e.preventDefault()
      el('play').click()
    }
    if (e.key==='Escape') {
      if (state.tour) tour()
      else if (el('sky').classList.contains('searching')) finder?.search(false)
      else if (el('sky').classList.contains('focus')) el('theatre').click()
      else if (state.current) {clear();commit()}
    }
  })
  if (n>=5) {
    pendingReplay=location.hash.startsWith('#flight/')
    if (pendingReplay) selection=''
  }
  if (n>=4) {
    pendingTour=location.hash==='#tour'
    window.addEventListener('pagehide',pauseDownloads)
    window.addEventListener('pageshow',resumeDownloads)
    globe.ready.then(()=>{
      earthReady=true
      if (pendingTour) openTour()
    })
    window.addEventListener('hashchange',()=>{
      if (location.hash==='#tour') openTour()
      else if (n>=5) openReplay()
      else pendingTour=false
    })
  }
  await load()
}

run().catch(error=>{
  console.error(error)
  busy('')
  note('Could not open Airspace. Reload to try again.',()=>location.reload())
})
