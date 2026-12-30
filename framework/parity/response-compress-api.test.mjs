import assert from 'node:assert/strict'
import { once } from 'node:events'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  constants as Z, brotliDecompressSync, gunzipSync, inflateSync,
  createBrotliDecompress, createGunzip, createInflate
} from 'node:zlib'
import ts from 'typescript'
import * as reference from 'remix/response/compress'
import * as local from '../src/response-compress.js'
import { compression as pinnedMiddleware } from 'remix/middleware/compression'
import { compression as localMiddleware } from '../src/compression-middleware.js'

const payload = Buffer.from('Blue skies 🦋\n'.repeat(100))
const decompress = { gzip: gunzipSync, br: brotliDecompressSync, deflate: inflateSync }
const decoder = { gzip: createGunzip, br: createBrotliDecompress, deflate: createInflate }
const request = (accept, method = 'GET') => new Request('https://example.test/', {
  method, headers: accept == null ? {} : { 'Accept-Encoding': accept }
})

async function observe(api, { accept, headers = [], body = payload, method, options, status = 201 }) {
  const response = new Response(body, { headers, status, statusText: 'From origin' })
  const before = [...response.headers]
  const result = await api.compressResponse(response, request(accept, method), options)
  assert.deepEqual([...response.headers], before)
  const wire = Buffer.from(await result.arrayBuffer())
  const coding = result.headers.get('Content-Encoding')
  if (result !== response && coding && result.body) assert.deepEqual(decompress[coding](wire), body)
  return {
    status: result.status, text: result.statusText, headers: [...result.headers], wire,
    same: response === result, sameBody: response.body === result.body, empty: !result.body,
    consumed: response.bodyUsed, locked: response.body?.locked
  }
}

async function compare(input) {
  const expected = await observe(reference, input)
  assert.deepEqual(await observe(local, input), expected, JSON.stringify(input, (k, v) => k === 'body' ? null : v))
  return expected
}

test('server preference, wildcard and identity fallback preserve exact 406 responses', async () => {
  assert.deepEqual(Object.keys(local), Object.keys(reference))
  assert.equal(local.compressResponse.length, reference.compressResponse.length)
  const rejected = new Set()
  for (const accept of [
    undefined, '', ',,,', '*', 'gzip,br', 'x-gzip', 'identity', 'gzip;q=0',
    'gzip;q=.5,br;q=.4,identity;q=1', 'GZip;Q=0, br;q=.5', 'gzip;q=1,gZIP;q=0',
    'br;q=0, *;q=.9', 'gzip;q=0, br;q=0, *;q=1', 'deflate;q="0.4";q=0, gzip;q=.3',
    'br;q=bad, gzip;q=1', 'gzip;q=-1, deflate;q=2', 'gzip;q,br;q=.5',
    'identity;q=0', 'unknown,*;q=0', 'gzip;q=0,identity;q=0', '*;q=0,identity;q=1'
  ]) {
    for (const encodings of [undefined, ['gzip', 'br'], ['deflate', 'deflate']]) {
      const result = await compare({ accept, options: { encodings }, headers: {
        Vary: 'Cookie, Origin, COOKIE', 'X-Private': 'origin only', ETag: '"alpha"'
      } })
      if (result.status === 406) {
        rejected.add(result.wire.toString())
        assert.equal(result.consumed, false)
        assert.equal(new Headers(result.headers).has('X-Private'), false)
      }
    }
  }
  assert.equal(rejected.size, 3)
})

test('ineligible responses bypass negotiation and codec construction without touching headers', async () => {
  for (const input of [
    { body: null }, { body: null, status: 304 }, { status: 206 }, { options: { encodings: [] } },
    { headers: { 'Content-Length': '1023' } }, { headers: { 'Content-Length': '+0015more' } },
    { headers: { 'Content-Encoding': '' } }, { headers: { 'Content-Encoding': 'identity' } },
    { headers: { 'Accept-Ranges': 'bytes' } }, { headers: { 'Cache-Control': 'private, No-Transform=false' } },
    { headers: [['Cache-Control', 'max-age=12'], ['Cache-Control', 'no-transform']] }
  ]) {
    for (const accept of ['gzip', '*;q=0']) {
      const result = await compare({ ...input, accept, options: { ...input.options, zlib: { level: 300 } } })
      assert.equal(result.same, true)
    }
  }
})

test('HEAD, body presence, Vary folding, threshold boundaries and ETag precedence', async () => {
  for (const method of ['GET', 'HEAD']) {
    for (const accept of [null, 'gzip', 'identity', '*;q=0']) {
      for (const body of [null, Buffer.alloc(0), payload]) {
        await compare({ accept, method, body, headers: [
          ['Vary', '  X-Test, x-test, , ACCEPT-encoding'], ['Vary', 'Access, X-Test'],
          ['ETag', '"origin"'], ['Content-Length', '1024'], ['Accept-Ranges', 'none'],
          ['Set-Cookie', 'a=1'], ['Set-Cookie', 'b=2']
        ] })
      }
    }
  }
  for (const headers of [
    { Vary: 'Foo, *, Bar', ETag: 'W/"keep"' }, { Vary: 'Origin, origin', ETag: 'w/"lower"' },
    { 'Content-Length': 'bogus', ETag: '' }, { 'Accept-Ranges': 'Bytes' },
    { 'Cache-Control': 'private="token, no-transform", public' },
    { 'Cache-Control': 'private="x\\", no-transform, more", max-age=4' },
    { 'Cache-Control': 'foo="unterminated,no-transform' }
  ]) {
    const result = await compare({ accept: 'gzip', headers })
    assert.equal(new Headers(result.headers).get('Content-Encoding'), 'gzip')
  }
  await compare({ method: 'POST', status: 404, accept: 'br', headers: { 'Content-Length': '0' }, options: { threshold: 0 } })
})

test('codec tuning selects exact wire bytes and validates only the chosen encoder', async () => {
  for (const accept of ['gzip', 'deflate', 'br']) {
    for (const type of ['text/html; charset=utf-8', 'TeXt/Event-Stream ; x=1', 'application/json']) {
      for (const flush of [0, undefined]) {
        await compare({ accept, headers: { 'Content-Type': type }, options: {
          zlib: { flush, chunkSize: 128, level: 2, strategy: Z.Z_FILTERED },
          brotli: { flush, chunkSize: 128, params: { [Z.BROTLI_PARAM_QUALITY]: 2 } }
        } })
      }
    }
  }
  await compare({ accept: 'br', options: { zlib: { level: 77 } } })
  await compare({ accept: 'gzip', options: { brotli: { params: { unknown: true } } } })
  await compare({ accept: 'gzip', method: 'HEAD', options: { zlib: { level: 77 } } })
  async function rejection(api, accept, options) {
    const response = new Response(payload)
    try { await api.compressResponse(response, request(accept), options) }
    catch (error) {
      assert.equal(response.body.locked, false)
      assert.equal(response.bodyUsed, false)
      return { name: error.name, message: error.message, code: error.code }
    }
    assert.fail('Expected an encoder configuration error')
  }
  for (const [accept, options] of [
    ['gzip', { zlib: { level: 77 } }], ['deflate', { zlib: { chunkSize: 1 } }],
    ['br', { brotli: { params: { unknown: true } } }], ['other', { encodings: ['other'] }],
    ['gzip;q=.8, deflate;q=0', { encodings: ['*'] }]
  ]) {
    assert.deepEqual(await rejection(local, accept, options), await rejection(reference, accept, options))
  }
})

test('HTML and event streams flush a decodable first message before the source finishes', { timeout: 10000 }, async () => {
  async function stream(api, type, coding) {
    const bytes = Buffer.from('prefix-data: first\n\n-suffix')
    const first = bytes.subarray(7, bytes.length - 7)
    const second = Buffer.from('data: second\n\n')
    let source
    const response = new Response(new ReadableStream({
      start(controller) { source = controller; controller.enqueue(first) }
    }), { headers: { 'Content-Type': type } })
    const result = await api.compressResponse(response, request(coding))
    const decode = decoder[coding]()
    const wire = [], decoded = []
    const firstMessage = once(decode, 'data')
    const end = once(decode, 'end')
    decode.on('data', value => decoded.push(value))
    const consume = (async () => {
      for await (const value of result.body) {
        assert.equal(value.constructor, Uint8Array)
        wire.push(value)
        decode.write(value)
      }
      decode.end()
    })()
    try {
      const [message] = await firstMessage
      assert.deepEqual(message, first)
      assert.equal(response.body.locked, true)
      source.enqueue(second)
      source.close()
      await Promise.all([consume, end])
      assert.equal(response.body.locked, false)
      assert.deepEqual(Buffer.concat(decoded), Buffer.concat([first, second]))
      return Buffer.concat(wire)
    } finally { decode.destroy() }
  }
  for (const type of ['text/html; charset=UTF-8', 'TEXT/EVENT-STREAM ; charset=utf-8']) {
    for (const coding of ['br', 'gzip', 'deflate']) {
      assert.deepEqual(await stream(local, type, coding), await stream(reference, type, coding))
    }
  }
})

test('an immediate source failure only exposes flushed writes that reached backpressure', { timeout: 10000 }, async () => {
  const direct = api => (req, response, options) => api.compressResponse(response, req, options)
  const middleware = create => (request, response, options) => create(options)({ request }, () => response)
  const paths = [
    [direct(reference), direct(local)],
    [middleware(pinnedMiddleware), middleware(localMiddleware)]
  ]
  for (const coding of ['br', 'gzip', 'deflate']) {
    for (const [type, text] of [['text/event-stream', 'data: first\n\n'], ['text/html', '<p>first</p>']]) {
      const chunk = Buffer.from(text)
      const size = chunk.byteLength
      async function observe(run, count, limit) {
        const reason = new Error('interrupted upstream')
        let pulls = 0
        const input = new ReadableStream({
          pull(source) {
            if (pulls++ < count) source.enqueue(chunk)
            else source.error(reason)
          }
        }, { highWaterMark: 0 })
        const response = new Response(input, { headers: { 'Content-Type': type } })
        const settings = { writableHighWaterMark: limit }
        const result = await run(request(coding), response, limit ? { zlib: settings, brotli: settings } : {})
        assert.equal(result.headers.get('Content-Encoding'), coding)
        const wire = []
        await assert.rejects(async () => {
          for await (const bytes of result.body) wire.push(bytes)
        }, error => error === reason)
        assert.equal(input.locked, false)
        assert.equal(pulls, count + 1)
        return wire
      }
      // Check the byte on either side of the write limit and a second
      // accepted write after a full queue has drained.
      for (const [count, limit, visible] of [[1, undefined, 0], [2, undefined, 0],
        [1, size, 1], [1, size + 1, 0], [3, size * 2, 2]]) {
        for (const [pin, plasma] of paths) {
          const wire = await observe(pin, count, limit)
          assert.deepEqual(await observe(plasma, count, limit), wire, [type, coding, count, limit].join(' '))
          if (!visible) {
            assert.equal(wire.length, 0)
            continue
          }
          const decode = decoder[coding]()
          const decoded = []
          decode.on('data', data => decoded.push(data))
          try {
            await new Promise((resolve, reject) => {
              decode.once('error', reject)
              decode.write(Buffer.concat(wire), resolve)
            })
            assert.equal(Buffer.concat(decoded).toString(), text.repeat(visible))
          } finally { decode.destroy() }
        }
      }
    }
  }
})

test('cancellation reaches a pending source once, preserves the reason and releases even after rejection', { timeout: 10000 }, async () => {
  async function cancel(api, reject) {
    const started = Promise.withResolvers(), entered = Promise.withResolvers(), release = Promise.withResolvers()
    const reason = { why: 'client disconnected' }, failure = new Error('source teardown failed')
    let pulls = 0, stops = 0
    const response = new Response(new ReadableStream({
      pull() { pulls++; started.resolve() },
      async cancel(value) {
        assert.equal(value, reason)
        stops++
        entered.resolve()
        await release.promise
        if (reject) throw failure
      }
    }, { highWaterMark: 0 }))
    const result = await api.compressResponse(response, request('gzip'))
    await started.promise
    const reader = result.body.getReader()
    const pending = reader.read()
    const cancelled = reader.cancel(reason)
    await entered.promise
    assert.equal(response.body.locked, true)
    release.resolve()
    if (reject) await assert.rejects(cancelled, error => error === failure)
    else await cancelled
    assert.equal(response.body.locked, false)
    assert.deepEqual(await pending, { done: true, value: undefined })
    await reader.cancel('again')
    assert.equal(stops, 1)
    return { pulls, stops }
  }
  for (const reject of [false, true]) assert.deepEqual(await cancel(local, reject), await cancel(reference, reject))
})

test('small watermarks support complete reads and cancellation during a backpressured codec write', { timeout: 10000 }, async () => {
  let state = 37
  const binary = Buffer.alloc(32769)
  for (let i = 0; i < binary.length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    binary[i] = state >>> 24
  }
  const settings = { chunkSize: 128, writableHighWaterMark: 1, readableHighWaterMark: 1 }
  const options = { zlib: settings, brotli: { ...settings, params: { [Z.BROTLI_PARAM_QUALITY]: 3 } } }
  async function cancel(api, coding) {
    let pulls = 0, reason
    const input = new ReadableStream({
      pull(controller) { pulls++; controller.enqueue(binary) },
      cancel(value) { reason = value }
    }, { highWaterMark: 0 })
    const response = new Response(input, { headers: { 'Content-Type': 'text/html' } })
    const result = await api.compressResponse(response, request(coding), options)
    const reader = result.body.getReader()
    const first = await reader.read()
    await reader.cancel('stop')
    assert.equal(input.locked, false)
    assert.equal(reason, 'stop')
    assert.equal(pulls, 1)
    return first
  }
  for (const coding of ['br', 'gzip', 'deflate']) {
    await compare({ accept: coding, body: binary, options, headers: { 'Content-Type': 'text/html' } })
    assert.deepEqual(await cancel(local, coding), await cancel(reference, coding))
  }
})

test('input failures, invalid chunks, codec aborts and locked readers propagate without leaking locks', { timeout: 10000 }, async () => {
  async function failure(api, kind) {
    const abort = new AbortController()
    const reason = new Error('upstream unavailable')
    let controller
    const input = new ReadableStream({ start(source) { controller = source } })
    const response = new Response(input)
    if (kind === 'locked') {
      const reader = input.getReader()
      await assert.rejects(api.compressResponse(response, request('gzip')), TypeError)
      assert.equal(input.locked, true)
      reader.releaseLock()
      await input.cancel()
      return
    }
    const result = await api.compressResponse(response, request('gzip'), { zlib: { signal: abort.signal } })
    if (kind === 'source') controller.error(reason)
    else if (kind === 'invalid') controller.enqueue('not a byte buffer')
    else abort.abort(reason)
    let error
    try { await result.arrayBuffer() } catch (caught) { error = caught }
    assert.ok(error)
    assert.equal(input.locked, false)
    if (kind === 'source') assert.equal(error, reason)
    else await input.cancel()
    return [error.name, error.code, error.message, error.cause === reason]
  }
  for (const kind of ['locked', 'source', 'invalid', 'abort']) {
    assert.deepEqual(await failure(local, kind), await failure(reference, kind))
  }
})

test('compression declarations accept native zlib options and reject unsupported codings', () => {
  const options = {
    strict: true, noEmit: true, module: ts.ModuleKind.NodeNext, target: ts.ScriptTarget.ESNext,
    types: ['node'], typeRoots: [join(import.meta.dirname, 'node_modules/@types')]
  }
  const files = new Map()
  for (const [name, specifier] of [['reference', 'remix/response/compress'], ['local', '../src/response-compress.js']]) {
    files.set(join(import.meta.dirname, name + '-compress.mts'), [
      "import {compressResponse, type Encoding, type CompressResponseOptions} from '" + specifier + "'",
      "import {constants, type BrotliOptions, type ZlibOptions} from 'node:zlib'",
      "const encodings: Encoding[] = ['gzip','deflate','br']",
      'const zlib: ZlibOptions = {level: 1, dictionary: Buffer.alloc(16), flush: constants.Z_SYNC_FLUSH}',
      'const brotli: BrotliOptions = {params: {[constants.BROTLI_PARAM_QUALITY]: 5}}',
      'const options: CompressResponseOptions = {encodings, zlib, brotli, threshold: 256}',
      'declare const res: Response, req: Request',
      'const result: Promise<Response> = compressResponse(res, req, options)',
      'compressResponse(res, req)',
      '// @ts-expect-error identity is negotiated implicitly',
      'compressResponse(res, req, {encodings:["identity"]})',
      '// @ts-expect-error options take a numeric threshold',
      'compressResponse(res, req, {threshold:"1"})',
      '// @ts-expect-error the server does not offer zstd',
      'const invalid:Encoding = "zstd"',
      '// @ts-expect-error node:zlib options are checked',
      'compressResponse(res, req, {zlib:{level:"fast"}})',
      '// @ts-expect-error a request is required',
      'compressResponse(res)'
    ].join('\n'))
  }
  const host = ts.createCompilerHost(options)
  const { readFile, fileExists } = host
  host.readFile = file => files.get(file) ?? readFile(file)
  host.fileExists = file => files.has(file) || fileExists(file)
  const program = ts.createProgram([...files.keys()], options, host)
  assert.deepEqual(ts.getPreEmitDiagnostics(program).map(d => ts.formatDiagnostic(d, host)), [])
})
