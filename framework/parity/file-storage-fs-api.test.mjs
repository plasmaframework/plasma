import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import fs from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {test} from 'node:test'
import ts from 'typescript'
import * as reference from 'remix/file-storage/fs'
import * as local from '../src/file-storage-fs.js'
import {LazyFile} from '../src/lazy-file.js'

const stores = [reference.createFsFileStorage, local.createFsFileStorage]
const key = '../album/é/🦀\0'
const file = text => new File([text], '../../' + text, {lastModified:123, type:'text/plain'})
const hash = k => createHash('sha256').update(k).digest('hex')
function paths(root, k = key) {
  const id = hash(k)
  const dir = join(root, id.slice(0, 2))
  return {dir, data:join(dir, id + '.dat'), meta:join(dir, id + '.meta.json')}
}

async function fixture(t) {
  const dir = await fs.mkdtemp(join(tmpdir(), 'plasma-file-store-'))
  t.after(() => fs.rm(dir, {force:true, recursive:true}))
  return join(dir, 'private', 'files')
}

async function clean(root) {
  assert.deepEqual((await fs.readdir(root, {recursive:true})).filter(p => p.endsWith('.upload')), [])
}

test('disk factory, detached methods and wire files interoperate in both directions', async t => {
  assert.deepEqual(Object.keys(local), Object.keys(reference))
  const root = await fixture(t)
  for (const [make, other] of [stores, stores.toReversed()]) {
    const store = make(root)
    const peer = other(root)
    assert.equal(make.length, other.length)
    assert.deepEqual(Object.keys(store), Object.keys(peer))
    for (const method of Object.keys(store)) {
      assert.equal(store[method].length, peer[method].length)
      assert.equal(store[method].constructor.name, 'AsyncFunction')
    }
    const {put, get, has, set, remove} = store
    assert.equal(await has(key), false)
    assert.equal(await get(key), null)
    const {data, meta, dir} = paths(root)
    const blob = new LazyFile(['old'], '../../untrusted', {type:'Text/X', lastModified:123.75})
    const stored = await put(key, blob)
    assert.equal(await stored.text(), 'old')
    if (make === local.createFsFileStorage) assert.ok(stored instanceof LazyFile)
    assert.equal(await fs.readFile(data, 'utf8'), 'old')
    const record = {key, lastModified:123.75, name:blob.name, size:3, type:'Text/X'}
    assert.equal(await fs.readFile(meta, 'utf8'), JSON.stringify(record))
    assert.deepEqual(await peer.list({includeMetadata:true}), {cursor:undefined, files:[record]})
    assert.equal(await (await peer.get(key)).slice(-2).text(), 'ld')
    assert.throws(() => make(data), {message:'Path "' + resolve(data) + '" is not a directory'})
    assert.equal(await set(key, file('new')), undefined)
    assert.equal(await peer.has(key), true)
    assert.equal(await stored.text(), 'new')
    assert.equal(stored.name, blob.name)
    assert.equal(await (await other(root).get(key)).text(), 'new')
    assert.equal(await remove(key), undefined)
    assert.equal(await remove(key), undefined)
    await assert.rejects(fs.stat(dir), {code:'ENOENT'})
  }
})

test('filesystem-order pages use opaque exclusive cursors and filter after the cursor', async t => {
  const root = await fixture(t)
  const [pin, store] = stores.map(make => make(root))
  const keys = ['', '__proto__', key, ...Array.from({length:36}, (_, i) => (i % 3 ? 'a/' : 'b/') + i)]
  for (const [i, k] of keys.entries()) await (i % 2 ? pin : store).set(k, file(String(i)))
  const initial = await store.list()
  assert.equal(initial.files.length, 32)
  assert.equal(initial.cursor, hash(initial.files.at(-1).key))
  const known = initial.cursor
  for (const api of [pin, store]) {
    const opts = {prefix:'a/', limit:2, includeMetadata:true}
    const pending = api.list(opts)
    opts.prefix = 'missing'
    assert.deepEqual(await pending, await pin.list({prefix:'a/', limit:2, includeMetadata:true}))
  }
  for (const options of [undefined, {cursor:'absent'}, {limit:0}, {cursor:known, limit:0},
    {cursor:known, prefix:'a/'}, {prefix:'a/', limit:3.5}, {prefix:'b/', includeMetadata:true},
    {limit:Infinity}, {limit:-1}, {limit:NaN}, {includeMetadata:true, limit:1}]) {
    assert.deepEqual(await store.list(options), await pin.list(options))
  }
  const rows = []
  let cursor
  do {
    const options = {cursor, prefix:'a/', limit:5, includeMetadata:true}
    const page = await store.list(options)
    assert.deepEqual(page, await pin.list(options))
    rows.push(...page.files.map(row => row.key))
    cursor = page.cursor
    if (cursor !== undefined) assert.equal(cursor, hash(rows.at(-1)))
    assert.ok(rows.length <= keys.length)
  } while (cursor !== undefined)
  assert.deepEqual(rows.sort(), keys.filter(k => k.startsWith('a/')).sort())
  await store.remove(initial.files.at(-1).key)
  assert.deepEqual(await store.list({cursor:known}), {cursor:undefined, files:[]})
})

test('multi-megabyte sources stream with backpressure and supply their metadata only on completion', async t => {
  for (const make of stores) {
    const root = await fixture(t)
    const store = make(root)
    const {dir} = paths(root)
    const length = 131073
    let count = 0, done = false
    const source = {
      get size() { throw Error('must measure the actual upload') },
      get name() { assert.equal(done, true); return 'late' },
      get lastModified() { assert.equal(done, true); return 0 },
      get type() { assert.equal(done, true); return 'upload/custom' },
      arrayBuffer() { throw Error('must not buffer the input') },
      stream() {
        return new ReadableStream({async pull(c) {
          const path = (await fs.readdir(dir)).find(p => p.endsWith('.upload'))
          assert.equal((await fs.stat(join(dir, path))).size, length * count)
          if (count === 32) { done = true; c.close() }
          else c.enqueue(new Uint8Array(length).fill(++count))
        }}, {highWaterMark:0})
      }
    }
    const stored = await store.put(key, source)
    assert.deepEqual([stored.size, stored.name, stored.type, stored.lastModified],
      [32 * length, 'late', 'upload/custom', 0])
    assert.deepEqual(await stored.slice(length - 2, length + 2).bytes(), Uint8Array.of(1, 1, 2, 2))
    assert.deepEqual(await stored.slice(-2).bytes(), Uint8Array.of(32, 32))
    await clean(root)
  }
})

test('reentrant reads observe the old value and failed uploads discard private staging files', {timeout:5000}, async t => {
  for (const make of stores) {
    const root = await fixture(t)
    const store = make(root)
    await store.set(key, file('original'))
    const failure = new DOMException('client gone', 'AbortError')
    const source = {name:'new', type:'', lastModified:0, stream() {
      let first = true
      return new ReadableStream({async pull(c) {
        if (!first) throw failure
        first = false
        const previous = await store.get(key)
        c.enqueue(await previous.bytes())
      }}, {highWaterMark:0})
    }}
    for (const failed of [source, {...source, stream() {throw failure}},
      {...source, stream:() => new Blob(['late']).stream(), get name() {throw failure}}]) {
      await assert.rejects(store.put(key, failed), error => error === failure)
      assert.equal(await (await store.get(key)).text(), 'original')
      await clean(root)
    }
  }
})

test('has checks the sidecar, malformed JSON is reported and missing content is absent', async t => {
  const root = await fixture(t)
  const pair = stores.map(make => make(root))
  const {data, meta} = paths(root)
  await pair[0].set(key, file('body'))
  await fs.unlink(data)
  for (const store of pair) {
    assert.equal(await store.has(key), true)
    assert.equal(await store.get(key), null)
  }
  await fs.writeFile(meta, '{')
  for (const store of pair) {
    await assert.rejects(store.get(key), SyntaxError)
    await assert.rejects(store.list(), SyntaxError)
  }
  await pair[1].remove(key)
  assert.deepEqual(await fs.readdir(root), [])
})

test('second rename failure leaves newly published bytes and old metadata, without temporary files', async t => {
  const rename = fs.rename
  const failure = Error('sidecar unavailable')
  t.mock.method(fs, 'rename', (from, to) => {
    if (to.endsWith('.meta.json') && from.endsWith('.upload') && fail) throw failure
    return rename(from, to)
  })
  let fail = false
  for (const make of stores) {
    const root = await fixture(t)
    const store = make(root)
    await store.set(key, file('old'))
    fail = true
    await assert.rejects(store.set(key, file('replacement')), e => e === failure)
    fail = false
    const result = await store.get(key)
    assert.equal(result.name, file('old').name)
    assert.equal(await result.text(), 'replacement')
    assert.deepEqual((await store.list({includeMetadata:true})).files[0], {
      key, name:file('old').name, lastModified:123, size:3, type:'text/plain'
    })
    await clean(root)
  }
})

test('Plasma lookup and listing wait for both renames on a shared store', {timeout:5000}, async t => {
  const root = await fixture(t)
  const store = local.createFsFileStorage(root)
  await store.set(key, file('before'))
  const {meta} = paths(root)
  const rename = fs.rename
  const gap = Promise.withResolvers(), resume = Promise.withResolvers()
  t.mock.method(fs, 'rename', async (from, to) => {
    if (to === meta) {
      gap.resolve()
      await resume.promise
    }
    return rename(from, to)
  })
  const saving = store.set(key, file('after'))
  await gap.promise
  const inspect = t.mock.method(fs, 'lstat')
  const scan = t.mock.method(fs, 'opendir')
  const reading = store.get(key)
  const listing = store.list({includeMetadata:true})
  try {
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(inspect.mock.callCount(), 0)
    assert.equal(scan.mock.callCount(), 0)
  } finally {
    resume.resolve()
  }
  await saving
  const value = await reading
  assert.equal(value.name, file('after').name)
  assert.equal(await value.text(), 'after')
  assert.equal((await listing).files[0].name, value.name)
})

test('replacement preserves distinct data and metadata modes, including a missing data file',
  {skip:process.platform === 'win32'}, async t => {
    for (const make of stores) {
      const root = await fixture(t)
      const store = make(root)
      const {data, meta} = paths(root)
      await store.set(key, file('first'))
      if (make === local.createFsFileStorage) {
        for (const path of [data, meta]) {
          assert.equal((await fs.stat(path)).mode & 0o777, 0o600 & ~process.umask())
        }
      }
      await fs.chmod(data, 0o640)
      await fs.chmod(meta, 0o600)
      await store.set(key, file('second'))
      assert.equal((await fs.stat(data)).mode & 0o777, 0o640)
      assert.equal((await fs.stat(meta)).mode & 0o777, 0o600)
      await fs.unlink(data)
      await store.set(key, file('third'))
      assert.equal((await fs.stat(data)).mode & 0o777, 0o600)
    }
  })

test('Plasma rechecks permissions and rejects blockers introduced by the upload', async t => {
  const root = await fixture(t)
  const store = local.createFsFileStorage(root)
  const {dir, data, meta} = paths(root)
  await store.set(key, file('original'))
  const replacement = action => ({name:'new', type:'', lastModified:1, stream() {
    return new ReadableStream({async pull(c) {
      await action()
      c.enqueue(Uint8Array.of(65))
      c.close()
    }})
  }})
  if (process.platform !== 'win32') {
    await fs.chmod(data, 0o644)
    await store.set(key, replacement(() => fs.chmod(data, 0o600)))
    assert.equal((await fs.stat(data)).mode & 0o777, 0o600)
    await store.set(key, file('original'))
    await assert.rejects(store.set(key, replacement(async () => {
      const path = join(dir, (await fs.readdir(dir)).find(p => p.endsWith('.upload')))
      await fs.unlink(path)
      await fs.writeFile(path, 'changed')
    })), /staging file changed/)
    assert.equal(await fs.readFile(data, 'utf8'), 'original')
    await clean(root)
  }
  await assert.rejects(store.set(key, replacement(async () => {
    await fs.unlink(meta)
    await fs.mkdir(meta)
  })), /regular storage file/)
  assert.equal(await fs.readFile(data, 'utf8'), 'original')
  await clean(root)
})

test('Plasma guards link destinations and shards, ambiguous keys and invalid metadata', async t => {
  const root = await fixture(t)
  const store = local.createFsFileStorage(root)
  const {dir, data, meta} = paths(root)
  await store.set('\ufffd', file('safe'))
  await assert.rejects(store.set('\ud800', file('overwrite')), TypeError)
  await assert.rejects(store.remove('\udfff'), TypeError)
  assert.equal(await (await store.get('\ufffd')).text(), 'safe')
  await store.set(key, file('original'))
  const bytes = await fs.readFile(meta, 'utf8')
  await fs.writeFile(meta, JSON.stringify({...JSON.parse(bytes), key:'other'}))
  await assert.rejects(store.get(key), /Invalid storage metadata/)
  await fs.writeFile(meta, '{}')
  await assert.rejects(store.list(), /Invalid storage metadata/)
  await fs.writeFile(meta, bytes)
  if (process.platform === 'win32') return
  const saved = join(root, 'saved')
  for (const path of [data, meta, dir]) {
    await fs.rename(path, saved)
    for (const link of path === dir ? [fs.symlink] : [fs.symlink, fs.link]) {
      await link(saved, path)
      await assert.rejects(store.get(key), /Expected a (regular storage file|storage directory)/)
      await assert.rejects(store.set(key, file('unsafe')))
      await assert.rejects(store.remove(key))
      await fs.unlink(path)
    }
    await fs.rename(saved, path)
    assert.equal(await (await store.get(key)).text(), 'original')
    await clean(root)
  }
})

test('strict consumers infer stored LazyFiles and metadata for both factories', () => {
  const files = new Map()
  for (const [label, spec, lazy] of [['pin','remix/file-storage/fs','remix/lazy-file'],
    ['local','../src/file-storage-fs.js','../src/lazy-file.js']]) {
    const source = [
      "import {createFsFileStorage} from '" + spec + "'",
      "import type {LazyFile} from '" + lazy + "'",
      'const store = createFsFileStorage("private")',
      'const value: LazyFile = await store.put("new", new File([], "name"))',
      'const maybe: LazyFile | null = await store.get("key")',
      'const count: number = (await store.list({includeMetadata:true})).files[0].size',
      'const empty: void = await store.set("copy", value)',
      '// @ts-expect-error storage directory is a path',
      'createFsFileStorage(new URL("file:///tmp"))',
      '// @ts-expect-error a bare Blob has no name or timestamp',
      'store.set("key", new Blob())',
      '// @ts-expect-error omitted metadata returns keys only',
      'const bad: string = (await store.list()).files[0].name',
      '// @ts-expect-error missing entries return null',
      'const absent: LazyFile = await store.get("key")'
    ].join('\n')
    files.set(join(import.meta.dirname, label + '-disk.mts').replaceAll('\\', '/'), source)
  }
  const options = {strict:true, noEmit:true, target:ts.ScriptTarget.ESNext, module:ts.ModuleKind.NodeNext, types:[]}
  const host = ts.createCompilerHost(options)
  const {fileExists, readFile} = host
  host.fileExists = path => files.has(path) || fileExists(path)
  host.readFile = path => files.get(path) ?? readFile(path)
  const program = ts.createProgram([...files.keys()], options, host)
  assert.deepEqual(ts.getPreEmitDiagnostics(program).map(d => ts.formatDiagnostic(d, host)), [])
})
