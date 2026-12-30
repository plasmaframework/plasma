import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createHash} from 'node:crypto'
import fs from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {dirname,join,relative} from 'node:path'
import {createSession} from '../src/session.js'
import {createFsSessionStorage} from '../src/session-storage-fs.js'
import {createSession as original} from 'remix/session'
import {createFsSessionStorage as pinned} from 'remix/session-storage/fs'

async function fixture(t) {
  const dir = await fs.mkdtemp(join(tmpdir(),'plasma-session-fs-'))
  t.after(()=>fs.rm(dir,{force:true,recursive:true}))
  return dir
}

const id = '../outside/😀?'
function location(root, key = id) {
  const hash = createHash('sha256').update(key).digest('hex')
  return join(root,hash.slice(0,2),hash.slice(2))
}

test('disk stores share wire bytes, one-request flash, rotation, damage recovery and constructor failures',async t=>{
  const root = await fixture(t)
  const invalid = join(root,'file')
  await fs.writeFile(invalid,'')
  for (const [make,session,other] of [[pinned,original,createFsSessionStorage],[createFsSessionStorage,createSession,pinned]]) {
    assert.throws(()=>make(invalid),{message:'Path "'+invalid+'" is not a directory'})
    const dir = join(root,make===pinned?'reference':'local','nested')
    const store = make(dir)
    for (const cookie of [null,'',id]) assert.notEqual((await store.read(cookie)).id,cookie)
    const first = session(id)
    assert.equal(await store.save(first),null)
    first.set('__proto__','ok')
    first.flash('notice','once')
    assert.equal(await store.save(first),id)
    const file = location(dir)
    assert.equal(await fs.readFile(file,'utf8'),'[{"__proto__":"ok"},{"notice":"once"}]')
    const second = await other(dir).read(id)
    assert.equal(second.get('notice'),'once')
    assert.equal(second.get('__proto__'),'ok')
    assert.equal(await store.save(second),id)
    assert.equal((await store.read(id)).has('notice'),false)
    await fs.writeFile(file,'{')
    assert.notEqual((await store.read(id)).id,id)
    assert.equal((await make(dir,{useUnknownIds:true}).read(id)).id,id)
    first.regenerateId(true)
    assert.equal(await store.save(first),first.id)
    await assert.rejects(fs.stat(file),{code:'ENOENT'})
    const third = await other(dir).read(first.id)
    third.destroy()
    assert.equal(await store.save(third),'')
    assert.equal(await store.save(third),'')
    assert.notEqual((await store.read(first.id)).id,first.id)
  }
})

test('valid JSON with unconventional slots retains the same ID, enumerable keys and incoming flash',async t=>{
  const root = await fixture(t)
  const file = location(root)
  await fs.mkdir(dirname(file))
  const stores = [pinned(root),createFsSessionStorage(root)]
  for (const raw of ['null','[false]','[{},3]','[[],{}]','["hi",["once"]]',
      '{"0":{"user":"demo"},"1":{"notice":"hello"}}','[null,null,{"unused":true}]']) {
    await fs.writeFile(file,raw)
    const states = await Promise.all(stores.map(store=>store.read(id)))
    const view = s => [s.id,s.dirty,s.size,s.data,s.get('0'),s.get('notice'),s.get('user')]
    assert.equal(states[0].id,id,raw)
    assert.deepEqual(view(states[1]),view(states[0]),raw)
    if (raw.startsWith('["hi"')) {
      assert.deepEqual(states[0].data,[{'0':'h','1':'i'},{}])
      assert.equal(states[0].dirty,true)
      assert.equal(states[0].size,3)
    }
  }
})

test('disk stores report filesystem errors and recover after a shard or record collision',async t=>{
  const root = await fixture(t)
  async function run(make,session,dir) {
    const store = make(dir)
    const file = location(dir), shard = dirname(file)
    const errors = []
    function capture(error) {
      // A failed atomic rename has a unique source name. Compare its
      // stable destination and the actual operation reported to the caller.
      const target = error.dest ?? error.path
      errors.push([error.code,error.errno,error.syscall,target && relative(dir,target)])
      return typeof error.code === 'string' && Number.isInteger(error.errno)
    }
    for (const blocked of ['shard','record']) {
      if (blocked === 'shard') {
        await fs.writeFile(shard,'occupied')
        assert.throws(()=>make(join(shard,'sessions')),capture)
      } else await fs.mkdir(file,{recursive:true})
      const state = session(id)
      state.set('name','before')
      // When an intermediate component is a file, Windows reports ENOENT
      // for open and unlink. Both stores treat those two operations as a
      // missing record. Creating a directory still fails with EEXIST.
      const absent = process.platform === 'win32' && blocked === 'shard'
      if (absent) {
        const missing = await store.read(id)
        assert.notEqual(missing.id,id)
        assert.equal(missing.has('name'),false)
        assert.equal((await make(dir,{useUnknownIds:true}).read(id)).id,id)
      } else {
        await assert.rejects(store.read(id),capture)
      }
      await assert.rejects(store.save(state),capture)
      if (absent) assert.equal(errors.at(-1)[0],'EEXIST')
      state.destroy()
      if (absent) assert.equal(await store.save(state),'')
      else await assert.rejects(store.save(state),capture)
      if (blocked === 'shard') {
        assert.equal(await fs.readFile(shard,'utf8'),'occupied')
        await fs.unlink(shard)
      } else {
        await fs.rmdir(file)
        assert.deepEqual(await fs.readdir(shard),[])
      }
      const recovered = session(id)
      recovered.set('name','after')
      assert.equal(await store.save(recovered),id)
      assert.equal((await store.read(id)).get('name'),'after')
      recovered.destroy()
      assert.equal(await store.save(recovered),'')
      assert.notEqual((await store.read(id)).id,id)
    }
    assert.equal(errors.length,process.platform === 'win32' ? 5 : 7)
    return errors
  }
  const expected = await run(pinned,original,join(root,'reference'))
  assert.deepEqual(await run(createFsSessionStorage,createSession,join(root,'local')),expected)
})

test('save reserves a snapshot and both rotation names, handles a failed predecessor and permits unrelated IDs',
  {timeout:10000},async t=>{
    const root = await fixture(t)
    const store = createFsSessionStorage(root)
    const first = createSession(id)
    first.set('n',0)
    await store.save(first)
    const started = Promise.withResolvers(), resume = Promise.withResolvers()
    const rename = fs.rename
    let blocked = false
    fs.rename = async (from,to)=>{
      if (to === location(root) && !blocked) {
        blocked = true
        started.resolve()
        await resume.promise
        throw Error('rejected replace')
      }
      return rename(from,to)
    }
    try {
      first.set('n',1)
      const failed = assert.rejects(store.save(first),/rejected replace/)
      await started.promise
      first.set('n',2)
      const next = store.save(first)
      first.set('n',3)
      const read = store.read(id)
      const parallel = createSession('parallel')
      parallel.set('ok',true)
      assert.equal(await store.save(parallel),'parallel')
      assert.equal((await store.read('parallel')).get('ok'),true)
      resume.resolve()
      await failed
      assert.equal(await next,id)
      assert.equal((await read).get('n'),2)
      first.regenerateId(true)
      const [saved,previous,current] = await Promise.all([store.save(first),store.read(id),store.read(first.id)])
      assert.equal(saved,first.id)
      assert.notEqual(previous.id,id)
      assert.equal(current.get('n'),3)
      assert(!(await fs.readdir(root,{recursive:true})).some(p=>p.endsWith('.tmp')))
    } finally {
      resume.resolve()
      fs.rename = rename
    }
  })

test('private permissions, retained modes and fail-closed record and shard links',{skip:process.platform==='win32'},async t=>{
  const dir = await fixture(t)
  const root = join(dir,'sessions')
  const store = createFsSessionStorage(root)
  const file = location(root)
  const session = createSession(id)
  session.set('key','safe')
  await store.save(session)
  for (const path of [root,dirname(file),file]) assert.equal((await fs.stat(path)).mode & 0o077,0)
  await fs.chmod(file,0o640)
  await store.save(session)
  assert.equal((await fs.stat(file)).mode & 0o777,0o640)
  const target = join(dir,'target')
  await fs.rename(file,target)
  const bytes = await fs.readFile(target,'utf8')
  for (const kind of ['link','symlink','shard']) {
    if (kind==='shard') {
      await fs.rmdir(dirname(file))
      await fs.symlink(dir,dirname(file),'dir')
    } else await fs[kind](target,file)
    const stale = createSession(id)
    stale.destroy()
    for (const action of [()=>store.read(id),()=>store.save(session),()=>store.save(stale)]) {
      await assert.rejects(action(),/shard|single link/)
    }
    assert.equal(await fs.readFile(target,'utf8'),bytes)
    await fs.unlink(kind==='shard'?dirname(file):file)
  }
})

test('untrusted options cannot opt in to ID reuse and JSON errors leave the original session intact',async t=>{
  const dir = await fixture(t)
  for (const options of [Object.create({useUnknownIds:true}),{useUnknownIds:1}]) {
    assert.notEqual((await createFsSessionStorage(dir,options).read(id)).id,id)
  }
  const store = createFsSessionStorage(dir)
  const valid = createSession('\ufffd')
  valid.set('user','original')
  await store.save(valid)
  const malformed = createSession('\ud800')
  malformed.destroy()
  await assert.rejects(store.read(malformed.id),/Unicode session ID/)
  await assert.rejects(store.save(malformed),/Unicode session ID/)
  assert.equal((await store.read(valid.id)).get('user'),'original')
  const session = createSession(id)
  session.set('n',1)
  await store.save(session)
  session.regenerateId(true)
  session.set('n',1n)
  await assert.rejects(store.save(session),TypeError)
  assert.equal((await store.read(id)).get('n'),1)
})
