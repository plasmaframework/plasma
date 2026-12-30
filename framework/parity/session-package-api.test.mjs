import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {test} from 'node:test'
import ts from 'typescript'
import * as pin from 'remix/session'
import * as pinMemory from 'remix/session-storage/memory'
import * as local from '../src/session.js'
import * as memory from '../src/session-storage-memory.js'

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
function state(session) {
  return {
    ...(session.id === 'original' ? {original:true} : {}),
    deleteId:session.deleteId, dirty:session.dirty, destroyed:session.destroyed,
    data:session.data, size:session.size,
    values:['x','flash','later','empty','__proto__','constructor','missing']
      .map(key => [session.has(key),session.get(key)])
  }
}

test('session exports, arities, getters and secure UUID generation match the pinned paths', () => {
  const shapes = module => Object.entries(module).map(([key,fn]) => [key,fn.length,
    Reflect.ownKeys(fn.prototype).map(member => {
      const {value,get} = Object.getOwnPropertyDescriptor(fn.prototype,member)
      return [member,value?.length,get?.name]
    })])
  assert.deepEqual(shapes(local),shapes(pin))
  assert.deepEqual(shapes(memory),shapes(pinMemory))
  for (const api of [local,pin]) {
    const value = api.createSession()
    assert.ok(value instanceof api.Session)
    const ids = [api.createSessionId(),new api.Session().id,value.id]
    value.regenerateId()
    ids.push(value.id)
    assert.equal(new Set(ids).size,ids.length)
    for (const id of ids) assert.match(id,uuid)
    assert.deepEqual(Object.keys(value),[])
    assert.equal(new api.Session('').id,'')
  }
})

test('incoming and outgoing flash, nullish values, rotations and destroyed-session errors agree at every step', () => {
  function trace(api,initial) {
    const session = api.createSession('original',initial)
    const steps = [state(session)]
    const ids = new Set([session.id])
    for (const [method,...args] of [
      ['flash','later',0],['flash','later','next'],['flash','empty',undefined],['flash','x','after'],
      ['unset','x'],['set','x',0],['set','x',false],['set','x',null],['set','x',''],['set','x',undefined],
      ['unset','missing'],['set','__proto__',{safe:true}],['set','constructor',42],
      ['regenerateId'],['regenerateId',true],['regenerateId',false],['destroy'],['destroy'],
      ['set','x',1],['unset','x'],['flash','x',null],['regenerateId',true]
    ]) {
      const destroyed = session.destroyed
      let result
      try { result = session[method](...args) }
      catch (error) { result = [error.name,error.message] }
      if (destroyed && method !== 'destroy') assert.deepEqual(result,['Error','Session has been destroyed'])
      else assert.equal(result,undefined)
      if (method === 'regenerateId' && !destroyed) {
        assert.match(session.id,uuid)
        assert.ok(!ids.has(session.id))
        ids.add(session.id)
      }
      steps.push([result,state(session)])
    }
    return steps
  }
  for (const initial of [undefined, [null,null], [{x:null},{x:'once',flash:false}],
    [{x:false,empty:undefined},{x:1,flash:null}], [{x:'saved',constructor:1},{}]]) {
    assert.deepEqual(trace(local,initial),trace(pin,initial))
  }
  for (const api of [pin,local]) {
    const source = Object.create({inherited:1})
    Object.defineProperty(source,'hidden',{value:1})
    source.x = 'current'
    const session = new api.Session('original',[source,{}])
    source.x = 'late'
    session.data[0].x = 'changed'
    assert.deepEqual(session.data,[{x:'current'},{}])
    assert.equal(session.dirty,false)
    session.destroy()
    assert.equal(session.dirty,false)
    assert.equal(session.deleteId,undefined)
    const rotated = api.createSession('original')
    rotated.regenerateId(false)
    rotated.destroy()
    assert.equal(rotated.deleteId,'original')
  }
})

test('memory storage rotates unknown IDs by default and uses trusted non-empty IDs only by explicit opt-in', async () => {
  async function check(api,options,input) {
    const store = api.createMemorySessionStorage(options)
    const session = await store.read(input)
    assert.equal(await store.save(session),null)
    if (session.id !== input) assert.match(session.id,uuid)
    return session.id === input
  }
  for (const input of [null,undefined,'','unknown','__proto__','x/y?','not-a-uuid']) {
    for (const options of [undefined,{useUnknownIds:false},{useUnknownIds:true}]) {
      const reused = await check(memory,options,input)
      assert.equal(reused,await check(pinMemory,options,input))
      assert.equal(reused,options?.useUnknownIds === true && !!input)
    }
  }
  // Neither inherited flags nor truthy non-boolean settings can opt in.
  for (const options of [Object.create({useUnknownIds:true}),{useUnknownIds:'false'}]) {
    assert.equal(await check(pinMemory,options,'unknown'),true)
    assert.equal(await check(memory,options,'unknown'),false)
  }
  for (const input of [0,false,{},['id']]) {
    assert.equal(await check(pinMemory,{useUnknownIds:true},input),true)
    assert.equal(await check(memory,{useUnknownIds:true},input),false)
  }
})

test('saving consumes unread flash once, keeps stable records across clock changes and honours null versus empty decisions', async t => {
  let now = 0
  t.mock.method(Date,'now',() => now)
  async function trace(api) {
    now = 0
    const store = api.createMemorySessionStorage()
    const session = await store.read(null)
    const id = session.id
    const steps = [state(session),await store.save(session)]
    session.set('x',false)
    session.flash('x','once')
    session.flash('flash','first')
    steps.push(state(session),await store.save(session) === id,state(session))
    now = 4_000_000_000_000
    const next = await store.read(id)
    assert.equal(next.id,id)
    assert.equal(next.get('x'),false)
    next.unset('x')
    assert.equal(next.get('x'),'once')
    next.flash('later','unread')
    next.set('x','durable')
    steps.push(state(next),await store.save(next) === id)
    now = -10
    const unread = await store.read(id)
    assert.equal(unread.dirty,true)
    steps.push(await store.save(unread) === id)
    const clean = await store.read(id)
    assert.equal(clean.has('later'),false)
    assert.equal(clean.get('x'),'durable')
    steps.push(state(clean),await store.save(clean))
    clean.destroy()
    steps.push(await store.save(clean),await store.save(clean))
    assert.notEqual((await store.read(id)).id,id)
    return steps
  }
  assert.deepEqual(await trace(memory),await trace(pinMemory))
})

test('raw memory saves match pinned late writes, old-ID deletion and destroy after repeated rotation', async () => {
  async function trace(api,mode) {
    const store = api.createMemorySessionStorage()
    const fresh = await store.read(null)
    fresh.set('x','old')
    const id = await store.save(fresh)
    assert.notEqual((await api.createMemorySessionStorage().read(id)).id,id)
    const first = await store.read(id), late = await store.read(id)
    first.set('x','changed')
    if (mode === 'destroy') first.destroy()
    if (mode === 'rotate' || mode === 'retain') first.regenerateId(mode === 'rotate')
    if (mode === 'rotate-destroy') {
      first.regenerateId(true)
      first.regenerateId(false)
      first.destroy()
    }
    const saved = await store.save(first)
    const before = await store.read(id)
    late.set('later','arrived')
    const result = await store.save(late)
    const after = await store.read(id)
    assert.equal(result,id)
    return [saved === id,saved === '',before.id === id,state(before),state(after),
      saved && saved !== id ? state(await store.read(saved)) : undefined]
  }
  for (const mode of ['edit','destroy','rotate','retain','rotate-destroy']) {
    assert.deepEqual(await trace(memory,mode),await trace(pinMemory,mode))
  }
})

test('Plasma isolates nested values at both memory boundaries, including typed bytes, dates and cycles', async () => {
  async function trace(api) {
    const store = api.createMemorySessionStorage()
    const initial = await store.read(null)
    const value = {bytes:Uint8Array.of(1),when:new Date(0),nested:new Map([['x',{n:1}]])}
    value.self = value
    initial.set('value',value)
    const id = await store.save(initial)
    value.bytes[0] = 2
    const next = await store.read(id)
    const copy = next.get('value')
    assert.equal(copy.self,copy)
    copy.when.setTime(2)
    copy.nested.get('x').n = 2
    assert.equal(await store.save(next),null)
    const latest = (await store.read(id)).get('value')
    return [latest.bytes[0],latest.when.getTime(),latest.nested.get('x').n]
  }
  assert.deepEqual(await trace(pinMemory),[2,2,2])
  assert.deepEqual(await trace(memory),[1,0,1])
})

test('an uncloneable save cannot delete a previous record before the caller can recover', async () => {
  for (const api of [pinMemory,memory]) {
    const store = api.createMemorySessionStorage()
    const session = await store.read(null)
    session.set('x','old')
    const id = await store.save(session)
    session.regenerateId(true)
    const fn = () => 1
    session.set('bad',fn)
    if (api === pinMemory) {
      assert.equal(await store.save(session),session.id)
      assert.equal((await store.read(session.id)).get('bad'),fn)
    } else {
      await assert.rejects(store.save(session),{name:'DataCloneError'})
      assert.equal((await store.read(id)).get('x'),'old')
      assert.notEqual((await store.read(session.id)).id,session.id)
      session.unset('bad')
      assert.equal(await store.save(session),session.id)
    }
    assert.notEqual((await store.read(id)).id,id)
  }
})

test('memory snapshots reject shared buffers, views and indirect references before publication', async () => {
  const shared = new SharedArrayBuffer(1)
  const view = new Uint8Array(shared)
  const original = pinMemory.createMemorySessionStorage()
  const source = await original.read(null)
  source.set('bytes',view)
  const id = await original.save(source)
  view[0] = 42
  assert.equal((await original.read(id)).get('bytes')[0],42)

  const store = memory.createMemorySessionStorage()
  const session = await store.read(null)
  for (const value of [shared,view,new Map([[view,0]]),new Set([new DataView(shared)]),new Error('nested',{cause:shared}),
    new WebAssembly.Memory({initial:1,maximum:1,shared:true})]) {
    session.flash('next',{value})
    await assert.rejects(store.save(session),{name:'DataCloneError'})
    assert.notEqual((await store.read(session.id)).id,session.id)
  }
})

test('a failed secure random source never falls back to a predictable ID or marks a Plasma session for deletion', async t => {
  const failure = new Error('no random source')
  t.mock.method(globalThis.crypto,'randomUUID',() => { throw failure })
  for (const [api,storage] of [[pin,pinMemory],[local,memory]]) {
    assert.throws(() => api.createSessionId(),error => error === failure)
    assert.throws(() => new api.Session(),error => error === failure)
    await assert.rejects(storage.createMemorySessionStorage().read('unknown'),error => error === failure)
    const session = api.createSession('original')
    assert.throws(() => session.regenerateId(true),error => error === failure)
    assert.equal(session.id,'original')
    assert.equal(session.dirty,false)
    assert.equal(session.deleteId,api === local ? undefined : 'original')
  }
})

test('strict session consumers match generic key inference, overloads, optional data and storage types', () => {
  const files = new Map()
  for (const pinned of [true,false]) {
    const path = resolve(import.meta.dirname,pinned ? 'pin.mts' : 'local.mts').replaceAll('\\','/')
    const session = pinned ? 'remix/session' : '../src/session.js'
    const storage = pinned ? 'remix/session-storage/memory' : '../src/session-storage-memory.js'
    files.set(path,[
      "import {Session,createSession,createSessionId,type SessionStorage} from '" + session + "'",
      "import {createMemorySessionStorage} from '" + storage + "'",
      'type Values={user:number,project?:string,shared:number}',
      'type Flash={notice:string,shared:string}',
      'const id:string=createSessionId()',
      'const value = new Session<Values,Flash>(id,[{user:1,shared:2},{notice:"hi",shared:"x"}])',
      'const data:[Values,Flash]=value.data',
      'const user:number|undefined=value.get("user"), notice:string|undefined=value.get("notice")',
      'const first:number|undefined=value.get("shared"), absent:undefined=value.get("unknown")',
      'const key:string|undefined=value.deleteId, n:number=value.size',
      'value.set("user",2); value.flash("notice","message"); value.unset("project")',
      'value.has("notice"); value.regenerateId(true); value.destroy()',
      'const inferred=createSession(id,[{x:1},{message:"ok"}])',
      'const amount:number|undefined=inferred.get("x")',
      'const store:SessionStorage=createMemorySessionStorage({useUnknownIds:false})',
      'const state:Session=await store.read(null), result:string|null=await store.save(state)',
      'const custom:SessionStorage={async read(id){return createSession(id ?? undefined)},async save(session){return session.id}}',
      '// @ts-expect-error Values must match the key',
      'value.set("user","name")',
      '// @ts-expect-error A flash-only key cannot be a persistent value',
      'value.set("notice","x")',
      '// @ts-expect-error Persistent-only keys cannot be flashed',
      'value.flash("user",1)',
      '// @ts-expect-error Unknown keys are not allowed by has',
      'value.has("unknown")',
      '// @ts-expect-error Initial session data is a pair',
      'createSession(id,[{one:1}])',
      '// @ts-expect-error Read-only identifier',
      'value.id="different"',
      '// @ts-expect-error Omit the ID to generate one',
      'createSession(null)',
      '// @ts-expect-error Storage requires an explicit ID or null',
      'store.read()',
      '// @ts-expect-error Trust is boolean',
      'createMemorySessionStorage({useUnknownIds:1})',
      '// @ts-expect-error Raw memory storage has no expiry option',
      'createMemorySessionStorage({ttl:30})',
      '// @ts-expect-error The public session module does not export the storage tuple helper',
      "import type {SessionData} from '" + session + "'",
      '// @ts-expect-error The public factory does not re-export its options interface',
      "import type {MemorySessionStorageOptions} from '" + storage + "'"
    ].join('\n'))
  }
  const options = {strict:true,noEmit:true,types:[],target:ts.ScriptTarget.ESNext,
    module:ts.ModuleKind.NodeNext,lib:['lib.esnext.d.ts','lib.dom.d.ts','lib.dom.iterable.d.ts']}
  const host = ts.createCompilerHost(options)
  const {fileExists,readFile} = host
  host.fileExists = path => files.has(path) || fileExists(path)
  host.readFile = path => files.get(path) ?? readFile(path)
  const program = ts.createProgram([...files.keys()],options,host)
  assert.deepEqual(ts.getPreEmitDiagnostics(program).map(d => ts.formatDiagnostic(d,host)),[])
})
