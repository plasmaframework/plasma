// Development-only data and projection checks, independent of the Blood host.
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { Replay, decode, position, fix, distance } from '../../tutorial/airspace/public/replay.js'
import { view, wrap, sun, unit } from '../../tutorial/airspace/public/earth.js'
import { segments } from '../../tutorial/airspace/public/exposure.js'
import { featuredFlights } from '../../tutorial/airspace/public/flight.js'
import { orbit } from '../../tutorial/airspace/public/orbit.js'

const file = name => readFileSync(new URL('../../tutorial/airspace/data/'+name,import.meta.url))
const read = name => JSON.parse(file(name))
const day=read('day.json'), airports=read('airports.json'), links=read('links.json')
const archive = new Replay()
function near(a,b,tolerance=1e-6) {
  assert.ok(Math.abs(a-b)<tolerance, `${a} should be close to ${b}`)
}
function raw(index) {
  const compressed=file('tracks-'+index+'.gz')
  assert.equal(compressed.length,day.bytes[index])
  const buf=gunzipSync(compressed)
  return buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.byteLength)
}

test('all sampled tracks agree with the UTC manifest and its histogram',()=>{
  assert.equal(new Date(day.day).toISOString(),'2026-12-25T00:00:00.000Z')
  assert.equal(day.observed,60897820)
  assert.equal(day.parts,8)
  for(let i=0;i<day.parts;i++) {
    const buf=raw(i)
    const batch=decode(buf,i)
    archive.add(i,batch)
    archive.add(i,batch)
  }
  assert.equal(archive.rows.length,day.legs)
  assert.equal(archive.fixes,day.fixes)
  assert.equal(archive.lookup.size,day.callsigns)
  assert.equal(archive.loaded.size,8)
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
  for (const [offset,n] of [[0,0],[4,0],[8,255],[26,0]]) {
    const bad=original.slice(0)
    new DataView(bad).setUint32(offset,n,true)
    assert.throws(()=>decode(bad,0))
  }
  const bad=original.slice(0)
  new DataView(bad).setUint16(37,0,true)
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
