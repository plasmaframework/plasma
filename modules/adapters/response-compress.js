import { Buffer } from 'node:buffer'
import { constants, createBrotliCompress, createDeflate, createGzip } from 'node:zlib'

import { AcceptEncoding } from './header-accept-encoding.js'
import { parameters } from './header-params.js'
import { Vary } from './header-vary.js'

const defaults = ['br', 'gzip', 'deflate']

function noTransform(header) {
  if (header) {
    for (const [name] of parameters(header, ',')) {
      if (name.toLowerCase() === 'no-transform') return true
    }
  }
  return false
}

function negotiate(header, encodings) {
  if (!header) return 'identity'
  const accepted = AcceptEncoding.from(header)
  if (!accepted.size) return 'identity'
  return accepted.getPreferred(encodings) || (accepted.accepts('identity') ? 'identity' : null)
}

function vary(header) {
  const fields = Vary.from(header)
  fields.add('Accept-Encoding')
  return fields.toString()
}

function compressor(coding, headers, options) {
  const type = headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase()
  const flush = type === 'text/html' || type === 'text/event-stream'
  const brotli = coding === 'br'
  const settings = { ...(brotli ? options.brotli : options.zlib) }
  if (flush && settings.flush === undefined) {
    settings.flush = brotli ? constants.BROTLI_OPERATION_FLUSH : constants.Z_SYNC_FLUSH
  }
  if (brotli) return createBrotliCompress(settings)
  if (coding === 'gzip') return createGzip(settings)
  if (coding === 'deflate') return createDeflate(settings)
  throw new Error('Unsupported encoding: ' + coding)
}

// Read serially up to the codec's writable limit. Waiting for every write
// callback would expose a flushed event before an immediately failing read.
// A full codec can need a consumer pull before its callback can run.
function encodedBody(input, codec) {
  let reader, output, busy = false, stopped = false
  function release() {
    reader?.releaseLock()
    reader = null
  }
  function fail(error) {
    if (stopped) return
    stopped = true
    codec.destroy()
    release()
    output.error(error)
  }
  function advance() {
    busy = false
    pump()
  }
  async function pump() {
    if (busy || stopped || !reader || output.desiredSize <= 0 || codec.readableLength) return
    busy = true
    try {
      const { value, done } = await reader.read()
      if (stopped) return
      if (done) {
        release()
        codec.end()
      } else if (value) {
        const bytes = Buffer.from(value.buffer, value.byteOffset, value.byteLength)
        const accepted = codec.write(bytes, error => {
          if (error) fail(error)
          else if (!accepted) advance()
        })
        if (accepted) queueMicrotask(advance)
      } else advance()
    } catch (error) {
      fail(error)
    }
  }
  return new ReadableStream({
    start(controller) {
      output = controller
      codec.on('error', fail)
      try { reader = input.getReader() }
      catch (error) { codec.destroy(); throw error }
      codec.on('data', bytes => {
        if (stopped) return
        output.enqueue(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength))
        if (output.desiredSize <= 0) codec.pause()
        else pump()
      })
      codec.on('end', () => {
        if (!stopped) output.close()
        stopped = true
      })
      pump()
    },
    pull() {
      if (stopped) return
      codec.resume()
      pump()
    },
    async cancel(reason) {
      stopped = true
      codec.destroy()
      try { await reader?.cancel(reason) }
      finally { release() }
    }
  })
}

export async function compressResponse(response, request, options) {
  options ??= {}
  const encodings = options.encodings ?? defaults
  const head = request.method === 'HEAD'
  const source = response.headers
  const length = source.get('Content-Length')
  if (encodings.length === 0 || (!head && !response.body) || source.has('Content-Encoding') ||
      (length !== null && Number.parseInt(length, 10) < (options.threshold ?? 1024)) ||
      noTransform(source.get('Cache-Control')) || source.get('Accept-Ranges') === 'bytes' ||
      response.status === 206) return response

  const headers = new Headers(source)
  const variation = vary(headers.get('Vary'))
  headers.set('Vary', variation)
  const coding = negotiate(request.headers.get('Accept-Encoding'), encodings)
  if (coding === null) {
    const supported = [...encodings, 'identity'].map(name => "'" + name + "'").join(', ')
    return new Response('Only ' + supported + ' encodings are supported', {
      status: 406, statusText: 'Not Acceptable', headers: { Vary: variation }
    })
  }
  const init = { status: response.status, statusText: response.statusText, headers }
  if (coding === 'identity') return new Response(response.body, init)
  headers.set('Content-Encoding', coding)
  headers.delete('Content-Length')
  headers.set('Accept-Ranges', 'none')
  const tag = headers.get('ETag')
  if (tag && !tag.startsWith('W/')) headers.set('ETag', 'W/' + tag)
  const body = head ? null : encodedBody(response.body, compressor(coding, source, options))
  return new Response(body, init)
}
