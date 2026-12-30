import assert from 'node:assert/strict'
import {join} from 'node:path'
import {Readable} from 'node:stream'
import {test} from 'node:test'
import ts from 'typescript'
import * as buffered from '../src/multipart-parser.js'
import * as node from '../src/multipart-node.js'
import * as future from '../src/multipart-future.js'
import * as reference from 'remix/multipart-parser'
import * as referenceNode from 'remix/multipart-parser/node'
import * as referenceFuture from 'remix/multipart-parser/future'
import inputs from './uploads.json' with {type:'json'}

const pairs = [[buffered, reference], [node, referenceNode], [future, referenceFuture]]
const failure = e => [e.name, e.message, e.cause?.name]
const options = {boundary:'k'}
const header = 'Content-Disposition: form-data; name="x"; filename="folder/../file"'
const start = '--k\r\n' + header + '\r\n\r\n'
const middle = '\r\n--k\r\nX-Second: yes\r\n\r\n'
const end = '\r\n--k--'
const message = start + 'abc' + middle + 'second' + end

function chunks(bytes, width) {
  const parts = []
  for (let i = 0; i < bytes.length; i += width) parts.push(bytes.subarray(i, i + width))
  return parts
}

function stream(frames, events = []) {
  let index = 0
  return new ReadableStream({
    pull(c) {
      events.push('pull')
      if (index === frames.length) return c.close()
      const value = frames[index++]
      if (value instanceof Error) c.error(value)
      else c.enqueue(typeof value === 'string' ? Buffer.from(value) : value)
    },
    cancel(reason) { events.push(['cancel', ...failure(reason)]) }
  }, {highWaterMark:0})
}

test('public functions, shared errors, configured limits and boundary extraction match the pin', () => {
  for (const [actual, expected] of pairs) {
    assert.deepEqual(Object.keys(actual), Object.keys(expected))
    for (const name of Object.keys(expected)) {
      assert.equal(actual[name].name, expected[name].name)
      assert.equal(actual[name].length, expected[name].length)
      if (!name.endsWith('Error')) continue
      assert.equal(actual[name], buffered[name])
      const issue = new actual[name](123)
      assert.ok(issue instanceof buffered.MultipartParseError)
      assert.deepEqual(failure(issue), failure(new expected[name](123)))
    }
  }
  assert.equal(node.MultipartParser, buffered.MultipartParser)
  assert.equal(node.MultipartPart, buffered.MultipartPart)
  for (const bounds of [undefined, {maxFileSize:2}, {maxFileSize:0, maxParts:3, maxTotalSize:2, maxHeaderSize:0}]) {
    assert.deepEqual({...new buffered.MultipartParser('x', bounds)}, {...new reference.MultipartParser('x', bounds)})
  }
  for (const value of ['multipart/mixed; boundary="a; b"', 'text/plain; boundary=x', 'multipart/',
    'multipart/form-data; boundary=first; boundary=last', '', ' MULTIPART/Related; BOUNDARY="π"']) {
    for (const [actual, expected] of pairs) {
      assert.equal(actual.getMultipartBoundary(value), expected.getMultipartBoundary(value))
      const request = {headers:actual === node ? {'content-type':value} : new Headers({'content-type':value.replace('π','p')})}
      assert.equal(actual.isMultipartRequest(request), expected.isMultipartRequest(request))
    }
  }
})

function metadata(part) {
  return [part.headers, part.name, part.filename, part.mediaType, part.isFile, part.isText]
}

async function parse(api, row, frames, sync = false) {
  const rows = []
  try {
    let iterator
    if (sync) {
      iterator = api.parseMultipart(frames, {...row.options, boundary:row.boundary})
    } else if (api === node || api === referenceNode) {
      const request = Readable.from(frames)
      request.headers = {'content-type':row.type}
      iterator = api.parseMultipartRequest(request, row.options)
    } else {
      const request = new Request('https://example.invalid/', {method:row.method, headers:{'Content-Type':row.type},
        body:row.raw === null ? null : stream(frames), duplex:'half'})
      iterator = api.parseMultipartRequest(request, row.options)
    }
    for await (const part of iterator) {
      const info = metadata(part)
      if (typeof part.bytes === 'function') {
        rows.push([info, await part.bytes(), part.bodyUsed])
      } else {
        rows.push([info, part.bytes, part.size, part.content.map(chunk => chunk.length)])
      }
    }
    return {rows}
  } catch (error) { return {rows, error:failure(error)} }
}

test('236 fragmented source cases compare web, Node, future and synchronous parser results live', async () => {
  assert.equal(inputs.multipart.length, 236)
  for (const {i, width} of inputs.multipart) {
    const row = inputs.cases[i]
    const frames = chunks(Buffer.from(row.raw ?? '', 'base64'), width)
    for (const [actual, expected] of pairs) {
      const name = actual === buffered ? 'buffered' : actual === node ? 'node' : 'future'
      assert.deepEqual(await parse(actual, row, frames), await parse(expected, row, frames), [name,i,width].join('/'))
      if (row.boundary && actual !== future) {
        assert.deepEqual(await parse(actual, row, frames, true), await parse(expected, row, frames, true),
          ['sync',name,i,width].join('/'))
      }
    }
  }
})

function inspect(api, input, bounds) {
  const parser = new api.MultipartParser('k', bounds)
  const events = []
  try {
    for (const [i, frame] of input.entries()) {
      for (const part of parser.write(frame)) events.push([i, metadata(part), part.content.map(chunk => [...chunk])])
    }
    parser.finish()
    parser.finish()
    events.push('finished')
    Array.from(parser.write(new Uint8Array()))
  } catch (error) { events.push(failure(error)) }
  return events
}

test('each possible split preserves events before errors, partial separators and closing validation', () => {
  const empty = [Buffer.from(start + 'ab'), Buffer.alloc(0)]
  assert.deepEqual(inspect(buffered, empty, {maxFileSize:1}), inspect(reference, empty, {maxFileSize:1}))
  for (const raw of [message, message + '\r', message + '!', message + ' \t\r\nepilogue',
    'preamble' + middle + 'aa\r\n-\r\n--l\r\r\n' + end, start + 'xx\r\n--k!x']) {
    const bytes = Buffer.from(raw)
    for (let split = 0; split <= bytes.length; split++) {
      const frames = [bytes.subarray(0, split), bytes.subarray(split)]
      const bounds = {maxHeaderSize:header.length, maxTotalSize:12}
      assert.deepEqual(inspect(buffered, frames, bounds), inspect(reference, frames, bounds), raw + ' at ' + split)
    }
  }
  for (const api of [buffered, reference, node, referenceNode]) {
    assert.deepEqual(Array.from(api.parseMultipart(Buffer.alloc(0), options)), [])
    assert.throws(() => Array.from(api.parseMultipart([], options)), api.MultipartParseError)
    const parts = Array.from(api.parseMultipart(Buffer.from(message), options))
    assert.deepEqual(parts.map(p => p.text), ['abc', 'second'])
  }
})

test('Node readable adapters preserve chunk types and stop consuming on exit without closing the request', async () => {
  for (const api of [referenceNode, node]) {
    const source = new Readable({read() {}})
    source.push(Buffer.from(start + '1234567'))
    source.push(Buffer.from('abcdefg'))
    source.push(Buffer.from(middle + 'second' + end))
    source.push(null)
    const parser = api.parseMultipartStream(source, options)
    const part = (await parser.next()).value
    assert.equal(part.content[0].constructor, Uint8Array)
    assert.deepEqual(part.content.map(c => c.length), [7, 7])
    assert.equal(part.text, '1234567abcdefg')
    assert.equal((await parser.next()).value.text, 'second')
    assert.equal((await parser.next()).done, true)
    const error = Error('reader stopped')
    const broken = new Readable({read() {this.destroy(error)}})
    await assert.rejects(api.parseMultipartStream(broken, options).next(), reason => reason === error)
  }
  for (const action of ['return','limit','config']) {
    let pulls = 0
    const source = new Readable({read() {
      if (pulls++ === 0) this.push(Buffer.from(message))
    }})
    try {
      const maxParts = action === 'config' ? NaN : action === 'limit' ? 0 : 2
      const parser = node.parseMultipartStream(source, {...options, maxParts})
      if (action === 'return') {
        assert.equal((await parser.next()).value.text, 'abc')
        await parser.return()
      } else {
        await assert.rejects(parser.next(), action === 'config' ? RangeError : node.MaxPartsExceededError)
      }
      if (action === 'config') assert.equal(pulls, 0)
      assert.equal(source.destroyed, false)
      assert.notEqual(source.readableFlowing, true)
      assert.deepEqual(source.eventNames(), [])
    } finally { source.destroy() }
  }
})

test('cancelling a pending part permits immediate cancellation of a stalled outer upload', {timeout:3000}, async () => {
  const waiting = Promise.withResolvers()
  let cancelled, opened = false
  const source = new ReadableStream({
    pull(c) {
      if (!opened) { opened = true; c.enqueue(Buffer.from(start)); return }
      waiting.resolve()
      return new Promise(() => {})
    },
    cancel(reason) { cancelled = reason }
  }, {highWaterMark:0})
  const iterator = future.parseMultipartStream(source, options)
  const reader = (await iterator.next()).value.body.getReader()
  const pending = reader.read()
  await waiting.promise
  await reader.cancel()
  await iterator.return()
  assert.equal((await pending).done, true)
  assert.ok(cancelled instanceof future.MultipartParseError)
  assert.equal(source.locked, false)
})

test('buffered parts have immutable null-prototype headers, strict UTF-8 and independent byte copies', () => {
  for (const api of [buffered, reference]) {
    const raw = Buffer.from(header + "\r\n__proto__: ok\r\nX: 1\r\nx: 2\r\nconstructor: value")
    const parts = [Buffer.from('ab'), Buffer.from('c')]
    const part = new api.MultipartPart(raw, parts)
    assert.equal(part.content, parts)
    assert.equal(part.filename, 'folder/../file')
    assert.ok(Object.isFrozen(part.headers))
    assert.equal(Object.getPrototypeOf(part.headers), null)
    assert.equal(part.headers.__proto__, 'ok')
    assert.equal(part.headers.x, '1, 2')
    assert.equal(part.headers.constructor, 'value')
    part.bytes.fill(9)
    assert.deepEqual(new Uint8Array(part.arrayBuffer), Uint8Array.of(97, 98, 99))
    assert.equal(part.text, 'abc')
    const bad = new api.MultipartPart(Uint8Array.of(255), [Uint8Array.of(128)])
    assert.throws(() => bad.headers, TypeError)
    assert.throws(() => bad.text, TypeError)
  }
})

async function lifecycle(api, action) {
  const trace = []
  const source = stream([start, 'abcdef', 'ghi', middle, 'second', end], trace)
  const parser = api.parseMultipartStream(source, options)
  const {value:part} = await parser.next()
  trace.push([part.name, part.filename, part.bodyUsed])
  assert.equal(trace[0], 'pull')
  assert.equal(trace.length, 2)
  if (action === 'read') {
    const reading = part.text()
    trace.push(part.bodyUsed)
    const advancing = parser.next()
    trace.push(await reading, await (await advancing).value.text())
  } else {
    if (action === 'cancel') {
      const body = part.body
      assert.equal(part.body, body)
      trace.push(part.bodyUsed)
      await body.cancel()
    } else if (action === 'partial' || action === 'iterate') {
      for await (const value of part) {
        trace.push(['chunk', ...value])
        if (action === 'partial') break
      }
    } else if (action === 'body') {
      trace.push(await new Response(part.body).text())
    }
    trace.push(await (await parser.next()).value.text())
  }
  trace.push(part.bodyUsed)
  try { await part.bytes() } catch (error) { trace.push(failure(error)) }
  trace.push((await parser.next()).done, source.locked)
  return trace
}

test('streaming headers arrive before content and advancing waits for started reads or drains unused bodies', {timeout:5000}, async () => {
  for (const action of ['read','cancel','partial','iterate','body','skip']) {
    assert.deepEqual(await lifecycle(future, action), await lifecycle(referenceFuture, action), action)
  }
})

test('streaming limits remain sticky after skipping, interrupting or observing a failed part', async () => {
  for (const api of [future, referenceFuture]) {
    for (const action of ['skip','interrupt','observe']) {
      const events = []
      const source = stream([start, 'abcdef', 'extra content', end], events)
      const parser = api.parseMultipartStream(source, {...options, maxFileSize:6})
      const {value:part} = await parser.next()
      let seen
      if (action === 'interrupt') {
        const reader = part.body.getReader()
        assert.equal((await reader.read()).value.length, 6)
        await reader.cancel()
      } else if (action === 'observe') {
        await assert.rejects(part.bytes(), error => {
          seen = error
          return error instanceof api.MaxFileSizeExceededError
        })
      }
      await assert.rejects(parser.next(), error => error instanceof api.MaxFileSizeExceededError && (!seen || error === seen))
      assert.equal(events.at(-1)[0], 'cancel')
      if (api === future) assert.equal(source.locked, false)
    }
  }
})

test('early exits, pending reads and transport errors release local locks and retain the failure reason', {timeout:5000}, async () => {
  for (const api of [buffered, reference]) {
    const trace = []
    const source = stream([message, '\r\n'], trace)
    const parts = api.parseMultipartStream(source, options)
    assert.equal((await parts.next()).value.text, 'abc')
    await parts.return()
    assert.equal(source.locked, false)
    assert.deepEqual(trace, ['pull'])
    const tail = source.getReader()
    assert.deepEqual(await tail.read(), {value:Buffer.from('\r\n'), done:false})
    assert.equal((await tail.read()).done, true)
    tail.releaseLock()
  }
  for (const api of [future, referenceFuture]) {
    let cancelled
    const waiting = Promise.withResolvers()
    let header = true
    const source = new ReadableStream({
      pull(c) {
        if (header) { header = false; c.enqueue(Buffer.from(start)) }
        else { waiting.resolve(); return new Promise(() => {}) }
      },
      cancel(reason) { cancelled = reason }
    }, {highWaterMark:0})
    const parts = api.parseMultipartStream(source, options)
    const first = (await parts.next()).value
    const read = first.bytes()
    await waiting.promise
    await parts.return()
    assert.ok(cancelled instanceof api.MultipartParseError)
    assert.equal(cancelled.message, 'Multipart parsing was stopped before the end of the stream')
    await assert.rejects(read, {name:'MultipartParseError', message:'Multipart stream not finished'})
    if (api === future) assert.equal(source.locked, false)
    const error = Error('disconnected')
    const parser = api.parseMultipartStream(stream([start, error]), options)
    await assert.rejects((await parser.next()).value.text(), reason => reason === error)
    await assert.rejects(parser.next(), reason => reason === error)
  }
})

test('invalid Plasma limits fail before locking the stream or consuming bytes', async () => {
  for (const field of ['maxParts','maxFileSize','maxHeaderSize','maxTotalSize']) {
    for (const value of [NaN, Infinity, -1, 1.5, 2 ** 53]) {
      const bounds = {...options, [field]:value}
      const failure = {name:'RangeError', message:field + ' must be a non-negative safe integer'}
      assert.throws(() => new buffered.MultipartParser('k', bounds), failure)
      for (const api of [future, buffered]) {
        const trace = []
        const source = stream([message], trace)
        await assert.rejects(api.parseMultipartStream(source, bounds).next(), failure)
        assert.equal(source.locked, false)
        assert.deepEqual(trace, [])
      }
    }
  }
})

test('strict consumers distinguish Node buffers, Web bytes and one-use streaming parts', () => {
  const files = new Map()
  for (const [name, main, native, live] of [
    ['pin','remix/multipart-parser','remix/multipart-parser/node','remix/multipart-parser/future'],
    ['local','../src/multipart-parser.js','../src/multipart-node.js','../src/multipart-future.js']
  ]) {
    const text = [
      "import * as web from '" + main + "'",
      "import * as node from '" + native + "'",
      "import * as live from '" + live + "'",
      "import type {IncomingMessage} from 'node:http'",
      'declare const req: Request, incoming: IncomingMessage',
      'const config: web.ParseMultipartOptions = {boundary:"x", maxParts:3, maxFileSize:24, maxHeaderSize:10, maxTotalSize:40}',
      'const limits: live.MultipartParserOptions = config',
      'const native: node.ParseMultipartOptions = config',
      'const parser = new node.MultipartParser("x", limits)',
      'const stream: Generator<web.MultipartPart,void,unknown> = parser.write(new Uint8Array())',
      'const parsed: AsyncGenerator<node.MultipartPart,void,unknown> = node.parseMultipartRequest(incoming, native)',
      'node.parseMultipart(Buffer.alloc(1), config)',
      'node.parseMultipartStream(incoming, config)',
      'web.parseMultipart([new Uint8Array()], config)',
      'const part = new web.MultipartPart(new Uint8Array(), [])',
      'const fields: node.MultipartHeaders = part.headers',
      'const value: string | undefined = fields["content-type"]',
      'const buffer: ArrayBuffer = part.arrayBuffer',
      'const err: node.MultipartParseError = new live.MaxFileSizeExceededError(1)',
      'for await (const part of live.parseMultipartRequest(req, limits)) {',
      '  const promise: Promise<Uint8Array<ArrayBuffer>> = part.bytes()',
      '  const reader: ReadableStream<Uint8Array<ArrayBuffer>> = part.body',
      '  const fields: live.MultipartHeaders = part.headers',
      '  for await (const chunk of part) { const bytes: Uint8Array<ArrayBuffer> = chunk }',
      '  // @ts-expect-error streaming sizes are unknown',
      '  part.size',
      '}',
      '// @ts-expect-error header maps are immutable',
      'fields.name = "changed"',
      '// @ts-expect-error no low-level parser on future',
      'new live.MultipartParser("x")',
      '// @ts-expect-error only the Node entry accepts IncomingMessage',
      'web.parseMultipartRequest(incoming)',
      '// @ts-expect-error only the Web entries accept Request',
      'node.parseMultipartRequest(req)',
      '// @ts-expect-error Node buffer input required',
      'node.parseMultipart(new Uint8Array(), config)',
      '// @ts-expect-error boundary required',
      'web.parseMultipartStream(req.body!, limits)',
      '// @ts-expect-error internal header reader is private',
      'web.MultipartHeaderReader'
    ].join('\n')
    files.set(join(import.meta.dirname, name + '-multipart.mts').replaceAll('\\', '/'), text)
  }
  const options = {strict:true, noEmit:true, target:ts.ScriptTarget.ESNext, module:ts.ModuleKind.NodeNext,
    types:['node'], typeRoots:[join(import.meta.dirname, 'node_modules/@types')]}
  const host = ts.createCompilerHost(options)
  const {fileExists, readFile} = host
  host.fileExists = path => files.has(path) || fileExists(path)
  host.readFile = path => files.get(path) ?? readFile(path)
  const program = ts.createProgram([...files.keys()], options, host)
  assert.deepEqual(ts.getPreEmitDiagnostics(program).map(d => ts.formatDiagnostic(d, host)), [])
})
