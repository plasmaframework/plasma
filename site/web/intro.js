// Plasma ’88 foreground. The original score runs at 128 BPM. All poses use
// the absolute track time so a seek and a continuous play land on the same shot.
'use strict'
const beat = 60 / 128,
  tau = 2 * Math.PI,
  focal = 1530
const { sin, cos } = Math
const sat = (x) => Math.max(0, Math.min(1, x))
const step = (a, b, t) => {
  const s = sat((t - a) / (b - a))
  return s * s * (3 - 2 * s)
}
const gate = (t, a, b, d) => step(a, a + d, t) * step(b, b - d, t)
const ramp = (t, a, d) => 1 - (1 - sat((t - a) / d)) ** 4
const bell = (x) => 1 / (1 + x * x) ** 2
const wrap = (x) => x - Math.floor(x)
const ink = '#09041b',
  cyan = '#55faff',
  pink = '#ff358e',
  gold = '#ffcd5a',
  white = '#fffcff'

function surface(w, h) {
  return new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })
}
async function asset(path) {
  const response = await fetch('assets/' + path)
  if (!response.ok) throw Error('Missing intro texture ' + path)
  return createImageBitmap(await response.blob())
}
function freeze(ctx) {
  const { width: w, height: h } = ctx.canvas
  return { w, h, rgba: ctx.getImageData(0, 0, w, h).data }
}
function panel(w, h, title, accent) {
  const ctx = surface(w, h)
  const rect = (x, y, a, b, colour) => {
    ctx.fillStyle = colour
    ctx.fillRect(x, y, a, b)
  }
  rect(1, 1, w - 2, h - 2, ink)
  rect(6, 6, w - 12, h - 12, accent)
  rect(11, 11, w - 22, h - 22, ink)
  for (let j = 0; j < 6; j++) rect(30, 23 + j * 7, w - 60, 3, accent)
  const width = title.length * 24 + 48
  rect((w - width) / 2, 15, width, 56, ink)
  ctx.textAlign = 'center'
  ctx.font = '34px DM,monospace'
  ctx.fillStyle = white
  ctx.fillText(title, w / 2, 54)
  rect(28, 20, 52, 44, ink)
  rect(38, 26, 31, 30, accent)
  rect(44, 32, 19, 18, ink)
  rect(w - 79, 20, 50, 44, ink)
  rect(w - 70, 26, 32, 31, accent)
  rect(w - 66, 35, 24, 18, ink)
  rect(10, 74, w - 20, 3, accent)
  return ctx
}
function code(title, accent, lines, numbered = true) {
  const ctx = panel(880, 186 + lines.length * 62, title, accent)
  ctx.textAlign = 'left'
  for (const [i, [line, colour]] of lines.entries()) {
    const y = 153 + i * 62
    if (numbered) {
      ctx.fillStyle = '#775ca9'
      ctx.font = '30px DM,monospace'
      ctx.fillText(String(i + 1).padStart(2, '0'), 43, y)
    }
    ctx.fillStyle = colour
    ctx.font = '52px DM,monospace'
    ctx.fillText(line, numbered ? 116 : 57, y, numbered ? 726 : 784)
  }
  return freeze(ctx)
}
async function textures() {
  const [mark, ...shots] = await Promise.all(
    ['plasma.png', 'desk0.png', 'desk1.png', 'desk2.png'].map(asset),
  )
  const logo = surface(mark.width, mark.height)
  logo.drawImage(mark, 0, 0)
  mark.close()
  const panels = shots.map((image, i) => {
    const ctx = panel(image.width + 36, image.height + 100, 'SYSTEMS NIGHT', i === 2 ? pink : cyan)
    ctx.drawImage(image, 18, 82)
    image.close()
    return freeze(ctx)
  })
  panels.push(
    code('DESK.BLOOD', cyan, [
      ['let router =', pink],
      ['  plasma.Router.new()', cyan],
      ['router.add(', white],
      ['  "POST",', gold],
      ['  "/attendance",', gold],
      ['  "save"', gold],
      [')', white],
    ]),
    code('ATTENDANCE.BLOOD', pink, [
      ['@derive(std.Json)', pink],
      ['struct Attendance {', cyan],
      ['    guest: u32,', white],
      ['    arrived: bool,', gold],
      ['    revision: u32,', white],
      ['}', cyan],
    ]),
    code(
      'HTTP / 1.1',
      gold,
      [
        ['POST /attendance', gold],
        ['200 OK', cyan],
        ['application/json', white],
        ['', white],
        ['GET /', gold],
        ['200 OK', cyan],
        ['text/html', white],
      ],
      false,
    ),
  )
  return { logo: freeze(logo), panels }
}

// The same pinhole camera and rotating textured planes as the original film.
const add = ([x, y, z], [a, b, c]) => [x + a, y + b, z + c]
const mul = ([x, y, z], k) => [x * k, y * k, z * k]
const dot = ([x, y, z], [a, b, c]) => x * a + y * b + z * c
const cross = ([x, y, z], [a, b, c]) => [y * c - z * b, z * a - x * c, x * b - y * a]
const project = ([x, y, z]) => [960 + (focal * x) / z, 540 - (focal * y) / z]
const rx = ([x, y, z], a) => [x, cos(a) * y - sin(a) * z, sin(a) * y + cos(a) * z]
const ry = ([x, y, z], a) => [cos(a) * x + sin(a) * z, y, cos(a) * z - sin(a) * x]
const rz = ([x, y, z], a) => [cos(a) * x - sin(a) * y, sin(a) * x + cos(a) * y, z]
const axes = (rotate, size, img) => [rotate([size, 0, 0]), rotate([0, (size * img.h) / img.w, 0])]

// Intersect camera rays with the plane and bilinearly sample its texture.
// This avoids the seams and incorrect perspective of an affine canvas warp.
function plane({ data, w, h, depth }, tex, mid, u, v, opacity) {
  if (opacity < 0.001) return
  const scale = w / 1920,
    inverse = 1 / (scale * focal)
  let left = w,
    top = h,
    right = 0,
    bottom = 0
  for (const a of [-1, 1])
    for (const b of [-1, 1]) {
      const p = add(add(mid, mul(u, a)), mul(v, b))
      if (p[2] < 0.18) return
      const [x, y] = project(p)
      left = Math.min(left, x * scale)
      right = Math.max(right, x * scale)
      top = Math.min(top, y * scale)
      bottom = Math.max(bottom, y * scale)
    }
  left = Math.max(0, Math.floor(left))
  right = Math.min(w, Math.ceil(right))
  top = Math.max(0, Math.floor(top))
  bottom = Math.min(h, Math.ceil(bottom))
  const n = cross(u, v),
    d = dot(mid, n)
  const du = mul(u, 1 / dot(u, u)),
    dv = mul(v, 1 / dot(v, v))
  const u0 = 1 - dot(du, mid),
    v0 = 1 + dot(dv, mid)
  const { rgba: src, w: tw, h: th } = tex,
    stride = tw * 4
  for (let y = top; y < bottom; y++) {
    const dy = (h / 2 - y - 0.5) * inverse
    const ny = n[1] * dy + n[2],
      uy = du[1] * dy + du[2],
      vy = dv[1] * dy + dv[2]
    for (let x = left; x < right; x++) {
      const dx = (x + 0.5 - w / 2) * inverse
      const z = d / (n[0] * dx + ny),
        pixel = y * w + x
      if (z <= 0.1 || z > depth[pixel] + 0.0001) continue
      const tx = (u0 + z * (du[0] * dx + uy)) * 0.5 * (tw - 1)
      const ty = (v0 - z * (dv[0] * dx + vy)) * 0.5 * (th - 1)
      if (tx < 0 || ty < 0 || tx >= tw - 1 || ty >= th - 1) continue
      const ix = tx | 0,
        iy = ty | 0,
        s = 4 * (iy * tw + ix),
        dest = pixel * 4
      const a = tx - ix,
        b = ty - iy
      const tl = (1 - a) * (1 - b),
        tr = a * (1 - b),
        bl = (1 - a) * b,
        br = a * b
      const alpha =
        (opacity / 255) *
        (tl * src[s + 3] + tr * src[s + 7] + bl * src[s + stride + 3] + br * src[s + stride + 7])
      if (!alpha) continue
      for (let c = 0; c < 3; c++) {
        const i = s + c
        const colour =
          tl * src[i] + tr * src[i + 4] + bl * src[i + stride] + br * src[i + stride + 4]
        data[dest + c] += (colour - data[dest + c]) * alpha
      }
      if (alpha > 0.93) depth[pixel] = z
    }
  }
}

// Plasma's seven-row LED type, extended for the new title cards.
const glyphs = {
  0: [14, 17, 19, 21, 25, 17, 14],
  1: [4, 12, 4, 4, 4, 4, 14],
  2: [14, 17, 1, 6, 8, 16, 31],
  3: [30, 1, 1, 14, 1, 1, 30],
  4: [2, 6, 10, 18, 31, 2, 2],
  5: [31, 16, 16, 30, 1, 1, 30],
  6: [14, 16, 16, 30, 17, 17, 14],
  7: [31, 1, 2, 4, 8, 8, 8],
  8: [14, 17, 17, 14, 17, 17, 14],
  9: [14, 17, 17, 15, 1, 1, 14],
  A: [14, 17, 17, 31, 17, 17, 17],
  B: [30, 17, 17, 30, 17, 17, 30],
  C: [15, 16, 16, 16, 16, 16, 15],
  D: [30, 17, 17, 17, 17, 17, 30],
  E: [31, 16, 16, 30, 16, 16, 31],
  F: [31, 16, 16, 30, 16, 16, 16],
  G: [15, 16, 16, 19, 17, 17, 15],
  H: [17, 17, 17, 31, 17, 17, 17],
  I: [31, 4, 4, 4, 4, 4, 31],
  J: [31, 2, 2, 2, 2, 18, 12],
  K: [17, 18, 20, 24, 20, 18, 17],
  L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17],
  N: [17, 25, 25, 21, 19, 19, 17],
  O: [14, 17, 17, 17, 17, 17, 14],
  P: [30, 17, 17, 30, 16, 16, 16],
  Q: [14, 17, 17, 17, 21, 18, 13],
  R: [30, 17, 17, 30, 20, 18, 17],
  S: [15, 16, 16, 14, 1, 1, 30],
  T: [31, 4, 4, 4, 4, 4, 4],
  U: [17, 17, 17, 17, 17, 17, 14],
  V: [17, 17, 17, 17, 17, 10, 4],
  W: [17, 17, 17, 21, 21, 27, 17],
  X: [17, 17, 10, 4, 10, 17, 17],
  Y: [17, 17, 10, 4, 4, 4, 4],
  Z: [31, 1, 2, 4, 8, 16, 31],
  '-': [0, 0, 0, 31, 0, 0, 0],
  '+': [0, 4, 4, 31, 4, 4, 0],
  '!': [4, 4, 4, 4, 4, 0, 4],
  '.': [0, 0, 0, 0, 0, 6, 6],
  ',': [0, 0, 0, 0, 6, 6, 4],
  '/': [1, 1, 2, 4, 8, 16, 16],
}

const gradients = [
  ['#ffffff', '#15cdf9'],
  ['#fff358', '#fa3618'],
  ['#fff8ff', '#ff387e'],
  ['#fff', '#e4daf1'],
]
function letters(ctx, text, cx, y, size, amp, t, alpha, palette) {
  if (alpha < 0.001) return
  const pitch = size * 6.4,
    start = cx - (pitch * text.length - 1.4 * size) / 2
  ctx.save()
  ctx.globalAlpha = alpha
  const [hi, lo] = gradients[palette]
  const fill = ctx.createLinearGradient(0, y, 0, y + 7 * size)
  fill.addColorStop(0, hi)
  fill.addColorStop(1, lo)
  for (const shadow of [true, false]) {
    ctx.fillStyle = shadow ? '#060112' : fill
    ctx.beginPath()
    for (let i = 0; i < text.length; i++) {
      const x = start + pitch * i,
        top = y + amp * sin(i * 0.46 - t * 4.9)
      const rows = glyphs[text[i]]
      if (!rows) continue
      for (let j = 0; j < 7; j++)
        for (let k = 0; k < 5; k++) {
          if (!(rows[j] & (16 >> k))) continue
          const a = x + k * size,
            b = top + j * size
          if (shadow) ctx.rect(a - size * 0.39, b - size * 0.35, 1.91 * size, 2.37 * size)
          else ctx.rect(a, b, size * 0.986, size * 0.986)
        }
    }
    ctx.fill()
  }
  ctx.restore()
}
function glint(ctx, [x, y], size, strength) {
  if (strength < 0.005) return
  ctx.save()
  ctx.translate(x, y)
  ctx.globalCompositeOperation = 'lighter'
  ctx.globalAlpha = strength
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, size * 0.58)
  glow.addColorStop(0, '#b0fdff')
  glow.addColorStop(0.2, '#40baff9f')
  glow.addColorStop(1, '#881bff00')
  ctx.fillStyle = glow
  ctx.fillRect(-size, -size, 2 * size, 2 * size)
  ctx.fillStyle = white
  for (let i = 0; i < 4; i++) {
    ctx.beginPath()
    ctx.moveTo(-size * 0.064, 0)
    ctx.lineTo(0, size)
    ctx.lineTo(size * 0.064, 0)
    ctx.fill()
    ctx.rotate(Math.PI / 2)
  }
  ctx.restore()
}

// A red teardrop with a rounded crown, a moving specular highlight and a
// darker rim. The landing page uses the same proportions at icon size.
function drop(ctx, x, y, r, t, alpha, tilt = 0) {
  if (alpha < 0.01) return
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(tilt)
  ctx.scale(r, r)
  ctx.globalAlpha = alpha
  ctx.beginPath()
  ctx.moveTo(-0.13, -1.74)
  ctx.quadraticCurveTo(0, -1.99, 0.13, -1.74)
  ctx.lineTo(0.86, -0.51)
  ctx.arc(0, 0, 1, -0.535, Math.PI + 0.535)
  ctx.closePath()
  const tint = ctx.createRadialGradient(-0.15, 0.04, 0.12, 0.08, -0.25, 1.38)
  tint.addColorStop(0, '#ff3b51')
  tint.addColorStop(0.53, '#eb1232')
  tint.addColorStop(0.75, '#a60837')
  tint.addColorStop(1, '#ff455f')
  ctx.fillStyle = tint
  ctx.lineWidth = 0.18
  ctx.strokeStyle = '#22051e'
  ctx.stroke()
  ctx.fill()
  ctx.lineWidth = 0.045
  ctx.strokeStyle = '#ff6b95'
  ctx.stroke()
  ctx.fillStyle = '#ffd3de'
  ctx.beginPath()
  ctx.ellipse(-0.43 + 0.1 * sin(t * 3), -0.31, 0.128, 0.29, 0.48, 0, tau)
  ctx.fill()
  ctx.restore()
}

function title(s, logo, t, beatTime) {
  const end = beatTime > 55
  const local = t - (end ? 55.1 : 2.97) * beat
  const pop = ramp(local, 0, 0.79),
    leaving = end ? 0 : step(3.57, 4.36, local)
  const scale = (0.23 + 0.77 * pop + 0.06 * bell((local - 0.48) * 8)) * (1 + 1.57 * leaving)
  const spin = (1 - pop) * 1.27 + 0.074 * sin(t * 2.4) + leaving * 1.65
  const rot = (p) =>
    rz(
      ry(rx(p, 0.11 * sin(t * 2.2) + 0.68 * (1 - pop)), spin),
      0.039 * sin(t * 2.6) - 0.035 + 0.76 * (pop - 1) + 0.24 * leaving,
    )
  const [u, v] = axes(rot, 2.58 * scale, logo)
  const centre = [0, 0.065 + 0.096 * sin(t * 2.7), 5]
  const opacity = step(0, 0.23, local) * step(1, 0.45, leaving)
  plane(s, logo, centre, u, v, opacity)
  s.overlays.push((ctx) => {
    for (const [x, y, at] of [
      [-0.8, 0.72, 0.6],
      [-0.33, -0.5, 1.34],
      [0.38, 0.73, 2.31],
      [0.88, -0.5, 2.84],
      [-0.105, 0.73, 3.29],
    ]) {
      glint(
        ctx,
        project(add(centre, add(mul(u, x), mul(v, y)))),
        110,
        opacity * bell((local - at) * 5),
      )
    }
    const a = gate(local, 0.54, end ? 4.45 : 3.98, 0.43)
    const x = 960 + 1990 * (1 - ramp(local, 0.43, 0.94))
    const label = end ? 'BLOOD INSIDE. HTML OUT.' : 'IN BLOOD'
    const size = end ? 10.25 : 16
    letters(ctx, label, x, 803, size, 17, t, a, end ? 1 : 2)
    const spread = ((label.length * 6.4 - 1.4) * size) / 2 + 86
    for (const side of [-1, 1]) {
      const bob = sin(t * 3.2 + side * 0.62)
      const r = (end ? 32 : 45) * (1 + 0.04 * cos((t / beat) * tau))
      drop(
        ctx,
        x + side * spread,
        803 + size * 3.5 + r * 0.4 + bob * 19,
        r,
        t,
        a,
        side * 0.095 * bob,
      )
    }
  })
}

function carousel(s, panels, t, mode) {
  const p = (t / beat - [16, 32, 48][mode]) / 8
  if (p <= -0.11 || p >= 1.1) return
  const a = gate(p, -0.11, 1.1, 0.15),
    direction = mode === 0 ? 1 : -1
  function fly(slot, x, y, z, yaw, roll, opacity) {
    if (opacity < 0.002) return
    const tex = panels[slot],
      mid = [x, y, z]
    const rot = (point) => rz(ry(rx(point, 0.11 * sin(t * 3.4 + slot)), yaw), roll)
    const [u, v] = axes(rot, 1.52, tex)
    plane(s, tex, mid, u, v, opacity)
    const corner = project(add(add(mid, v), mul(u, -1)))
    s.overlays.push((ctx) => glint(ctx, corner, 52, opacity * 0.95))
  }
  if (mode === 2) {
    const order = Array.from({ length: 10 }, (_, i) => [wrap(p * 1.32 + i / 10), i]).sort(
      (a, b) => a[0] - b[0],
    )
    for (const [k, i] of order) {
      const angle = i * tau * 0.38 + t * 1.73,
        r = 0.2 + k * 5.7
      fly(
        [1, 3, 4, 0, 5, 2, 4, 5, 2, 3][i],
        r * cos(angle),
        r * 0.68 * sin(angle) + 0.43,
        16 - 13.06 * k,
        0.55 * cos(angle),
        0.3 * sin(angle),
        gate(k, 0, 1, 0.09) * a,
      )
    }
  } else {
    for (let j = 0; j < 4; j++) {
      const k = wrap(p * 0.74 + j * 0.25),
        theta = k * tau
      const slot = (mode === 0 ? [3, 2, 5, 4] : [1, 5, 0, 2])[j]
      fly(
        slot,
        direction * (k - 0.5) * 12.5,
        0.42 + sin(theta + t * 0.85) * 1.45,
        7 + 1.34 * cos(theta + t),
        0.82 * cos(theta),
        0.24 * sin(theta + t * 1.8),
        0.83 * a * gate(k, 0, 1, 0.15),
      )
    }
    if (mode === 0) {
      const jump = step(0.24, -0.1, p),
        leave = step(0.78, 1.095, p)
      fly(
        p < 0.44 ? 0 : p < 0.7 ? 1 : 2,
        5 * (jump - leave) + (0.5 - p) * 1.22,
        0.3 + 0.13 * sin(tau * p) + 0.66 * jump - leave,
        6.38 + 3.35 * jump - 2.4 * leave - 0.18 * sin(Math.PI * p),
        0.4 * sin(tau * p) + 0.87 * (leave - jump),
        0.109 * cos(tau * p - 0.73) + 0.48 * (jump - leave),
        a,
      )
    } else {
      const jump = step(0.24, -0.08, p),
        leave = step(0.8, 1.09, p)
      for (const j of [0, 1]) {
        const dir = j ? 1 : -1,
          q = j ? 1 - p : p
        fly(
          4 - j,
          dir * (1.68 + 3.7 * (jump + leave) - 0.24 * sin(tau * q)),
          0.286 - dir * 0.31 + 0.28 * sin(tau * q) + dir * 1.2 * (jump - leave),
          6 + 1.21 * (q - 0.5) - 0.34 * sin(Math.PI * p) + 2.5 * jump - 0.99 * leave,
          -dir * (0.43 - 0.47 * q) + 0.65 * (jump - leave),
          dir * (-0.115 + 0.18 * cos(3.4 * q) + jump - leave),
          a,
        )
      }
    }
  }
  const caption = ['HTML FIRST', 'BUILT IN BLOOD', 'JAVASCRIPT OPTIONAL'][mode]
  const x = 960 + direction * 1650 * (step(0.18, 0.012, p) - step(0.837, 0.998, p))
  s.overlays.push((ctx) =>
    letters(
      ctx,
      caption,
      x,
      903,
      mode === 2 ? 11.3 : 14.3,
      22,
      t,
      gate(p, 0.036, 0.976, 0.12),
      [1, 0, 2][mode],
    ),
  )
}

function cage(ctx, t, a) {
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  for (let ghost = 5; ghost >= 0; ghost--) {
    const b = (t - 11.25) * 1.18 - ghost * 0.042
    const pose = (p) =>
      add(mul(rx(rz(ry(p, b * 1.2), b * 0.84), b * 0.5), 1.87), [0, 0, 5.87 - 1.72 * (1 - a)])
    const vertices = [
      [1, 0, 0],
      [0, 1, 0],
      [-1, 0, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1],
    ].map(pose)
    const f = a * (ghost === 0 ? 1 : 0.32 - ghost * 0.053)
    ctx.lineWidth = 2.19
    for (let i = 0; i < 4; i++)
      for (const j of [(i + 1) % 4, 4, 5]) {
        const p = vertices[i],
          q = vertices[j]
        ctx.globalAlpha = f * step(7.22, 4.6, (p[2] + q[2]) / 2)
        ctx.strokeStyle = `hsl(${256 + 71 * sin(b * 2.86 + i * 0.63)},100%,72%)`
        ctx.beginPath()
        ctx.moveTo(...project(p))
        ctx.lineTo(...project(q))
        ctx.stroke()
      }
    if (!ghost) for (const p of vertices) glint(ctx, project(p), 53, a * step(7.3, 4.7, p[2]))
  }
  ctx.restore()
}

// Same instrumental breaks as the old performance cards. All numbers
// describe the current tutorial and its saved inputs.
function highlights(ctx, b) {
  const cards = [
    [12.25, 15.25, '7', 'RUNNABLE LESSONS', 'BUILD CIRRUS IN BLOOD', 0],
    [24.75, 31.25, '20', 'CITIES', 'FORECASTS VIA PLASMA.CLIENT', 2],
    [40.75, 47.25, '7,305', 'DAYS OF WEATHER', 'HISTORY VIA PLASMA.SQLITE', 0],
  ]
  for (const [start, stop, num, label, foot, colour] of cards) {
    const a = gate(b, start, stop, 0.45)
    if (!a) continue
    letters(ctx, num, 960, 274 + (1 - a) * 50, 34, 0, 0, a, colour)
    letters(ctx, label, 960, 600, 11, 0, 0, a, 3)
    ctx.save()
    ctx.globalAlpha = a
    ctx.font = '58px DM,monospace'
    ctx.textAlign = 'center'
    ctx.fillStyle = white
    ctx.fillText(foot, 960, 804)
    ctx.restore()
  }
}

async function prepareIntro() {
  if (self.FontFace && self.fonts) {
    const font = new FontFace('DM', 'url("assets/mono.woff")')
    try {
      self.fonts.add(await font.load())
    } catch {
      /* System mono remains legible. */
    }
  }
  const { logo, panels } = await textures()
  let depth, ctx, backdrop
  return (data, w, h, time, bw = w, bh = h) => {
    if (!ctx || ctx.canvas.width !== w || ctx.canvas.height !== h) {
      ctx = surface(w, h)
      depth = new Float32Array(w * h)
      ctx.scale(w / 1920, h / 1080)
    }
    // Scale the plasma before compositing, leaving the type and overlays sharp.
    if (bw !== w || bh !== h) {
      backdrop ??= surface(bw, bh)
      backdrop.putImageData(new ImageData(data, bw, bh), 0, 0)
      ctx.drawImage(backdrop.canvas, 0, 0, 1920, 1080)
      data = ctx.getImageData(0, 0, w, h).data
    }
    depth.fill(Infinity)
    const s = { data, w, h, depth, overlays: [] },
      b = time / beat
    if ((b > 2.75 && b < 12.45) || b > 55) title(s, logo, time, b)
    if (b > 22.8 && b < 32.4) s.overlays.push((g) => cage(g, time, gate(b, 22.8, 32.4, 1.92)))
    for (let k = 0; k < 3; k++) carousel(s, panels, time, k)
    ctx.putImageData(new ImageData(data, w, h), 0, 0)
    for (const draw of s.overlays) draw(ctx)
    highlights(ctx, b)
    return ctx.getImageData(0, 0, w, h).data
  }
}
