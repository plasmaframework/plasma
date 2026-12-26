import {unit,clamp} from './earth.js'

// Each row joins two low-altitude reports on the same airframe. Arcs are a
// schematic view of airport pairs for the day, not interpolated aircraft.
function line(a,b,angle,steps) {
  const dots=new Float32Array((steps+1)*3)
  const h=.050+.087*Math.min(1,angle/2)
  for (let i=0;i<=steps;i++) {
    const f=i/steps
    const radius=1+h*Math.sin(f*Math.PI)
    const m=radius/Math.sin(angle)
    const u=Math.sin((1-f)*angle)*m,v=Math.sin(f*angle)*m
    for (let j=0;j<3;j++) dots[3*i+j]=a[j]*u+b[j]*v
  }
  return dots
}

function sector(loc) {
  return Math.floor((loc[2]+90)/12)+'/'+Math.floor((loc[3]+180)/16)
}

export function connections(links,airports) {
  const candidates=[]
  for (const row of links) {
    if (!Array.isArray(row)) continue
    const [from,to,n]=row
    const x=airports[from], y=airports[to]
    if (!Array.isArray(x) || !Array.isArray(y)) continue
    const a=unit(x[2],x[3]),b=unit(y[2],y[3])
    const angle=Math.acos(clamp(a[0]*b[0]+a[1]*b[1]+a[2]*b[2],-1,1))
    if (!Number.isFinite(angle) || angle<.22 || angle>3.05) continue
    const cells=[sector(x),sector(y)].sort()
    candidates.push({a,b,from,to,cells,angle,score:angle+.14*Math.log(n+1)})
  }
  const counts=new Map(), paths=[]
  const add=id=>counts.set(id,(counts.get(id)||0)+1)
  for (const row of candidates.sort((a,b)=>b.score-a.score)) {
    const {a,b,from,to,angle,cells}=row
    const id=cells.join(':')
    if (counts.has(id) || counts.get(from)>=4 || counts.get(to)>=4 || cells.some(c=>counts.get(c)>=12)) continue
    add(id);add(from);add(to);cells.forEach(add)
    const points=line(a,b,angle,Math.ceil(22+angle*20))
    paths.push({points,angle})
    if (paths.length===112) break
  }
  return (ctx,v,tour=false)=>{
    if (v.zoom>3.4) return
    ctx.save()
    ctx.lineCap='round'
    ctx.lineWidth=v.width<700?.70:.90
    const m=v.basis,r=v.r
    let i=0
    for (const {points,angle} of paths) {
      if (!tour && v.width<700 && ++i%2===0) continue
      const alpha=(tour ? .53 : .38)*Math.min(1,.26+angle*.46)*clamp((3.4-v.zoom)/2.2,0,1)
      ctx.beginPath()
      let visible=false
      for (let j=0;j<points.length;j+=3) {
        const x=points[j],y=points[j+1],z=points[j+2]
        const u=m[0]*x+m[2]*z,n=m[3]*x+m[4]*y+m[5]*z
        const front=m[6]*x+m[7]*y+m[8]*z
        if (front<0 && u*u+n*n<1) {visible=false;continue}
        const px=v.cx+u*r,py=v.cy-n*r
        if (visible) ctx.lineTo(px,py)
        else ctx.moveTo(px,py)
        visible=true
      }
      ctx.strokeStyle=angle>.95?'#72dcff':'#61baff'
      ctx.globalAlpha=alpha
      ctx.stroke()
    }
    ctx.restore()
  }
}

// One continuous eastbound turn, driven by UTC so reconnecting viewers
// acquire the same camera position without a stream of frame updates.
const waypoints = [
  [45, 6,'Europe'], [2,21,'Africa'], [26,47,'Middle East'],
  [22,77,'South Asia'], [7,105,'South-East Asia'], [36,132,'East Asia'],
  [-22,149,'Oceania'], [10,189,'Pacific Ocean'], [43,232,'Pacific coast'],
  [37,267,'North America'], [-14,302,'South America'], [24,328,'Atlantic Ocean'],
  [45,366,'Europe']
]
export function orbit(progress) {
  const index=clamp(progress,0,.999999)*12
  const i=Math.floor(index),f=index-i
  function spline(axis) {
    const value=k=>waypoints[clamp(k,0,12)][axis]
    const a=value(i-1),b=value(i),c=value(i+1),d=value(i+2)
    return b+.5*f*(c-a+f*(2*a-5*b+4*c-d+f*(3*(b-c)+d-a)))
  }
  return {lat:spline(0),lon:spline(1),zoom:1,region:waypoints[Math.round(index)][2]}
}
