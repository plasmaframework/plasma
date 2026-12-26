// Orthographic projection. The CPU and GPU use the same east, north and centre axes.
export const DEG = Math.PI / 180
export const clamp = (x, min, max) => Math.max(min, Math.min(max, x))
export const wrap = x => ((x + 180) % 360 + 360) % 360 - 180
export const HOME = { lat: 30, lon: -93, zoom: 1 }

export function unit(lat, lon) {
  const a = lat * DEG, b = lon * DEG, cos = Math.cos(a)
  return [cos * Math.sin(b), Math.sin(a), cos * Math.cos(b)]
}

export function sun(utc) {
  const date = new Date(utc)
  const day = (utc - Date.UTC(date.getUTCFullYear(), 0, 1)) / 86400000
  const season = 2 * Math.PI * (day - 80) / 365.242
  // Approximate subsolar point. It is a lighting cue, not an ephemeris.
  const minutes = 9.87 * Math.sin(season * 2) - 7.53 * Math.cos(season) - 1.5 * Math.sin(season)
  return unit(23.44 * Math.sin(season), 180 - (day % 1) * 360 - minutes / 4)
}

export function view(camera, size) {
  const a = camera.lat * DEG, b = camera.lon * DEG
  const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b)
  const r = size.radius * camera.zoom, cx = size.x, cy = size.y
  const basis = [cb, 0, -sb, -sa*sb, ca, -sa*cb, ca*sb, sa, ca*cb]

  // Screen coordinates in CSS pixels, with z < 0 hidden on the far hemisphere.
  function project(lat, lon, out = {}, scale = 1) {
    const p = lat * DEG, l = lon * DEG - b
    const c = Math.cos(p), y = Math.sin(p), u = Math.sin(l), v = Math.cos(l)
    out.x = cx + r * scale * c * u
    out.y = cy - r * scale * (y * ca - c * v * sa)
    out.z = y * sa + c * v * ca
    return out
  }
  function bearing(lat, lon, track) {
    const p = lat * DEG, l = lon * DEG - b, h = track * DEG
    const east = Math.sin(h), north = Math.cos(h)
    const dx = east * Math.cos(l) - north * Math.sin(p) * Math.sin(l)
    const dy = east * sa * Math.sin(l) + north * (ca * Math.cos(p) + sa * Math.sin(p) * Math.cos(l))
    return Math.atan2(dx, dy)
  }
  function invert(x, y) {
    const e = (x - cx) / r, n = (cy - y) / r
    const z2 = 1 - e * e - n * n
    if (z2 < 0) return null
    const z = Math.sqrt(z2)
    return {
      lat: Math.asin(clamp(n * ca + z * sa, -1, 1)) / DEG,
      lon: wrap(camera.lon + Math.atan2(e, z * ca - n * sa) / DEG)
    }
  }
  return { ...size, ...camera, cx, cy, r, basis, project, bearing, invert }
}

const vertex = `
attribute vec2 position;
void main() {
  gl_Position = vec4(position, 0.0, 1.0);
}`
const fragment = `
precision highp float;
uniform sampler2D dayMap;
uniform sampler2D nightMap;
uniform vec2 centre;
uniform float radius;
uniform float zoom;
uniform mat3 basis;
uniform vec3 solar;
uniform float mode;
uniform float grid;
const float pi = 3.14159265;
void main() {
  vec2 q = (gl_FragCoord.xy - centre) / radius;
  float d = length(q);
  float h = (d - 1.0) * min(zoom, 3.0);
  float px = max(0.00015, 1.0 / radius);
  if (h > 0.25) discard;
  float z = sqrt(max(0.0, 1.0 - d*d));
  vec3 n = normalize(basis * vec3(q, z));
  float elev = dot(solar, n);
  float sunlight = mode > 0.5 ? 1.0 : mode < -0.5 ? 0.0 : smoothstep(-0.21, 0.19, elev);
  vec3 rim = mix(vec3(0.13,0.48,1.0), vec3(0.29,0.79,1.0), sunlight);
  float halo = 0.60 * exp(-max(0.0,h)*96.0) + 0.19 * exp(-max(0.0,h)*23.0);
  if (d > 1.0 + px) {
    gl_FragColor = vec4(rim, halo);
    return;
  }

  float phi = asin(clamp(n.y,-1.0,1.0));
  float lam = atan(n.x, n.z);
  vec2 uv = vec2(lam/(2.0*pi)+0.5, 0.5-phi/pi);
  vec3 day = texture2D(dayMap, uv).rgb;
  vec3 night = texture2D(nightMap, uv).rgb;
  float lum = dot(day, vec3(0.30,0.55,0.15));
  // The topographic ocean is deep blue, with cyan shelves. Keep its relief.
  float ocean = smoothstep(0.015,0.18,day.b - day.r * 1.05) * (1.0-smoothstep(0.42,0.7,lum));
  vec3 marine = vec3(0.018,0.088,0.169) + day * vec3(0.18,0.32,0.48);
  vec3 land = vec3(0.049,0.15,0.20) + day * vec3(0.38,0.51,0.55) + lum * vec3(0.16,0.17,0.19);
  vec3 terrain = mix(land, marine, ocean);
  vec3 dark = terrain * vec3(0.19,0.26,0.39) + vec3(0.006,0.012,0.036);
  float light = max(0.0, night.r - 0.072);
  vec3 cities = vec3(1.0,0.68,0.33) * pow(light,0.70) * 1.42;
  cities += max(night.g-0.42,0.0)*vec3(0.28,0.31,0.58);
  vec3 daySide = terrain * (mode > 0.5 ? 0.95 : 0.77 + 0.42*max(0.0,elev));
  vec3 colour = mix(dark + cities, daySide, sunlight);
  float dawn = mode == 0.0 ? exp(-abs(elev+0.01)*10.0) : 0.0;
  colour += vec3(0.055,0.09,0.18)*dawn;
  if (grid > 0.5) {
    float spacing = zoom > 9.0 ? 2.0 : zoom > 2.4 ? 5.0 : 15.0;
    vec2 cells = abs(fract(vec2(lam,phi) * (180.0/pi) / spacing + 0.5) - 0.5);
    float distance = min(cells.x * max(0.1,cos(phi)),cells.y) * (pi/180.0) * spacing;
    float line = 1.0-smoothstep(0.0,1.3*px,distance);
    colour += vec3(0.16,0.38,0.53)*0.26*line*smoothstep(0.05,0.35,z);
  }
  colour *= 0.83 + 0.17*z;
  colour += rim * (0.13 * pow(1.0-z,2.0) + 0.48 * pow(1.0-z,13.0));
  colour += vec3(0.62,0.9,1.0) * 0.60 * exp(-abs(h)*620.0);
  gl_FragColor = vec4(mix(colour,rim,smoothstep(1.0-px,1.0+px,d)), mix(1.0,halo,smoothstep(1.0-px,1.0+px,d)));
}`

function gpu(canvas, images) {
  const gl = canvas.getContext('webgl', {
    alpha: true, antialias: false, depth: false, stencil: false, premultipliedAlpha: false,
    powerPreference: 'low-power'
  })
  if (!gl || gl.getParameter(gl.MAX_TEXTURE_SIZE) < 2048) return null
  function compile(type, source) {
    const shader = gl.createShader(type)
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader))
    return shader
  }
  const program = gl.createProgram()
  gl.attachShader(program, compile(gl.VERTEX_SHADER, vertex))
  gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragment))
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program))
  gl.useProgram(program)
  const quad=gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, quad)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,3,-1,-1,3]), gl.STATIC_DRAW)
  const pos = gl.getAttribLocation(program, 'position')
  gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0)
  gl.enableVertexAttribArray(pos)
  const at = name => gl.getUniformLocation(program, name)
  images.forEach((source, i) => {
    gl.activeTexture(gl.TEXTURE0 + i)
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
    // A power-of-two copy allows seamless longitude wrapping and mipmaps on WebGL 1.
    const tex = document.createElement('canvas')
    tex.width = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE))
    tex.height = tex.width / 2
    const ctx = tex.getContext('2d')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(source, 0, 0, tex.width, tex.height)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, tex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.uniform1i(at(i === 0 ? 'dayMap' : 'nightMap'), i)
    tex.width = tex.height = 1
  })
  return (v, light, { lighting, grid, exposure }) => {
    const k = canvas.width / v.width
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.uniform2f(at('centre'), v.cx*k, canvas.height - v.cy*k)
    gl.uniform1f(at('radius'), v.r*k)
    gl.uniform1f(at('zoom'), v.zoom)
    gl.uniform1f(at('mode'), lighting)
    gl.uniform1f(at('grid'), +grid)
    gl.uniformMatrix3fv(at('basis'), false, v.basis)
    gl.uniform3fv(at('solar'), light)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    if (exposure) {
      exposure.gpu(gl,v)
      gl.useProgram(program)
      gl.bindBuffer(gl.ARRAY_BUFFER,quad)
      gl.vertexAttribPointer(pos,2,gl.FLOAT,false,0,0)
      gl.enableVertexAttribArray(pos)
    }
  }
}

// Canvas-only fallback for WebGL-disabled browsers. Reproject the real textures,
// including the date line and terminator. Use fewer pixels during direct manipulation.
function software(canvas, images) {
  const ctx = canvas.getContext('2d')
  const buffer = document.createElement('canvas')
  const pen = buffer.getContext('2d', { willReadFrequently: true })
  const w = 3072, h = w/2
  buffer.width = w
  buffer.height = h
  const [day, night] = images.map(image => {
    pen.drawImage(image, 0, 0, w, h)
    return pen.getImageData(0,0,w,h).data
  })
  return (v, light, { lighting, grid }, moving) => {
    const k = canvas.width/v.width
    const x0 = Math.max(0, v.cx - v.r), y0 = Math.max(0, v.cy - v.r)
    const width = Math.min(v.width, v.cx + v.r) - x0
    const height = Math.min(v.height, v.cy + v.r) - y0
    const m = Math.min(k, Math.sqrt((moving ? 96000 : 1050000) / (width*height)))
    buffer.width = Math.ceil(width*m)
    buffer.height = Math.ceil(height*m)
    const pixels = pen.createImageData(buffer.width, buffer.height)
    const data = pixels.data, b = v.basis
    const step = v.zoom > 9 ? 2 : v.zoom > 2.4 ? 5 : 15
    const inv = 1/(v.r*m)
    for (let j=0,i=0; j<buffer.height; j++) {
      const n = (v.cy - y0 - (j+.5)/m)/v.r
      for (let l=0; l<buffer.width; l++,i+=4) {
        const e = (x0 - v.cx + (l+.5)/m)/v.r
        const d = 1-e*e-n*n
        if (d<0) continue
        const z = Math.sqrt(d)
        const a = b[0]*e + b[3]*n + b[6]*z, y = b[4]*n+b[7]*z, c = b[2]*e+b[5]*n+b[8]*z
        const lon = Math.atan2(a,c)/DEG, lat = Math.asin(clamp(y,-1,1))/DEG
        const x = 4 * (Math.min(h-1, ((90-lat)*h/180)|0)*w + (((180+lon)*w/360)|0)%w)
        const elevation = light[0]*a + light[1]*y + light[2]*c
        const f = lighting ? (lighting+1)*.5 : clamp((elevation+.21)*2.5,0,1)
        const ocean = clamp((day[x+2]-day[x]*1.05-4)/33,0,1)
        const lum = day[x]*.3 + day[x+1]*.55 + day[x+2]*.15
        const red = (13+day[x]*.38+lum*.16)*(1-ocean) + (5+day[x]*.18)*ocean
        const green = (38+day[x+1]*.51+lum*.17)*(1-ocean)+(22+day[x+1]*.32)*ocean
        const blue = (51+day[x+2]*.55+lum*.19)*(1-ocean)+(43+day[x+2]*.48)*ocean
        const city = Math.pow(Math.max(0,night[x]-18)/255,.70)*360*(1-f)
        const daylight = f*(lighting ? .95 : .77 + .42 * Math.max(0,elevation))
        const edge = 1-z, rim = edge*edge*(.13+.54*Math.pow(edge,11))
        const line = grid && z>.20 && Math.min(Math.abs(lon - Math.round(lon/step)*step),
          Math.abs(lat - Math.round(lat/step)*step)) < .45*inv/DEG ? 1 : 0
        const dawn = lighting ? 0 : Math.exp(-Math.abs(elevation+.01)*10)
        data[i] = red*(daylight+.19*(1-f)) + city + rim*60 + 14*dawn + line*5
        data[i+1] = green*(daylight+.26*(1-f)) + city*.68 + rim*163 + 23*dawn + line*13
        data[i+2] = blue*(daylight+.39*(1-f)) + city*.33 + rim*255 + 46*dawn + line*17 + 8*(1-f)
        data[i+3] = 255
      }
    }
    pen.putImageData(pixels,0,0)
    ctx.setTransform(k,0,0,k,0,0)
    ctx.clearRect(0,0,v.width,v.height)
    ctx.beginPath()
    ctx.arc(v.cx,v.cy,v.r,0,Math.PI*2)
    ctx.shadowColor = '#1985ff'
    ctx.shadowBlur = Math.min(100, v.r*.10)*k
    ctx.fillStyle = '#071835'
    ctx.fill()
    ctx.shadowBlur = 10*k
    ctx.strokeStyle = '#71caff'
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.shadowBlur = 0
    ctx.drawImage(buffer,x0,y0,width,height)
  }
}

async function texture(file,missing) {
  for (const suffix of ['', '?retry=1']) {
    const image = new Image()
    image.src = new URL(file+suffix,import.meta.url).href
    try { await image.decode();return image }
    catch { /* Retry once, independently of the other texture. */ }
  }
  missing.push(file)
  // Preserve the projection and coordinate grid without inventing coastlines
  // or city lights. Both renderers accept a plain canvas as a texture.
  const base = document.createElement('canvas')
  base.width=2
  base.height=1
  const pen=base.getContext('2d')
  pen.fillStyle=file==='day.jpg'?'#0c2952':'#000'
  pen.fillRect(0,0,2,1)
  return base
}

export async function earth(canvas, warn) {
  const missing = []
  const images = await Promise.all(['day.jpg','night.jpg'].map(file=>texture(file,missing)))
  if (missing.length) {
    const layer=missing.length===2?'Earth imagery':missing[0]==='day.jpg'?'Day imagery':'Night imagery'
    warn(`${layer} unavailable. Showing a simplified globe.`)
  }
  const useCPU = new URLSearchParams(location.search).has('canvas')
  let draw = null
  if (!useCPU) {
    try { draw = gpu(canvas, images) } catch (error) { console.warn('WebGL unavailable', error) }
  }
  function fallback() {
    const replacement = canvas.cloneNode(false)
    replacement.width = canvas.width
    replacement.height = canvas.height
    canvas.replaceWith(replacement)
    canvas = replacement
    canvas.dataset.renderer = 'canvas'
    draw = software(canvas, images)
  }
  if (!draw) fallback()
  else {
    canvas.dataset.renderer = 'webgl'
    canvas.addEventListener('webglcontextlost', event => {
      event.preventDefault()
      fallback()
      window.dispatchEvent(new Event('resize'))
    }, {once:true})
  }
  let prev = '', last = -Infinity
  return (v, utc, layers, moving = false) => {
    const scale = Math.min(2, window.devicePixelRatio || 1)
    const width = Math.round(v.width*scale), height = Math.round(v.height*scale)
    const cpu = canvas.dataset.renderer === 'canvas'
    const index = Math.floor(utc/(cpu ? 240000 : 60000))
    const key = [width,height,v.cx,v.cy,v.r,v.lat,v.lon,layers.lighting,layers.grid,index,cpu&&moving,!cpu&&layers.exposure?.key].join(',')
    if (key === prev) return
    if (cpu && performance.now()-last < (moving ? 55 : 100) && prev) return
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    draw(v, sun(utc), layers, moving)
    prev = key
    last = performance.now()
  }
}
