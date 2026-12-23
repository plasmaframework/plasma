// Same messages as the original player. Keep Wasm memory inside this worker.
let offset = 0,
  capacity = 0,
  film,
  warmup

// A visit to the home page needs only the backdrop. Load the foreground
// on demand so quick navigation cannot interrupt a top-level import.
async function loadFilm() {
  importScripts('intro.js')
  return prepareIntro()
}
const backdropWidth = 128,
  backdropHeight = 72,
  skyPixels = 45_000

function render(wasm, w, h, time, mode, pointer, theme) {
  const size = w * h * 4
  if (capacity < size) {
    if (offset) wasm.blood_free(offset, capacity)
    capacity = Math.ceil(size / 262144) * 262144
    offset = wasm.blood_alloc(capacity, 16) >>> 0
    if (!offset) throw Error('Frame allocation failed')
  }
  if (wasm.frame(offset, size, w, h, time, mode, ...pointer, theme) !== size) {
    throw Error('Invalid frame dimensions')
  }
  // Growth invalidates every previous view into this memory.
  return new Uint8ClampedArray(wasm.memory.buffer, offset, size)
}

// A slow WebAssembly interpreter can miss several beats at the player's
// minimum size. Sample a title backdrop, allowing for an expensive first
// call. Keep the same choice for the whole session, including seeks.
function needsSmallerBackdrop(wasm) {
  for (let i = 0; i < 3; i++) {
    const start = performance.now()
    render(wasm, backdropWidth, backdropHeight, 2.9, 1, [0, 0, 0], 0)
    if (performance.now() - start < 8) return false
  }
  return true
}

async function load() {
  const r = await fetch('assets/effect.wasm')
  if (!r.ok) throw Error('Renderer download failed')
  const { instance } = await WebAssembly.instantiate(await r.arrayBuffer(), {})
  const wasm = instance.exports
  wasm.__wasm_call_ctors()
  return { wasm, small: needsSmallerBackdrop(wasm) }
}

const engine = load()
const fail = (error) => postMessage({ type: 'error', message: String(error) })
engine.then(() => postMessage({ type: 'ready' })).catch(fail)

onmessage = async ({ data: m }) => {
  try {
    const { wasm, small } = await engine
    if (m.type === 'warmup') {
      film = await (warmup ??= loadFilm())
      postMessage({ type: 'warm' })
      return
    }
    const { time, mode, pointer, theme, epoch, recycle } = m
    let w = Math.min(1920, m.w),
      h = Math.min(1200, m.h)
    const start = performance.now()
    let pixels
    if (mode) {
      // Cards, text and drops stay at the player's requested resolution.
      const bw = small ? backdropWidth : w,
        bh = small ? backdropHeight : h
      const src = render(wasm, bw, bh, time, mode, pointer, theme)
      pixels = film(src, w, h, time, bw, bh)
    } else {
      if (small && w * h > skyPixels) {
        const scale = Math.sqrt(skyPixels / (w * h))
        w = Math.max(100, Math.round(w * scale))
        h = Math.max(70, Math.round(h * scale))
      }
      const src = render(wasm, w, h, time, mode, pointer, theme)
      pixels =
        recycle?.byteLength === src.length
          ? new Uint8ClampedArray(recycle)
          : new Uint8ClampedArray(src.length)
      pixels.set(src)
    }
    postMessage({ type: 'frame', w, h, mode, epoch, pixels, ms: performance.now() - start }, [
      pixels.buffer,
    ])
  } catch (error) {
    fail(error)
  }
}
