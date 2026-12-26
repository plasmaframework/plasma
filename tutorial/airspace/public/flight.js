import { el, on, show, text, time, date, pressed, uses, format, coordinate, copyAddress } from './hud.js'
import { clamp } from './earth.js'
import { fix, position, distance } from './replay.js'

const names = {
  A20N:'Airbus A320neo',A21N:'Airbus A321neo',A332:'Airbus A330-200',A333:'Airbus A330-300',
  A339:'Airbus A330-900',A343:'Airbus A340-300',A346:'Airbus A340-600',A359:'Airbus A350-900',
  A35K:'Airbus A350-1000',A388:'Airbus A380-800', B712:'Boeing 717-200',B37M:'Boeing 737 MAX 7',
  B38M:'Boeing 737 MAX 8',B39M:'Boeing 737 MAX 9',B737:'Boeing 737-700',B738:'Boeing 737-800',
  B739:'Boeing 737-900',B744:'Boeing 747-400',B748:'Boeing 747-8',B752:'Boeing 757-200',
  B753:'Boeing 757-300',B762:'Boeing 767-200',B763:'Boeing 767-300',B764:'Boeing 767-400',
  B772:'Boeing 777-200',B773:'Boeing 777-300',B77L:'Boeing 777-200LR / F',B77W:'Boeing 777-300ER',
  B788:'Boeing 787-8',B789:'Boeing 787-9',B78X:'Boeing 787-10',BCS1:'Airbus A220-100',
  BCS3:'Airbus A220-300',E75L:'Embraer 175',E75S:'Embraer 175',AT76:'ATR 72-600',DH8D:'Dash 8-400'
}

function aircraft(type) {
  if (names[type]) return names[type]
  if (/^A3(1[89]|2[01])$/.test(type)) return 'Airbus '+type
  if (/^E1/.test(type)) return 'Embraer '+type.slice(1)
  return type
}

function profile(r) {
  const max = 52000
  const points = Array.from({length:r.n},(_,i)=>fix(r,i))
  const x = p => (p.at-r.start)/(r.end-r.start)*270
  const y = p => 54 - p.alt/max*52
  let d='',km=0
  for (let i=0;i<points.length;i++) {
    const p=points[i]
    d+=(i?'L':'M')+x(p).toFixed(2)+' '+y(p).toFixed(2)
    if (i) km+=distance(points[i-1],p)
  }
  el('curve').setAttribute('d',d)
  el('shade').setAttribute('d',d+'L270 56H0Z')
  text('length',format(km)+' km')
  text('begin',time(r.start,true)+' UTC')
  text('finish',time(r.end,true)+' UTC')
  return p=>{
    el('hairline').setAttribute('d','M'+x(p)+' 1V56')
    el('knob').setAttribute('cx',x(p))
    el('knob').setAttribute('cy',y(p))
    el('progress').style.setProperty('--done',clamp(x(p)/2.7,0,100)+'%')
  }
}

function flightRow(r,now,select,current) {
  const button=document.createElement('button')
  button.className='flightRow'
  const past = r.view && (now<r.start || now>r.end)
  const mark=document.createElement('span')
  mark.className='planeChip'
  const jet=uses(past?'time':'flight')
  if (!past) jet.style.transform=`rotate(${position(r,now).track}deg)`
  mark.append(jet)
  const info=document.createElement('span'), title=document.createElement('strong'), sub=document.createElement('small')
  title.textContent=r.flight
  sub.textContent=r.type+(past?' · '+time(r.start,true):'')
  info.append(title,sub)
  const path=document.createElement('span')
  path.className='path'
  if (r.from || r.to) {
    path.append(r.from||'…',uses('arrow'),r.to||'…')
    path.title='Near the first and last reported positions'
  } else path.textContent=format(position(r,now).alt)+' ft'
  button.setAttribute('aria-current',String(current===r))
  button.append(mark,info,path)
  button.onclick=()=>select(r,true)
  return button
}

// Give each part of the world a turn even when one receiver network
// supplies most of the active flights. Prefer long, well-observed segments.
function region({lat,lon}) {
  if (lon < -30 && lon >= -168) return lat >= 13 ? 0 : 3
  if (lon >= -30 && lon < 38) return lat >= 35 ? 1 : 6
  if (lon >= 38 && lon < 95) return 4
  return lat >= 0 ? 2 : 5
}

export function featuredFlights(rows,at,current,round) {
  const flights=[], seen=new Set()
  const groups=Array.from({length:7},()=>[])
  const take=r=>{
    if (r && !seen.has(r.flight)) {
      seen.add(r.flight)
      flights.push(r)
    }
  }
  if (!round && rows.includes(current)) take(current)
  const skip=flights.length ? region(position(current,at)) : -1
  const point={}
  for (const r of rows) groups[region(position(r,at,point))].push(r)
  function score(r) {
    return (r.from && r.to ? 1000 : 0) + (r.n || 0)
  }
  for (const group of groups) {
    group.sort((a,b)=>score(b)-score(a) || a.id-b.id)
  }
  // The arrival order of concurrent downloads cannot change the result.
  for (let i=0;i<rows.length && flights.length<7;i++) {
    let more=false
    for (let j=0;j<groups.length && flights.length<7;j++) {
      const index=(j+round)%groups.length, group=groups[index]
      const k=i-Number(index===skip)
      if (k>=group.length) continue
      more=true
      if (k>=0) take(group[(round*7+k)%group.length])
    }
    if (!more) break
  }
  return flights
}

// Keep the list stable while the pointer is on a row or keyboard focus is
// inside it. An exact callsign can jump to a different time on replay day.
export function explorer(state,{choose,follow,restart,close,currentTime,redraw}) {
  show('explorer',true)
  show('openSearch',true)
  const input=el('search'), list=el('list')
  let lastQuery='',lastCheck=-Infinity, round=0, featured=[], prev=null, plot=null, lastRows=[]
  function search(open) {
    el('sky').classList.toggle('searching',open)
    if (open) {
      if (el('sky').classList.contains('focus')) el('theatre').click()
      fitRows()
      input.focus()
      input.select()
    } else input.blur()
  }
  on('openSearch',()=>search(true))
  on('closeSearch',()=>search(false))
  function selected(r,move) {
    choose(r,move)
    search(false)
    input.value=''
    renderList(true)
  }
  function renderList(force=false) {
    const q=input.value.trim().toUpperCase()
    show('clear',!!q)
    show('shortcut',!q)
    show('shuffle',!q)
    const rows=state.rows, at=currentTime()
    const replay=state.mode==='replay'
    if (!force && (list.contains(document.activeElement) || list.matches(':hover'))) return
    if (!force && lastQuery===q && performance.now()-lastCheck < (q?2500:7000)) return
    lastCheck=performance.now()
    lastQuery=q
    let results
    if (q) {
      const found=[],other=[]
      const source = replay ? state.archive.rows : rows
      const names = new Set()
      if (replay && q.length>=2) {
        for (const [key,value] of Object.entries(state.airports)) {
          if (Array.isArray(value) && String(value[0]).toUpperCase().includes(q)) names.add(key)
        }
      }
      for (const r of source) {
        const exact=r.flight===q
        const prefix=r.flight.startsWith(q) || r.type.startsWith(q)
        if (!exact && !prefix && q!==r.from && q!==r.to && !names.has(r.from) && !names.has(r.to)) continue
        if (state.floor && position(r,at).alt < state.floor) continue
        const active=!r.view || (r.start<=at && r.end>=at)
        if (!active && !exact && other.length>=36) continue
        if (active && !exact && found.length>=36) continue
        if (exact) (active?found:other).unshift(r)
        else (active?found:other).push(r)
      }
      results=[...found,...other].sort((a,b)=>Number(b.flight===q)-Number(a.flight===q)).slice(0,30)
      text('matches',replay?'Matches · All day':'Matches · Snapshot')
    } else {
      if (force || featured.length<4 || featured.some(r=>!rows.includes(r))) {
        featured=featuredFlights(rows,at,state.current,round)
      }
      results=featured
      text('matches',state.floor?'Filtered flights':'Featured flights')
    }
    list.replaceChildren(...results.map(r=>flightRow(r,at,selected,state.current)))
    if (force) list.scrollTop=0
    fitRows()
    show('noMatches',!results.length)
    text('noMatches',q?'No matching observations':state.loading?'Loading observations…':'No positions in this view')
    lastRows=results
  }
  function fitRows() {
    const height=list.firstElementChild?.getBoundingClientRect().height
    const available=parseFloat(getComputedStyle(list).maxHeight)
    if (!height || !Number.isFinite(available)) return
    const n=Math.max(1,Math.floor(available/height))
    list.style.height=Math.ceil(n*height)+'px'
  }
  window.addEventListener('resize',fitRows)
  document.fonts.ready.then(fitRows)
  on('clear',()=>{input.value='';renderList(true);input.focus()})
  on('shuffle',()=>{round++;renderList(true)})
  input.oninput=()=>renderList(true)
  input.onkeydown=e=>{
    if (e.key==='Enter' && lastRows[0]) {e.preventDefault();selected(lastRows[0],true)}
    if (e.key==='ArrowDown') { e.preventDefault();list.firstElementChild?.focus() }
    if (e.key==='Escape') {e.preventDefault();input.value='';renderList(true);search(false)}
  }
  list.onkeydown=e=>{
    if (e.key==='ArrowDown') {e.preventDefault();e.target.nextElementSibling?.focus()}
    if (e.key==='ArrowUp') {e.preventDefault();(e.target.previousElementSibling||input).focus()}
    if (e.key==='Escape') search(false)
  }
  function expand(open) {
    el('detail').classList.toggle('more',open)
    el('toggleDetail').setAttribute('aria-expanded',String(open))
  }
  el('detail').querySelector('.flightHead').onclick=e=>{
    if (!e.target.closest('button') || e.target.closest('#toggleDetail')) expand(!el('detail').classList.contains('more'))
  }
  on('closeDetail',()=>{expand(false);close()})
  on('startLeg',()=>{expand(false);restart()})
  on('linkFlight',()=>{
    const r=state.current
    if (!r?.view || !state.day) return
    const at=clamp(Math.floor(currentTime()),r.start,r.end)
    const address=new URL(location.pathname,location.origin)
    address.hash=`flight/${state.day.date}/${r.flight}.${r.id}/${at}`
    el('flightLink').value=address.href
    text('linkTitle',`Share ${r.flight}`)
    text('linkSummary',`Anyone with access to this site can open an independent replay paused at ${time(at)} UTC on ${date(state.day.day)}.`)
    text('linkMessage','')
    show('sendFlight',typeof navigator.share==='function')
    el('flightDialog').showModal()
  })
  on('copyFlight',()=>copyAddress(el('flightLink'),'linkMessage'))
  on('sendFlight',async()=>{
    try { await navigator.share({title:el('linkTitle').textContent,url:el('flightLink').value}) }
    catch(error) { if (error.name!=='AbortError') text('linkMessage','Use Copy link instead.') }
  })
  on('follow',()=>{expand(false);follow()})
  function update(r,p,active) {
    if (prev!==r) {
      prev=r
      show('detail',!!r)
      el('sky').classList.toggle('selected',!!r)
      if (r) {
        text('callsign',r.flight)
        text('aircraft',aircraft(r.type)+(aircraft(r.type)!==r.type?' · '+r.type:''))
        show('profile',!!r.view)
        show('route',!!r.view)
        show('startLeg',!!r.view)
        show('linkFlight',!!r.view)
        show('coordinates',!r.view)
        el('detail').classList.toggle('single',!r.view)
        if (r.view) {
          text('from',r.from||'—')
          text('to',r.to||'—')
          for (const [id,key] of [['origin',r.from],['destination',r.to]]) {
            const name = state.airports[key]?.[0] || (key?'Near airport':'Unknown')
            el(id).title=name
            text(id,name)
          }
          plot=profile(r)
        }
      }
      featured=[]
      lastCheck=-Infinity
      round=0
    }
    if (!r || !p) return
    text('alt',format(Math.round(p.alt/100)*100))
    text('speed',format(p.speed))
    text('heading',String(Math.round(p.track)%360).padStart(3,'0'))
    text('coordinates',coordinate(p.lat,'N','S')+'   '+coordinate(p.lon,'E','W'))
    if (r.view) {
      plot(p)
      const detail=p.alt<state.floor?'Selected flight below altitude filter':'Airports near observed endpoints'
      text('routeCaption',active?detail:currentTime()<r.start?'Before first observation':'Last position · Track ended')
    } else text('routeCaption','Snapshot · Reported '+Math.round(r.age)+'s before capture')
    pressed('follow',state.follow)
    const action = state.follow?'Following':active?'Follow flight':'Jump to flight'
    const button=el('follow')
    if (button.getAttribute('aria-label')!==action) {
      button.querySelector('span').textContent=action
      button.setAttribute('aria-label',action)
    }
  }
  return { update, renderList, search, reset(){prev=undefined;featured=[];lastCheck=-Infinity;redraw()} }
}
