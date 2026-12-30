// The pin runs Chokidar. The installed host checks graph stamps at request
// boundaries. Compare visible checkpoints, without requiring one event per save.
import assert from 'node:assert/strict'
import {access,mkdir,mkdtempDisposable,realpath,rename,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {test} from 'node:test'
import {setTimeout as delay} from 'node:timers/promises'
import {here,local,pinned,requireAt} from './ui-fixture.mjs'
import {getInternalChokidarWatcher} from './node_modules/@remix-run/assets/dist/lib/asset-server.js'

async function fixture(t) {
  const dir = await mkdtempDisposable(join(tmpdir(),'plasma-asset-burst-'))
  t.after(()=>dir.remove())
  const binary = resolve(here,'..',process.env.CARGO_TARGET_DIR??'target','debug',
    process.platform==='win32'?'plasma.exe':'plasma')
  await access(binary)
  for (const [name,value] of Object.entries({PLASMA_BINARY:binary,PLASMA_COMPILER_DIR:here})) {
    const previous = process.env[name]
    process.env[name] = value
    t.after(()=>{
      if (previous===undefined) delete process.env[name]
      else process.env[name] = previous
    })
  }
  const root = await realpath(dir.path)
  for (const folder of ['app','node_modules/card','node_modules/detail']) {
    await mkdir(join(root,folder),{recursive:true})
  }
  return {root,pin:requireAt(pinned)('remix/assets'),plasma:requireAt(local)('plasma/assets')}
}

const request = path => new Request('https://fixture.invalid/assets/'+path)
const revision = n => 'v'+String(n).padStart(3,'0')
const leaf = n => 'import "./theme'+n%3+'.ts";export const label:string="'+revision(n)+'"'
const options = rootDir => ({
  rootDir,basePath:'/assets',allowFiles:['app'],allowPackages:['card'],
  onError:error=>new Response(error.code,{status:422})
})

async function initialise(root) {
  const write = (path,text)=>writeFile(join(root,path),text)
  const manifest = enabled=>JSON.stringify({name:'card',type:'module',dependencies:enabled?{detail:'*'}:{}})
  await write('app/main.ts','import {label} from "./leaf.ts"; console.log(label)')
  for (let i=0;i<3;i++) await write('app/theme'+i+'.ts','console.log("theme'+i+'")')
  await write('app/leaf.ts',leaf(0))
  await write('node_modules/card/package.json',manifest(true))
  await write('node_modules/card/index.js','export const card=1')
  await write('node_modules/detail/package.json','{"name":"detail","type":"module"}')
  await write('node_modules/detail/index.js','export const detail="initial"')
  await write('package-lock.json','{}')
  // Save complete files outside all public mounts, on the same volume.
  const next = join(root,'.next')
  async function save(path,text) {
    await writeFile(next,text)
    const destination = join(root,path)
    // Windows can refuse an atomic replacement while another process
    // has the destination open. Retry only that same staged rename. Never
    // delete the destination, omit a revision or start the next edit early.
    for (let wait=1;;wait*=2) {
      try { return await rename(next,destination) }
      catch (error) {
        if (process.platform!=='win32' || wait>64 ||
            !['EBUSY','EACCES','EPERM'].includes(error.code)) throw error
        await delay(wait)
      }
    }
  }
  async function grant(enabled,n) {
    await save('node_modules/card/package.json',manifest(enabled))
    await save('package-lock.json',JSON.stringify({revision:n}))
  }
  return {save,grant}
}

async function until(label,check) {
  const start = performance.now()
  while (performance.now()-start<7000) {
    if (await check()) return Math.round(performance.now()-start)
    await delay(12)
  }
  assert.fail('No observable '+label+' after atomic saves')
}

async function localBurst(t,root,api,watch,hmr,label) {
  const {save,grant} = await initialise(root)
  const server = api.createAssetServer({...options(root),watch,hmr})
  const entry = ()=>server.getScriptEntry('app/main.ts')
  const get = path=>server.fetch(request(path))
  const details = ()=>server.getAssetDetails('node_modules/detail/index.js')
  const dependency = ()=>get('npm/detail/index.js')
  const timings = []
  async function visible(n) {
    const response = await get('app/leaf.ts')
    const text = await response.text()
    if (response.status!==200 || !text.includes(revision(n))) return false
    assert.ok(text.includes('theme'+n%3+'.ts'))
    const graph = await entry()
    return graph.preloads.includes('/assets/app/theme'+n%3+'.ts')
  }
  async function snapshot(n) {
    const graph = await entry()
    assert.deepEqual(graph.preloads, ['/assets/app/main.ts','/assets/app/leaf.ts','/assets/app/theme'+n%3+'.ts'])
    const response = await get('app/leaf.ts')
    const text = await response.text()
    assert.match(text,new RegExp(revision(n)))
    return {graph,text,etag:response.headers.get('etag')}
  }
  async function burst(start,end) {
    const before = performance.now()
    for (let n=start;n<=end;n++) {
      if (n===16) await grant(false,n)
      if (n===48) await save('node_modules/detail/index.js','export const detail="hidden"')
      if (n===80) {
        await save('node_modules/detail/index.js','export const detail="restored"')
        await grant(true,n)
      }
      const writing = save('app/leaf.ts',leaf(n))
      if (n%7===0 && n<63) {
        // A racing reader can see an older complete module. Its import
        // and its export must describe the very same generation.
        const [,response] = await Promise.all([writing,get('app/leaf.ts')])
        const body = await response.text()
        assert.equal(response.status,200,body)
        const match = /v(\d{3})/.exec(body)
        assert.ok(match,body)
        assert.ok(body.includes('theme'+Number(match[1])%3+'.ts'),body)
      } else await writing
      if (n>31 && n<80 && n%8===0) assert.equal(await dependency(),null)
    }
    timings.push(Math.round(performance.now()-before))
  }
  try {
    const original = await snapshot(0)
    assert.equal((await dependency()).status,200)
    if (label==='pin') await until('pin subscriptions',()=>{
      const subscriptions = getInternalChokidarWatcher(server)?.getWatched()
      return subscriptions?.[root]?.includes('package-lock.json') &&
        subscriptions[join(root,'app')]?.includes('leaf.ts')
    })
    await burst(1,31)
    const revoked = await until('revoked dependency and first graph',async()=>
      (await details()).status==='not-allowed' && await visible(31))
    assert.equal(await dependency(),null)
    await assert.rejects(server.getHref('node_modules/detail/index.js'),{code:'FILE_NOT_ALLOWED'})
    const first = await snapshot(31)
    assert.notEqual(original.etag,first.etag)
    await burst(32,62)
    await save('app/leaf.ts','export const label: = "incomplete"')
    const broken = await until('failed transitive compilation',async()=>(await get('app/main.ts')).status===422)
    const diagnostic = await (await get('app/main.ts')).text()
    assert.ok(diagnostic)
    assert.equal(await dependency(),null)
    await burst(64,95)
    const restored = await until('restored dependency and final graph',async()=>
      (await details()).status==='reachable' && await visible(95))
    const final = await snapshot(95)
    const result = await dependency()
    assert.equal(result.status,200)
    const content = await result.text()
    assert.match(content,/restored/)
    assert.notEqual(final.etag,first.etag)
    assert.deepEqual(await snapshot(95),final)
    t.diagnostic(label+' burst durations '+timings.join('/')+' ms, checkpoint delays '+[revoked,broken,restored].join('/')+' ms')
    return {original,first,final,diagnostic,content}
  } finally { await server.close() }
}

for (const [name,watch,hmr] of [
  ['polling',{poll:true,pollInterval:50},undefined],
  ['channel fallback',{poll:false},async()=>undefined]
]) test('installed '+name+' converges after atomic edits, revocation and failed compilation',{timeout:50000},async t=>{
  const {root,pin,plasma} = await fixture(t)
  const expected = await localBurst(t,root,pin,watch,hmr,'pin')
  assert.deepEqual(await localBurst(t,root,plasma,watch,hmr,'plasma'),expected)
})

function subscription() {
  const handlers = new Set(), watched = new Set(), trace = []
  const channel = {
    url:'/updates',
    onFileEvents(handler) {
      trace.push('subscribe')
      handlers.add(handler)
      return ()=>{trace.push('unsubscribe'); handlers.delete(handler)}
    },
    updateWatchedFiles({add,remove}) {
      for (const path of add) watched.add(path)
      for (const path of remove) watched.delete(path)
    },
    close() { trace.push('close') }
  }
  const publish = async records=>(await Promise.all([...handlers].map(handler=>handler(records)))).flat()
  return {channel,watched,trace,publish}
}

async function channelBurst(root,api) {
  const {save,grant} = await initialise(root)
  const pending = Promise.withResolvers(), stale = subscription(), active = subscription()
  const file = join(root,'app/live.ts').replaceAll('\\','/')
  const lock = join(root,'package-lock.json').replaceAll('\\','/')
  const changes = n => Array.from({length:n},()=>({event:'change',filePath:file}))
  const source = n => 'export const token:string="'+revision(n)+'"; if(import.meta.hot) import.meta.hot.accept()'
  await save('app/live.ts',source(0))
  const earlier = api.createAssetServer({...options(root),hmr:()=>pending.promise})
  let server
  async function writeSeries(start) {
    for (let i=start;i<start+8;i++) await save('app/live.ts',source(i))
  }
  async function wave(start) {
    await writeSeries(start)
    // Two pending notifications can overlap while another series of
    // atomic saves lands. Deliver every edit, not just the last one.
    const [one,two] = await Promise.all([
      active.publish(changes(4)),active.publish(changes(4)),writeSeries(start+8)
    ])
    const tail = await active.publish(changes(8))
    assert.deepEqual([one.length,two.length,tail.length],[4,4,8])
    const updates = [...one,...two,...tail]
    for (const update of updates) {
      assert.equal(update.type,'update')
      assert.deepEqual(update.files,[file])
      const payload = update.data['remix/assets@1:/assets']
      assert.ok(Number.isSafeInteger(payload.timestamp))
      delete payload.timestamp
      assert.equal(payload.updates.length,1)
    }
    const response = await server.fetch(request('app/live.ts'))
    assert.equal(response.status,200)
    const text = await response.text()
    assert.match(text,new RegExp(revision(start+15)))
    return {text,updates}
  }
  async function switchGrant(enabled,n) {
    await grant(enabled,n)
    assert.deepEqual(await active.publish([{event:'change',filePath:lock}]),[])
    const details = await server.getAssetDetails('node_modules/detail/index.js')
    assert.equal(details.status,enabled?'reachable':'not-allowed')
    const response = await server.fetch(request('npm/detail/index.js'))
    if (!enabled) { assert.equal(response,null); return null }
    assert.equal(response.status,200)
    return response.text()
  }
  try {
    await earlier.getScriptEntry('app/live.ts')
    const closing = earlier.close()
    server = api.createAssetServer({...options(root),hmr:()=>active.channel})
    await server.getScriptEntry('app/live.ts')
    // Complete the previous generation's channel after its replacement
    // has registered subscriptions for the same source and lock file.
    pending.resolve(stale.channel)
    await closing
    assert.deepEqual(stale.trace,['close'])
    assert.equal(stale.watched.size,0)
    assert.deepEqual(await stale.publish(changes(3)),[])
    assert.ok(active.watched.has(file) && active.watched.has(lock))
    const first = await wave(1)
    await switchGrant(false,16)
    await save('node_modules/detail/index.js','export const detail="changed"')
    const second = await wave(17)
    assert.equal(await server.fetch(request('npm/detail/index.js')),null)
    const restored = await switchGrant(true,32)
    assert.match(restored,/changed/)
    const third = await wave(33)
    const watched = [...active.watched].sort()
    await server.close()
    await server.close()
    assert.deepEqual(active.trace,['subscribe','unsubscribe','close'])
    assert.deepEqual(await active.publish(changes(3)),[])
    return {first,second,third,restored,watched}
  } finally {
    pending.resolve(stale.channel)
    await Promise.all([earlier.close(),server?.close()])
  }
}

test('overlapping channel batches preserve final bytes and never reuse a stale watcher',{timeout:20000},async t=>{
  const {root,pin,plasma} = await fixture(t)
  const expected = await channelBurst(root,pin)
  assert.deepEqual(await channelBurst(root,plasma),expected)
})
