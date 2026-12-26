import { clamp, wrap } from './earth.js'

export const DAY = 86400000
const BIN = 300000
const STEP = 9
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
  if (view.byteLength < 8 || ascii(view,0,4) !== 'PAS1') throw Error('Unknown replay format')
  const count = view.getUint32(4,true)
  if (!count || count > 50000) throw Error('Unexpected number of tracks')
  const rows = []
  let offset = 8
  for (let i = 0; i < count; i++) {
    if (offset + 20 > view.byteLength) throw Error('Incomplete track header')
    const n = view.getUint16(offset+18, true)
    if (n < 2 || offset + 20 + n*STEP > view.byteLength) throw Error('Incomplete observations')
    const r = { id: shard*100000 + i, view, offset: offset+20, n,
      flight: ascii(view,offset,8), type: ascii(view,offset+8,4),
      from: ascii(view,offset+12,3), to: ascii(view,offset+15,3),
      start: 0, end: 0 }
    r.start = stamp(r, 0)
    r.end = stamp(r, n-1)
    if (!r.flight || !r.type || r.end >= DAY) throw Error('Invalid track record')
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
  fixes = 0

  add(shard, rows) {
    if (this.loaded.has(shard)) return
    this.loaded.add(shard)
    for (const r of rows) {
      this.fixes += r.n
      this.rows.push(r)
      for (let j = Math.floor(r.start / BIN); j <= Math.floor(r.end / BIN); j++) this.bins[j].push(r)
      let legs = this.lookup.get(r.flight)
      if (!legs) this.lookup.set(r.flight, legs = [])
      legs.push(r)
    }
  }

  active(time) {
    const bin = this.bins[Math.floor(time / BIN)] || []
    return bin.filter(r => r.start <= time && time <= r.end)
  }

  find(token, time) {
    const [flight, segment, extra] = token.split('.')
    const options = this.lookup.get(flight)
    if (!options?.length || extra !== undefined) return null
    if (segment !== undefined) return options.find(r => String(r.id) === segment) || null
    const delta = r => Math.max(r.start-time, time-r.end, 0)
    return options.reduce((best,r) => delta(r) < delta(best) ||
      delta(r) === delta(best) && r.n > best.n ? r : best)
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
  if (day && (!Number.isFinite(day.day) || !Number.isInteger(day.parts) ||
    day.parts < 1 || day.parts > 24 || day.bytes?.length !== day.parts ||
    !Array.isArray(day.timeline) || day.timeline.length !== DAY/BIN))
    throw Error('Invalid replay index')
  return { day, airports: airports || {}, links: Array.isArray(links) ? links : [] }
}

async function shardData(day, index) {
  const res = await fetch(file('tracks-'+index+'.gz'))
  if (!res.ok || !res.body) throw Error(`Missing observations ${index}`)
  const bytes = await res.arrayBuffer()
  if (bytes.byteLength !== day.bytes[index]) throw Error('Incomplete download')
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  const reader = stream.getReader()
  const chunks = []
  let length = 0
  for (;;) {
    const {value, done} = await reader.read()
    if (done) break
    length += value.byteLength
    if (length > 4194304) {
      await reader.cancel()
      throw Error('Unpacked track limit exceeded')
    }
    chunks.push(value)
  }
  return decode(await new Blob(chunks).arrayBuffer(), index)
}

// Bound browser-side work too. Publish each independently valid batch and
// retry only the missing parts. A failed part is never counted as coverage.
export async function loadReplay(day, archive, progress) {
  if (!globalThis.DecompressionStream) throw Error('This browser needs gzip stream support')
  const queue = Array.from({length: day.parts},(_,i) => i).filter(i => !archive.loaded.has(i))
  queue.sort((a,b) => Number(b===4)-Number(a===4))
  const failed = []
  async function worker() {
    while (queue.length) {
      const index = queue.shift()
      let rows
      try { rows = await shardData(day,index) } catch (e) {
        failed.push(index)
        console.warn('Track part unavailable', index, e)
        continue
      }
      archive.add(index,rows)
      progress()
      await new Promise(resolve => setTimeout(resolve,0))
    }
  }
  await Promise.all([worker(),worker(),worker()])
  return failed
}
