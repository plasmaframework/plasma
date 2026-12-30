// Faults affect only the adapter under test in this isolated test process. All
// successful filesystem operations still use real files in a disposable root.
import assert from 'node:assert/strict'
import {test} from 'node:test'
import fs from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createFsSessionStorage as pinned} from 'remix/session-storage/fs'
import {createFsSessionStorage as plasma} from '../src/session-storage-fs.js'
import {createSession} from 'remix/session'

for (const [name,createFsSessionStorage] of Object.entries({pinned,plasma})) {
async function fixture(t) {
  const dir=await fs.mkdtemp(join(tmpdir(),'plasma-session-locks-'))
  t.after(()=>fs.rm(dir,{recursive:true,force:true}))
  const store=createFsSessionStorage(dir)
  const session=createSession('fixture')
  session.set('key','before')
  await store.save(session)
  session.set('key','after')
  return {dir,store,session}
}

test(name+' store retries only Windows renames and unlinks of busy files',async t=>{
  const schedule=[10,20,40,80,160,320,640]
  const platform=Object.getOwnPropertyDescriptor(process,'platform')
  for(const method of ['rename','unlink','readFile','open'])for(const os of ['win32','linux']){
    for(const code of ['EPERM','EACCES','EBUSY','EIO'])for(const failures of [1,7,8]){
      const {dir,store,session}=await fixture(t)
      if(method==='unlink')session.destroy()
      const real=fs[method],sleep=globalThis.setTimeout
      const delays=[],sources=new Set()
      let attempts=0,error
      try{
        Object.defineProperty(process,'platform',{...platform,value:os})
        globalThis.setTimeout=(resume,delay)=>{delays.push(delay);queueMicrotask(resume)}
        fs[method]=async (...args)=>{
          sources.add(args[0])
          if(++attempts<=failures)throw Object.assign(Error('File in use'),{code})
          return real(...args)
        }
        try{
          if(method==='readFile')await store.read('fixture')
          else await store.save(session)
        }catch(e){error=e.code}
      }finally{
        fs[method]=real
        globalThis.setTimeout=sleep
        Object.defineProperty(process,'platform',platform)
      }
      const retry=os==='win32'&&['unlink','rename'].includes(method)&&code!=='EIO'
      const expected=retry?schedule.slice(0,failures):[]
      const label=[method,os,code,failures].join(' ')
      assert.deepEqual(delays,expected,label)
      assert.equal(attempts,1+expected.length,label)
      assert.equal(sources.size,1,label)
      assert.equal(error,expected.length===failures?undefined:code,label)
      const state=await store.read('fixture')
      assert.equal(state.get('key'),error?'before':method==='unlink'?undefined:'after',label)
      assert(!(await fs.readdir(dir,{recursive:true})).some(p=>p.endsWith('.tmp')))
    }
  }
})

// Keep one real reader on the previous inode. The adapter should still let
// a second request look up the ID, replace it and delete the replacement.
test(name+' open session reader retains its snapshot without delaying other requests', {
  skip: process.platform === 'win32',
  timeout: 10000,
}, async t => {
  const {dir, store, session} = await fixture(t)
  const opened = Promise.withResolvers(), release = Promise.withResolvers()
  const read = fs.readFile
  let held = false
  fs.readFile = async (path, options) => {
    const handle = typeof path === 'object' && typeof path?.readFile === 'function'
    if (held || (!handle && !path.startsWith(dir))) return read(path, options)
    held = true
    const fd = handle ? path : await fs.open(path, 'r')
    try {
      opened.resolve()
      await release.promise
      return await fd.readFile(options)
    } finally { if (!handle) await fd.close() }
  }
  const first = store.read('fixture')
  try {
    await opened.promise
    assert.equal((await store.read('fixture')).get('key'), 'before')
    await store.save(session)
    assert.equal((await store.read('fixture')).get('key'), 'after')
    session.destroy()
    await store.save(session)
    assert.notEqual((await store.read('fixture')).id, 'fixture')
    assert.deepEqual((await fs.readdir(dir, {recursive: true})).filter(p => p.length > 2), [])
  } finally {
    fs.readFile = read
    release.resolve()
    assert.equal((await first).get('key'), 'before')
  }
})
}
