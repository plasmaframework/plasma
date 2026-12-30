import assert from 'node:assert/strict'
import {once} from 'node:events'
import fs from 'node:fs'
import {open} from 'node:fs/promises'
import {syncBuiltinESMExports} from 'node:module'
import {tmpdir} from 'node:os'
import {join, relative} from 'node:path'
import {test} from 'node:test'
import ts from 'typescript'
import * as reference from 'remix/fs'
import {LazyFile as ReferenceFile} from 'remix/lazy-file'
import * as local from '../src/package-fs.js'
import {LazyFile} from '../src/lazy-file.js'

function fixture(t, name = 'a file.π.TXT', data = '0123456789') {
  const root = fs.mkdtempSync(join(tmpdir(), 'plasma-fs-'))
  t.after(() => fs.rmSync(root, {recursive:true, force:true}))
  const path = join(root, name)
  fs.writeFileSync(path, data)
  return {root, path}
}

// Observe the actual Node handles while leaving file I/O intact. Restore both
// the named ESM bindings and the default export after each check.
function observe(t, factory) {
  const streams = []
  const create = fs[factory]
  t.mock.method(fs, factory, (...args) => {
    const stream = create(...args)
    streams.push(stream)
    return stream
  })
  syncBuiltinESMExports()
  t.after(() => {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  })
  return streams
}

test('filesystem functions, metadata, trusted paths and stat errors match remix/fs', async t => {
  assert.deepEqual(Object.keys(local), Object.keys(reference))
  for (const name of Object.keys(reference)) {
    assert.equal(local[name].name, reference[name].name)
    assert.equal(local[name].length, reference[name].length)
  }
  const {path, root} = fixture(t)
  const unknown = join(root, 'a.custom-unknown')
  fs.writeFileSync(unknown, '')
  const paths = [path, relative(process.cwd(), path), unknown]
  if (process.platform !== 'win32') {
    const link = join(root, 'alias.json')
    fs.symlinkSync(path, link)
    paths.push(link)
  }
  const metadata = f => [f.name, f.size, f.type, f.lastModified, f.webkitRelativePath]
  for (const name of paths) {
    for (const options of [undefined, {name:'', type:'', lastModified:0},
      {name:'renamed.mp3'}, {type:'Text/Custom', lastModified:123.75}]) {
      const expected = reference.openLazyFile(name, options)
      const actual = local.openLazyFile(name, options)
      assert.ok(expected instanceof ReferenceFile)
      assert.ok(actual instanceof LazyFile)
      assert.deepEqual(metadata(actual), metadata(expected))
      assert.equal(await actual.text(), await expected.text())
    }
  }
  for (const api of [reference, local]) {
    assert.throws(() => api.openLazyFile(root), {message:`Path "${root}" is not a file`})
    assert.throws(() => api.openLazyFile(join(root, 'missing')), {code:'ENOENT'})
  }
})

test('independent readers honour clamped half-open ranges, chunk types and nested slices', async t => {
  const bytes = Uint8Array.from({length:196617}, (_, i) => i % 251)
  const {path} = fixture(t, 'data.bin', bytes)
  const actual = local.openLazyFile(path)
  const expected = reference.openLazyFile(path)
  async function read(file) {
    const chunks = []
    for await (const chunk of file.stream()) {
      assert.equal(chunk.constructor, Uint8Array)
      chunks.push(chunk)
    }
    return chunks
  }
  const parts = f => Promise.all([
    read(f), read(f.slice(65535, 65538)), read(f.slice(-40, -1).slice(6, 12)),
    read(f.slice(-400000, 400000)), read(f.slice(3, 2)), read(f.slice(-1))
  ])
  const [got, want] = await Promise.all([parts(actual), parts(expected)])
  assert.deepEqual(got, want)
  assert.deepEqual(got[1], [bytes.slice(65535, 65538)])
  for (const file of [expected, actual]) {
    await assert.rejects(file.slice(1.5, 3).bytes(), {code:'ERR_OUT_OF_RANGE'})
  }
})

test('stat is eager but opening readers is deferred, even for replaced or deleted files', async t => {
  const streams = observe(t, 'createReadStream')
  for (const api of [reference, local]) {
    const {path} = fixture(t)
    const file = api.openLazyFile(path)
    const count = streams.length
    const unread = file.stream()
    const body = new Response(file.stream())
    await body.body.cancel()
    assert.equal(streams.length, count)
    fs.unlinkSync(path)
    fs.writeFileSync(path, 'replacement')
    assert.equal(await new Response(unread).text(), 'replacement')
    assert.equal(file.size, 10)
    assert.equal(await file.slice().text(), 'replacemen')
    fs.unlinkSync(path)
    const opened = streams.length
    assert.equal(await file.slice(4, 4).text(), '')
    assert.equal(streams.length, opened)
    await assert.rejects(file.bytes(), {code:'ENOENT'})
    assert.equal(streams.at(-1).closed, true)
  }
})

test('reader cancellation closes an opening or active descriptor before settling', async t => {
  const streams = observe(t, 'createReadStream')
  const {path} = fixture(t, 'range.bin', new Uint8Array(262144))
  for (const api of [reference, local]) {
    const file = api.openLazyFile(path)
    for (const pending of [true, false]) {
      const reader = file.stream().getReader()
      const count = streams.length
      const first = reader.read()
      if (pending) await Promise.resolve()
      else assert.equal((await first).done, false)
      assert.equal(streams.length, count + 1)
      const input = streams.at(-1)
      assert.equal(input.closed, false)
      await reader.cancel('no further bytes')
      assert.equal(input.closed, true)
      if (pending) assert.deepEqual(await first, {done:true, value:undefined})
      reader.releaseLock()
    }
  }
})

test('path writes truncate, open handles preserve offsets and both transfer descriptor ownership', async t => {
  const streams = observe(t, 'createWriteStream')
  for (const api of [reference, local]) {
    const {path, root} = fixture(t)
    const dest = join(root, 'out')
    const file = api.openLazyFile(path)
    const bytes = Uint8Array.from({length:196617}, (_, i) => i % 251)
    for (const source of [new File([bytes], 'large'), new Blob(), file, file.slice(1, 5)]) {
      assert.equal(await api.writeFile(dest, source), undefined)
      assert.deepEqual(new Uint8Array(fs.readFileSync(dest)), await source.bytes())
    }
    for (const kind of ['number', 'handle']) {
      fs.writeFileSync(dest, 'abcdef')
      const target = kind === 'number' ? fs.openSync(dest, 'r+') : await open(dest, 'r+')
      const fd = typeof target === 'number' ? target : target.fd
      fs.writeSync(fd, '0')
      const input = new ReadableStream({start(c) {
        c.enqueue(Uint8Array.of(9, 65, 66, 8).subarray(1, 3))
        c.enqueue(Uint8Array.of(67))
        c.close()
      }})
      await api.writeFile(target, {stream:() => input})
      assert.equal(input.locked, false)
      const sink = streams.at(-1)
      if (api === local) assert.equal(sink.closed, true)
      if (!sink.closed) await once(sink, 'close')
      assert.throws(() => fs.fstatSync(fd), {code:'EBADF'})
      assert.equal(fs.readFileSync(dest, 'utf8'), '0ABCef')
    }
  }
})

test('source failure releases its stream and closes the owned file handle', async t => {
  const {path} = fixture(t)
  const failure = Error('source stopped')
  for (const api of [reference, local]) {
    const handle = await open(path, 'w')
    const stream = new ReadableStream({pull() {throw failure}})
    await assert.rejects(api.writeFile(handle, {stream:() => stream}), e => e === failure)
    assert.equal(stream.locked, false)
    assert.equal(handle.fd, -1)
  }
})

test('Plasma closes failed destinations and cancels outstanding pulls', {timeout:5000}, async t => {
  const {root, path} = fixture(t)
  const failure = Error('cannot open source')
  const invalid = {stream() {throw failure}}
  assert.throws(() => local.writeFile(path, invalid), e => e === failure)
  assert.equal(fs.readFileSync(path, 'utf8'), '0123456789')
  const handle = await open(path, 'r+')
  const closed = once(handle, 'close')
  assert.throws(() => local.writeFile(handle, invalid), e => e === failure)
  await closed
  const locked = new Blob(['input']).stream()
  const reader = locked.getReader()
  const owned = await open(path, 'r+')
  for (const dest of [path, owned]) {
    await assert.rejects(local.writeFile(dest, {stream:() => locked}), TypeError)
    assert.equal(locked.locked, true)
  }
  assert.equal(owned.fd, -1)
  assert.equal(fs.readFileSync(path, 'utf8'), '0123456789')
  reader.releaseLock()
  await locked.cancel()
  for (const pending of [true, false]) {
    const dest = pending ? join(root, 'missing', 'out') : fs.openSync(path, 'r')
    let cancelled
    const source = new ReadableStream({
      pull(c) {
        if (pending) return new Promise(() => {})
        c.enqueue(new Uint8Array(65536))
      },
      cancel(reason) { cancelled = reason }
    })
    await assert.rejects(local.writeFile(dest, {stream:() => source}), {code:pending ? 'ENOENT' : 'EBADF'})
    assert.equal(source.locked, false)
    assert.equal(cancelled?.code, pending ? 'ENOENT' : 'EBADF')
    if (!pending) assert.throws(() => fs.fstatSync(dest), {code:'EBADF'})
  }
})

test('strict consumers see LazyFile and all three write destinations in both APIs', () => {
  const options = {strict:true, noEmit:true, target:ts.ScriptTarget.ESNext, module:ts.ModuleKind.NodeNext,
    types:['node'], typeRoots:[join(import.meta.dirname, 'node_modules/@types')]}
  const files = new Map()
  for (const [name, spec, lazy] of [['pin','remix/fs','remix/lazy-file'],
    ['local','../src/package-fs.js','../src/lazy-file.js']]) {
    const input = [
      "import {openLazyFile, writeFile, type OpenLazyFileOptions} from '" + spec + "'",
      "import type {LazyFile} from '" + lazy + "'",
      "import type {FileHandle} from 'node:fs/promises'",
      'declare const handle: FileHandle',
      'const options: OpenLazyFileOptions = {name:"report", type:"text/plain", lastModified:0}',
      'const file: LazyFile = openLazyFile("input", options)',
      'const copied: Promise<void> = writeFile(handle, file)',
      'writeFile("output", file.slice(1, 5))',
      'writeFile(42, new Blob())',
      'writeFile(handle, {stream:() => new ReadableStream<Uint8Array>()})',
      '// @ts-expect-error path argument required',
      'openLazyFile(handle)',
      '// @ts-expect-error timestamps use milliseconds',
      'openLazyFile("file", {lastModified:new Date()})',
      '// @ts-expect-error destination must be a path, numeric descriptor or FileHandle',
      'writeFile(new URL("file:///tmp"), file)',
      '// @ts-expect-error stream must produce bytes',
      'writeFile(handle, {stream:() => new ReadableStream<string>()})'
    ].join('\n')
    files.set(join(import.meta.dirname, name + '-fs.mts').replaceAll('\\', '/'), input)
  }
  const host = ts.createCompilerHost(options)
  const {readFile, fileExists} = host
  host.readFile = path => files.get(path) ?? readFile(path)
  host.fileExists = path => files.has(path) || fileExists(path)
  const program = ts.createProgram([...files.keys()], options, host)
  assert.deepEqual(ts.getPreEmitDiagnostics(program).map(d => ts.formatDiagnostic(d, host)), [])
})
