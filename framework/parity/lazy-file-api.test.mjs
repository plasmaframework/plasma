import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {test} from 'node:test'
import {setImmediate} from 'node:timers/promises'
import ts from 'typescript'
import * as reference from 'remix/lazy-file'
import * as local from '../src/lazy-file.js'

const eager = {compatibility:'remix-3.5.0'}
const chunks = blob => Array.fromAsync(blob.stream(), part => [...part])

test('public constructors, brands, conversions and coercion errors match the pin', async () => {
  assert.deepEqual(Object.keys(local),Object.keys(reference))
  function methods(api) {
    return Object.values(api).map(fn => [fn.name,fn.length,Reflect.ownKeys(fn.prototype).map(key => {
      const {value,get} = Object.getOwnPropertyDescriptor(fn.prototype,key)
      return [key,value?.length,get?.name]
    })])
  }
  assert.deepEqual(methods(local),methods(reference))
  async function inspect(api) {
    const file = new api.LazyFile(['é'], 'Δ/test.txt', {type:'Text/X',lastModified:1700000000123.5})
    assert.equal(new api.LazyFile([], 'zero', {lastModified:0}).lastModified,0)
    assert.equal(file instanceof api.LazyBlob,false)
    const result = []
    for (const value of [file, file.slice(), new api.LazyBlob(['abc'],{type:'non-ascii-π'})]) {
      assert.equal(value instanceof Blob,false)
      const blob = await value.toBlob()
      assert.ok(blob instanceof Blob && !(blob instanceof File))
      const errors = []
      for (const coerce of [String, v => new Response(v), v => new Blob([v]), v => new FormData().append('x',v)]) {
        assert.throws(() => coerce(value),error => {
          errors.push(error.message)
          return error instanceof TypeError
        })
      }
      result.push([Object.prototype.toString.call(value),Object.entries(value),value.type,blob.type,
        blob.size,await blob.text(),await new Response(value.stream()).text(),errors])
    }
    const form = new FormData()
    form.append('x',await file.toFile())
    const native = form.get('x')
    assert.ok(native instanceof File)
    result.push([native.name,native.lastModified,native.type,await native.text()])
    return result
  }
  assert.deepEqual(await inspect(local),await inspect(reference))
})

test('half-open ranges clamp signed, fractional and unbounded offsets without integer wrapping', () => {
  const offsets = [-Infinity,-99,-3,-1,-0,0.5,1,3,9,100,Infinity,NaN]
  for (const size of [0,1,10,Number.MAX_SAFE_INTEGER]) for (const start of offsets) for (const end of offsets) {
    const range = {start,end}
    assert.deepEqual(local.getIndexes(range,size),reference.getIndexes(range,size))
    assert.equal(local.getByteLength(range,size),reference.getByteLength(range,size))
  }
})

test('mixed parts retain byte views and clip chunks exactly across nested slices', async () => {
  async function observe(api) {
    const data = Uint8Array.of(0,65,66,67,68,69,70,0)
    const parts = ['\ufeffa', new DataView(data.buffer,1,2), new Uint16Array(data.buffer,4,1),
      data.subarray(6,7), Uint8Array.of(255).buffer, new api.LazyBlob(['é',new Blob(['🦀']),'9']),
      new api.LazyFile(['x','y'],'nested'), '!']
    const file = new api.LazyFile(parts,'file',{type:'X/Y'})
    const cut = file.slice(1,-1,'TEXT/X').slice(-10,100)
    parts.length = 0
    data.fill(90,1,7)
    const result = []
    for (const part of [file,cut,file.slice(4,7,'TEXT/X'),file.slice(-100,2),file.slice(11,-5),
      file.slice(10,4),file.slice(4,4),file.slice(0,0),file.slice(-1),file.slice(Infinity),
      new api.LazyBlob(['a','','b']).slice(1,2),new api.LazyBlob(['a','b']).slice(0.5,1.8)]) {
      const bytes = await part.bytes()
      assert.deepEqual(new Uint8Array(await part.arrayBuffer()),bytes)
      result.push([part.type,part.size,await part.text(),bytes,await chunks(part)])
    }
    return result
  }
  assert.deepEqual(await observe(local),await observe(reference))
})

test('direct providers receive absolute offsets on demand and reopen for late reads', async () => {
  async function observe(api) {
    const calls = []
    let data = '0123456789', opened
    const source = {
      get byteLength() { calls.push('length'); return data.length },
      stream(...args) {
        calls.push(args)
        return opened = new Blob([data.slice(...args)]).stream()
      }
    }
    const file = new api.LazyFile(source,'a')
    const cut = file.slice(-9,-1).slice(2,5)
    const range = {start:1,end:3}
    const ranged = new api.LazyBlob(source,{range})
    assert.ok(calls.every(call => call === 'length'))
    const stream = file.stream()
    assert.equal(stream,opened)
    const initial = await new Response(stream).text()
    assert.equal(await cut.text(),'345')
    data = 'ABCDEFGHIJ'
    range.start = 2
    const late = await cut.text()
    const clipped = await ranged.text()
    const blocked = new api.LazyBlob({byteLength:3,stream(){ throw Error('unexpected read') }})
    const nested = new api.LazyBlob([blocked,'a',file,blocked]).slice(5,7)
    return {initial,late,clipped,rangeSize:ranged.size,nested:await nested.text(),calls}
  }
  assert.deepEqual(await observe(local),await observe(reference))
})

test('short, oversized, locked, reader-only and failed sources preserve outcomes and release locks', async () => {
  for (const api of [reference,local]) {
    const failure = new Error('open failed')
    const failed = new api.LazyFile({byteLength:1,stream(){ throw failure }},'x')
    assert.throws(() => failed.stream(),error => error === failure)
    await assert.rejects(failed.toFile(),error => error === failure)
    await assert.rejects(new api.LazyBlob([failed]).text(),error => error === failure)
    const source = (size,stream) => new api.LazyBlob({byteLength:size,stream:() => stream})
    const short = new Blob(['a']).stream()
    Object.defineProperty(short,Symbol.asyncIterator,{value:undefined})
    assert.deepEqual(await source(3,short).bytes(),Uint8Array.of(97,0,0))
    assert.equal(short.locked,false)
    const erroring = new ReadableStream({pull(controller){controller.error(failure)}})
    await assert.rejects(source(1,erroring).arrayBuffer(),error => error === failure)
    assert.equal(erroring.locked,false)
    const locked = new Blob(['a']).stream()
    const owner = locked.getReader()
    await assert.rejects(source(1,locked).text(),TypeError)
    assert.equal(locked.locked,true)
    owner.releaseLock()
    for (const size of [Infinity,-1]) {
      await assert.rejects(new api.LazyBlob({byteLength:size,stream(){throw failure}}).bytes(),RangeError)
    }
    const cancellations = []
    const oversized = new ReadableStream({
      pull(controller){controller.enqueue(Uint8Array.of(1,2))},
      cancel(reason){cancellations.push(reason)}
    },{highWaterMark:0})
    await assert.rejects(source(1,oversized).bytes(),RangeError)
    assert.deepEqual(cancellations,[undefined])
    assert.equal(oversized.locked,false)
  }
})

test('direct cancellation carries the reason and range completion closes an unfinished nested reader', async () => {
  for (const api of [reference,local]) {
    const cancellations = []
    const upstream = new ReadableStream({cancel(reason){cancellations.push(reason)}})
    const reader = new api.LazyFile({byteLength:3,stream:() => upstream},'x').stream().getReader()
    const pending = reader.read()
    const stop = new Error('stop')
    await reader.cancel(stop)
    assert.ok((await pending).done)
    reader.releaseLock()
    assert.equal(cancellations[0],stop)
    const source = new ReadableStream({
      pull(controller){controller.enqueue(Uint8Array.of(1,2,3))},
      cancel(reason){cancellations.push(reason)}
    },{highWaterMark:0})
    const nested = new api.LazyBlob({byteLength:6,stream:() => source})
    assert.deepEqual(await chunks(new api.LazyBlob([nested]).slice(1,2)),[[2]])
    assert.deepEqual(cancellations,[stop,undefined])
    assert.equal(source.locked,false)
  }
})

test('only a trusted finite profile drains a nested part before downstream demand', async () => {
  async function trace(api,options) {
    let count = 0
    const cancelled = []
    const provider = new api.LazyFile({byteLength:6,stream:() => new ReadableStream({
      pull(controller) {
        controller.enqueue(Uint8Array.of(++count))
        if (count === 6) controller.close()
      },
      cancel(reason){cancelled.push(reason)}
    },{highWaterMark:0})},'x')
    const stream = new api.LazyBlob([provider],options).slice().stream()
    await setImmediate()
    const before = count
    const reader = stream.getReader()
    assert.deepEqual((await reader.read()).value,Uint8Array.of(1))
    await setImmediate()
    const after = count
    await reader.cancel('stop')
    return {before,after,cancelled}
  }
  const pin = await trace(reference)
  assert.deepEqual(pin,{before:6,after:6,cancelled:[]})
  assert.deepEqual(await trace(local,eager),pin)
  const bounded = {before:1,after:2,cancelled:['stop']}
  assert.deepEqual(await trace(local),bounded)
  assert.deepEqual(await trace(local,Object.create(eager)),bounded)
  assert.throws(() => new local.LazyFile([],'x',{compatibility:'latest'}),TypeError)
})

test('both Plasma modes interrupt pending nested reads and surface cancellation failures', async () => {
  for (const options of [undefined,eager]) for (const fail of [true,false]) {
    const started = Promise.withResolvers()
    const failure = new Error('cancel failed')
    const stop = new Error('cancelled')
    let reason, opens = 0
    const source = new ReadableStream({
      pull(){started.resolve()},
      cancel(value){reason = value; if (fail) throw failure}
    },{highWaterMark:0})
    const nested = new local.LazyBlob({byteLength:1,stream(){opens++; return source}})
    const reader = new local.LazyFile([nested,nested],'x',options).stream().getReader()
    const pending = reader.read()
    await started.promise
    if (fail) await assert.rejects(reader.cancel(stop),error => error === failure)
    else await reader.cancel(stop)
    assert.equal(reason,stop)
    assert.ok((await pending).done)
    assert.equal(source.locked,false)
    assert.equal(opens,1)
  }
})

test('strict consumers accept byte streams and nested files, and reject invalid inputs and file-only operations on slices', () => {
  const files = new Map()
  for (const pin of [true,false]) {
    const path = resolve(import.meta.dirname,pin ? 'pin.mts' : 'local.mts').replaceAll('\\','/')
    const specifier = pin ? 'remix/lazy-file' : '../src/lazy-file.js'
    const lines = [
      "import {LazyBlob,LazyFile,getByteLength,getIndexes,type ByteRange,type LazyContent,type LazyBlobOptions,type LazyFileOptions} from '" + specifier + "'",
      'const content:LazyContent = {byteLength:5,stream(start,end){return new ReadableStream<Uint8Array<ArrayBuffer>>()}}',
      'const range:ByteRange = {start:-3,end:4}',
      'const indexes:[number,number] = getIndexes(range,getByteLength(range,5))',
      'const opts:LazyBlobOptions = {range,type:"application/octet-stream"}',
      'const options:LazyFileOptions = {...opts,lastModified:0}',
      'const part = new LazyBlob(content,opts)',
      'const file = new LazyFile([part,new Blob(),new LazyFile([],"y"),"x",new DataView(new ArrayBuffer(2))],"x",options)',
      'const source:File = file, path:"" = file.webkitRelativePath, stringify:() => never = file.toString',
      'const cut:LazyBlob = file.slice(0,2,"text/plain")',
      'const blob:Blob = cut, native:File = await file.toFile(), whole:Blob = await cut.toBlob()',
      'const bytes:Uint8Array<ArrayBuffer> = await cut.bytes(), buffer:ArrayBuffer = await file.arrayBuffer()',
      'const stream:ReadableStream<Uint8Array<ArrayBuffer>> = file.stream()',
      '// @ts-expect-error A file requires a name',
      'new LazyFile([])',
      '// @ts-expect-error Use an array of parts',
      'new LazyBlob("data")',
      '// @ts-expect-error Parts must be supported byte sources',
      'new LazyBlob([1])',
      '// @ts-expect-error Providers yield bytes',
      'new LazyBlob({byteLength:1,stream:() => new ReadableStream<string>()})',
      '// @ts-expect-error Both bounds are required',
      'const invalid:ByteRange = {start:1}',
      '// @ts-expect-error File metadata is read-only',
      'file.name = "other"',
      '// @ts-expect-error File slices return blobs',
      'cut.toFile()',
      '// @ts-expect-error Distinct lazy brands',
      'const wrong:LazyBlob = file'
    ]
    if (!pin) lines.push(
      'new LazyFile([part],"x",{compatibility:"remix-3.5.0"})',
      '// @ts-expect-error Only the pinned finite profile is supported',
      'new LazyBlob([part],{compatibility:"latest"})'
    )
    files.set(path,lines.join('\n'))
  }
  const options = {noEmit:true,strict:true,types:[],target:ts.ScriptTarget.ESNext,
    module:ts.ModuleKind.NodeNext,lib:['lib.esnext.d.ts','lib.dom.d.ts','lib.dom.iterable.d.ts']}
  const host = ts.createCompilerHost(options)
  const {fileExists,readFile} = host
  host.fileExists = path => files.has(path) || fileExists(path)
  host.readFile = path => files.get(path) ?? readFile(path)
  const program = ts.createProgram([...files.keys()],options,host)
  assert.deepEqual(ts.getPreEmitDiagnostics(program).map(d => ts.formatDiagnostic(d,host)),[])
})
