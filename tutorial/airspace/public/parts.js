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

export async function unpack(bytes) {
  const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  return read(stream,LIMIT,false)
}

export async function download(index,size,signal) {
  signal?.throwIfAborted()
  const controller=new AbortController()
  const cancel=()=>controller.abort()
  signal?.addEventListener('abort',cancel,{once:true})
  const timer=setTimeout(()=>controller.abort(),45000)
  try {
    const url=new URL(`../data/tracks-${index}.gz?v=2`,import.meta.url)
    const res=await fetch(url,{signal:controller.signal})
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
  self.onmessage=async ({data:{index,size}})=>{
    if (typeof DecompressionStream!=='function' || typeof fetch!=='function') {
      self.postMessage({index,unsupported:true})
      return
    }
    try {
      const buffer=await unpack(await download(index,size))
      self.postMessage({index,buffer},[buffer])
    } catch (error) {
      self.postMessage({index,error:error.message})
    }
  }
}
