import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join, resolve, toNamespacedPath} from 'node:path'
import {pathToFileURL} from 'node:url'
import {test} from 'node:test'
import {pinned,local,here,requireAt} from './ui-fixture.mjs'

const publicFileName = path => path.replaceAll('\\','/').replace(/^[a-z]:/,drive=>drive.toUpperCase())

async function project(t) {
  const directory = await fs.mkdtempDisposable(join(tmpdir(), 'plasma-assets-consumer-'))
  t.after(() => directory.remove())
  const rootDir = await fs.realpath(directory.path)
  await fs.mkdir(join(rootDir,'app'))
  await fs.writeFile(join(rootDir,'app/card.txt'), 'sky')
  await fs.writeFile(join(rootDir,'app/card.css'),
    '.cover { background-image: url("./card.txt?transform=add%3Aa%3Ab&transform=wrap%3A%CF%80") }')
  return {rootDir, allowFiles:['app'], basePath:'/assets', watch:false}
}

async function read(server, href, init) {
  const response = await server.fetch(new Request('https://app.test' + href, init))
  assert.ok(response, href)
  return {
    status:response.status, body:await response.text(), type:response.headers.get('content-type'),
    length:response.headers.get('content-length'), etag:response.headers.get('etag'),
    cache:response.headers.get('cache-control')
  }
}

// Each writer closes before the other server opens its storage. Both see
// the same canonical source path and deployment key on the first version.
async function pipeline(api, options, directory, reopen = false) {
  const cache = api.createFsFileCache({directory,maxEntries:1})
  const steps = [], hits = [], writes = []
  const text = bytes => new TextDecoder().decode(bytes)
  const track = (name, bytes, context) => steps.push([name,bytes.constructor.name,text(bytes),context])
  const files = {
    extensions:[' .TXT '], cacheKey:'files-v1', maxRequestTransforms:2,
    transforms:{
      add:api.defineFileTransform({param:true,extensions:['.txt'],async transform(bytes,ctx) {
        track('add', bytes, ctx)
        return {content:text(bytes) + ctx.param, extension:' .JSON '}
      }}),
      wrap:api.defineFileTransform({param:'optional',extensions:['.json'],transform(bytes,ctx) {
        track('wrap', bytes, ctx)
        return new TextEncoder().encode(JSON.stringify([text(bytes),ctx.param]))
      }})
    },
    globalTransforms:[
      {extensions:['.png'],transform:assert.fail},
      (bytes,ctx) => { track('skip',bytes,ctx); return null },
      {extensions:['.json'],name:'newline',transform(bytes,ctx) {
        track('newline',bytes,ctx)
        return text(bytes) + '\n'
      }}
    ],
    cache:{
      async get(key) {
        const hit = await cache.get(key)
        if (hit) hits.push(key)
        return hit
      },
      async put(key,file) {
        writes.push([key,file.name,file.type,await file.text()])
        return cache.put(key,file)
      }
    }
  }
  const server = api.createAssetServer({...options, fingerprint:true, files})
  try {
    const href = await server.getHref('app/card.txt', {transform:[['add','a:b'], ['wrap','π']]})
    const get = await read(server,href)
    assert.equal(get.status,200)
    assert.equal(get.body,'["skya:b","π"]\n')
    assert.ok(get.etag)
    assert.ok(hits.length)
    if (reopen) {
      assert.deepEqual(steps,[])
      assert.deepEqual(writes,[])
      return {href,get}
    }
    assert.deepEqual(steps.map(row => row[0]),['add','wrap','skip','newline'])
    for (const [, , , context] of steps) {
      assert.equal(context.filePath,publicFileName(join(options.rootDir,'app/card.txt')))
    }
    assert.equal(writes.length,1)
    const head = await read(server,href,{method:'HEAD'})
    const conditional = await read(server,href,{headers:{'if-none-match':get.etag}})
    assert.equal(head.body,'')
    assert.equal(conditional.status,304)
    const css = await read(server,await server.getHref('app/card.css'))
    assert.equal(css.status,200)
    assert.ok(css.body.includes(href), css.body)
    assert.ok(hits.every(key => key === writes[0][0]))
    const plain = await read(server,await server.getHref('app/card.txt'))
    assert.equal(plain.body,'sky')
    assert.equal(writes.length,1, 'a skipped global must not publish a new entry')
    return {href,get,head,conditional,plain,writes,steps}
  } finally { await server.close() }
}

async function failures(api, options) {
  const errors = [], badRequests = [], rejected = [], responses = []
  const failure = new Error('callback fault')
  let cacheFailure, report = true
  const files = {extensions:['.txt'],maxRequestTransforms:2,transforms:{
    require:{param:true,transform:assert.fail},
    unsupported:{extensions:['.png'], transform:assert.fail},
    invalid:{transform:() => ({content:'x',extension:'../bad'})},
    empty:{transform:() => null},
    broken:{async transform(){ throw failure }},
    identity:{transform:bytes => bytes}
  },cache:{
    async get() { if (cacheFailure === 'get') throw failure; return null },
    put() { if (cacheFailure === 'put') throw failure }
  }}
  const server = api.createAssetServer({...options, files, async onError(error) {
    errors.push([error.name,error.code,error === failure,error.cause === failure])
    if (report) return new Response(error.code ?? error.message, {status:422})
  }})
  try {
    const href = await server.getHref('app/card.txt')
    const fetch = name => read(server,href + '?transform=' + name)
    for (const transform of [['require'], ['unknown'], [['identity','extra']], Array(3).fill('identity')]) {
      await assert.rejects(server.getHref('app/card.txt',{transform}), error => {
        rejected.push([error.name,error.message])
        return error instanceof TypeError
      })
    }
    for (const query of ['require','unknown','identity:extra','identity&transform=identity&transform=identity']) {
      const out = await fetch(query)
      assert.equal(out.status,400)
      badRequests.push([out.type,out.body])
    }
    assert.deepEqual(errors,[])
    for (const name of ['unsupported','invalid','empty','broken']) responses.push(await fetch(name))
    for (cacheFailure of ['get','put']) responses.push(await fetch('identity'))
    cacheFailure = undefined
    assert.ok(responses.every(row => row.status === 422))
    report = false
    const fallback = await fetch('broken')
    assert.equal(fallback.status,500)
    const recovered = await fetch('identity')
    assert.equal(recovered.body,'sky')
    return {badRequests,rejected,errors,responses,fallback,recovered}
  } finally { await server.close() }
}

async function consumers(t) {
  const binary = resolve(here,'..',process.env.CARGO_TARGET_DIR ?? 'target','debug',
    process.platform === 'win32' ? 'plasma.exe' : 'plasma')
  await fs.access(binary)
  for (const [name,value] of Object.entries({PLASMA_BINARY:binary,PLASMA_COMPILER_DIR:here})) {
    const previous = process.env[name]
    t.after(() => {
      if (previous === undefined) delete process.env[name]
      else process.env[name] = previous
    })
    process.env[name] = value
  }
  return [requireAt(pinned)('remix/assets'), requireAt(local)('plasma/assets')]
}

test('installed assets exchange persistent transformed files and resolve the same chain in CSS',async t => {
  const [pin,plasma] = await consumers(t)
  assert.deepEqual(Object.keys(plasma).sort(),Object.keys(pin).sort())
  const options = await project(t)
  const first = join(options.rootDir,'first'), second = join(options.rootDir,'second')
  const expected = await pipeline(pin,options,first)
  assert.deepEqual(await pipeline(plasma,options,second), expected)
  const warm = {href:expected.href,get:expected.get}
  assert.deepEqual(await pipeline(plasma,options,first,true),warm)
  assert.deepEqual(await pipeline(pin,options,second,true),warm)
})

test('installed asset failures preserve rejected queries, callbacks, cache failures, fallback and recovery',async t => {
  const [pin,plasma] = await consumers(t)
  const options = await project(t)
  assert.deepEqual(await failures(plasma,options),await failures(pin,options))
})

test('simultaneous transformed fetches share callbacks but keep separate HTTP responses',{timeout:10000},async t=>{
  const [pin,plasma] = await consumers(t)
  const options = await project(t)
  async function run(api) {
    const calls = []
    const file = 'app/card.txt'
    const started = Promise.withResolvers()
    const release = Promise.withResolvers()
    const files = {extensions:['.txt'],transforms:{
      mark:{param:true,async transform(bytes,{param}){
        const text = new TextDecoder().decode(bytes)
        calls.push([text,param])
        if (calls.length===1) {
          started.resolve()
          await release.promise
        }
        return text+param
      }}
    }}
    const server = api.createAssetServer({...options,files,fingerprint:false})
    try {
      const href = await server.getHref(file,{transform:[['mark','a']]})
      const other = await server.getHref(file,{transform:[['mark','b']]})
      const first = read(server,href)
      const head = read(server,href,{method:'HEAD'})
      const second = read(server,href)
      await started.promise
      release.resolve()
      const responses = await Promise.all([first,head,second])
      assert.deepEqual(responses.map(r=>r.body),['skya','','skya'])
      assert.equal(responses[0].etag,responses[2].etag)
      await read(server,other)
      await read(server,href)
      return calls
    } finally { release.resolve(); await server.close() }
  }
  const expected = await run(pin)
  assert.deepEqual(expected,[['sky','a'],['sky','b'],['sky','a']])
  assert.deepEqual(await run(plasma),expected)
})

test('overlapping asset chains share one cache read, complete output and write',{timeout:10000},async t=>{
  const [pin,plasma] = await consumers(t)
  const options = await project(t)
  async function run(api) {
    const trace = []
    const started = Promise.withResolvers(),release = Promise.withResolvers()
    const server = api.createAssetServer({...options,fingerprint:false,files:{
      extensions:['.txt'],maxRequestTransforms:2,
      cache:{
        get(){ trace.push('get') },
        async put(key,file){ trace.push(['put',file.name,await file.text()]) }
      },
      transforms:{
        first:{transform(bytes){trace.push('first');return new TextDecoder().decode(bytes)+'!'}},
        last:{async transform(bytes){
          trace.push('last')
          started.resolve()
          await release.promise
          const prefix = await fs.readFile(join(options.rootDir,'app/card.txt'),'utf8')
          return prefix+':'+new TextDecoder().decode(bytes)
        }}
      }
    }})
    try {
      const href=await server.getHref('app/card.txt',{transform:['first','last']})
      const first=read(server,href)
      await started.promise
      const second=read(server,href)
      release.resolve()
      const both=await Promise.all([first,second])
      assert.deepEqual(both.map(r=>r.body),['sky:sky!','sky:sky!'])
      assert.equal((await read(server,href,{headers:{'If-None-Match':both[0].etag}})).status,304)
      return trace
    } finally { release.resolve(); await server.close() }
  }
  const expected=await run(pin)
  const once=['get','first','last',['put','card.txt','sky:sky!']]
  assert.deepEqual(expected,[...once,...once])
  assert.deepEqual(await run(plasma),expected)
})

test('queued asset callbacks isolate edits, rejection and recovery',{timeout:10000},async t=>{
  const [pin,plasma] = await consumers(t)
  const options = await project(t)
  const name = 'app/card.txt'
  const path = join(options.rootDir,name)
  async function run(api) {
    await fs.writeFile(path,'before')
    const calls=[],errors=[]
    const start=Promise.withResolvers(),release=Promise.withResolvers()
    const files={extensions:['.txt'],transforms:{
      decorate:{param:true,async transform(bytes,{param}){
        const text=new TextDecoder().decode(bytes)
        calls.push([text,param])
        if (text==='before') {start.resolve();await release.promise}
        if (param==='reject') {
          await fs.stat(path)
          throw Error('bad input')
        }
        return text+' '+param
      }}
    }}
    const server=api.createAssetServer({...options,files,fingerprint:false,onError(error){
      errors.push(error.code)
      return new Response('invalid',{status:422})
    }})
    try {
      const href = param=>server.getHref(name,{transform:[['decorate',param]]})
      const [blue,red,reject]=await Promise.all(['blue','red','reject'].map(href))
      const before = read(server,blue)
      await start.promise
      await fs.writeFile(path,'after')
      const after = read(server,blue)
      const changed = read(server,red)
      release.resolve()
      const responses=await Promise.all([before,after,changed])
      assert.deepEqual(responses.map(r=>r.body),['before blue','after blue','after red'])
      const failed=await Promise.all([read(server,reject),read(server,reject)])
      assert.deepEqual(failed.map(r=>r.status),[422,422])
      assert.equal((await read(server,blue)).body,'after blue')
      return {calls:calls.sort(),errors}
    } finally { release.resolve(); await server.close() }
  }
  const expected = await run(pin)
  assert.deepEqual(expected.errors,['FILE_TRANSFORM_FAILED','FILE_TRANSFORM_FAILED'])
  assert.equal(expected.calls.length,5)
  assert.deepEqual(await run(plasma),expected)
})

test('installed transform chains identify an incompatible stage in URL generation and serving',async t=>{
  const [pin,plasma] = await consumers(t)
  const options = await project(t)
  const file = 'app/card.txt'
  async function run(api) {
    const errors = []
    const files = {extensions:['.txt'],transforms:{
      json:{transform:bytes=>({content:JSON.stringify(new TextDecoder().decode(bytes)),extension:'.json'})},
      upper:{extensions:['.txt'],transform:bytes=>new TextDecoder().decode(bytes).toUpperCase()}
    }}
    const describe = error=>[error.name,error.code,error.message]
    const onError = error=>{
      errors.push(describe(error))
      return new Response('Invalid file conversion',{status:422})
    }
    const invalid = {transform:['json','upper']}
    const valid = {transform:['upper','json']}
    for (const fingerprint of [false,true]) {
      const server = api.createAssetServer({...options,fingerprint,files,onError})
      try {
        if (fingerprint) {
          await assert.rejects(server.getHref(file,invalid),error=>{
            errors.push(describe(error))
            return error.code === 'FILE_TRANSFORM_NOT_SUPPORTED'
          })
        } else {
          const failure = await read(server,await server.getHref(file,invalid))
          assert.equal(failure.status,422)
        }
        const recovered = await read(server,await server.getHref(file,valid))
        assert.equal(recovered.status,200)
        assert.equal(recovered.body,'"SKY"')
      } finally { await server.close() }
    }
    assert.equal(errors.length,2)
    return errors
  }
  const expected = await run(pin)
  for (const [, , message] of expected) {
    assert.equal(message,'File transform "upper" does not support .json inputs for '+publicFileName(join(options.rootDir,file)))
  }
  assert.deepEqual(await run(plasma),expected)
})

test('installed getHref distinguishes omitted options from a missing transform list',async t=>{
  const [pin,plasma] = await consumers(t)
  const options = await project(t)
  const file = 'app/card.txt'
  async function run(api) {
    const files = {extensions:['.txt'],transforms:{upper:{transform:bytes=>new TextDecoder().decode(bytes).toUpperCase()}}}
    const server = api.createAssetServer({...options,files})
    try {
      const plain = await server.getHref(file)
      for (const value of [undefined,null,{transform:[]}]) {
        assert.equal(await server.getHref(file,value),plain)
      }
      for (const value of [{},{transform:undefined},{transform:null}]) {
        await assert.rejects(server.getHref(file,value),TypeError)
      }
      // Invalid options are rejected before checking the asset type.
      await assert.rejects(server.getHref('app/unknown.invalid',{}),TypeError)
      const href = await server.getHref(file,{transform:['upper']})
      assert.equal((await read(server,href)).body,'SKY')
      return {plain,href}
    } finally { await server.close() }
  }
  const expected = await run(pin)
  assert.deepEqual(await run(plasma),expected)
})

test('installed asset callbacks cannot strand shutdown or poison the command queue',{timeout:10000}, async t=>{
  const [,plasma] = await consumers(t)
  const options = await project(t)
  const href = '/assets/app/card.txt?transform=wait'
  for (const inside of [false,true]) {
    const started = Promise.withResolvers()
    const files = {extensions:['.txt'],transforms:{
      wait:{async transform(bytes){
        await assert.rejects(server.getAssets(),/re-enter/)
        started.resolve()
        if (inside) await server.close()
        else await new Promise(()=>{})
        return bytes
      }}
    }}
    const server = plasma.createAssetServer({...options,files})
    try {
      await assert.rejects(server.getAssetDetails('a'.repeat(4<<20)),/control frame/)
      await assert.rejects(server.getAssetDetails('app/\ud800.txt'),/Unicode/)
      assert.equal((await read(server,href.split('?')[0])).body,'sky')
      const active = assert.rejects(read(server,href),/closed/)
      const queued = assert.rejects(server.getAssets(),/closed/)
      await started.promise
      if (!inside) await server.close()
      await Promise.all([active,queued,server.close()])
      await assert.rejects(server.getAssets(),/closed/)
    } finally { await server.close() }
  }
})

test('installed asset fingerprint queries preserve thrown cache errors and recover',async t=>{
  const [pin,plasma] = await consumers(t)
  const options = await project(t)
  for (const api of [pin,plasma]) {
    const failure = Error('cache offline')
    let fail = true
    const files = {extensions:['.txt'],transforms:{copy:{transform:b=>b}},cache:{
      get(){ if (fail) throw failure }, put(){}
    }}
    const server = api.createAssetServer({...options,files,fingerprint:true})
    try {
      const href=()=>server.getHref('app/card.txt',{transform:['copy']})
      await assert.rejects(href(), e=>e===failure)
      fail=false
      assert.equal((await read(server,await href())).body,'sky')
    } finally { await server.close() }
  }
})

const clientPath = '/assets/__remix_hmr/client.js'
test('installed asset requests proceed while HMR starts or fails',{timeout:12000},async t=>{
  const [pin,plasma] = await consumers(t)
  const options = await project(t)
  for (const api of [pin,plasma]) {
    const startup = Promise.withResolvers(), fault = Error('channel offline')
    const server = api.createAssetServer({...options,watch:true,files:{extensions:['.txt']},
      hmr:function(){ assert.equal(this,undefined); return startup.promise }})
    try {
      const pending = assert.rejects(read(server,clientPath),error=>error===fault)
      assert.equal((await read(server,'/assets/app/card.txt')).body,'sky')
      startup.reject(fault)
      await pending
      assert.equal((await read(server,'/assets/app/card.txt')).body,'sky')
    } finally {
      startup.reject(fault)
      await assert.rejects(server.close(),error=>error===fault)
    }
  }
})

test('installed HMR tracks modules, isolates watch errors and tears down a late channel',async t=>{
  const [pin,plasma] = await consumers(t)
  const options = await project(t)
  const filePath = join(options.rootDir,'app/card.ts')
  const publicPath = publicFileName(filePath)
  const url = 'https://example.test/watch?space=one%20two&ok=1'
  async function run(api) {
    const startup = Promise.withResolvers()
    let notify
    const trace = [], watched = new Set(), errors = []
    await fs.writeFile(filePath,'export const value = 1; if(import.meta.hot) import.meta.hot.accept()')
    const server = api.createAssetServer({...options,watch:true,hmr:()=>startup.promise})
    const original = console.error
    console.error = (...args)=>errors.push(args.join(' '))
    try {
      const entry = await server.getScriptEntry('app/card.ts')
      startup.resolve({
        url,
        close(){trace.push('close')},
        onFileEvents(handler){ notify=handler; trace.push('subscribe'); return ()=>trace.push('unsubscribe') },
        updateWatchedFiles({add,remove}) {
          for (const file of add) watched.add(file)
          for (const file of remove) watched.delete(file)
          if (add.includes(publicPath)) throw Error('watch unavailable')
        }
      })
      const client = await read(server,clientPath)
      assert.ok(client.body.includes(url))
      assert.ok(client.body.includes('remix/assets@1:/assets'))
      const head = await read(server,clientPath,{method:'HEAD'})
      const script = await server.fetch(new Request('https://app.test'+entry.href,{headers:{'user-agent':'AppleWebKit'}}))
      assert.equal(script.status,200)
      assert.equal(script.headers.get('vary'),'*')
      assert.ok((await script.text()).includes(clientPath))
      assert.ok(watched.has(publicPath))
      assert.ok(errors.some(s=>s.includes('watch unavailable')),JSON.stringify(errors))
      assert.deepEqual(await notify([]),[])
      const events = []
      for (const file of [filePath,publicPath.replace('/app/card.ts','/app\\card.ts')]) {
        await fs.writeFile(filePath,'export const value = '+(events.length+2)+'; if(import.meta.hot) import.meta.hot.accept()')
        const update = await notify([{event:'change',filePath:file}])
        assert.equal(update[0].type,'update')
        assert.deepEqual(update[0].files,[publicPath])
        const payload = update[0].data['remix/assets@1:/assets']
        assert.ok(Number.isSafeInteger(payload.timestamp))
        delete payload.timestamp
        events.push(update)
      }
      if (api===plasma && process.platform==='win32') {
        await fs.writeFile(filePath,'export const value = 4; if(import.meta.hot) import.meta.hot.accept()')
        const [update] = await notify([{event:'change',filePath:toNamespacedPath(filePath)}])
        assert.equal(update.type,'update')
        assert.deepEqual(update.files,[publicPath])
      }
      return {entry,trace,head,events,watched:[...watched].sort()}
    } finally {
      console.error = original
      startup.resolve()
      await server.close()
      await server.close()
      assert.deepEqual(trace,['subscribe','unsubscribe','close'])
    }
  }
  const expected = await run(pin)
  assert.deepEqual(await run(plasma),expected)
})

test('installed metadata decodes nested URL names once without expanding HTTP access',async t=>{
  const [pin,plasma] = await consumers(t)
  const options = {...await project(t),files:{extensions:['.txt']},denyFiles:['app/nested/hidden.txt']}
  const dir = join(options.rootDir,'app/nested')
  await fs.mkdir(dir)
  for(const leaf of ['title.txt','hidden.txt','a%2Fb.txt']) await fs.writeFile(join(dir,leaf),leaf)
  const reference = pin.createAssetServer(options), local = plasma.createAssetServer(options)
  try {
    for(const [path,status] of [
      ['nested%2Ftitle.txt','reachable'],['nested%5ctitle.txt','reachable'],
      ['nested%2F%2ftitle.txt','reachable'],['nested%2fhidden.txt','denied'],
      ['nested%2fmissing.txt','missing'],['nested/a%252Fb.txt','reachable'],
      ['nested//title.txt','reachable'],['nested/%74itle.txt','reachable'],
      ['%2Fnested%2Ftitle.txt','unmapped'],['nested%2F..%2F..%2Foutside.txt','unmapped'],
    ]) {
      const input='/assets/app/'+path
      const details=await reference.getAssetDetails(input)
      assert.equal(details.status,status,input)
      for (const address of [input,'https://cdn.example'+input+'?ignored#fragment']) {
        assert.deepEqual(await reference.getAssetDetails(address),details,address)
        assert.deepEqual(await local.getAssetDetails(address),details,address)
      }
      if (/%2f|%5c/i.test(path)) assert.equal(await local.fetch(new Request('https://cdn.example'+input)),null)
    }
    for(const server of [reference,local]) {
      for(const part of ['%ZZ','%ff','%2','%E2%82']) {
        await assert.rejects(server.getAssetDetails('/assets/app/nested/'+part),{name:'URIError',message:'URI malformed'})
        assert.deepEqual(await server.getAssetDetails('/other/'+part),{status:'unmapped'})
      }
      assert.equal((await server.getAssetDetails('app/card.txt')).status,'reachable')
    }
    assert.deepEqual(await local.getAssetDetails('/assets/app/nested%2f..%2fcard.txt'),{status:'unmapped'})
  } finally { await Promise.all([reference.close(),local.close()]) }
})

test('installed asset inspection resolves URL paths and rejects malformed inputs',async t=>{
  const [pin,plasma] = await consumers(t)
  const options = {...await project(t),files:{extensions:['.txt']}}
  const reference = pin.createAssetServer(options), local = plasma.createAssetServer(options)
  try {
    const target = await reference.getAssetDetails('app/card.txt')
    assert.equal(target.status,'reachable')
    for(const input of [
      'https://assets.example/assets/app/card.txt?v=1#colour',
      'custom://origin/assets/app/card.txt',
      '/assets/app/temp/../card.txt',
      '/assets/app/temp/%2E./card.txt?other',
      pathToFileURL(join(options.rootDir,'app/card.txt')).href+'?x=1#mark',
      join(options.rootDir,'app/card.txt')
    ]){
      assert.deepEqual(await reference.getAssetDetails(input),target,input)
      assert.deepEqual(await local.getAssetDetails(input),target,input)
    }
    const invalid = ['https://','https://example.test:bad/name','file:///assets/app%2Fcard.txt','file:///assets/%ZZ']
    if(process.platform!=='win32')invalid.push('file://remote.invalid/assets/card.txt')
    for(const input of invalid){
      let expected
      await assert.rejects(reference.getAssetDetails(input),error=>{
        expected={name:error.name,message:error.message}
        if(error.code)expected.code=error.code
        return true
      })
      await assert.rejects(local.getAssetDetails(input),expected,input)
    }
    assert.deepEqual(await local.getAssetDetails('app/card.txt'),target)
  } finally { await Promise.all([reference.close(),local.close()]) }
})

test('installed asset lookups report missing files and recover when the source appears',async t=>{
  const [pin,plasma] = await consumers(t)
  const options = {...await project(t),files:{extensions:['.txt']}}
  const reference = pin.createAssetServer(options), local = plasma.createAssetServer(options)
  try {
    for (const [file,source] of [
      ['app/new module.ts','export const name: string = "navy"'],
      ['app/new style.css','.title { color: navy }'],
      ['app/new file.txt','navy']
    ]) {
      const path = join(options.rootDir,file)
      const methods = ['getHref','getPreloads']
      if (file.endsWith('.ts')) methods.push('getScriptEntry','getImportMap')
      for (const method of methods) {
        for (const server of [reference,local]) {
          await assert.rejects(server[method](file),{
            name:'AssetServerCompilationError',code:'FILE_NOT_FOUND',message:'File not found: '+publicFileName(path)
          },method)
        }
      }
      await fs.writeFile(path,source)
      for (const method of methods) {
        assert.deepEqual(await local[method](file),await reference[method](file),method)
      }
      const href = await reference.getHref(file)
      assert.deepEqual(await read(local,href),await read(reference,href))
    }
  } finally { await Promise.all([reference.close(),local.close()]) }
})

test('installed asset lookup distinguishes denial, absence and missing mounts before serving',async t=>{
  const [pin,plasma] = await consumers(t)
  const options = {
    ...await project(t),allowFiles:['app','reviewed'],denyFiles:['app/private.*'],files:{extensions:['.txt']}
  }
  const {rootDir} = options
  for (const dir of ['reviewed','other']) await fs.mkdir(join(rootDir,dir))
  const reference = pin.createAssetServer(options), local = plasma.createAssetServer(options)
  try {
    for (const [ext,contents] of [['ts','export const x: number = 2'],['css','body { color: red }'],['txt','red']]) {
      const methods = ['getHref','getPreloads']
      if (ext==='ts') methods.push('getScriptEntry','getImportMap')
      for (const [base,code] of [
        ['app/private','FILE_NOT_ALLOWED'], ['other/colour','FILE_NOT_ALLOWED'],
        ['reviewed/colour','FILE_OUTSIDE_MOUNTS'], ['reviewed/missing','FILE_NOT_FOUND']
      ]) {
        const file = base + '.' + ext, path = join(rootDir,file)
        if (code!=='FILE_NOT_FOUND') await fs.writeFile(path,contents)
        for (const name of [file,path,pathToFileURL(path).href]) {
          for (const method of methods) {
            const expected = await reference[method](name).then(()=>assert.fail(name),error=>error)
            assert.equal(expected.code,code)
            await assert.rejects(local[method](name),{
              name:expected.name,code,message:expected.message
            },method+' '+name)
          }
        }
        const details = await reference.getAssetDetails(file)
        assert.equal(details.status,base==='app/private'?'denied':'unmapped')
        assert.deepEqual(await local.getAssetDetails(file),details)
        for (const server of [reference,local]) {
          assert.equal(await server.fetch(new Request('https://app.test/assets/'+file)),null)
        }
      }
      const allowed = 'app/colour.'+ext
      await fs.writeFile(join(rootDir,allowed),contents)
      for (const method of methods) assert.deepEqual(await local[method](allowed),await reference[method](allowed))
    }
    const unsupported = [['other/unknown.ext','FILE_NOT_FOUND']]
    if (process.platform !== 'win32') unsupported.push(
      ['reviewed/colour.ts?raw','FILE_NOT_FOUND'], ['other/colour.txt?raw','FILE_NOT_SUPPORTED'])
    for (const [file,code] of unsupported) {
      await fs.writeFile(join(rootDir,file),'literal filename')
      const expected = await reference.getPreloads(file).then(()=>assert.fail(file),error=>error)
      assert.equal(expected.code,code)
      await assert.rejects(local.getPreloads(file),{name:expected.name,code,message:expected.message})
    }
  } finally { await Promise.all([reference.close(),local.close()]) }
})

test('installed script and file lookup distinguish literal hashes, file URL fragments and request queries',async t=>{
  const [pin,plasma] = await consumers(t)
  const options = await project(t)
  const script = join(options.rootDir,'app','colour#chart.ts')
  const text = join(options.rootDir,'app','card.txt')
  const url = path=>pathToFileURL(path).href+'?version=1#section.css'
  await fs.writeFile(script,'export const colour: string = "navy"')
  const files = {extensions:['.txt'],transforms:{upper:{transform:bytes=>new TextDecoder().decode(bytes).toUpperCase()}}}
  async function exercise(api) {
    const server = api.createAssetServer({...options,files})
    try {
      const entry = await server.getScriptEntry(script)
      assert.match(entry.href,/colour%23chart\.ts$/)
      assert.deepEqual(await server.getScriptEntry(url(script)),entry)
      assert.deepEqual(await server.getImportMap(url(script)),entry.importMap)
      assert.deepEqual(await server.getPreloads(url(script)),entry.preloads)
      const href = await server.getHref(url(text),{transform:['upper']})
      const response = await read(server,href)
      assert.equal(response.body,'SKY')
      const js = await read(server,entry.href+'?v=123#fragment')
      assert.match(js.body,/navy/)
      for (const name of [text+'#other',pathToFileURL(text).href.replace('.txt','%2Etxt')]) {
        await assert.rejects(server.getHref(name),{code:'FILE_NOT_SUPPORTED'})
      }
      for (const name of [script+'#other',script+'#other?v=1']) {
        await assert.rejects(server.getScriptEntry(name),TypeError)
        await assert.rejects(server.getImportMap(name),TypeError)
      }
      return {entry,href,response,js}
    } finally { await server.close() }
  }
  const expected = await exercise(pin)
  assert.deepEqual(await exercise(plasma),expected)
})

test('installed Windows namespace prefixes reach the native mount check without weakening denial',async t=>{
  const [pin,plasma] = await consumers(t)
  const options = {...await project(t),files:{extensions:['.txt']},denyFiles:['app/private.txt']}
  const path = join(options.rootDir,'app/card.txt'), denied = join(options.rootDir,'app/private.txt')
  await fs.writeFile(denied,'private')
  const reference = pin.createAssetServer(options), server = plasma.createAssetServer(options)
  try {
    assert.equal(await server.getHref(path),await reference.getHref(path))
    for (const api of [reference,server]) await assert.rejects(api.getHref(denied),{code:'FILE_NOT_ALLOWED'})
    // The pin takes the namespace marker for a query. Plasma accepts the
    // spelling only if the native host can authorise that exact path.
    if (process.platform==='win32') {
      const verbatim = toNamespacedPath(path)
      await assert.rejects(reference.getHref(verbatim),{code:'FILE_NOT_SUPPORTED'})
      assert.equal(await server.getHref(verbatim),await server.getHref(path))
      await assert.rejects(server.getHref(toNamespacedPath(denied)),{code:'FILE_NOT_ALLOWED'})
    } else {
      for (const name of ['\\\\?\\C:\\example\\card.txt','\\\\?\\UNC\\host\\share\\card.txt']) {
        await assert.rejects(reference.getHref(name),{code:'FILE_NOT_SUPPORTED'})
        await assert.rejects(server.getHref(name),{code:'FILE_OUTSIDE_MOUNTS'})
      }
    }
  } finally { await Promise.all([reference.close(),server.close()]) }
})

test('installed inspection and card example enforce file grants and match every public URL',async t=>{
  const [pin,plasma] = await consumers(t)
  const options = await project(t)
  const source = await fs.readFile(join(here,'asset_example.mjs'),'utf8')
  const {rootDir} = options
  await fs.writeFile(join(rootDir,'app/private.txt'),'not for publication')
  await fs.writeFile(join(rootDir,'app/unknown.abcd'),'other')
  await fs.writeFile(join(rootDir,'app/one two.txt'),'2')
  async function run(api,dir) {
    await fs.writeFile(join(dir,'asset_example.mjs'),dir===local?source:source.replace('plasma/assets','remix/assets'))
    const {serveCards}=requireAt(dir)('./asset_example.mjs')
    const cards=serveCards(rootDir)
    const server=api.createAssetServer({...options,denyFiles:['app/private.txt'],files:{extensions:['.txt']}})
    try {
      const href = await cards.href()
      const response = await read(cards,href)
      assert.equal(response.body,'SKY\n')
      assert.equal((await read(cards,'/cards/app/private.txt')).status,404)
      const details = await Promise.all(['app/card.txt','app/private.txt','app/missing.txt','app/unknown.abcd',
        '/assets/app/one%20two.txt',join(rootDir,'app/card.txt'),'unmounted.txt'].map(name=>server.getAssetDetails(name)))
      const items = await server.getAssets()
      assert.ok(items.length>0)
      return {details,items,href,response}
    } finally { await Promise.all([server.close(),cards.close()]) }
  }
  const expected = await run(pin,pinned)
  assert.deepEqual(await run(plasma,local),expected)
})
