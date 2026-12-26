import { clamp, DEG } from './earth.js'
import { fix, position } from './replay.js'

const TAU = Math.PI * 2
const jet = new Path2D('M0 -13 Q1.6 -12.5 1.65 -8 L1.75 -3.3 L11 2.5 L11 5 L1.6 2.4 L1 8 L4 10.4 L4 12 L0 11 L-4 12 L-4 10.4 L-1 8 L-1.6 2.4 L-11 5 L-11 2.5 L-1.75 -3.3 L-1.65 -8 Q-1.6 -12.5 0 -13Z')
const hubCodes = 'ATL JFK SFO LAX MEX YYZ YVR GRU EZE SCL LIM BOG LHR CDG MAD FCO FRA IST CAI JNB NBO LOS DOH DXB DEL BOM SIN HKG PVG HND ICN BKK CGK MEL AKL PER ANC KEF AMS DEN DFW SEA MIA HNL ORD'.split(' ')
const mono = '"DM Mono",ui-monospace,monospace'

function dot(ctx,x,y,r,fill) {
  ctx.beginPath()
  ctx.arc(x,y,r,0,TAU)
  ctx.fillStyle = fill
  ctx.fill()
}
function jetAt(ctx,p,angle,size,colour,outline=0) {
  ctx.save()
  ctx.translate(p.x,p.y)
  ctx.rotate(angle)
  ctx.scale(size,size)
  if (outline) {
    ctx.lineJoin = 'round'
    ctx.lineWidth = outline
    ctx.strokeStyle = '#07182c'
    ctx.stroke(jet)
  }
  ctx.fillStyle = colour
  ctx.fill(jet)
  ctx.restore()
}

function label(ctx,x,y,text,colour,active=false) {
  ctx.save()
  ctx.font = (active ? '12px ' : '11px ') + mono
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const w = ctx.measureText(text).width + (active?22:15), h = active ? 25 : 21
  ctx.beginPath()
  ctx.roundRect(Math.round(x-w/2)+.5,Math.round(y-h/2)+.5,w,h,4)
  ctx.fillStyle = active ? '#ff8a36' : '#061222ec'
  ctx.fill()
  ctx.strokeStyle = active ? '#ffc995' : '#a6d5ff80'
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.fillStyle = colour
  ctx.fillText(text,x,y+1)
  ctx.restore()
}

function ruler(ctx,v) {
  if (v.zoom>1.08 || v.width<720) return
  ctx.save()
  ctx.translate(v.cx,v.cy)
  ctx.globalAlpha = 1-(v.zoom-1)*12.5
  const r = v.r+17
  ctx.beginPath()
  ctx.arc(0,0,r,0,TAU)
  ctx.strokeStyle = '#a2d9ff17'
  ctx.lineWidth = .7
  ctx.stroke()
  for (let i=0;i<180;i++) {
    ctx.rotate(2*DEG)
    const long = (i+1)%15 === 0
    ctx.strokeStyle = long ? '#acd0ee80' : '#97c0e334'
    ctx.beginPath()
    ctx.moveTo(0,r)
    ctx.lineTo(0,r+(long?7:3))
    ctx.stroke()
  }
  ctx.restore()
}

function hubs(ctx,v,airports,skip) {
  const cells = []
  ctx.save()
  ctx.font = '10px ' + mono
  ctx.textBaseline = 'middle'
  for (const key of hubCodes) {
    const data = airports[key]
    if (!data || skip.includes(key)) continue
    const p = v.project(data[2],data[3])
    if (p.z < .22 || p.x<0 || p.x>v.width || p.y<0 || p.y>v.height) continue
    if (cells.some(q => Math.abs(q.x-p.x)<48 && Math.abs(q.y-p.y)<18)) continue
    cells.push(p)
    ctx.lineWidth = 2.75
    ctx.strokeStyle = '#030e22'
    ctx.strokeText(key,p.x+6,p.y)
    ctx.fillStyle = '#c8d5e8'
    ctx.fillText(key,p.x+6,p.y)
    dot(ctx,p.x,p.y,2,'#edfbff')
  }
  ctx.restore()
}

function drawTrack(ctx,v,r,now,loc) {
  const p = v.project(loc.lat,loc.lon)
  if (!r.view) return p
  const points = Array.from({length:r.n},(_,i)=>fix(r,i))
  const at = loc.index + 1
  points.splice(at,0,loc)
  const positions = points.map(f => v.project(f.lat,f.lon))
  let past = true
  function path(start,end) {
    ctx.beginPath()
    let drawing = false
    for (let i=start;i<=end;i++) {
      const q = positions[i]
      if (q.z<0) {drawing=false;continue}
      if (drawing) ctx.lineTo(q.x,q.y)
      else ctx.moveTo(q.x,q.y)
      drawing = true
    }
    ctx.setLineDash([])
    ctx.strokeStyle = '#051125c9'
    ctx.lineWidth = past?4.8:3.4
    ctx.stroke()
    ctx.lineWidth = past?2.6:1.7
    ctx.strokeStyle = past?'#ff8a33':'#ffe1b2'
    ctx.setLineDash(past ? [] : [4,5])
    if (past) {
      ctx.shadowColor = '#ff630b'
      ctx.shadowBlur = 8
    }
    ctx.stroke()
    ctx.shadowBlur = 0
    ctx.setLineDash([])
  }
  ctx.save()
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  path(0,at)
  past = false
  path(at,positions.length-1)
  for (const i of [0,positions.length-1]) {
    const q = positions[i]
    if (q.z<0) continue
    dot(ctx,q.x,q.y,6,'#021024')
    dot(ctx,q.x,q.y,4,i?'#fff0ce':'#ff8c34')
    dot(ctx,q.x,q.y,1.8,'#0b2034')
    const key = i ? r.to : r.from
    if (!key || Math.hypot(q.x-p.x,q.y-p.y)<28) continue
    const other = positions[i?0:positions.length-1]
    if (i && Math.hypot(q.x-other.x,q.y-other.y)<52) continue
    const flip = q.y < p.y-24 ? -1 : 1
    const dir = Math.sign(q.x-other.x) || 1
    const x = q.x+dir*19, y = q.y+flip*27
    ctx.beginPath()
    ctx.moveTo(q.x+dir*3,q.y+flip*5)
    ctx.lineTo(x,y)
    ctx.strokeStyle='#bbe0ffb0'
    ctx.lineWidth=.85
    ctx.stroke()
    label(ctx,x,y,key,'#ffffff')
  }
  ctx.restore()
  return p
}

function beacon(ctx,v,p,loc,r,labelVisible) {
  if (p.z < 0) return
  const scale = v.width<650?.84:1
  dot(ctx,p.x,p.y,23*scale,'#ff76192c')
  ctx.beginPath()
  ctx.arc(p.x,p.y,20*scale,0,TAU)
  ctx.strokeStyle = '#ffac649a'
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.save()
  ctx.shadowColor = '#ff7815'
  ctx.shadowBlur = 12
  jetAt(ctx,p,v.bearing(loc.lat,loc.lon,loc.track),1.28*scale,'#ff8b30',2.2)
  ctx.restore()
  if (!labelVisible) return
  const flip = p.y < v.cy-v.r*.68 && v.zoom < 1.3 ? 1 : -1
  const offset = p.x>v.cx ? -16 : 16
  const x = clamp(p.x+offset,47,v.width-47)
  const y = p.y+flip*51*scale
  ctx.beginPath()
  ctx.moveTo(p.x,p.y+flip*20*scale)
  ctx.lineTo(x,y)
  ctx.lineWidth = 1
  ctx.strokeStyle = '#ff9d50'
  ctx.stroke()
  label(ctx,x,y,r.flight,'#0a101b',true)
}

// One dot per projected observation, one jet per occupied grid cell. Keep the
// underlying points selectable at every zoom, including dense arrival lanes.
export class Traffic {
  hits = []
  count = 0
  pointer = null
  near = null
  #cells = new Set()

  closest(x,y,radius) {
    let best = radius*radius, found = null
    for (let i=0; i<this.count; i++) {
      const p = this.hits[i]
      const d = (p.x-x)**2+(p.y-y)**2
      if (d<=best) { best=d; found=p }
    }
    return found
  }

  paint(ctx,v,{rows,at,current,location,layers,airports,active}) {
    ruler(ctx,v)
    this.count = 0
    const cells = this.#cells
    cells.clear()
    const compact = v.width<700
    const spacing = (compact?17:21) + Math.max(0,5-v.zoom)
    const stride = Math.ceil(v.width/spacing)+5
    const iconScale = Math.min(.74,(compact ? .32:.40)+.055*Math.log2(v.zoom))
    const use = layers.aircraft
    const tmp = {}, pt = {}
    let highlighted = null
    if (current && location && active) highlighted = v.project(location.lat,location.lon)
    if (use) {
      for (const r of rows) {
        if (r===current) continue
        const f = position(r,at,tmp)
        const p = v.project(f.lat,f.lon,pt)
        if (p.z<.017 || p.x< -14 || p.x>v.width+14 || p.y< -14 || p.y>v.height+14) continue
        const index = this.count++
        const hit = this.hits[index] ||= {}
        const theta = v.bearing(f.lat,f.lon,f.track)
        hit.x=p.x; hit.y=p.y; hit.row=r; hit.theta=theta
        const col = Math.floor(p.x/spacing), row = Math.floor(p.y/spacing)
        const cell = col+row*stride
        hit.large = p.z>.22 && !cells.has(cell) && (!highlighted || Math.hypot(p.x-highlighted.x,p.y-highlighted.y)>42)
        if (hit.large) cells.add(cell)
        hit.strength = Math.min(1,p.z*2.4) * (f.alt>25000?1:.78)
        if (layers.trails) {
          const size = (hit.large?15:7)*Math.min(1.6,v.zoom*.75)*hit.strength
          ctx.strokeStyle = hit.large?'#66d5ff70':'#40a8ff48'
          ctx.beginPath()
          ctx.lineWidth = hit.large?1:.72
          ctx.moveTo(p.x,p.y)
          ctx.lineTo(p.x-size*Math.sin(theta),p.y+size*Math.cos(theta))
          ctx.stroke()
        }
        if (!hit.large) {
          ctx.globalAlpha = .70*hit.strength
          dot(ctx,p.x,p.y,compact?.77:.94,'#64d9ff')
        }
        ctx.globalAlpha = 1
      }
      for (let i=0;i<this.count;i++) {
        const p=this.hits[i]
        if (!p.large) continue
        ctx.globalAlpha = p.strength
        jetAt(ctx,p,p.theta,iconScale,layers.trails?'#a1edff':'#bcf4ff',1.75)
      }
      ctx.globalAlpha = 1
    }
    if (layers.hubs) hubs(ctx,v,airports,[current?.from,current?.to])
    if (current && location && active) {
      const p = drawTrack(ctx,v,current,at,location)
      beacon(ctx,v,p,location,current,!compact || v.zoom>1.2)
      if (p.z>=0) {
        const hit = this.hits[this.count++] ||= {}
        hit.x = p.x; hit.y = p.y; hit.row = current
      }
    }
    this.near = this.pointer ? this.closest(this.pointer.x,this.pointer.y,11) : null
    if (this.near && this.near.row!==current) {
      const p = this.near
      ctx.beginPath()
      ctx.arc(p.x,p.y,10,0,TAU)
      ctx.strokeStyle = '#ddfbff'
      ctx.stroke()
      label(ctx,p.x,p.y-26,p.row.flight,'#ffffff')
    }
  }
}
