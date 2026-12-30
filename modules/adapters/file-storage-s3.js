import {s3Client} from './file-storage-s3-sign.js'

const MiB = 1024 * 1024
const fileName = 'x-amz-meta-file-name'
const fileModified = 'x-amz-meta-file-last-modified'
const uploadLimit = 'S3 upload exceeds configured limit'

function limit(options,key,fallback,min = 0) {
  if (options[key] == null) return fallback
  const value = options[key]
  if (!Number.isSafeInteger(value) || value < min) {
    throw new RangeError(key + ' must be an integer of at least ' + min + (key === 'partSize' ? ' bytes' : ''))
  }
  return value
}

function query(base,fields) {
  const url = new URL(base)
  for (const [key,value] of Object.entries(fields)) {
    if (value !== undefined) url.searchParams.set(key,value)
  }
  return url
}

function decoded(text) {
  try { return decodeURIComponent(text) } catch { return text }
}

// Read only the exact S3 elements needed by the operation. Never expand
// external entities, process instructions or follow a schema reference.
function tag(xml,name) {
  const index = xml.indexOf('<' + name + '>')
  if (index < 0) return
  const start = index + name.length + 2
  const end = xml.indexOf('</' + name + '>',start)
  if (end < 0) return
  return xml.slice(start,end).replaceAll('&amp;','&').replaceAll('&lt;','<').replaceAll('&gt;','>')
    .replaceAll('&quot;','"').replaceAll('&apos;',"'").replaceAll('&#39;',"'")
}

const entities = {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}
function completion(etags) {
  let body = '<CompleteMultipartUpload>'
  for (const [index,etag] of etags.entries()) {
    body += '<Part><PartNumber>' + (index + 1) + '</PartNumber><ETag>' +
      etag.replace(/[&<>"']/g,char => entities[char]) + '</ETag></Part>'
  }
  return body + '</CompleteMultipartUpload>'
}

function numeric(value) {
  if (value && Number.isFinite(Number(value))) return Number(value)
}

function size(value) {
  const bytes = numeric(value)
  if (Number.isSafeInteger(bytes) && bytes >= 0) return bytes
}

function metadata(key,headers,bytes,lastModified) {
  const name = headers?.get(fileName)
  return {
    key,lastModified:numeric(headers?.get(fileModified)) ?? lastModified,
    name:name ? decoded(name) : key.slice(key.lastIndexOf('/') + 1) || key,
    size:bytes,type:headers?.get('content-type') ?? ''
  }
}

function listing(xml,details) {
  const files = []
  let offset = 0
  for (;;) {
    const start = xml.indexOf('<Contents>',offset)
    if (start < 0) break
    const end = xml.indexOf('</Contents>',start + 10)
    if (end < 0) break
    offset = end + 11
    const entry = xml.slice(start + 10,end)
    const encoded = tag(entry,'Key')
    if (encoded === undefined) continue
    const key = decoded(encoded)
    files.push(details ? metadata(key,null,size(tag(entry,'Size')) ?? 0,Date.parse(tag(entry,'LastModified')) || 0) : {key})
  }
  const cursor = tag(xml,'IsTruncated') === 'true' ? tag(xml,'NextContinuationToken') : undefined
  return {cursor,files}
}

function failure(operation,message) {
  return new Error('S3 request failed for ' + operation + ': ' + message)
}

async function readControl(response,operation,remaining) {
  let text = ''
  if (response.body) {
    const decoder = new TextDecoder()
    try {
      for await (const chunk of response.body) {
        remaining -= chunk.byteLength
        if (remaining < 0) throw new Error('S3 control response limit reached')
        text += decoder.decode(chunk,{stream:true})
      }
      text += decoder.decode()
    } catch (error) {
      if (response.ok || remaining < 0) throw error
      // A truncated error body cannot override the known status.
      text = ''
    }
  }
  if (!response.ok) {
    const reason = tag(text,'Message')
    throw failure(operation,response.status + ' ' + response.statusText + (reason ? ' (' + reason + ')' : ''))
  }
  return text
}

async function download(key,response,remaining) {
  const headers = response.headers
  if (size(headers.get('content-length')) > remaining) {
    void response.body?.cancel().catch(() => {})
    throw new Error('S3 object limit reached')
  }
  const info = metadata(key,headers,0,Date.parse(headers.get('last-modified')) || 0)
  const chunks = []
  if (response.body) {
    for await (const chunk of response.body) {
      remaining -= chunk.byteLength
      if (remaining < 0) throw new Error('S3 object limit reached')
      chunks.push(chunk)
    }
  }
  return new File(chunks,info.name,info)
}

// FileUpload.size can throw until its one permitted read is complete.
// Only inspect a known Blob size or a plain data property in advance.
async function* parts(file,width,remaining,signal) {
  const blob = file instanceof Blob
  const length = blob ? file.size : Object.getOwnPropertyDescriptor(file,'size')?.value
  if (length > remaining) throw new RangeError(uploadLimit)
  if (blob) {
    for (let offset = 0; offset < length; offset += width) {
      const chunk = new Uint8Array(await file.slice(offset,offset + width).arrayBuffer())
      remaining -= chunk.byteLength
      if (remaining < 0) throw new RangeError(uploadLimit)
      yield chunk
    }
    return
  }
  const reader = file.stream().getReader()
  // A failed in-flight part must interrupt even a stalled source read.
  const cancel = () => { void reader.cancel(signal.reason).catch(() => {}) }
  signal.addEventListener('abort',cancel,{once:true})
  let complete = false, pending, used = 0
  try {
    for (;;) {
      const {done,value} = await reader.read()
      signal.throwIfAborted()
      if (done) break
      if (!(value instanceof Uint8Array)) throw new TypeError('Expected S3 upload bytes')
      remaining -= value.byteLength
      if (remaining < 0) throw new RangeError(uploadLimit)
      let offset = 0
      while (offset < value.length) {
        const count = Math.min(width - used,value.length - offset)
        if (!pending || used + count > pending.length) {
          const capacity = Math.max(used + count,pending ? pending.length * 2 : 65536)
          const expanded = new Uint8Array(Math.min(width,capacity))
          if (pending) expanded.set(pending)
          pending = expanded
        }
        pending.set(value.subarray(offset,offset + count),used)
        offset += count
        used += count
        if (used === width) {
          yield pending
          pending = undefined
          used = 0
        }
      }
    }
    complete = true
    if (used) yield pending.subarray(0,used)
  } finally {
    signal.removeEventListener('abort',cancel)
    if (!complete && !signal.aborted) cancel()
    reader.releaseLock()
  }
}

export function createS3FileStorage(options) {
  const width = limit(options,'partSize',8 * MiB,5 * MiB)
  const control = limit(options,'maxControlBytes',16 * MiB)
  const maxDownload = limit(options,'maxDownloadBytes',Infinity)
  const maxUpload = Math.min(limit(options,'maxUploadBytes',Infinity),width * limit(options,'maxParts',Infinity,1))
  const concurrency = limit(options,'metadataConcurrency',32,1)
  const {bucket,object,send} = s3Client(options)

  async function stat(key,signal) {
    const response = await send('HEAD',object(key),{signal})
    if (response.status === 404) {
      void response.body?.cancel().catch(() => {})
      return null
    }
    await readControl(response,'HEAD "' + key + '"',control)
    return response.headers
  }

  async function describe(files) {
    const controller = new AbortController()
    const {signal} = controller
    let next = 0
    async function worker() {
      while (next < files.length && !signal.aborted) {
        const index = next++
        const entry = files[index]
        const headers = await stat(entry.key,signal)
        if (headers) files[index] = metadata(entry.key,headers,
          size(headers.get('content-length')) ?? entry.size,entry.lastModified)
      }
    }
    try {
      await Promise.all(Array.from({length:Math.min(files.length,concurrency)},worker))
    } catch (error) {
      controller.abort(error)
      throw error
    }
  }

  async function upload(key,file,keep) {
    const url = object(key,'write')
    const {name,type,lastModified} = file
    // Reject control bytes before Headers strips trailing line breaks.
    const modified = String(lastModified), media = String(type ?? '')
    const invalid = /[^\t\x20-\x7e\x80-\xff]/
    if (invalid.test(modified) || invalid.test(media)) throw new TypeError('invalid S3 upload header')
    const headers = new Headers({[fileName]:encodeURIComponent(name),[fileModified]:modified})
    if (media) headers.set('content-type',media)
    const controller = new AbortController()
    const {signal} = controller
    const source = parts(file,width,maxUpload,signal)
    const saved = []
    const label = ' "' + key + '"'
    let finish
    try {
      let current = (await source.next()).value ?? new Uint8Array()
      let lookahead = (await source.next()).value
      if (!lookahead) {
        await readControl(await send('PUT',url,{headers,body:current}),'PUT' + label,control)
        if (keep) saved.push(current)
      } else {
        const start = 'CreateMultipartUpload' + label
        const response = await send('POST',query(url,{uploads:''}),{headers})
        const uploadId = tag(await readControl(response,start,control),'UploadId')
        if (!uploadId) throw failure(start,'missing UploadId')
        finish = query(url,{uploadId})
        const etags = []
        let previous = Promise.resolve()
        async function write(partNumber,body) {
          const operation = 'UploadPart ' + partNumber + label
          const part = await send('PUT',query(url,{partNumber,uploadId}),{body,signal})
          await readControl(part,operation,control)
          const etag = part.headers.get('etag')
          if (etag == null) throw failure(operation,'missing ETag')
          etags[partNumber - 1] = etag
        }
        let number = 0
        while (current) {
          if (keep) saved.push(current)
          // Keep two requests in flight. A fast later failure must not
          // cancel an earlier part still being signed. Observe failures
          // immediately, then release the source in part-number order.
          const pending = write(++number,current).then(() => null,error => ({error}))
          const prior = previous
          previous = prior.then(() => pending).then(failed => {
            if (failed) controller.abort(failed.error)
          })
          await prior
          signal.throwIfAborted()
          current = lookahead ?? (await source.next()).value
          lookahead = undefined
          signal.throwIfAborted()
        }
        await previous
        signal.throwIfAborted()
        const operation = 'CompleteMultipartUpload' + label
        const result = await send('POST',finish,{headers:{'content-type':'application/xml'},body:completion(etags)})
        const xml = await readControl(result,operation,control)
        if (/<Error[\s/>]/.test(xml)) throw failure(operation,tag(xml,'Message') ?? tag(xml,'Code') ?? 'unknown error')
      }
    } catch (error) {
      controller.abort(error)
      if (finish) {
        // The abort is independent of failed part signals. Always preserve
        // the original failure if the service also rejects cleanup.
        try { await readControl(await send('DELETE',finish),'AbortMultipartUpload' + label,control) } catch {}
      }
      throw error
    } finally {
      await source.return()
    }
    if (keep) return new File(saved,name,{type,lastModified})
  }

  return {
    async get(key) {
      const response = await send('GET',object(key))
      if (response.status === 404) {
        void response.body?.cancel().catch(() => {})
        return null
      }
      if (!response.ok) await readControl(response,'GET "' + key + '"',control)
      return download(key,response,maxDownload)
    },
    async has(key) { return (await stat(key)) !== null },
    async list(options) {
      const {prefix,cursor,limit = 32,includeMetadata} = options ?? {}
      if (limit <= 0) return {files:[]}
      const url = query(bucket(),{
        'encoding-type':'url','list-type':2,'max-keys':limit,'continuation-token':cursor,prefix
      })
      const page = listing(await readControl(await send('GET',url),'LIST',control),includeMetadata)
      if (includeMetadata) await describe(page.files)
      return page
    },
    put(key,file) { return upload(key,file,true) },
    async remove(key) {
      const response = await send('DELETE',object(key,'delete'))
      if (response.status === 404) void response.body?.cancel().catch(() => {})
      else await readControl(response,'DELETE "' + key + '"',control)
    },
    async set(key,file) { await upload(key,file,false) }
  }
}
