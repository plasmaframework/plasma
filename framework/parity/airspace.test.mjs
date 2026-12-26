// Development-only data and projection checks, independent of the Blood host.
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { Replay, decode, position, fix, distance, checkDay, partRows, advanceTour,
  loadReplay, replayTime } from '../../tutorial/airspace/public/replay.js'
import { restoreRows, unpack } from '../../tutorial/airspace/public/parts.js'
import { view, wrap, sun, unit } from '../../tutorial/airspace/public/earth.js'
import { segments } from '../../tutorial/airspace/public/exposure.js'
import { featuredFlights } from '../../tutorial/airspace/public/flight.js'
import { orbit } from '../../tutorial/airspace/public/orbit.js'
import { gzipSync } from 'node:zlib'

const file = name => readFileSync(new URL('../../tutorial/airspace/data/'+name,import.meta.url))
const read = name => JSON.parse(file(name))
const day=read('day.json'), airports=read('airports.json'), links=read('links.json')
const archive = new Replay()
function near(a,b,tolerance=1e-6) {
  assert.ok(Math.abs(a-b)<tolerance, `${a} should be close to ${b}`)
}
function wire(index) {
  const compressed=file('tracks-'+index+'.gz')
  assert.equal(compressed.length,day.bytes[index])
  const buf=gunzipSync(compressed)
  return buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.byteLength)
}
function raw(index) { return restoreRows(wire(index)) }

test('compressed columns preserve a date-line crossing and reset at the next leg',()=>{
  // Two segments with different identifiers, one long jump and four samples.
  const points=[
    [1,-12,32765,140,112,253], [2,8,-32765,125,108,2],
    [5,100,-200,101,119,180], [9,96,-204,100,118,177],
  ]
  const packed=Buffer.alloc(16+21+25+9*4)
  packed.write('PAS3')
  packed.writeUInt32LE(2,4)
  packed.writeUInt16LE(12,10)
  packed.writeUInt32LE(4,12)
  const header=(offset,name)=>{
    packed.write(name,offset)
    packed.write('A320',offset+8)
    packed.writeUInt16LE(2,offset+18)
  }
  header(17,'FLT1')
  packed[37]=255
  packed.writeUInt32LE(100001,38)
  header(42,'FLT2')
  const columns=[
    [1,1,5,4],[0,0,0,0],
    [244,20,100,252],[255,0,0,255],
    [253,6,56,252],[127,0,255,255],
    [140,241,101,255],[112,252,119,255],[253,5,180,253],
  ]
  packed.set(columns.flat(),62)
  const rows=decode(restoreRows(packed.buffer),0)
  assert.deepEqual(rows.map(row=>row.id),[0,100001])
  const restored=rows.flatMap(({view,offset})=>[offset,offset+9].map(p=>[
    view.getUint16(p,true),view.getInt16(p+2,true),view.getInt16(p+4,true),
    view.getUint8(p+6),view.getUint8(p+7),view.getUint8(p+8),
  ]))
  assert.deepEqual(restored,points)
  for (const [offset,value] of [[3,50],[4,0],[12,5],[12,0xffffffff],[35,1],[60,3]]) {
    const damaged=packed.buffer.slice(0)
    new DataView(damaged).setUint32(offset,value,true)
    assert.throws(()=>restoreRows(damaged))
  }
  assert.throws(()=>restoreRows(packed.buffer.slice(0,15)))
  assert.throws(()=>restoreRows(packed.buffer.slice(0,-1)))
  assert.throws(()=>restoreRows(new ArrayBuffer(4194305)))
  assert.throws(()=>restoreRows(new Uint8Array([...packed,0]).buffer))
  const overflow=packed.buffer.slice(0)
  new Uint8Array(overflow)[67]=255
  assert.throws(()=>restoreRows(overflow),/time/)
})

test('all sampled tracks agree with the UTC manifest and its histogram',()=>{
  assert.equal(new Date(day.day).toISOString(),'2026-12-25T00:00:00.000Z')
  assert.equal(day.observed,60897820)
  assert.equal(day.format,'PAS3')
  assert.equal(day.parts,12)
  assert.ok(day.bytes[0] < 900_000, 'Keep the opening interval below 900 kB')
  assert.ok(day.bytes.reduce((n,size)=>n+size,0) < 7_500_000, 'Keep the full replay below 7.5 MB')
  for(let i=0;i<day.parts;i++) {
    const buf=raw(i)
    const batch=decode(buf,i)
    assert.ok(batch.every(row => Math.floor(row.start/7200000)===i))
    assert.equal(batch.length,day.counts[i])
    assert.equal(batch.reduce((n,row)=>n+row.n,0),day.samples[i])
    assert.equal(Math.max(...batch.map(r=>r.end)),day.last[i])
    assert.ok(new Set(batch.map(r=>r.id)).size===batch.length)
    archive.add(i,batch)
    archive.add(i,batch)
  }
  assert.equal(archive.rows.length,day.legs)
  assert.equal(archive.fixes,day.fixes)
  assert.equal(archive.lookup.size,day.callsigns)
  assert.equal(archive.loaded.size,12)
  // Original alpha.2 data, canonicalised as u32 ID + unchanged record in ID order.
  // Verify every previously linkable leg, including repeated callsigns.
  const records=createHash('sha256')
  for (const row of archive.rows.toSorted((a,b)=>a.id-b.id)) {
    const id=Buffer.alloc(4)
    id.writeUInt32LE(row.id)
    records.update(id)
    records.update(Buffer.from(row.view.buffer,row.offset-20,20+row.n*9))
  }
  assert.equal(records.digest('hex'),'1294e718390375d347468fada45e80d4cae284f296b2e0ccd0f63a84ca483e8b')
  assert.equal(day.timeline.length,288)
  assert.deepEqual(day.timeline.map((_,i)=>archive.active(i*300000).length),day.timeline)
  assert.equal(archive.active(52200000).length,4745)
  assert.equal(archive.active(-1).length,0)
  assert.equal(archive.active(86400000).length,0)
  assert.equal(archive.find('UNKNOWN',0),null)
  const demo=archive.find('UAL2441',52200000)
  assert.deepEqual([demo.from,demo.to,demo.type],['BOS','SFO','B39M'])
  const current=position(demo,52200000)
  assert.equal(current.alt,28000)
  near(current.speed,420,1)
  near(current.lat,42.49,.01)
  assert.equal(position(demo,0).at,demo.start)
  assert.equal(position(demo,86399999).at,demo.end)
  for(const r of archive.rows){
    assert.match(r.flight,/^[A-Z]{3}\d[A-Z\d]{0,4}$/)
    assert.ok((!r.from || r.from in airports) && (!r.to || r.to in airports))
    const p=fix(r,0),q=fix(r,r.n-1)
    assert.ok(p.at>=0 && q.at>p.at && q.at<86400000)
    assert.ok(Number.isFinite(distance(p,q)))
  }
})

test('paired airport hints reference real locations with an independently valid count',()=>{
  assert.equal(Object.keys(airports).length,day.airports)
  assert.equal(links.length,day.links)
  const seen=new Set()
  for (const [a,b,n] of links) {
    assert.ok(a<b && n>0 && Number.isInteger(n) && airports[a] && airports[b])
    assert.ok(!seen.has(a+'-'+b))
    seen.add(a+'-'+b)
  }
  assert.ok(seen.has('JFK-SIN'))
})

test('binary decoder rejects incomplete, reordered and unknown observations',()=>{
  const original=raw(0)
  assert.throws(()=>decode(original.slice(0,7),0))
  assert.throws(()=>decode(original.slice(0,-1),0))
  assert.throws(()=>decode(original,1),/part/)
  const row=decode(original,0)[0]
  for (const [offset,n] of [[0,0],[4,0],[8,255],[12,0xffffffff],[row.offset-2,0]]) {
    const bad=original.slice(0)
    new DataView(bad).setUint32(offset,n,true)
    assert.throws(()=>decode(bad,0))
  }
  const bad=original.slice(0)
  new DataView(bad).setUint16(row.offset+9,0,true)
  assert.throws(()=>decode(bad,0),/Unordered/)
  const extra=new Uint8Array(original.byteLength+1)
  extra.set(new Uint8Array(original))
  assert.throws(()=>decode(extra.buffer,0),/Trailing/)
})

test('date line, circular headings and live fixes are distinct from screen interpolation',()=>{
  const v=new DataView(new ArrayBuffer(18))
  v.setUint16(9,10,true)
  v.setInt16(4,32585,true)
  v.setInt16(13,-32585,true)
  v.setUint8(8,253)
  v.setUint8(17,3)
  const r={view:v,offset:0,n:2,start:0,end:20000}
  const midway=position(r,10000)
  near(Math.abs(midway.lon),180)
  near(midway.track,0)
  const live={lat:2,lon:-179,track:27}
  assert.equal(position(live,20000),live)
  near(distance({lat:0,lon:179},{lat:0,lon:-179}),222.39,.01)
})

test('orthographic camera round-trips visible positions and culls the back hemisphere',()=>{
  const size={x:800,y:450,radius:300,width:1600,height:900}
  for (const lat of [-89,-30,0,30,89]) for(const lon of [-179,15,170]) {
    const v=view({lat,lon,zoom:2},size)
    const centre=v.project(lat,lon)
    near(centre.x,800)
    near(centre.y,450)
    near(centre.z,1)
    assert.ok(v.project(-lat,wrap(lon+180)).z<0)
    assert.equal(v.invert(1450,450),null)
    const p=v.project(lat,wrap(lon+25))
    assert.ok(p.z>0)
    const q=v.invert(p.x,p.y)
    near(q.lat,lat)
    near(wrap(q.lon-lon),25)
    near(v.bearing(lat,lon,90),Math.PI/2)
  }
  near(Math.hypot(...sun(day.day)),1)
  near(Math.hypot(...unit(45,0)),1)
})

test('the one-minute orbit circles Earth once, without jumps at waypoint boundaries',()=>{
  let before=orbit(0), turn=0
  for(let i=1;i<=3600;i++){
    const next=orbit(i/3600)
    const delta=wrap(next.lon-before.lon)
    assert.ok(Math.abs(next.lat-before.lat)<1 && Math.abs(delta)<1 && delta>0)
    turn+=delta
    before=next
  }
  near(turn,360,.01)
  near(before.lat,orbit(0).lat,.01)
})

test('featured flights span the world independently of the order shards arrived',()=>{
  const at=52200000, rows=archive.active(at), current=archive.find('UAL2441',at)
  const first=featuredFlights(rows,at,current,0)
  assert.equal(first[0],current)
  assert.equal(new Set(first.map(r=>r.flight)).size,7)
  assert.ok(first.every(r=>r.from && r.to && rows.includes(r)))
  assert.deepEqual(first,featuredFlights([...rows].reverse(),at,current,0))
  assert.notDeepEqual(first,featuredFlights(rows,at,current,1))
  const fixes=first.map(r=>position(r,at))
  assert.ok(fixes.some(p=>p.lat<0) && fixes.some(p=>p.lon>90) && fixes.some(p=>p.lon<0))
  assert.deepEqual(featuredFlights([],at,current,0),[])
  assert.deepEqual(featuredFlights([current,current],at,current,0),[current])
})

test('every track is drawn for its observed duration, including clipped window edges',()=>{
  let seconds=0,lines=0
  for(let i=0;i<288;i++) {
    const points=segments(archive,i)
    assert.equal(points.length%10,0)
    for(let j=0;j<points.length;j+=10) {
      const start=points[j+3],end=points[j+8]
      assert.ok(i*300<=start && start<end && end<=(i+1)*300)
      const x=points[j],y=points[j+1],z=points[j+2]
      const u=points[j+5],v=points[j+6],w=points[j+7]
      if (Math.abs(1-(x*x+y*y+z*z))>=1e-6 || Math.abs(1-(u*u+v*v+w*w))>=1e-6)
        assert.fail('Expected two points on Earth')
      assert.ok(x*u+y*v+z*w>.99, 'A line jumps beyond the measured corridor')
      seconds+=end-start
      lines++
    }
  }
  assert.equal(seconds,archive.rows.reduce((sum,r)=>sum+(r.end-r.start)/1000,0))
  assert.ok(lines>=day.fixes-day.legs)
})

test('replay links distinguish callsigns repeated across a day, even after scrubbing',()=>{
  const earlier=archive.find('UAL2112',52200000)
  const later=archive.find('UAL2112',70400000)
  assert.equal(earlier.id,127)
  assert.equal(later.id,11532)
  assert.ok(archive.find('UAL2112.127',70400000)===earlier)
  assert.ok(archive.find('UAL2112.11532',52200000)===later)
  for (const token of ['UAL2112.', 'UAL2112.0127','UAL2112.128','AA.127','UAL2112.127.1','UAL2112.127e0']) {
    assert.equal(archive.find(token,52200000),null)
  }
})

test('mixed archives, invalid manifests and overlapping identities fail before publication', async()=>{
  checkDay(day)
  for (const patch of [{format:'PAS1'},{format:'PAS2'},{date:'2026-12-24'},{day:day.day+1},{parts:0},{last:[]},{counts:[0]},
        {samples:day.counts,fixes:day.legs}, {bytes:[...day.bytes,1]},
        {timeline:[...day.timeline.slice(1),-1]}, {samples:day.samples.map(n=>n-1)}]) {
    assert.throws(()=>checkDay({...day,...patch}),/index/)
  }
  const first=raw(0)
  const rows=partRows(day,0,first)
  assert.throws(()=>partRows({...day,counts:day.samples},0,first),/differs/)
  const damaged=first.slice(0)
  new DataView(damaged).setUint16(rows[0].offset,3600,true)
  assert.throws(()=>decode(damaged,0),/outside/)
  const duplicate=first.slice(0)
  new DataView(duplicate).setUint8(rows[0].offset+rows[0].n*9,0)
  assert.throws(()=>decode(duplicate,0),/Duplicate/)
  const replay=new Replay()
  replay.add(0,rows)
  const next=partRows(day,1,raw(1))
  next.at(-1).id=rows[0].id
  assert.throws(()=>replay.add(1,next),/Duplicate/)
  assert.equal(replay.loaded.size,1)
  assert.equal(replay.rows.length,day.counts[0])
  assert.deepEqual(await unpack(file('tracks-0.gz')),first)
  await assert.rejects(unpack(gzipSync(Buffer.alloc(4194305))),/too large/)
  await assert.rejects(unpack(file('tracks-0.gz').subarray(0,128)))
})

test('a private tour waits at the first gap, then resumes without skipping time',()=>{
  const replay=new Replay()
  const s={archive:replay,day,at:0,stamp:0,playing:true,rate:1440}
  replay.add(0,partRows(day,0,raw(0)))
  replay.add(2,partRows(day,2,raw(2)))
  assert.equal(advanceTour(s,4600,false),false)
  assert.equal(s.buffering,false)
  assert.equal(advanceTour(s,15100,false),false)
  assert.equal(s.at,7200000)
  assert.equal(s.buffering,true)
  assert.equal(advanceTour(s,65100,false),false)
  assert.equal(s.at,7200000)
  replay.add(1,partRows(day,1,raw(1)))
  assert.equal(advanceTour(s,68000,false),false)
  assert.equal(s.buffering,false)
  assert.equal(s.at,7200000)
  assert.equal(s.stamp,68000)
  assert.equal(replay.through(day,s.at),21600000)
  s.playing=false
  assert.equal(advanceTour(s,90000,false),false)
  assert.equal(s.at,7200000)
})

test('a delayed display never changes the shared time and respects long overlapping legs',()=>{
  const replay=new Replay()
  const s={archive:replay,day,at:0,stamp:0,playing:true,rate:1440}
  replay.add(1,partRows(day,1,raw(1)))
  assert.equal(replay.through(day,8000000),0)
  assert.equal(advanceTour(s,5500,true),false)
  assert.equal(s.buffering,true)
  assert.equal(s.at,0)
  assert.equal(s.stamp,0)
  replay.add(0,partRows(day,0,raw(0)))
  assert.equal(advanceTour(s,6200,true),false)
  assert.equal(s.buffering,false)
  assert.equal(s.stamp,0)
  assert.equal(advanceTour(s,60000,true),true)
})

test('a guest can resume as soon as all missing trails age out, even without a new host message',()=>{
  const replay=new Replay()
  const s={archive:replay,day,at:0,stamp:0,playing:true,rate:1440}
  for (let i=1;i<5;i++) replay.add(i,partRows(day,i,raw(i)))
  const until=day.last[0]+3600000
  assert.ok(until<5*7200000)
  assert.equal(advanceTour(s,Math.floor(until/1440),true),false)
  assert.equal(s.buffering,true)
  assert.equal(advanceTour(s,Math.floor(until/1440)+1,true),false)
  assert.equal(s.buffering,false)
  assert.equal(s.at,0)
  assert.equal(s.stamp,0)
})

test('future clock estimates start at midnight and drawing reuses only visible legs',()=>{
  const clock={at:0,playing:true,stamp:1001,rate:1440}
  assert.equal(replayTime(clock,1000),0)
  assert.equal(replayTime(clock,1002),1440)
  const t=52200000
  const first=archive.active(t)
  const before=new Set(first)
  const next=archive.active(t+72000,first)
  assert.equal(first,next)
  assert.deepEqual(new Set(next),new Set(archive.rows.filter(r=>r.start<=t+72000 && r.end>=t+72000)))
  assert.ok(next.some(r=>!before.has(r)))
  assert.ok([...before].some(r=>r.end<t+72000))
})

function workerFixture(t, handler, fetchPart) {
  const worker=Object.getOwnPropertyDescriptor(globalThis,'Worker')
  const original=globalThis.fetch
  const log=[]
  globalThis.Worker=class {
    postMessage({index,cache}) {
      log.push(index)
      handler(this,index,cache)
    }
    terminate() { log.push('stop') }
  }
  globalThis.fetch=(url,opts)=>{
    log.push('page')
    return fetchPart(url,opts)
  }
  t.after(()=>{
    if (worker) Object.defineProperty(globalThis,'Worker',worker)
    else delete globalThis.Worker
    globalThis.fetch=original
  })
  return log
}

test('a worker without gzip falls back to a single page fetch and validates it',async t=>{
  const log=workerFixture(t,(worker,index)=>worker.onmessage({data:{index,unsupported:true}}),
    ()=>new Response(file('tracks-0.gz')))
  const replay=new Replay()
  for (let i=1;i<12;i++) replay.loaded.add(i)
  assert.deepEqual(await loadReplay(day,replay,()=>{},{tour:true}),[])
  assert.deepEqual(log,[0,'stop','page'])
  assert.equal(replay.rows.length,day.counts[0])
})

test('only failed parts bypass cache after interruption, including worker fallback',async t=>{
  const replay=new Replay()
  for (let i=3;i<day.parts;i++) replay.loaded.add(i)
  const first=new AbortController()
  const jobs=[], pages=[]
  const warning=t.mock.method(console,'warn',()=>{})
  workerFixture(t,(worker,index,cache)=>{
    jobs.push([index,cache])
    if (first.signal.aborted) worker.onmessage({data:{index,unsupported:true}})
    else if (index===0) worker.onmessage({data:{index,buffer:raw(1)}})
    else first.abort()
  },(url,{cache})=>{
    const index=Number(/tracks-(\d+)/.exec(url.pathname)[1])
    pages.push([index,cache])
    return new Response(file('tracks-'+index+'.gz'))
  })
  await assert.rejects(loadReplay(day,replay,()=>assert.fail('Unexpected update'),{
    tour:true,signal:first.signal
  }),{name:'AbortError'})
  assert.equal(warning.mock.callCount(),1)
  assert.deepEqual([...replay.loaded],Array.from({length:9},(_,i)=>i+3))
  assert.deepEqual(await loadReplay(day,replay,()=>{},{tour:true}),[])
  assert.deepEqual(jobs,[[0,'default'],[1,'default'],[0,'reload']])
  assert.deepEqual(pages,[[0,'reload'],[1,'default'],[2,'default']])
  assert.equal(replay.loaded.size,day.parts)
})

test('a failed update cancels pending jobs without publishing or fetching them again',async t=>{
  const log=workerFixture(t,(worker,index)=>{
    if (index===1) queueMicrotask(()=>worker.onmessage({data:{index,buffer:raw(1)}}))
  },()=>{throw Error('Unexpected fallback')})
  const replay=new Replay()
  replay.add(0,partRows(day,0,raw(0)))
  const sent=[]
  await assert.rejects(loadReplay(day,replay,i=>{
    sent.push(i)
    throw Error('Drawing failed')
  },{tour:true}),/Drawing failed/)
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(log,[1,2,3,'stop'])
  assert.deepEqual(sent,[1])
  assert.deepEqual([...replay.loaded],[0,1])
})

test('cancelling a page interrupts page fetches and a blocked opening renderer',async t=>{
  const local=new AbortController()
  const seen=[]
  const log=workerFixture(t,(worker,index)=>{
    queueMicrotask(()=>worker.onmessage({data:{index,buffer:raw(index)}}))
  },(url,{signal})=>new Promise((_,reject)=>{
    seen.push(signal)
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true})
    if (seen.length===3) local.abort()
  }))
  const replay=new Replay()
  await assert.rejects(loadReplay(day,replay,()=>assert.fail('Unexpected update'),{
    signal:local.signal
  }),{name:'AbortError'})
  assert.equal(seen.length,3)
  assert.ok(seen.every(s=>s.aborted))
  assert.equal(replay.loaded.size,0)
  const opening=new AbortController()
  await assert.rejects(loadReplay(day,replay,()=>opening.abort(),{
    signal:opening.signal, tour:true, earth:new Promise(()=>{})
  }),{name:'AbortError'})
  assert.deepEqual(log,['page','page','page',0,'stop'])
  assert.deepEqual([...replay.loaded],[0])
})
