// Bound both sides of the decompressor. A response with no Content-Length
// must not be able to turn a two-hour replay file into an unbounded download.
const LIMIT = 4194304
async function read(stream, max, exact) {
  const reader=stream.getReader()
  const chunks=[]
  let size=0
  try {
    for (;;) {
      const {value,done}=await reader.read()
      if (done) break
      size+=value.byteLength
      if (size>max) {
        await reader.cancel()
        throw Error('Replay part too large')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  if (exact && size!==max) throw Error('Incomplete download')
  if (chunks.length===1 && chunks[0].buffer.byteLength===size) return chunks[0].buffer
  const joined=new Uint8Array(size)
  let offset=0
  for (const chunk of chunks) {
    joined.set(chunk,offset)
    offset+=chunk.byteLength
  }
  return joined.buffer
}

// PAS3 stores the low and high bytes of each field in separate runs.
// Rebuild contiguous rows in the worker for random access during playback.
// Validate the two sections before each copy, even on an untrusted index.
export function restoreRows(buffer) {
  const bytes=new Uint8Array(buffer), size=bytes.length
  if (size<16 || size>LIMIT || String.fromCharCode(...bytes.subarray(0,4))!=='PAS3')
    throw Error('Unknown replay format')
  const input=new DataView(buffer)
  const count=input.getUint32(4,true), samples=input.getUint32(12,true)
  const start=size-9*samples
  if (!count || count>50000 || samples<2*count || start<16+21*count)
    throw Error('Invalid replay columns')
  const out=new Uint8Array(size-4), rows=new DataView(out.buffer)
  out.set(new TextEncoder().encode('ROW3'))
  out.set(bytes.subarray(4,12),4)
  let header=16, p=12, i=start
  for (let r=0;r<count;r++) {
    const end=header+(bytes[header]===255?25:21)
    if (end>start) throw Error('Truncated track headers')
    const n=input.getUint16(end-2,true)
    if (n<2 || i+n>start+samples) throw Error('Incomplete track columns')
    out.set(bytes.subarray(header,end),p)
    p+=end-header
    header=end
    let time=0, lat=0, lon=0, alt=0, speed=0, heading=0
    for (let stop=i+n;i<stop;i++,p+=9) {
      time+=bytes[i] | bytes[i+samples]<<8
      if (time>=43200) throw Error('Invalid observation time')
      lat+=bytes[i+2*samples] | bytes[i+3*samples]<<8
      lon+=bytes[i+4*samples] | bytes[i+5*samples]<<8
      rows.setUint16(p,time,true)
      // The fixed-width stores wrap changes in either direction, including
      // the antimeridian and the transition from 359 degrees to north.
      rows.setUint16(p+2,lat,true)
      rows.setUint16(p+4,lon,true)
      out[p+6]=alt+=bytes[i+6*samples]
      out[p+7]=speed+=bytes[i+7*samples]
      out[p+8]=heading+=bytes[i+8*samples]
    }
  }
  if (header!==start || i!==start+samples) throw Error('Trailing replay columns')
  return out.buffer
}

export async function unpack(bytes) {
  const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  return restoreRows(await read(stream,LIMIT,false))
}

export async function download(index,size,signal,cache='default') {
  signal?.throwIfAborted()
  const controller=new AbortController()
  const cancel=()=>controller.abort()
  signal?.addEventListener('abort',cancel,{once:true})
  const timer=setTimeout(()=>controller.abort(),45000)
  try {
    const url=new URL(`../data/tracks-${index}.gz?v=3`,import.meta.url)
    const res=await fetch(url,{signal:controller.signal,cache})
    if (!res.ok || !res.body) throw Error('Missing observations')
    return await read(res.body,size,true)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort',cancel)
  }
}

// On an active tour, network reads and inflation continue even while the
// main thread paints. Only validated, bounded buffers cross the worker port.
if (typeof WorkerGlobalScope!=='undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage=async ({data:{index,size,cache}})=>{
    if (typeof DecompressionStream!=='function' || typeof fetch!=='function') {
      self.postMessage({index,unsupported:true})
      return
    }
    try {
      const buffer=await unpack(await download(index,size,undefined,cache))
      self.postMessage({index,buffer},[buffer])
    } catch (error) {
      self.postMessage({index,error:error.message})
    }
  }
}
