import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import ts from 'typescript'
import * as buffered from '../src/form-data-parser.js'
import * as streaming from '../src/form-data-future.js'
import * as middleware from '../src/form-data-middleware.js'
import * as futureMiddleware from '../src/form-data-future-middleware.js'
import * as multipart from '../src/multipart-parser.js'
import * as futureMultipart from '../src/multipart-future.js'
import { RequestContext, createRouter } from '../src/package-router.js'
import { methodOverride } from '../src/method-override-middleware.js'
import * as pinnedBuffered from 'remix/form-data-parser'
import * as pinnedStreaming from 'remix/form-data-parser/future'
import * as pinnedMiddleware from 'remix/middleware/form-data'
import * as pinnedFutureMiddleware from 'remix/middleware/form-data/future'
import * as pinnedMultipart from 'remix/multipart-parser'
import { createRouter as pinnedRouter } from 'remix/router'
import { methodOverride as pinnedOverride } from 'remix/middleware/method-override'
import fixtures from './uploads.json' with { type: 'json' }

const origin = 'https://forms.test/'
const encoded = 'Application/X-WWW-Form-Urlencoded; charset=utf-8'
const mime = 'multipart/form-data; boundary=x'
const header = '--x\r\nContent-Disposition: form-data; name="asset"; filename="local.txt"\r\n'
const end = '\r\n--x--\r\n'
const post = (body, type = mime, method = 'POST') => new Request(origin, {
  method, body, headers: { 'Content-Type': type }, duplex: 'half'
})
const fileRequest = (content = 'ABCDEFG', type = 'TEXT/PLAIN') =>
  post(header + 'Content-Type: ' + type + '\r\n\r\n' + content + end)
const variants = [[buffered, pinnedBuffered, middleware, pinnedMiddleware],
  [streaming, pinnedStreaming, futureMiddleware, pinnedFutureMiddleware]]
const failure = error => [error.name, error.message, error.cause?.name ?? null]

function frames(bytes, width) {
  let at = 0
  return new ReadableStream({
    pull(controller) {
      if (at >= bytes.length) controller.close()
      else {
        controller.enqueue(bytes.subarray(at, at + width))
        at += width
      }
    }
  }, { highWaterMark: 0 })
}

async function entries(data) {
  const fields = []
  for (const [key, value] of data) {
    fields.push([key, typeof value === 'string' ? value : [value.name, value.type, [...await value.bytes()]]])
  }
  return fields
}

test('public overload arities and shared error identities match the buffered and streaming paths', () => {
  for (const [api, pin, layer, pinnedLayer] of variants) {
    for (const [actual, expected] of [[api, pin], [layer, pinnedLayer]]) {
      assert.deepEqual(Object.keys(actual), Object.keys(expected))
      for (const key of Object.keys(actual)) assert.equal(actual[key].length, expected[key].length)
    }
    for (const name of Object.keys(api).filter(key => key.endsWith('Error'))) {
      assert.equal(api[name], buffered[name])
      if (name in multipart) {
        assert.equal(api[name], multipart[name])
        assert.equal(api[name], futureMultipart[name])
      }
    }
    assert.equal(api.FormDataParseError, layer.FormDataParseError)
    const cause = new Error('source')
    assert.equal(new api.FormDataParseError('failed', { cause }).cause, cause)
    assert.ok(new api.MaxFilesExceededError(1) instanceof api.FormDataParseError)
    assert.deepEqual(failure(new api.MaxFilesExceededError(1)), failure(new pin.MaxFilesExceededError(1)))
  }
})

async function fixture({ i, streaming: live, action, middleware: mode }) {
  const row = fixtures.cases[i]
  const body = row.raw === null ? null : frames(Buffer.from(row.raw, 'base64'), 3)
  const request = post(body, row.type, row.method)
  const [api, , layer] = variants[Number(live)]
  const trace = []
  async function handler(file) {
    trace.push([file.fieldName, file.name, file.type, live ? null : file.size])
    if (live) assert.throws(() => file.size, /not known/)
    if (action === 'keep') return file
    if (action === 'skip') return null
    if (action === 'reject') throw new Error('storage failed')
    const bytes = new Uint8Array(await new Response(file.stream()).arrayBuffer())
    assert.equal(file.size, bytes.length)
    if (live) await assert.rejects(file.bytes(), /only be read once/)
    else assert.deepEqual(await file.bytes(), bytes)
    if (action === 'readKeep') return file
    if (action === 'replace') return new File([bytes], 'saved', { type: 'image/png' })
    return 'stored-' + bytes.length
  }
  try {
    let data
    if (!mode) data = await api.parseFormData(request, row.options, handler)
    else {
      const ctx = new RequestContext(request)
      if (mode === 'seed') {
        const seed = new FormData()
        seed.append('existing', 'yes')
        ctx.set(FormData, seed)
      }
      const parse = layer.formData({ ...row.options, uploadHandler: handler, suppressErrors: mode === 'quiet' })
      let calls = 0
      await parse(ctx, () => {
        calls++
        assert.equal(ctx.get(FormData), ctx.formData)
        return new Response()
      })
      assert.equal(calls, 1)
      data = ctx.formData
    }
    return { trace, result: await entries(data) }
  } catch (error) {
    if (error.name === 'AssertionError') throw error
    return { trace, error: failure(error) }
  } finally {
    if (request.body) assert.equal(request.body.locked, false)
  }
}

for (const live of [false, true]) {
  test((live ? 'streaming' : 'buffered') + ' forms match shared native fixtures for parsing, storage and middleware', async () => {
    for (const row of fixtures.forms) {
      if (row.streaming !== live) continue
      assert.deepEqual(await fixture(row), row.expected, [row.i, row.action, row.middleware].join(' '))
    }
  })
}

test('URL-encoded bodies count raw bytes and non-empty pairs across UTF-8, BOM, percent and separator splits', async () => {
  const bytes = Buffer.from('\ufeff?a=🦋+space&a=%2B&&%C0=x&=&&')
  for (const [api, pin] of variants) {
    for (const width of [1, 2, 5, bytes.length]) {
      const request = () => post(frames(bytes, width), encoded)
      const options = { maxParts: 4, maxTotalSize: bytes.length }
      const expected = await pin.parseFormData(request(), options)
      assert.deepEqual([...(await api.parseFormData(request(), options))], [...expected])
      for (const limits of [{ maxParts: 3 }, { maxTotalSize: bytes.length - 1 }]) {
        const input = request()
        const error = await pin.parseFormData(request(), limits).catch(failure)
        await assert.rejects(api.parseFormData(input, limits), cause => {
          assert.deepEqual(failure(cause), error)
          return cause instanceof api[error[0]]
        })
        assert.equal(input.body.locked, false)
      }
    }
    for (const parser of [api, pin]) {
      const input = post('name=first', encoded)
      const owner = input.body.getReader()
      await assert.rejects(parser.parseFormData(input), error =>
        error instanceof parser.FormDataParseError && error.cause instanceof TypeError)
      owner.releaseLock()
      const reason = new Error('connection closed')
      const broken = post(new ReadableStream({ start(controller) { controller.error(reason) } }), encoded)
      await assert.rejects(parser.parseFormData(broken), error =>
        error instanceof parser.FormDataParseError && error.cause === reason)
      assert.equal(broken.body.locked, false)
    }
  }
})

test('buffered uploads can be sliced, read repeatedly and consumed by BYOB readers with 64 KiB chunks', async () => {
  const bytes = Buffer.alloc(65539, 97)
  async function read(api, parts) {
    const raw = new parts.MultipartPart(Buffer.from('X-Ignore: yes'), [bytes])
    const upload = new api.FileUpload(raw, 'input')
    assert.ok(upload instanceof File)
    assert.equal(await upload.slice(-3).text(), 'aaa')
    assert.deepEqual(Buffer.from(await upload.bytes()), bytes)
    const reader = upload.stream().getReader({ mode: 'byob' })
    const lengths = []
    for (;;) {
      const { done, value } = await reader.read(new Uint8Array(100000))
      lengths.push(value.byteLength)
      if (done) break
      assert.ok(value.every(byte => byte === 97))
    }
    return [upload.fieldName, upload.name, upload.type, upload.size, lengths]
  }
  const result = await read(buffered, multipart)
  assert.deepEqual(result, await read(pinnedBuffered, pinnedMultipart))
  assert.deepEqual(result.at(-1), [65536, 3, 0])
})

test('streaming upload conversions read once, preserve metadata and close unused handles on return', async () => {
  async function read(api, method, text, type) {
    const trace = []
    let retained
    const result = await api.parseFormData(fileRequest(text, type), async file => {
      retained = file
      trace.push([file instanceof File, Object.prototype.toString.call(file), file.name, file.fieldName,
        file.type, file.webkitRelativePath, Number.isInteger(file.lastModified)])
      for (const inspect of [() => file.size, () => file.slice(), () => String(file)]) {
        assert.throws(inspect, error => { trace.push(failure(error)); return error instanceof TypeError })
      }
      if (method === 'skip') return
      if (method === 'cancel') {
        await file.stream().cancel()
        assert.throws(() => file.size, /not known/)
        return file
      }
      const value = await file[method]()
      trace.push(value instanceof FormData ? [...value] : value instanceof ArrayBuffer ? [...new Uint8Array(value)] : value)
      trace.push(file.size)
      assert.throws(() => file.stream(), /only be read once/)
      return 'saved'
    })
    await assert.rejects(retained.bytes(), error => { trace.push(failure(error)); return error instanceof TypeError })
    return [trace, await entries(result)]
  }
  for (const args of [
    ['json', '{"key":42}', 'application/json'], ['formData', 'k=a+b&k=2', encoded],
    ['bytes', ''], ['arrayBuffer', 'snow ☃'], ['text', '\ufefftext'], ['cancel', 'keep'], ['skip', 'discard']
  ]) assert.deepEqual(await read(streaming, ...args), await read(pinnedStreaming, ...args))
  for (const api of [streaming, pinnedStreaming]) {
    await assert.rejects(api.parseFormData(fileRequest('{'), file => file.json()), SyntaxError)
    await assert.rejects(api.parseFormData(fileRequest(), async file => {
      await file.text()
      return file
    }), /cannot return a file upload after reading/)
  }
})

test('the future handler runs on headers and can cancel mid-file without consuming the next field', { timeout: 3000 }, async () => {
  async function read(api) {
    const next = Promise.withResolvers()
    let pulls = 0
    const body = new ReadableStream({
      async pull(controller) {
        if (++pulls === 1) controller.enqueue(Buffer.from(header + '\r\nfirst chunk'))
        else {
          await next.promise
          controller.enqueue(Buffer.from('remaining\r\n--x\r\nContent-Disposition: form-data; name="after"\r\n\r\nsecond' + end))
          controller.close()
        }
      }
    }, { highWaterMark: 0 })
    const seen = []
    const form = await api.parseFormData(post(body), async file => {
      assert.equal(pulls, 1)
      const reader = file.stream().getReader()
      const chunk = await reader.read()
      seen.push(Buffer.from(chunk.value).toString())
      await reader.cancel()
      assert.throws(() => file.size, /not known/)
      next.resolve()
    })
    return [seen, [...form], pulls]
  }
  const result = await read(streaming)
  assert.deepEqual(result, await read(pinnedStreaming))
  assert.deepEqual(result, [['first chunk'], [['after', 'second']], 2])
})

test('default part, file and derived byte limits propagate with the original class and cause', async () => {
  const many = (header + '\r\nfile\r\n').repeat(21) + '--x--\r\n'
  for (const [api, pin] of variants) {
    for (const [request, options, name] of [
      [() => post(many), {}, 'MaxFilesExceededError'],
      [() => post('a=1&'.repeat(1001), encoded), {}, 'MaxPartsExceededError'],
      [() => post('x'.repeat(1048577), encoded), { maxFiles: 0 }, 'MaxTotalSizeExceededError'],
      [() => fileRequest(), { maxHeaderSize: 1 }, 'MaxHeaderSizeExceededError'],
      [() => fileRequest(), { maxFileSize: 1 }, 'MaxFileSizeExceededError'],
      [() => post('abc', 'multipart/form-data'), {}, 'FormDataParseError'],
      [() => post('abc', 'text/plain'), {}, 'FormDataParseError']
    ]) {
      const expected = await pin.parseFormData(request(), options).catch(failure)
      assert.equal(expected[0], name)
      await assert.rejects(api.parseFormData(request(), options), error => {
        assert.deepEqual(failure(error), expected)
        return error instanceof api[name]
      })
    }
  }
})

test('both Fetch middleware variants share the parsed form and let method override select the handler', async () => {
  async function run(layer, router, override) {
    const app = router({ middleware: [layer.formData(), override(), layer.formData()] })
    app.patch('/edit/:id', ctx => {
      assert.equal(ctx.formData, ctx.get(FormData))
      return Response.json([ctx.params.id, ctx.request.method, ctx.method, [...ctx.formData]])
    })
    const result = await app.fetch(origin + 'edit/7', {
      method: 'POST', body: new URLSearchParams('_method=patch&tag=a&tag=b')
    })
    assert.equal(result.status, 200)
    return result.json()
  }
  for (const [, , layer, pinned] of variants) {
    const result = await run(layer, createRouter, methodOverride)
    assert.deepEqual(result, await run(pinned, pinnedRouter, pinnedOverride))
    assert.deepEqual(result, ['7', 'POST', 'PATCH', [['_method', 'patch'], ['tag', 'a'], ['tag', 'b']]])
  }
})

test('invalid configuration cannot disable a bound or be suppressed as a malformed request', async () => {
  for (const [api, pin, layer] of variants) {
    assert.deepEqual([...await pin.parseFormData(post('a=b', encoded), { maxParts: NaN })], [['a', 'b']])
    for (const [key, value] of [
      ['maxParts', NaN], ['maxTotalSize', Infinity], ['maxFiles', -1],
      ['maxFileSize', 1.5], ['maxHeaderSize', Number.MAX_SAFE_INTEGER + 1]
    ]) {
      const options = { [key]: value, suppressErrors: true }
      const request = fileRequest()
      await assert.rejects(api.parseFormData(request, options), RangeError)
      await assert.rejects(layer.formData(options)(new RequestContext(request), () => assert.fail()), RangeError)
      assert.equal(request.bodyUsed, false)
    }
  }
})

test('an observed streaming size violation survives storage cleanup and suppressErrors', async () => {
  async function run(layer, keep) {
    const request = fileRequest()
    const ctx = new RequestContext(request)
    let violation
    const parse = layer.formData({
      maxFileSize: 4, suppressErrors: true,
      async uploadHandler(file) {
        try { await file.bytes() }
        catch (error) { violation = error }
        if (keep) return file
        throw new Error('storage failed')
      }
    })
    const result = await parse(ctx, () => 'continued').catch(error => error)
    assert.equal(violation?.name, 'MaxFileSizeExceededError')
    if (layer === pinnedFutureMiddleware) assert.equal(result, 'continued')
    else {
      assert.equal(result, violation)
      assert.equal(ctx.has(FormData), false)
      assert.equal(request.body.locked, false)
    }
  }
  for (const keep of [false, true]) {
    await run(pinnedFutureMiddleware, keep)
    await run(futureMiddleware, keep)
  }
})

test('form-data declarations support both handler overloads, typed context properties and failure classes', () => {
  const files = new Map()
  for (const [name, modules] of [
    ['local', ['form-data-parser', 'form-data-future', 'form-data-middleware', 'form-data-future-middleware',
      'multipart-parser', 'multipart-future', 'package-router'].map(name => '../src/' + name + '.js')],
    ['reference', ['form-data-parser', 'form-data-parser/future', 'middleware/form-data', 'middleware/form-data/future',
      'multipart-parser', 'multipart-parser/future', 'router'].map(name => 'remix/' + name)]
  ]) {
    const names = ['stable', 'future', 'layer', 'stream', 'parts', 'live', 'router']
    files.set(join(import.meta.dirname, name + '-form-data.mts'), [
      ...modules.map((path, i) => 'import * as ' + names[i] + " from '" + path + "'"),
      'declare const req: Request, part: parts.MultipartPart, upload: live.MultipartPart',
      'const buffered: layer.FileUpload = new stable.FileUpload(part, "input")',
      'const streaming: stream.FileUpload = new future.FileUpload(upload, "name")',
      'const file: File = buffered',
      'const body: ReadableStream<Uint8Array<ArrayBuffer>> = streaming.stream()',
      'const nested: Promise<FormData> = streaming.formData()',
      'const reader: future.FileUploadHandler = async f => (await f.json()).path as string',
      'const save: stable.FileUploadHandler = f => f.slice(1,2)',
      'const options: stable.ParseFormDataOptions = {maxFiles: 3, maxFileSize: 512, maxParts:10}',
      'const limits: future.ParseFormDataOptions = {...options, maxHeaderSize: 2048, maxTotalSize: 8192}',
      'const handlers: layer.FormDataOptions = {...options, uploadHandler: save}',
      'const liveHandlers: stream.FormDataOptions = {...limits, uploadHandler: reader, suppressErrors: true}',
      'const calls: Promise<FormData>[] = [stable.parseFormData(req), stable.parseFormData(req, save),',
      '  stable.parseFormData(req, options, file => file), future.parseFormData(req, reader),',
      '  future.parseFormData(req, limits, async file => file), future.parseFormData(req, () => null)]',
      'const stack = router.createMiddleware(layer.formData(handlers), stream.formData(liveHandlers))',
      'declare const ctx: router.MiddlewareContext<typeof stack>',
      'const alias: FormData = ctx.formData, stored: FormData = ctx.get(FormData)',
      'const error: layer.FormDataParseError = new future.MaxFilesExceededError(1)',
      'const limit: stable.MultipartParseError = new future.MaxFileSizeExceededError(1024)',
      'new stream.FormDataParseError("failed", {cause: limit})',
      '// @ts-expect-error a buffered upload is a File without a JSON conversion method',
      'buffered.json()',
      '// @ts-expect-error streaming uploads cannot take slice offsets',
      'streaming.slice(1)',
      '// @ts-expect-error filenames are read only',
      'streaming.name = "changed"',
      '// @ts-expect-error upload handlers cannot return numbers',
      'stable.parseFormData(req, () => 3)',
      '// @ts-expect-error limits require numbers',
      'future.parseFormData(req, {maxFiles:"2"})',
      '// @ts-expect-error property aliases are read only',
      'ctx.formData = new FormData()',
      '// @ts-expect-error the middleware exports the upload type only',
      'const wrong = layer.FileUpload',
      '// @ts-expect-error suppressErrors belongs to the middleware',
      'stable.parseFormData(req, {suppressErrors:true})',
      '// @ts-expect-error streamed and buffered multipart parts are distinct',
      'new future.FileUpload(part,"name")'
    ].join('\n'))
  }
  const options = { strict: true, noEmit: true, types: [], module: ts.ModuleKind.NodeNext, target: ts.ScriptTarget.ESNext }
  const host = ts.createCompilerHost(options)
  const { readFile, fileExists } = host
  host.readFile = file => files.get(file) ?? readFile(file)
  host.fileExists = file => files.has(file) || fileExists(file)
  const program = ts.createProgram([...files.keys()], options, host)
  assert.deepEqual(ts.getPreEmitDiagnostics(program).map(d => ts.formatDiagnostic(d, host)), [])
})
