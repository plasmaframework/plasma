import { clamp, wrap } from './earth.js'

export const DAY = 86400000
const BIN = 300000
const STEP = 9
const PARTS = 12
const WINDOW = DAY / PARTS
const LIMIT = 4194304
const stamp = (r, i) => r.view.getUint16(r.offset + i*STEP, true) * 2000

function ascii(view, p, length) {
  let value = ''
  for (let i = 0; i < length; i++) {
    const ch = view.getUint8(p+i)
    if (!ch) break
    if (!(ch >= 48 && ch <= 57 || ch >= 65 && ch <= 90)) throw Error('Invalid track name')
    value += String.fromCharCode(ch)
  }
  return value
}

export function decode(buffer, shard) {
  const view = new DataView(buffer)
  if (view.byteLength < 12 || view.byteLength > LIMIT || ascii(view,0,4) !== 'ROW3')
    throw Error('Unknown replay format')
  if (view.getUint16(8,true)!==shard || shard>=PARTS || view.getUint16(10,true)!==PARTS)
    throw Error('Wrong replay part')
  const count = view.getUint32(4,true)
  if (!count || count > 50000) throw Error('Unexpected number of tracks')
  const rows = []
  let offset = 12, id = 0
  for (let i = 0; i < count; i++) {
    if (offset>=view.byteLength) throw Error('Missing segment number')
    const delta=view.getUint8(offset++)
    if (delta===255) {
      if (offset+4>view.byteLength) throw Error('Incomplete segment number')
      const absolute=view.getUint32(offset,true)
      if (absolute-id<255) throw Error('Invalid segment number')
      id=absolute
      offset+=4
    } else {
      if (i && !delta) throw Error('Duplicate segment number')
      id+=delta
    }
    if (id>=800000) throw Error('Invalid segment number')
    if (offset + 20 > view.byteLength) throw Error('Incomplete track header')
    const n = view.getUint16(offset+18, true)
    if (n < 2 || offset + 20 + n*STEP > view.byteLength) throw Error('Incomplete observations')
    const r = { id, view, offset: offset+20, n,
      flight: ascii(view,offset,8), type: ascii(view,offset+8,4),
      from: ascii(view,offset+12,3), to: ascii(view,offset+15,3),
      start: 0, end: 0 }
    r.start = stamp(r, 0)
    r.end = stamp(r, n-1)
    if (!r.flight || !r.type || r.end >= DAY) throw Error('Invalid track record')
    if (Math.floor(r.start/WINDOW)!==shard) throw Error('Track starts outside replay part')
    let last = r.start
    for (let j=1; j<n; j++) {
      const time = stamp(r, j)
      if (time <= last) throw Error('Unordered track')
      last = time
    }
    rows.push(r)
    offset += 20 + n*STEP
  }
  if (offset !== view.byteLength) throw Error('Trailing track data')
  return rows
}

export function fix(r, i) {
  if (!r.view) return r
  const v = r.view, p = r.offset + i*STEP
  return {
    at: stamp(r,i), lat: v.getInt16(p+2,true)*90/32767, lon: v.getInt16(p+4,true)*180/32767,
    alt: v.getUint8(p+6)*200, speed: v.getUint8(p+7)*4, track: v.getUint8(p+8)*360/256
  }
}

// A live snapshot is one measured position. Only the archive has a next
// sample. Never extrapolate a flight outside its observed interval.
export function position(r, time, out = {}) {
  if (!r.view) return r
  let a = 0, b = r.n-1
  while (b-a > 1) {
    const mid = (a+b) >> 1
    if (stamp(r,mid) <= time) a = mid
    else b = mid
  }
  const v = r.view, p = r.offset + a*STEP, q = p+STEP
  const s = stamp(r,a)
  const t = clamp((time - s)/(stamp(r,b) - s), 0, 1)
  const lon = v.getInt16(p+4,true)*180/32767, track = v.getUint8(p+8)*360/256
  out.lat = ((1-t)*v.getInt16(p+2,true) + t*v.getInt16(q+2,true))*90/32767
  out.lon = wrap(lon + t*wrap(v.getInt16(q+4,true)*180/32767 - lon))
  out.alt = ((1-t)*v.getUint8(p+6) + t*v.getUint8(q+6))*200
  out.speed = ((1-t)*v.getUint8(p+7) + t*v.getUint8(q+7))*4
  out.track = (track + t*wrap(v.getUint8(q+8)*360/256 - track) + 360)%360
  out.index = a
  out.at = clamp(time,r.start,r.end)
  return out
}

export function distance(a,b) {
  const rad = Math.PI/180
  const q = Math.sin((a.lat-b.lat)*rad/2)**2 +
    Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin((a.lon-b.lon)*rad/2)**2
  return 12742*Math.asin(Math.sqrt(Math.min(1,q)))
}

export class Replay {
  rows = []
  bins = Array.from({length: DAY/BIN}, () => [])
  lookup = new Map()
  loaded = new Set()
  failed = new Set()
  fixes = 0
  // Stable IDs belong to the original eight callsign buckets. Check the
  // complete batch before publishing any of it, including after a retry.
  #seen = new Uint8Array(800000/8)

  add(shard, rows) {
    if (this.loaded.has(shard)) return
    for (const {id} of rows) {
      if (this.#seen[id>>3] & (1<<(id&7))) throw Error('Duplicate segment number')
    }
    this.loaded.add(shard)
    this.failed.delete(shard)
    for (const r of rows) {
      this.#seen[r.id>>3] |= 1<<(r.id&7)
      this.fixes += r.n
      this.rows.push(r)
      for (let j = Math.floor(r.start / BIN); j <= Math.floor(r.end / BIN); j++) this.bins[j].push(r)
      let legs = this.lookup.get(r.flight)
      if (!legs) this.lookup.set(r.flight, legs = [])
      legs.push(r)
    }
  }

  // A part owns the full tracks starting in its two-hour interval. A long
  // flight from a previous interval may still be visible after a seek.
  through(day, at) {
    if (this.loaded.size===PARTS) return DAY
    for (let i=0; i<PARTS; ++i) {
      if (!this.loaded.has(i) && day.last[i]>=at-3600000) return i*WINDOW
    }
    return DAY
  }

  active(time, target=[]) {
    const bin = this.bins[Math.floor(time / BIN)] || []
    target.length=0
    for (const row of bin) {
      if (row.start <= time && time <= row.end) target.push(row)
    }
    return target
  }

  find(token, time) {
    const [flight, segment, extra] = token.split('.')
    const options = this.lookup.get(flight)
    if (!options?.length || extra !== undefined) return null
    if (segment !== undefined) return options.find(r => String(r.id) === segment) || null
    const delta = r => Math.max(r.start-time, time-r.end, 0)
    return options.reduce((best,r) => delta(r) < delta(best) ||
      delta(r) === delta(best) && (r.n > best.n || r.n===best.n && r.id<best.id) ? r : best)
  }
}

const file=name=>new URL('../data/'+name,import.meta.url)

// The static site serves a replay without an application server. Native
// projects use the parallel loader endpoint and its server-side cache.
async function indexFiles() {
  const files=['day','airports','links']
  const pieces=await Promise.allSettled(files.map(async name=>{
    const res=await fetch(file(name+'.json'))
    if (!res.ok) throw Error('Unavailable '+name)
    return res.json()
  }))
  return Object.fromEntries(files.map((key,i)=>[key,pieces[i].value]))
}

async function serverIndex() {
  const response=await fetch('/api/world')
  if (!response.ok) throw Error('World index unavailable')
  return response.json()
}

export async function world(replayOnly=false) {
  const {day,airports,links}=await (replayOnly?indexFiles():serverIndex())
  if (day) checkDay(day)
  return { day, airports: airports || {}, links: Array.isArray(links) ? links : [] }
}

export function checkDay(day) {
  const list=(values,n,max)=>Array.isArray(values) && values.length===n &&
    values.every(x=>Number.isInteger(x) && x>=0 && x<=max)
  const sum=series=>series.reduce((a,b)=>a+b,0)
  if (day.format!=='PAS3' || !Number.isSafeInteger(day.day) || day.day%DAY!==0 ||
      typeof day.date!=='string' || !/^\d{4}-\d\d-\d\d$/.test(day.date) ||
      Date.parse(day.date+'T00:00:00Z')!==day.day || day.parts!==PARTS ||
      !list(day.bytes,PARTS,LIMIT) || day.bytes.includes(0) ||
      !list(day.counts,PARTS,50000) || day.counts.includes(0) || sum(day.counts)!==day.legs ||
      !list(day.samples,PARTS,Math.floor(LIMIT/STEP)) || sum(day.samples)!==day.fixes ||
      day.samples.some((n,i)=>n<2*day.counts[i] || 16+21*day.counts[i]+n*STEP>LIMIT) ||
      !list(day.last,PARTS,DAY-1) || day.last.some((v,i)=>v<i*WINDOW) ||
      !list(day.timeline,DAY/BIN,day.legs)) throw Error('Invalid replay index')
}

export function partRows(day, index, buffer) {
  const rows=decode(buffer,index)
  let samples=0, last=0
  for (const row of rows) {
    samples+=row.n
    last=Math.max(last,row.end)
  }
  if (rows.length!==day.counts[index] || samples!==day.samples[index] || last!==day.last[index])
    throw Error('Track part differs from index')
  return rows
}

// The UI remains usable without module workers, for example with a more
// restrictive hosting policy. Only worker startup/transport failures fall
// back to the page. An unavailable data file needs an explicit retry.
function reader(background, local, signal) {
  let worker
  const pending=new Map()
  function stop() {
    worker?.terminate()
    worker=null
    for (const {resolve,reject,timer} of pending.values()) {
      clearTimeout(timer)
      if (signal.aborted) reject(signal.reason)
      else resolve(null)
    }
    pending.clear()
  }
  signal.addEventListener('abort',stop,{once:true})
  if (background && globalThis.Worker) {
    try {
      worker=new Worker(new URL('./parts.js',import.meta.url),{type:'module'})
      worker.onmessage=({data:{index,error,buffer,unsupported}})=>{
        if (unsupported) { stop(); return }
        const job=pending.get(index)
        if (!job) return
        pending.delete(index)
        clearTimeout(job.timer)
        if (error) job.reject(Error(error))
        else job.resolve(buffer)
      }
      worker.onerror=event=>{event.preventDefault();stop()}
      worker.onmessageerror=stop
    } catch { stop() }
  }
  async function part(index,size,cache) {
    if (worker) {
      const buffer=await new Promise((resolve,reject)=>{
        pending.set(index,{resolve,reject,timer:setTimeout(stop,50000)})
        try { worker.postMessage({index,size,cache}) } catch { stop() }
      })
      if (buffer) return buffer
    }
    return local.unpack(await local.download(index,size,signal,cache))
  }
  return part
}

// A tour needs every leg that started before the current UTC time. Give
// the opening interval and Earth textures priority, then keep three requests
// in flight. Ordinary exploration starts near the requested observation.
export async function loadReplay(day, archive, progress, {tour=false,at=0,earth,signal}={}) {
  signal?.throwIfAborted()
  if (!globalThis.DecompressionStream) throw Error('This browser needs gzip stream support')
  const queue=Array.from({length:day.parts},(_,i)=>i).filter(i=>!archive.loaded.has(i))
  if (!queue.length) return []
  const first=Math.floor(at/WINDOW)
  if (!tour) queue.sort((a,b)=>Math.abs(a-first)-Math.abs(b-first))
  const local=await import('./parts.js')
  signal?.throwIfAborted()
  const lifetime=new AbortController()
  const next=reader(tour,local,lifetime.signal)
  const cancel=()=>lifetime.abort()
  signal?.addEventListener('abort',cancel,{once:true})
  const failed=[]
  async function publish(index) {
    try {
      // The HTTP cache can hold a complete 200 even when validation fails.
      // Replace that entry on retry and leave interrupted reads cacheable.
      const buffer=await next(index,day.bytes[index],archive.failed.has(index)?'reload':'default')
      lifetime.signal.throwIfAborted()
      archive.add(index,partRows(day,index,buffer))
    } catch (error) {
      lifetime.signal.throwIfAborted()
      archive.failed.add(index)
      failed.push(index)
      console.warn('Track part unavailable',index,error)
      return
    }
    progress(index)
  }
  async function run() {
    while (queue.length && !lifetime.signal.aborted) {
      await publish(queue.shift())
      await new Promise(resolve=>setTimeout(resolve,0))
    }
  }
  try {
    if (tour && queue[0]===0) {
      const cancelled=new Promise((_,reject)=>{
        lifetime.signal.addEventListener('abort',()=>reject(lifetime.signal.reason),{once:true})
      })
      await Promise.race([Promise.all([publish(queue.shift()),earth]),cancelled])
    }
    await Promise.all([run(),run(),run()])
    lifetime.signal.throwIfAborted()
    return failed
  } finally {
    signal?.removeEventListener('abort',cancel)
    cancel()
  }
}

// The round-trip estimate can put a host stamp just ahead of the receiving
// clock. Starting a tour before midnight would wrap around to the end.
export function replayTime(state, now) {
  return state.at+(state.playing?Math.max(0,now-state.stamp)*state.rate:0)
}

// A private clock holds at the first unobserved interval and resumes from
// there. A paired display must follow the host's clock. Suppress incomplete
// coverage on that screen without pausing or writing to the shared room.
export function advanceTour(state, now, paired) {
  if (state.buffering && !paired) state.stamp=now
  const at=replayTime(state,now)
  // A guest can outlive a missing interval's last flight and its hour of
  // trails without a fresh clock message. A local tour must play every hour.
  const through=state.archive.through(state.day,paired?at:state.at)
  state.buffering=false
  if (at>=DAY && (paired || through===DAY)) return true
  if (at>=through) {
    if (!paired) {
      state.at=Math.max(state.at,through)
      state.stamp=now
    }
    state.buffering=true
  }
  return false
}
