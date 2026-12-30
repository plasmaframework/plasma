import assert from 'node:assert/strict'
import {access,mkdir,mkdtempDisposable,realpath,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {test} from 'node:test'
import {setTimeout as delay} from 'node:timers/promises'
import {here,local,pinned,requireAt} from './ui-fixture.mjs'
import {getInternalChokidarWatcher} from './node_modules/@remix-run/assets/dist/lib/asset-server.js'

async function project(t) {
  const dir=await mkdtempDisposable(join(tmpdir(),'plasma-watch-'))
  t.after(()=>dir.remove())
  const root=await realpath(dir.path)
  await mkdir(join(root,'app'))
  const binary=resolve(here,'..',process.env.CARGO_TARGET_DIR??'target','debug',process.platform==='win32'?'plasma.exe':'plasma')
  await access(binary)
  for(const [key,value] of Object.entries({PLASMA_BINARY:binary,PLASMA_COMPILER_DIR:here})) {
    const previous=process.env[key]
    process.env[key]=value
    t.after(()=>{
      if(previous===undefined)delete process.env[key]
      else process.env[key]=previous
    })
  }
  return root
}

async function until(check,label) {
  const deadline=Date.now()+5000
  while(Date.now()<deadline) {
    const result=await check()
    if(result)return result
    await delay(15)
  }
  assert.fail('No observed change for '+label)
}

const request=path=>new Request('https://example.test/assets/'+path)
async function observe(rootDir,api,hmr) {
  const app=join(rootDir,'app')
  const leaf=join(app,'leaf.ts')
  const write=text=>writeFile(leaf,text)
  await writeFile(join(app,'main.ts'),'import "./middle.ts"; if(import.meta.hot) import.meta.hot.accept()')
  await writeFile(join(app,'middle.ts'),'import "./leaf.ts"')
  await write('export const label="blue"')
  const server=api.createAssetServer({
    rootDir,basePath:'/assets',allowFiles:['app'],hmr,
    watch:{poll:true,pollInterval:10},
    onError:error=>new Response(error.code,{status:422})
  })
  try {
    const get=()=>server.fetch(request('app/main.ts'))
    const first=await get()
    assert.equal(first.status,200)
    const original=await first.text()
    assert.equal(original.includes('/__remix_hmr/client.js'),!!hmr)
    assert.equal(first.headers.get('vary'),null)
    const watcher=getInternalChokidarWatcher(server)
    if(watcher)await until(()=>watcher.getWatched()[app]?.includes('leaf.ts'),'leaf subscription')
    await write('export const label: = "broken"')
    const failed=await until(async()=>{
      const r=await get()
      return r.status===422&&await r.text()
    },'invalid transitive source')
    await write('export const label="orange"')
    const recovered=await until(async()=>{
      const r=await get()
      return r.status===200&&await r.text()
    },'repaired transitive source')
    assert.equal(recovered,original)
    const leafBody=await (await server.fetch(request('app/leaf.ts'))).text()
    assert.match(leafBody,/orange/)
    const entry=await server.getScriptEntry('app/main.ts')
    assert.ok(entry.preloads.every(path=>!path.includes('?t=')))
    if(hmr)await assert.rejects(server.fetch(request('__remix_hmr/client.js')),/hmr must be provided/)
    else assert.equal(await server.fetch(request('__remix_hmr/client.js')),null)
    return {failed,entry,leafBody,original}
  } finally { await server.close() }
}
for(const [name,hmr] of [['local',undefined],['fallback',async()=>undefined]]) {
  test('installed '+name+' watcher invalidates transitive compilation without a live channel',async t=>{
    const root=await project(t)
    const expected=await observe(root,requireAt(pinned)('remix/assets'),hmr)
    assert.deepEqual(await observe(root,requireAt(local)('plasma/assets'),hmr),expected)
  })
}

test('installed local loader observes rapid undo and a byte-identical save',async t=>{
  const rootDir=await project(t)
  const app=join(rootDir,'app'), file=join(app,'live.ts')
  const source=n=>'export const label='+n
  async function observeLoader(api) {
    let revision=1
    const load=(url,context,next)=>{
      const result=next(url)
      return {...result,source:result.source+'\nexport const build='+revision}
    }
    await writeFile(file,source(1))
    const server=api.createAssetServer({rootDir,basePath:'/assets',allowFiles:['app'],
      watch:{poll:true,pollInterval:40},scripts:{loaders:[load]}})
    try {
      const get=async()=>(await server.fetch(request('app/live.ts'))).text()
      const trace=[await get()]
      const watcher=getInternalChokidarWatcher(server)
      if(watcher)await until(()=>watcher.getWatched()[app]?.includes('live.ts'),'loader subscription')
      // Do not sleep between edits. A request can see the changed source
      // before the first local poll and must not hide the following undo.
      for(const n of [22,1,1]){
        revision++
        await writeFile(file,source(n))
        trace.push(await until(async()=>{
          const body=await get()
          return body.includes('build='+revision)&&body
        },'loader revision '+revision))
      }
      return trace
    } finally { await server.close() }
  }
  const expected=await observeLoader(requireAt(pinned)('remix/assets'))
  assert.deepEqual(await observeLoader(requireAt(local)('plasma/assets')),expected)
})

test('installed local watcher revokes and restores dependency grants on lockfile changes',async t=>{
  const rootDir=await project(t)
  for(const name of ['card','detail']) {
    const module=join(rootDir,'node_modules',name)
    await mkdir(module,{recursive:true})
    await writeFile(join(module,'package.json'),JSON.stringify({name,type:'module'}))
    await writeFile(join(module,'index.js'),'export const active=true')
  }
  const lock=join(rootDir,'package-lock.json')
  const manifest=join(rootDir,'node_modules','card','package.json')
  async function compare(api) {
    async function grant(enabled,revision) {
      await writeFile(manifest,JSON.stringify({name:'card',type:'module',dependencies:enabled?{detail:'*'}:{}}))
      await writeFile(lock,JSON.stringify({name:'fixture',revision}))
    }
    await grant(true,0)
    const server=api.createAssetServer({rootDir,basePath:'/assets',allowFiles:['app'],allowPackages:['card'],
      watch:{poll:true,pollInterval:15}})
    const inspect=async()=>(await server.getAssetDetails('node_modules/detail/index.js')).status
    const fetch=async()=>server.fetch(request('npm/detail/index.js'))
    try {
      assert.equal(await inspect(),'reachable')
      const watcher=getInternalChokidarWatcher(server)
      if(watcher)await until(()=>watcher.getWatched()[rootDir]?.includes('package-lock.json'),'manager subscription')
      await grant(false,123)
      await until(async()=>await inspect()==='not-allowed','package revocation')
      assert.equal(await fetch(),null)
      await grant(true,12345)
      await until(async()=>await inspect()==='reachable','package recovery')
      return (await fetch()).text()
    } finally { await server.close() }
  }
  assert.equal(await compare(requireAt(local)('plasma/assets')),await compare(requireAt(pinned)('remix/assets')))
})
