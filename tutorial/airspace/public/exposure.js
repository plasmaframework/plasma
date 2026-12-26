import {fix,position} from './replay.js'
import {DEG,clamp} from './earth.js'

// A rolling hour of measured flight paths. Split at the boundaries of the
// replay's five-minute index so scrubbing doesn't require scanning a day.
const WINDOW=300000, HOUR=3600000

export function segments(archive,index) {
  const start=index*WINDOW, end=start+WINDOW
  const coords=[]
  function vertex(p) {
    const lat=p.lat*DEG, lon=p.lon*DEG, cos=Math.cos(lat)
    coords.push(cos*Math.sin(lon),Math.sin(lat),cos*Math.cos(lon),p.at/1000,p.alt)
  }
  for (const row of archive.bins[index]) {
    if (row.start>=end || row.end<=start) continue
    let p=position(row,start)
    for (let i=p.index+1;i<row.n;i++) {
      const q=fix(row,i)
      vertex(p)
      vertex(q.at>end?position(row,end):q)
      if (q.at>=end) break
      p=q
    }
  }
  return new Float32Array(coords)
}

const vertexShader=`
attribute vec4 point;
attribute float altitude;
uniform mat3 view;
uniform vec2 centre;
uniform vec2 radius;
uniform float time;
varying float age;
varying float feet;
void main() {
  vec3 p = point.xyz * view;
  // The far clipping plane hides points behind Earth.
  gl_Position = vec4(centre + p.xy*radius, 1.0-p.z, 1.0);
  age = (time-point.w)/3600.0;
  feet = altitude;
}`
const fragmentShader=`
precision highp float;
varying float age;
varying float feet;
uniform float minimum;
uniform float gain;
void main() {
  if (age < 0.0 || age >= 1.0 || feet < minimum) discard;
  vec3 colour = mix(vec3(.07,.35,.98), vec3(.28,.96,1.), pow(1.-age,2.));
  gl_FragColor = vec4(colour * gain * (1.-age), 0.);
}`

function pipeline(gl) {
  const program=gl.createProgram()
  function attach(type,src) {
    const shader=gl.createShader(type)
    gl.shaderSource(shader,src)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader))
    gl.attachShader(program,shader)
    gl.deleteShader(shader)
  }
  attach(gl.VERTEX_SHADER,vertexShader)
  attach(gl.FRAGMENT_SHADER,fragmentShader)
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program))
  const xyz=gl.getAttribLocation(program,'point'), feet=gl.getAttribLocation(program,'altitude')
  const at=name=>gl.getUniformLocation(program,name)
  const [view,centre,radius,time,minimum,gain]=['view','centre','radius','time','minimum','gain'].map(at)
  return (slices,v,now,floor)=>{
    gl.useProgram(program)
    gl.enableVertexAttribArray(xyz)
    gl.enableVertexAttribArray(feet)
    gl.uniformMatrix3fv(view,false,v.basis)
    gl.uniform2f(centre,2*v.cx/v.width-1,1-2*v.cy/v.height)
    gl.uniform2f(radius,2*v.r/v.width,2*v.r/v.height)
    gl.uniform1f(time,now/1000)
    gl.uniform1f(minimum,floor)
    gl.uniform1f(gain,clamp(.20*v.r/320,.115,.33)*Math.min(1.55,gl.drawingBufferWidth/v.width))
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE,gl.ONE)
    for (const slice of slices) {
      if (!slice.buffer) {
        slice.buffer=gl.createBuffer()
        gl.bindBuffer(gl.ARRAY_BUFFER,slice.buffer)
        gl.bufferData(gl.ARRAY_BUFFER,slice.data,gl.STATIC_DRAW)
      } else gl.bindBuffer(gl.ARRAY_BUFFER,slice.buffer)
      gl.vertexAttribPointer(xyz,4,gl.FLOAT,false,20,0)
      gl.vertexAttribPointer(feet,1,gl.FLOAT,false,20,16)
      gl.drawArrays(gl.LINES,0,slice.data.length/5)
    }
    gl.disable(gl.BLEND)
    gl.disableVertexAttribArray(xyz)
    gl.disableVertexAttribArray(feet)
  }
}

const palette=['#54f4ff','#44dfff','#35c7ff','#33b2ff','#339bff','#3384fc','#3074fa','#2862f0']

export class Exposure {
  #parts=new Map()
  #stamp=''
  #draw
  #gl
  #floor=0
  #at=0
  fallback=false

  read(archive,at,floor) {
    this.#at=at
    this.#floor=floor
    const last=Math.floor(at/WINDOW), first=Math.max(last-HOUR/WINDOW,0)
    const stamp=last+'/'+archive.loaded.size
    if (stamp===this.#stamp) return this
    this.#stamp=stamp
    for (const [index,slice] of this.#parts) {
      if (index>=first && index<=last && slice.version===archive.bins[index].length) continue
      if (slice.buffer) this.#gl.deleteBuffer(slice.buffer)
      this.#parts.delete(index)
    }
    for (let i=first;i<=last;i++) {
      if (!this.#parts.has(i)) this.#parts.set(i,{data:segments(archive,i),version:archive.bins[i].length})
    }
    return this
  }

  get key() { return this.#stamp+'/'+this.#floor+'/'+this.#at }

  gpu(gl,v) {
    if (this.fallback) return
    if (!this.#draw) {
      this.#gl=gl
      try { this.#draw=pipeline(gl) }
      catch (e) { console.warn('Canvas trails',e); this.fallback=true;return }
    }
    this.#draw(this.#parts.values(),v,this.#at,this.#floor)
  }

  cpu(ctx,v) {
    const groups=palette.map(()=>new Path2D())
    const at=this.#at/1000, floor=this.#floor
    const beginning=Math.max(0,at-HOUR/1000)
    const m=v.basis, r=v.r, w=v.width+2,h=v.height+2
    for (const {data:d} of this.#parts.values()) for (let i=0;i<d.length;i+=10) {
      const t=d[i+3], end=d[i+8], alt=d[i+4], top=d[i+9]
      if (at<=t || end<=beginning || (alt<floor && top<floor)) continue
      const from=Math.max(0,(beginning-t)/(end-t),alt<floor?(floor-alt)/(top-alt):0)
      const to=Math.min(1,(at-t)/(end-t),top<floor?(floor-alt)/(top-alt):1)
      if (from>=to) continue
      const x=d[i],y=d[i+1],z=d[i+2],u=d[i+5],n=d[i+6],e=d[i+7]
      const dot=m[6]*x+m[7]*y+m[8]*z
      const forward=m[6]*u+m[7]*n+m[8]*e
      if (dot<=0 || forward<=0) continue
      const px=v.cx+(m[0]*x+m[2]*z)*r, py=v.cy-(m[3]*x+m[4]*y+m[5]*z)*r
      const qx=v.cx+(m[0]*u+m[2]*e)*r,qy=v.cy-(m[3]*u+m[4]*n+m[5]*e)*r
      if (px< -2 && qx< -2 || px>w && qx>w || py< -2 && qy< -2 || py>h && qy>h) continue
      const band=Math.floor((at-Math.min(at,end))*groups.length/3600)
      const path=groups[band]
      path.moveTo(px+from*(qx-px),py+from*(qy-py))
      path.lineTo(px+to*(qx-px),py+to*(qy-py))
    }
    ctx.save()
    ctx.globalCompositeOperation='lighter'
    const scale=clamp(v.r/300,.78,1.45)
    for (let i=groups.length-1;i>=0;i--) {
      const amt=1-i/groups.length
      ctx.globalAlpha=.33*amt
      ctx.strokeStyle=palette[i]
      ctx.lineWidth=scale*(.4+.56*amt)
      ctx.stroke(groups[i])
    }
    ctx.restore()
  }
}
