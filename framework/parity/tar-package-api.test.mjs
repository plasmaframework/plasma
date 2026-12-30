import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import ts from 'typescript'
import * as local from '../src/tar-parser.js'
import * as pin from 'remix/tar-parser'
import fixture from './tar.json' with { type: 'json' }

const decode = text => Buffer.from(text, 'base64')
const file = decode(fixture.archives.find(([label]) => label === 'cut 1024')[1])
const empty = Buffer.alloc(512)
const failure = error => [error.name, error.message]
const read = async entry => entry.text()

function header(api, bytes, options) {
  try { return api.parseTarHeader(bytes, options) }
  catch (error) { return failure(error) }
}
function* chunks(bytes, width) {
  for (let i = 0; i < bytes.length; i += width) yield bytes.subarray(i, i + width)
}
function stream(items) {
  return new ReadableStream({ start(controller) {
    for (const chunk of items) controller.enqueue(chunk)
    controller.close()
  } })
}
async function transcript(parser, source) {
  const trace = []
  try {
    await parser.parse(source, async entry => {
      assert.equal(entry.bodyUsed, false)
      const row = [entry.header]
      trace.push(row)
      row.push(Buffer.from(await entry.arrayBuffer()).toString('base64'))
      assert.equal(entry.bodyUsed, true)
      await assert.rejects(entry.text(), /already consumed/)
    })
    return trace
  } catch (error) {
    if (error.name === 'AssertionError') throw error
    return error.message
  }
}

test('exports, limits and raw headers include USTAR, GNU, encodings, checksums, sizes and link containment', () => {
  assert.deepEqual(Object.keys(local), Object.keys(pin))
  for (const name of Object.keys(local)) assert.equal(local[name].length, pin[name].length)
  for (const [raw, options, expected] of fixture.headers) {
    const result = header(local, decode(raw), options)
    assert.deepEqual(result, header(pin, decode(raw), options))
    // The native JSON fixture represents an invalid numeric owner field as null.
    assert.deepEqual(Array.isArray(result) ? result[1] : JSON.parse(JSON.stringify(result)), expected)
  }
  for (const [options, message] of fixture.invalidLimits) {
    const key = Object.keys(options)[0]
    for (const value of [-1, -Infinity, NaN, null, 0.1, options[key]]) {
      for (const api of [local, pin]) assert.throws(() => new api.TarParser({ [key]: value }), { name: 'TypeError', message })
    }
    for (const value of [0, Number.MAX_SAFE_INTEGER, Infinity]) {
      assert.equal(new local.TarParser({ [key]: value })[key], value)
    }
  }
  assert.deepEqual({ ...new local.TarParser() }, { ...new pin.TarParser() })
  assert.deepEqual(header(local, file.subarray(0, 512), { filenameEncoding: 'bad-encoding' }),
    header(pin, file.subarray(0, 512), { filenameEncoding: 'bad-encoding' }))
})

test('all native archive fixtures agree across raw buffers, sync chunks, async chunks and Web Streams', async () => {
  for (const [label, raw, options, expected] of fixture.archives) {
    const bytes = decode(raw), parser = new local.TarParser(options)
    const sources = [
      bytes, chunks(bytes, 1), stream(chunks(bytes, 511)), (async function* () { yield* chunks(bytes, 513) })()
    ]
    for (const source of sources) {
      assert.deepEqual(await transcript(parser, source), expected, label)
      if (source instanceof ReadableStream) assert.equal(source.locked, false)
    }
  }
})

test('headers and body fragments are observable before EOF, and a later handler can finish first', { timeout: 3000 }, async () => {
  async function run(api) {
    const ready = Promise.withResolvers(), first = Promise.withResolvers(), second = Promise.withResolvers()
    const events = []
    async function* source() {
      yield file.subarray(0, 512)
      await ready.promise
      yield file.subarray(512, 515)
      await first.promise
      yield file.subarray(515)
      yield file
    }
    let i = 0
    await api.parseTar(source(), async entry => {
      events.push([entry.name, entry.size, entry.bodyUsed])
      if (++i === 2) {
        events.push(await entry.text())
        second.resolve()
        return
      }
      const reader = entry.body.getReader()
      ready.resolve()
      events.push([...(await reader.read()).value])
      first.resolve()
      events.push([...(await reader.read()).value])
      await second.promise
      events.push([(await reader.read()).done, entry.bodyUsed])
      reader.releaseLock()
    })
    return events
  }
  assert.deepEqual(await run(local), await run(pin))
})

test('handler failures, source exceptions, truncation and limit priority retain error identity and permit parser reuse', async () => {
  for (const api of [pin, local]) {
    const parser = new api.TarParser(), reason = new Error('upstream stopped')
    let pending
    const failing = (async function* () { yield file.subarray(0, 515); throw reason })()
    await assert.rejects(parser.parse(failing, entry => {
      pending = entry.bytes()
      return pending
    }), error => error === reason)
    await assert.rejects(pending, error => error === reason)
    await assert.rejects(parser.parse(file, () => { throw reason }), error => error === reason)
    await assert.rejects(parser.parse(file, async () => { throw reason }), error => error === reason)
    await assert.rejects(parser.parse(file.subarray(0, 515), async () => { throw reason }), /Unexpected end of archive/)
    await parser.parse(file, read)
    for (const invalid of [null, 'not bytes', {}, 24, new ArrayBuffer(1)]) {
      await assert.rejects(api.parseTar(invalid, read), /expected a stream or buffer/)
    }
    for (const [options, type] of [
      [{ maxEntries: 0 }, 'MaxEntriesExceededError'], [{ maxEntrySize: 6 }, 'MaxEntrySizeExceededError'],
      [{ maxTotalSize: 512 }, 'MaxTotalSizeExceededError']
    ]) {
      await assert.rejects(api.parseTar(file, options, () => assert.fail('limit check was late')),
        error => error instanceof api[type] && error instanceof api.TarParseError)
    }
  }
})

test('one-shot helpers copy supplied bytes and release locks even when a read fails', async () => {
  for (const api of [pin, local]) {
    const bytes = Buffer.from('hello'), body = stream([bytes])
    const h = api.parseTarHeader(file.subarray(0, 512))
    const entry = new api.TarEntry(h, body)
    assert.equal(entry.header, h)
    assert.equal(entry.body, body)
    const first = entry.bytes()
    await assert.rejects(entry.arrayBuffer(), /already consumed/)
    const value = await first
    value[0] = 0
    assert.equal(bytes.toString(), 'hello')
    if (api === local) assert.equal(body.locked, false)
  }
  const reason = new Error('source failure')
  const body = new ReadableStream({ start(c) { c.error(reason) } })
  await assert.rejects(new local.TarEntry({}, body).text(), error => error === reason)
  assert.equal(body.locked, false)
})

test('cancelling an entry skips its bytes, while a failed archive cancels its source and releases ownership', async () => {
  const names = []
  await local.parseTar([file, file], async entry => {
    names.push(entry.name)
    if (names.length === 1) await entry.body.cancel()
    else assert.equal((await entry.bytes()).length, 7)
  })
  assert.deepEqual(names, ['x', 'x'])
  await assert.rejects(pin.parseTar(file, entry => entry.body.cancel()), TypeError)
  const calls = []
  const archive = new ReadableStream({
    start(c) { c.enqueue(file) },
    cancel(error) { calls.push(error); throw new Error('cleanup') }
  })
  const error = await local.parseTar(archive, { maxEntries: 0 }, read).catch(error => error)
  assert.ok(error instanceof local.MaxEntriesExceededError)
  assert.deepEqual(calls, [error])
  assert.equal(archive.locked, false)
})

function record(type, data = '', name = 'x', advertised) {
  const block = Buffer.from(file.subarray(0, 512)), bytes = Buffer.from(data)
  block.fill(0, 0, 100)
  block.write(name, 0, 100)
  block[156] = type.charCodeAt(0)
  block.fill(0, 124, 136)
  block.write(advertised ?? bytes.length.toString(8).padStart(11, '0'), 124, 12)
  block.fill(32, 148, 156)
  block.write(block.reduce((sum, n) => sum + n, 0).toString(8).padStart(6, '0') + '\0 ', 148, 8)
  return Buffer.concat([block, bytes, Buffer.alloc((512 - bytes.length % 512) % 512)])
}

function pax(type, ...pairs) {
  return record(type, pairs.map(pair => {
    let length = Buffer.byteLength(pair) + 3
    while (length !== Buffer.byteLength(length + ' ' + pair + '\n')) length++
    return length + ' ' + pair + '\n'
  }).join(''))
}

test('PAX snapshots, local overrides and GNU names are applied before checking containment and size', async () => {
  const archive = [
    pax('g', 'user=A', 'vendor=雪'), file, pax('g', 'user=B'),
    record('L', 'intermediate\0'), pax('x', 'size=4', 'constructor=ok', '__proto__=bad', 'path=folder/final'),
    record('0', 'abcd', 'ignored', 'malformed'), file, record('K', '../sibling\0'), record('2', '', 'folder/link')
  ]
  const actual = await transcript(new local.TarParser(), chunks(Buffer.concat(archive), 31))
  assert.deepEqual(actual, await transcript(new pin.TarParser(), archive))
  assert.deepEqual(actual.map(([h]) => [h.name, h.pax.user, h.pax.vendor]), [
    ['x', 'A', '雪'], ['folder/final', 'B', '雪'], ['x', 'B', '雪'], ['folder/link', 'B', '雪']
  ])
  assert.equal(Object.hasOwn(actual[1][0].pax, '__proto__'), false)
  actual[2][0].pax.user = 'private'
  assert.equal(actual[3][0].pax.user, 'B')
  const frozen = []
  await local.parseTar(archive, entry => { frozen.push(Object.freeze(entry.header)) })
  assert.equal(frozen[0].pax.user, 'A')
  assert.equal(frozen[2].pax.user, 'B')
  assert.equal(frozen[2].pax, frozen[2].pax)
  for (const [source, message] of [
    [[record('L', 'a\0b\0'), file], 'Invalid tar entry name'],
    [[pax('g', 'path=../../x'), file], 'Invalid tar entry name'],
    [[pax('g', 'linkpath=../x'), record('2', '', 'folder/link'), record('2', '', 'link')], 'Invalid tar link target'],
    [[pax('x', 'linkpath=../sibling'), record('1', '', 'folder/link')], 'Invalid tar link target'],
    [[pax('x', 'size=0.9'), file], 'Invalid tar entry size'],
    [[pax('x', 'size=9007199254740992'), file], 'Invalid tar entry size']
  ]) {
    for (const api of [local, pin]) {
      await assert.rejects(api.parseTar(source, read), { name: 'TarParseError', message })
      if (message !== 'Invalid tar entry size') await api.parseTar(source, { pathPolicy: 'preserve' }, read)
    }
  }
})

test('fragmented backlogs preserve chunk boundaries and one parser safely accepts independent overlapping streams', async () => {
  const parser = new local.TarParser()
  const start = Promise.withResolvers(), resume = Promise.withResolvers()
  const pending = transcript(parser, (async function* () {
    yield pax('g', 'path=first')
    yield file.subarray(0, 514)
    start.resolve()
    await resume.promise
    yield file.subarray(514)
  })())
  await start.promise
  const [next] = await transcript(parser, file)
  resume.resolve()
  assert.equal(next[0].name, 'x')
  assert.equal((await pending)[0][0].name, 'first')
  const packets = [Buffer.alloc(1, 1), Buffer.alloc(2, 2), Buffer.alloc(4, 3), Buffer.alloc(8, 4)]
  const archive = record('0', Buffer.concat(packets))
  let body
  await parser.parse([archive.subarray(0, 512), ...packets, archive.subarray(527)], entry => { body = entry.body })
  assert.deepEqual((await Array.fromAsync(body)).map(packet => Buffer.from(packet)), packets)
  for (const api of [local, pin]) {
    await assert.rejects(api.parseTar([empty, empty, file], { maxTotalSize: 1024 }, read), api.MaxTotalSizeExceededError)
    await assert.rejects(api.parseTar(record('L', '', 'x', '10000000000'), { maxEntrySize: Infinity }, read), /Unexpected end/)
  }
  // A negative PAX length must never move the cursor backwards.
  const [row] = await transcript(parser, [record('x', '-9 path=bad\n'), file])
  assert.deepEqual(row[0].pax, {})
  await assert.rejects(parser.parse([new Uint16Array(1)], read), TypeError)
})

test('strict declarations cover all source and handler overloads, header fields and rejected options', () => {
  const files = new Map()
  for (const [name, path] of [['local', '../src/tar-parser.js'], ['reference', 'remix/tar-parser']]) {
    files.set(join(import.meta.dirname, name + '-tar.mts'), [
      "import * as t from '" + path + "'",
      'const bytes = new Uint8Array(512)',
      'const limits: t.ParseTarOptions = {maxEntrySize: 2048, maxEntries: 10, pathPolicy:"relative"}',
      'const options: t.TarParserOptions = limits',
      'const headerOptions: t.ParseTarHeaderOptions = {allowUnknownFormat:false, filenameEncoding:"utf-8"}',
      'const h: t.TarHeader = t.parseTarHeader(bytes, headerOptions)',
      'const body = new ReadableStream<Uint8Array>()',
      'const entry: t.TarEntry = new t.TarEntry(h, body)',
      'const name: string = entry.name, pax: string | undefined = entry.header.pax?.path',
      'const parser = new t.TarParser(options)',
      'await t.parseTar(bytes, async e => { const b: ArrayBuffer = await e.arrayBuffer() })',
      'await t.parseTar([bytes], limits, async e => { const b: Uint8Array = await e.bytes() })',
      'await parser.parse((async function*(){yield bytes})(), e => { const used: boolean = e.bodyUsed })',
      'await parser.parse(body, async e => { const s: string = await e.text() })',
      'const error: t.TarParseError = new t.MaxEntriesExceededError(3)',
      '// @ts-expect-error parser limits are read only',
      'parser.maxEntries = 100',
      '// @ts-expect-error unknown path policy',
      't.parseTarHeader(bytes, {pathPolicy:"absolute"})',
      '// @ts-expect-error handler is required',
      't.parseTar(bytes, limits)',
      '// @ts-expect-error strings are not byte sources',
      'parser.parse("bytes", () => {})',
      '// @ts-expect-error link targets may be absent',
      'const link: string = h.linkname'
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
