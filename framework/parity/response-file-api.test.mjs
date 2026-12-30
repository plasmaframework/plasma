import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {resolve} from 'node:path'
import {test} from 'node:test'
import ts from 'typescript'
import * as pinned from 'remix/response/file'
import * as plasma from '../src/response-file.js'

const {createFileResponse} = plasma
const stamp = Date.UTC(2024, 1, 29, 3, 4, 5, 997)
const binary = 'image/png'
const sample = new File(['0123456789'], 'test.bin', {type:binary, lastModified:stamp})
const request = (headers, method = 'GET') => new Request('https://files.invalid/', {headers, method})
const strong = {etag:'strong', digest:async () => 'current', cacheControl:'private, max-age=0'}

test('file response public value and required argument count match the pin', () => {
  assert.deepEqual(Object.keys(plasma), Object.keys(pinned))
  assert.equal(createFileResponse.name, pinned.createFileResponse.name)
  assert.equal(createFileResponse.length, pinned.createFileResponse.length)
})

async function describe(response) {
  return {status:response.status, headers:Object.fromEntries(response.headers),
    bytes:[...new Uint8Array(await response.arrayBuffer())]}
}

test('native files and structural lazy inputs replay the Rust file boundary oracle', async () => {
  const data = execFileSync(process.execPath, [resolve(import.meta.dirname, 'file-boundaries.mjs'), '--json'],
    {encoding:'utf8', maxBuffer:4 * 1024 * 1024})
  const {bytes, cases} = JSON.parse(data)
  assert.ok(cases.length >= 1420)
  for (const row of cases) {
    const {type = 'application/octet-stream', empty, options, headers, method} = row.test
    const contents = Uint8Array.from(empty ? [] : bytes)
    const lastModified = Number(row.stamp)
    const file = row.kind === 'file' ? new File([contents], 'data.bin', {type, lastModified}) : {
      name:'data.bin', type, lastModified, size:contents.length,
      stream:() => new Blob([contents]).stream(),
      slice:(start, end) => new Blob([contents.subarray(start, end)]),
      arrayBuffer:async () => contents.slice().buffer
    }
    const config = {...options}
    const digest = config.digest
    let calls = 0
    const custom = {custom:'sample', badheader:'unsafe\r\nx-injected: true', latin:'café', zero:''}
    if (digest === 'throw' || Object.hasOwn(custom, digest)) {
      config.digest = async value => {
        calls++
        assert.equal(value, file)
        if (digest === 'throw') throw Error('digest failed')
        assert.deepEqual(new Uint8Array(await value.arrayBuffer()), contents)
        return custom[digest]
      }
    }
    const result = createFileResponse(file, request(headers, method), config)
    if (row.error) await assert.rejects(result, {name:row.error}, JSON.stringify(row.test))
    else assert.deepEqual(await describe(await result), row.response, JSON.stringify(row.test))
    assert.equal(calls, row.calls)
  }
})

async function compare(file, headers, options, method) {
  const req = request(headers, method)
  const expected = await pinned.createFileResponse(file, req, options)
  const actual = await createFileResponse(file, req, options)
  assert.equal(actual.body === null, expected.body === null)
  assert.deepEqual(await describe(actual), await describe(expected), JSON.stringify(headers))
  return actual.status
}

test('byte offsets keep decimal order before capping and count only satisfiable members', async () => {
  const huge = '9'.repeat(2048)
  for (const [range, status] of [
    ['bytes=9007199254740993-9007199254740992', 400],
    ['bytes=9007199254740992-9007199254740993', 416],
    ['bytes=1-3,' + huge + '-1' + huge, 206],
    ['bytes=1-3,1' + huge + '-' + huge, 400],
    ['bytes=1-3,000' + huge + '-' + huge, 206],
    ['bytes=0-1,3-4,8-7', 400], ['bytes=0-1,0-1', 416],
    ['bytes=1-,-0,9007199254740991-', 206], ['bytes=-' + huge, 206],
    ['bytes=00002-00004', 206], ['BYTES= 2-5,  30-41', 206],
    ['bytes=4-3', 400], ['bytes=0-,', 400], ['bytes=-', 400], ['bytes=0 -2', 400],
    ['x-tracks=bad', 200], ['x tracks=bad', 400], ['other=', 200], ['bytes =1-3', 400],
    ['bytes=' + '99-,'.repeat(2048) + '2-2', 206]
  ]) assert.equal(await compare(sample, {range}, strong), status, range)
  // Invalid syntax takes precedence over If-Range. A valid but unavailable
  // interval with a stale validator requests the entire representation.
  assert.equal(await compare(sample, {range:'bytes=5-4', 'if-range':'"stale"'}, strong), 400)
  assert.equal(await compare(sample, {range:'bytes=50-', 'if-range':'"stale"'}, strong), 200)
  const last = Number.MAX_SAFE_INTEGER
  const virtual = {
    name:'large.bin', size:last, type:binary, lastModified:stamp,
    arrayBuffer:async () => assert.fail('unexpected buffering'), stream:() => assert.fail('unexpected full read'),
    slice(start, end) {
      assert.deepEqual([start, end], [last - 1, last])
      return new Blob([Uint8Array.of(123)])
    }
  }
  assert.equal(await compare(virtual, {range:'bytes=9007199254740990-' + huge}), 206)
  assert.equal(await compare(virtual, {range:'bytes=-1'}), 206)
  assert.equal(await compare({...virtual, size:last + 1}, {range:'bytes=-1'}), 416)
})

test('validators short circuit malformed ranges, with strict dates only for If-Range', async () => {
  const exact = new Date(stamp).toUTCString()
  const past = new Date(stamp - 1000).toUTCString()
  const future = new Date(stamp + 1000).toUTCString()
  for (const [headers, status] of [
    [{'if-match':'W/"current"', 'if-none-match':'*'}, 412],
    [{'if-match':'stale, current', 'if-unmodified-since':past, 'if-none-match':'*'}, 304],
    [{'if-none-match':'"other", W/"current"'}, 304],
    [{'if-none-match':'stale', 'if-modified-since':future}, 400],
    [{'if-modified-since':exact, 'if-unmodified-since':past}, 412],
    [{'if-modified-since':new Date(stamp).toISOString()}, 304],
    [{'if-unmodified-since':exact}, 400]
  ]) assert.equal(await compare(sample, {...headers, range:'not-a-range'}, strong), status)
  for (const value of [exact, exact.toLowerCase(), past, future, new Date(stamp).toISOString(),
    'Thu, 29 Feb 2024 03:04:05 UTC', 'Thursday, 29-Feb-24 03:04:05 GMT', '', '*',
    'current', 'W/"current"', '"current"', '" current "', '"a", "current"']) {
    const status = await compare(sample, {range:'bytes=-1', 'if-range':value}, strong)
    assert.equal(status, [exact, '', '"current"'].includes(value) ? 206 : 200)
  }
  for (const modified of [-1001, -1, 0, 1, 999, 1000, stamp]) {
    const file = new File(['a'], 'one', {type:binary, lastModified:modified})
    const date = new Date(modified).toUTCString()
    assert.equal(await compare(file, {range:'bytes=-1', 'if-range':date}), 206)
    assert.equal(await compare(file, {'if-modified-since':date}), modified === 0 ? 200 : 304)
  }
  for (const method of ['GET', 'HEAD', 'PUT', 'POST']) {
    await compare(sample, {'if-none-match':'*'}, strong, method)
    await compare(sample, {'if-match':'wrong'}, strong, method)
    await compare(sample, {range:'bytes=4-'}, strong, method)
  }
})

test('MIME defaults and explicit range policy work with strong Web Crypto tags', async () => {
  for (const type of ['text/plain', 'text/xml', 'image/svg+xml', 'image/png', 'application/json',
    'application/wasm', 'application/pdf', 'text/css; charset=iso-8859-1', '']) {
    const file = new File(['abcdef'], 'upload', {type, lastModified:stamp})
    for (const acceptRanges of [undefined, true, false]) {
      await compare(file, {range:'bytes=2-'}, {etag:'strong', digest:{name:'SHA-256'}, acceptRanges})
    }
  }
})

test('streaming opens only the selected span and forwards cancellation during a pending read', async () => {
  for (const build of [pinned.createFileResponse, createFileResponse]) {
    for (const partial of [true, false]) {
      const reason = Error('consumer left')
      const calls = []
      let cancelled
      const open = (...span) => {
        calls.push(span)
        return new ReadableStream({
          pull() { return new Promise(() => {}) },
          cancel(value) { cancelled = value }
        }, {highWaterMark:0})
      }
      const file = {
        name:'pending', size:12, type:binary, lastModified:stamp,
        arrayBuffer:async () => assert.fail('a weak tag cannot buffer the file'),
        stream:() => open(), slice:(...span) => ({stream:() => open(...span)})
      }
      const response = await build(file, request(partial ? {range:'bytes=3-6'} : {}))
      const reader = response.body.getReader()
      const read = reader.read()
      await reader.cancel(reason)
      assert.equal((await read).done, true)
      assert.equal(cancelled, reason)
      assert.deepEqual(calls, [partial ? [3, 7] : []])
    }
  }
})

test('early exits and thrown digests open no streams, and stream errors retain identity', async () => {
  const failure = Error('source unavailable')
  const file = {
    name:'fail', size:10, type:binary, lastModified:stamp,
    arrayBuffer:async () => { throw failure },
    stream:() => assert.fail('unexpected full read'), slice:() => assert.fail('unexpected slice')
  }
  for (const build of [pinned.createFileResponse, createFileResponse]) {
    assert.equal((await build(file, request({}, 'HEAD'))).body, null)
    for (const [headers, status] of [[{'if-none-match':'*'},304], [{'if-match':'other'},412],
      [{range:'bytes=1-0'},400], [{range:'bytes=99-'},416]]) {
      const response = await build(file, request(headers))
      assert.equal(response.status, status)
      await response.body?.cancel()
    }
    for (const digest of [undefined, async () => {throw failure}]) {
      await assert.rejects(build(file, request({}, 'HEAD'), {etag:'strong', digest}), error => error === failure)
    }
    const source = {...file, stream:() => new ReadableStream({pull(controller){controller.error(failure)}})}
    const response = await build(source, request())
    await assert.rejects(response.arrayBuffer(), error => error === failure)
  }
  // Reject invalid metadata before acquiring a resource owned by the file.
  await assert.rejects(createFileResponse(file, request(), {cacheControl:'bad\r\nheader'}), TypeError)
})

test('strict consumers infer structural file types, with only three public exports', () => {
  const files = new Map()
  for (const [label, spec] of [['pin','remix/response/file'], ['local','../src/response-file.js']]) {
    const source = [
      "import {createFileResponse, type FileResponseOptions, type FileDigestFunction} from '" + spec + "'",
      '// @ts-expect-error the structural constraint is private',
      "import type {FileLike} from '" + spec + "'",
      'declare const req: Request, file: File',
      'const digest: FileDigestFunction = async value => value.name + value.webkitRelativePath',
      'const normal: FileResponseOptions = {digest, etag:"strong", lastModified:true, acceptRanges:true}',
      'const response: Promise<Response> = createFileResponse(file, req, normal)',
      'const virtual = {id:"abc", name:"", type:"", size:5, lastModified:0,',
      '  stream:()=>new ReadableStream<Uint8Array>(), arrayBuffer:async()=>new ArrayBuffer(0),',
      '  slice:()=>({stream:()=>new ReadableStream<Uint8Array>()})}',
      'const custom: FileDigestFunction<typeof virtual> = async value => value.id',
      'createFileResponse(virtual, req, {etag:"strong",digest:custom})',
      'createFileResponse(virtual, req, {digest:async source => source.id, cacheControl:"private"})',
      'createFileResponse(file, req, {etag:false, digest:{name:"SHA-256"}})',
      '// @ts-expect-error a Blob lacks name and modification time',
      'createFileResponse(new Blob(), req)',
      // The DOM AlgorithmIdentifier union also accepts functions by name.
      'createFileResponse(file, req, {digest: () => "synchronous"})',
      '// @ts-expect-error a FileDigestFunction must return a promise',
      'const sync: FileDigestFunction = () => "synchronous"',
      '// @ts-expect-error a digest receives the actual file type',
      'createFileResponse(file, req, {digest:custom})',
      '// @ts-expect-error byte streams only',
      'createFileResponse({...virtual, stream:()=>new ReadableStream<string>()}, req)',
      '// @ts-expect-error only strong, weak and false are supported',
      'createFileResponse(file, req, {etag:true})'
    ].join('\n')
    files.set(resolve(import.meta.dirname, 'file-' + label + '.mts').replaceAll('\\', '/'), source)
  }
  const options = {noEmit:true, strict:true, types:[], target:ts.ScriptTarget.ESNext,
    module:ts.ModuleKind.NodeNext, lib:['lib.esnext.d.ts','lib.dom.d.ts','lib.dom.iterable.d.ts']}
  const host = ts.createCompilerHost(options)
  const {readFile,fileExists} = host
  host.readFile = path => files.get(path) ?? readFile(path)
  host.fileExists = path => files.has(path) || fileExists(path)
  const program = ts.createProgram([...files.keys()], options, host)
  assert.deepEqual(ts.getPreEmitDiagnostics(program).map(d => ts.formatDiagnostic(d,host)), [])
})
