import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import fs from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {test} from 'node:test'
import {pinned,local,here,requireAt} from './ui-fixture.mjs'

async function compare(t, sources, run) {
  const binary = resolve(here,'..',process.env.CARGO_TARGET_DIR ?? 'target','debug',
    process.platform === 'win32' ? 'plasma.exe' : 'plasma')
  await fs.access(binary)
  for (const [key,value] of Object.entries({PLASMA_BINARY:binary, PLASMA_COMPILER_DIR:here})) {
    const original = process.env[key]
    process.env[key] = value
    t.after(() => {
      if (original === undefined) delete process.env[key]
      else process.env[key] = original
    })
  }
  const dir = await fs.mkdtempDisposable(join(tmpdir(),'plasma-script-host-'))
  t.after(() => dir.remove())
  const rootDir = await fs.realpath(dir.path)
  await fs.mkdir(join(rootDir,'app'))
  for (const [name,source] of Object.entries(sources)) {
    await fs.writeFile(join(rootDir,'app',name + '.ts'),source)
  }
  const options = {rootDir,allowFiles:['app'],denyFiles:['app/private.ts'],basePath:'/build',watch:false}
  const expected = await run(requireAt(pinned)('remix/assets'),options)
  const actual = await run(requireAt(local)('plasma/assets'),options)
  assert.deepEqual(actual,expected)
  return actual
}

const request = (href, init) => new Request('https://app.test' + href,init)
async function read(server, href, init) {
  const res = await server.fetch(request(href,init))
  assert.ok(res, href)
  return {status:res.status,body:await res.text(),headers:Object.fromEntries(res.headers)}
}

async function graph(api, options) {
  const calls = {}
  function track(stage,url,context) {
    const records = calls[context.moduleUrl] ??= []
    records.push({stage,url,context:structuredClone(context)})
  }
  function inner(url,context,next) {
    track('inner',url,context)
    const result = next(url)
    assert.equal(typeof result.source,'string')
    assert.doesNotMatch(result.source,/: string|: number/)
    return {...result,source:result.source.replace('before','inside')}
  }
  function outer(url,context,next) {
    track('outer',url,context)
    if (url.endsWith('/palette.ts')) {
      const source = new TextEncoder().encode('export const colour = "blue"').buffer
      return {shortCircuit:true,format:'module',source}
    }
    if (!url.endsWith('/main.ts')) return next(url)
    const result = next(url,{importAttributes:{stage:'paint'}})
    const source = [
      'import {colour} from "./palette.ts";',
      'import {size} from "./size.ts";',
      result.source.replace('inside','after 🎨'),
      'export const description = colour + size;'
    ].join('\n')
    // Exercise both ends of a byte view backed by a larger allocation.
    return {...result,source:Buffer.from('#' + source + '#').subarray(1,-1)}
  }
  const server = api.createAssetServer({...options,fingerprint:true,scripts:{loaders:[inner,outer]}})
  try {
    const name = 'app/main.ts'
    const entry = await server.getScriptEntry(name)
    assert.equal(entry.href,await server.getHref(name))
    assert.match(entry.href,/\/main\.@.+\.ts$/)
    assert.deepEqual(entry.preloads,await server.getPreloads(name))
    assert.deepEqual(entry.importMap,await server.getImportMap([name]))
    assert.equal(entry.preloads.length,3)
    assert.equal(entry.preloads[0],entry.href)
    const get = await read(server,entry.href)
    assert.match(get.body,/after 🎨/)
    assert.doesNotMatch(get.body,/before|inside/)
    const dependencies = []
    for (const href of entry.preloads.slice(1)) dependencies.push(await read(server,href))
    assert.ok(dependencies.some(row => row.body.includes('"blue"')))
    const head = await read(server,entry.href,{method:'HEAD'})
    const conditional = await read(server,entry.href,{headers:{'If-None-Match':get.headers.etag}})
    assert.equal(head.body,'')
    assert.equal(conditional.status,304)
    assert.equal(await server.fetch(request('/build/app/main.ts')), null)
    assert.equal(await server.fetch(request(entry.href,{method:'POST'})), null)
    const preloads = await server.getPreloads([name,'app/size.ts'])
    const map = await server.getImportMap([name,'app/size.ts'])
    // Borrowers may change an entry without affecting future requests.
    const original = structuredClone(entry)
    entry.preloads.length = 0
    entry.importMap.imports.unrelated = '/must-not-persist'
    assert.deepEqual(await server.getScriptEntry(name),original)
    return {entry:original,preloads,map,get,dependencies,head,conditional,calls}
  } finally { await server.close() }
}

test('installed script loaders transform compiled TypeScript, short-circuit imports and produce fingerprinted graphs', t =>
  compare(t,{
    main:'export const title: string = "before"',
    size:'export const size: number = 12',
    palette:'export const colour: string = "unused"'
  },graph))

test('package sideEffects patterns control conditional export rewrites and import map fingerprints', t =>
  compare(t,{
    main:'import {colour} from "palette"; export const swatch = colour',
    hidden:'import "palette/private"'
  },async (api,options)=>{
    const pkg=join(options.rootDir,'node_modules/palette')
    await fs.mkdir(join(pkg,'lib'),{recursive:true})
    await fs.writeFile(join(pkg,'lib/index.js'),'export {colour} from "./value.js"; export {hook} from "./hook1.js"')
    await fs.writeFile(join(pkg,'lib/hook1.js'),'export const hook = 1')
    await fs.writeFile(join(pkg,'private.js'),'throw Error("wrong export")')
    const manifest={name:'palette',type:'module',exports:{'.':{browser:'./lib/index.js',default:'./private.js'}}}
    const file='app/main.ts'
    async function build(sideEffects,keep,colour='blue',previous) {
      // Production servers own immutable graphs. Start a new one after a
      // manifest or source edit, keeping the same package and public URLs.
      await fs.writeFile(join(pkg,'package.json'),JSON.stringify({...manifest,sideEffects}))
      await fs.writeFile(join(pkg,'lib/value.js'),'export const colour = '+JSON.stringify(colour))
      const server=api.createAssetServer({...options,allowPackages:['palette'],fingerprint:true})
      try {
        const entry=await server.getScriptEntry(file)
        assert.equal(entry.preloads.length,keep?4:2,JSON.stringify(sideEffects))
        assert.deepEqual(await server.getPreloads(file),entry.preloads)
        const map=await server.getImportMap(file)
        assert.deepEqual(map,entry.importMap)
        map.imports.invalid='/not-cached'
        assert.deepEqual(await server.getImportMap([file]),entry.importMap)
        const modules=await Promise.all(entry.preloads.map(href=>read(server,href)))
        assert.ok(modules.every(res=>res.status===200))
        if(previous){
          const [main,leaf]=previous.entry.preloads
          assert.equal(entry.href,main)
          assert.notEqual(entry.preloads[1],leaf)
          assert.equal(await server.fetch(request(leaf,{headers:{'If-None-Match':'*'}})),null)
          await assert.rejects(server.getScriptEntry('app/hidden.ts'),{code:'IMPORT_RESOLUTION_FAILED'})
        }
        return {entry,modules}
      } finally { await server.close() }
    }
    const compact=await build(['lib/hook[2-4].js'],false)
    const changed=await build(['lib/hook[2-4].js'],false,'gold',compact)
    const rows=[compact,changed]
    for(const [patterns,keep] of [
      [['lib/hook[0-4].js'],true], [['**/@(setup|install).js'],false],
      [['**/@(install|hook1).js'],true], [['**/!(index|hook1).js'],false],
      [['!**/*.js'],false], [['!**/*.css'],true], [['!!lib/*.css'],false],
      [['!**/*.js','./lib/hook1.js'],true],
      [['./lib'],false], [['./lib/**'],true], [['./hook1.js'],false], [['hook1.js'],true],
      [['**/*.css',null],true]
    ]) rows.push(await build(patterns,keep))
    return rows
  }))

test('package sideEffects complements preserve registration modules and literal path boundaries', async t=>{
  // Each package has an unused branch with an observable registration.
  // The decision applies to both skipped modules, the barrel and the hook.
  const cases=[
    ['!lib//*.js',true], ['!lib/./*.js',true],
    ['!lib/[hi]*.js',false], ['!lib/[i]*.js',true], ['!lib/[h-i]*.js',false],
    ['!lib/[^a]*.js',false], ['!lib/[^h]*.js',true],
    ['lib/[a-z0-9]+.js',true], ['!lib/[a-z0-9]+.js',false],
    ['!lib/(index|hook1).js',false], ['!lib/(index|setup).js',true],
    ['!lib/@(index|hook1)?*.js',false], ['lib/(index|hook1)+.js',true],
    ['!**/@(index|hook1).js',false], ['!**/!(setup).js',false], ['!**/!(hook1).js',true],
    ['!!(setup).js',false], ['!!(hook1).js',true], ['!{index,hook1}.js',false],
    ['!*.js',false], ['./!*.js',true], ['!./*.js',true],
    ['./!lib/*.js',false], ['!./lib/*.js',false],
    ['!***.js',false], ['!lib/***.js',false], ['!lib/***.js',false,'.hook1'],
    ['!lib/*.js',false,'.hook1'], ['!**/[hi]*.js',true,'.hook1'],
    ['!lib/?????.js',false,'hoo🐵'], ['!lib/?????.js',true,'hook🐵'],
    ['!lib.abi/***.js',false,'hook1','libXabi'], ['!lib.abi/***.js',false,'hook1','lib.abi'],
    ['!lib.abi/***.js',true,'hook1','lib🐵abi'], ['!lib..abi/***.js',false,'hook1','lib🐵abi'],
    ['!lib/*.js',true,'hook1','lib2']
  ]
  const rows=await compare(t,{},async (api,options)=>{
    const packages=cases.map((_,i)=>'palette-'+i)
    for(const [i,[pattern,,hook='hook1',dir='lib']] of cases.entries()){
      const name=packages[i], pkg=join(options.rootDir,'node_modules',name)
      await fs.mkdir(join(pkg,dir),{recursive:true})
      await fs.writeFile(join(options.rootDir,'app',name+'.ts'),
        'import {colour} from "'+name+'"; globalThis.result=[colour,globalThis.registered??0]')
      await fs.writeFile(join(pkg,'package.json'),JSON.stringify({name,type:'module',
        exports:'./'+dir+'/index.js',sideEffects:[pattern]}))
      await fs.writeFile(join(pkg,dir,'index.js'),
        'export {colour} from "./value.js"; export {hook} from "./'+hook+'.js"')
      await fs.writeFile(join(pkg,dir,'value.js'),'export const colour=1')
      await fs.writeFile(join(pkg,dir,hook+'.js'),'globalThis.registered=1; export const hook=1')
    }
    const server=api.createAssetServer({...options,allowPackages:packages,fingerprint:true})
    try {
      const graphs=[]
      for(const [i,[pattern,keep]] of cases.entries()){
        const file='app/'+packages[i]+'.ts'
        const entry=await server.getScriptEntry(file)
        const sources={}
        for(const path of entry.preloads) sources[path]=(await read(server,path)).body
        assert.equal(Object.values(sources).some(text=>text.includes('globalThis.registered =')),keep,pattern)
        graphs.push({file,entry,sources,expected:[1,Number(keep)]})
      }
      return graphs
    } finally { await server.close() }
  })
  if(process.env.PLASMA_ASSET_BROWSERS){
    execFileSync(process.execPath,[join(here,'asset-reexports-browser.mjs')],{
      input:JSON.stringify(rows),stdio:['pipe','inherit','inherit']
    })
  }
})

test('watched loaders refresh generated imports on undo, unchanged saves and candidate edits', t =>
  compare(t,{winter:'export const value=2',spring:'export const value=3',spare:'export const value=4'},async (api,options)=>{
    const file = name=>join(options.rootDir,'app',name+'.ts')
    const source = n=>'export const revision='+n+';if(import.meta.hot) import.meta.hot.accept()'
    const calls = [], trace = []
    let dispatch, theme = 'summer'
    function load(url,{moduleUrl},next) {
      const result = next(url)
      calls.push(moduleUrl)
      if (!moduleUrl.endsWith('/main.ts')) return result
      if (!theme) throw Error('Theme unavailable')
      return {...result,source:result.source+';export {value} from "./'+theme+'";'}
    }
    const hmr = ()=>({
      url:'/changes',close(){},updateWatchedFiles(){},
      onFileEvents(fn){dispatch=fn;return ()=>{}}
    })
    const server = api.createAssetServer({...options,watch:true,hmr,scripts:{loaders:[load]}})
    async function snapshot(updates) {
      const entry = await server.getScriptEntry('app/main.ts')
      assert.equal(entry.importMap.imports['/build/app/'+theme],'/build/app/'+theme+'.ts')
      await server.getScriptEntry('app/spare.ts')
      const response = await read(server,entry.href)
      assert.equal(response.status,200)
      trace.push({entry,updates,response,calls:calls.splice(0)})
    }
    const now = Date.now
    try {
      await fs.writeFile(file('main'),source(1))
      await fs.writeFile(file('summer'),'export const value=1')
      await snapshot()
      const changes = [
        ['main',source(2),'winter'],
        ['main',source(1),'spring'],
        ['main',source(1),'summer'],
        ['summer','export const value=42','spring'],
        ['main',source(1),null],
        ['main',source(1),'summer']
      ]
      for (const [i,[name,code,nextTheme]] of changes.entries()) {
        theme = nextTheme
        await fs.writeFile(file(name),code)
        Date.now = ()=>1720000000001+i
        const updates = await dispatch([{event:'change',filePath:file(name)}])
        if (theme) await snapshot(updates)
        else {
          await assert.rejects(server.getScriptEntry('app/main.ts'),{code:'LOADER_FAILED'})
          trace.push({updates,calls:calls.splice(0)})
        }
      }
      assert.equal(trace.flatMap(step=>step.calls).filter(path=>path.endsWith('/spare.ts')).length,1)
      return trace
    } finally { Date.now=now; await server.close() }
  }))

test('installed compiler distinguishes browser URLs from unresolved scheme and network paths', t=>{
  const templates={
    static:spec=>'import x from '+JSON.stringify(spec)+'; export {x}',
    dynamic:spec=>'export const load=()=>import('+JSON.stringify(spec)+')',
    hot:spec=>'if(import.meta.hot) import.meta.hot.accept('+JSON.stringify(spec)+')',
  }
  const sources={}
  const expected=new Map()
  for(const [kind,render] of Object.entries(templates)){
    for(const [i,spec] of ['https://static.invalid/one.js','http://static.invalid/two.js','data:text/javascript,export default 1',
      '//static.invalid/three.js','https:missing.js'].entries()){
      const name=kind+i
      sources[name]=render(spec)
      expected.set(name,i<3)
    }
  }
  sources.external=templates.static('//static.invalid/external.js')
  expected.set('external',true)
  return compare(t,sources,async (api,options)=>{
    const output=[]
    function load(url){
      const name=url.split('/').at(-1).slice(0,-3)
      return {format:'module',shortCircuit:true,source:sources[name]}
    }
    const server=api.createAssetServer({...options,fingerprint:true,
      scripts:{external:['//static.invalid/external.js'],loaders:[load]}})
    try {
      for(const [name,success] of expected){
        const file='app/'+name+'.ts'
        if(!success){
          await assert.rejects(server.getScriptEntry(file),
            {name:'AssetServerCompilationError',code:'IMPORT_RESOLUTION_FAILED'},file)
          continue
        }
        const entry=await server.getScriptEntry(file)
        assert.deepEqual(entry.preloads,[entry.href])
        assert.deepEqual(entry.importMap.imports,{})
        output.push({entry,body:(await read(server,entry.href)).body})
      }
      return output
    } finally {await server.close()}
  })
})

const cases = ['async','redirect','bypass','missing','format','thrown']
async function failureTrace(api, options) {
  let recover = false
  const fault = Object.assign(Error('host callback fault'),{code:'EACCES'})
  const direct = [], reported = [], responses = []
  const describe = error => ({
    name:error.name,code:error.code,message:error.message,
    causedByUser:error.cause === fault,hasCause:Object.hasOwn(error,'cause')
  })
  function load(url,context,next) {
    if (!recover) switch (context.moduleUrl.split('/').at(-1)) {
      case 'async.ts': return Promise.resolve(next(url))
      case 'redirect.ts': return next(url + '?different')
      case 'bypass.ts': return {source:'export {}',format:'module'}
      case 'missing.ts': return {shortCircuit:true,format:'module'}
      case 'format.ts': return {...next(url),format:'commonjs'}
      case 'thrown.ts': throw fault
      case 'blocked.ts': return {...next(url),source:'import "./private.ts"'}
    }
    return next(url)
  }
  const server = api.createAssetServer({...options,scripts:{loaders:[load]},async onError(error) {
    reported.push(describe(error))
    if (error.cause !== fault) return new Response(error.code,{status:422})
  }})
  try {
    for (const name of cases) {
      await assert.rejects(server.getScriptEntry('app/' + name + '.ts'),error => {
        direct.push(describe(error))
        return error.code === 'LOADER_FAILED'
      })
      responses.push(await read(server,'/build/app/' + name + '.ts'))
    }
    assert.deepEqual(reported,direct)
    assert.equal(reported.at(-1).causedByUser,true)
    assert.equal(responses.at(-1).status,500)
    assert.equal(responses.at(-1).body,'Internal Server Error')
    assert.ok(responses.slice(0,-1).every(row => row.status === 422))
    await assert.rejects(server.getScriptEntry('app/blocked.ts'),{code:'IMPORT_NOT_ALLOWED'})
    recover = true
    const entry = await server.getScriptEntry('app/thrown.ts')
    const result = await read(server,entry.href)
    assert.equal(result.status,200)
    assert.match(result.body,/restored/)
    return {direct,reported,responses,entry,result}
  } finally { await server.close() }
}

test('installed loaders reject invalid delegation, retain callback causes and recover on the same path', t =>
  compare(t,Object.fromEntries([...cases,'blocked','private'].map(name =>
    [name,'export const title: string = "restored"'])),failureTrace))

test('installed imports check type, permission and mount in order for direct and Fetch errors', t =>
  compare(t, {}, async (api, options) => {
    const write = (file, source) => fs.writeFile(join(options.rootDir, file), source)
    await fs.mkdir(join(options.rootDir, 'other'), {recursive:true})
    for (const dir of ['app', 'other']) {
      await write(dir+'/theme.ts', 'export default "blue"')
      await write(dir+'/base.css', 'body { color: blue }')
      await write(dir+'/cover.svg', '<svg/>')
    }
    const cases = [
      ['main.ts', 'import "./theme.ts"', 'IMPORT_NOT_ALLOWED'],
      ['late.ts', 'export const load = () => import("./theme.ts")', 'IMPORT_NOT_ALLOWED'],
      ['order.ts', 'import "./theme.ts"; import "./missing.ts"', 'IMPORT_RESOLUTION_FAILED'],
      ['asset.ts', 'import "./cover.svg"', 'IMPORT_NOT_SUPPORTED'],
      ['style.css', '@import "./base.css";', 'IMPORT_NOT_ALLOWED'],
      ['sheet.css', '@import "./cover.svg";', 'IMPORT_RESOLUTION_FAILED'],
      ['card.css', '.card { background:url(./cover.svg) }', 'URL_NOT_ALLOWED'],
      ['file.css', '.card { background:url(./theme.ts) }', 'URL_NOT_SUPPORTED'],
      ['remote.ts', 'import "../other/theme.ts"', 'IMPORT_NOT_ALLOWED', 'IMPORT_OUTSIDE_MOUNTS'],
      ['outside.css', '@import "../other/base.css";', 'IMPORT_NOT_ALLOWED', 'IMPORT_OUTSIDE_MOUNTS'],
      ['remote.css', '.card { background:url(../other/cover.svg) }', 'URL_NOT_ALLOWED', 'URL_OUTSIDE_MOUNTS'],
      ['accepted.ts', 'if (import.meta.hot) import.meta.hot.accept("./theme.ts")', 'IMPORT_NOT_ALLOWED']
    ]
    for (const [file, source] of cases) await write('app/'+file, source)
    const results = []
    for (const grant of [false, true]) {
      const reported = []
      const describe = ({name, code, message, cause}) => ({name, code, message, cause})
      const server = api.createAssetServer({
        ...options, allowFiles: grant ? ['app', 'other'] : ['app'],
        denyFiles: ['app/theme.ts', 'app/base.css', 'app/cover.svg'], files:{extensions:['.svg']},
        onError(error) {
          reported.push(describe(error))
          return new Response(error.code, {status:422})
        }
      })
      try {
        for (const [name, , denied, allowed] of cases) {
          if (grant && !allowed) continue
          const code = grant ? allowed : denied
          const path = 'app/'+name
          const error = await server.getHref(path).then(()=>assert.fail(path),describe)
          assert.equal(error.code, code, path)
          assert.ok(error.message.includes(name),error.message)
          assert.equal(reported.length, 0)
          const response = await read(server, '/build/'+path)
          assert.equal(response.status,422)
          assert.equal(response.body,code)
          assert.deepEqual(reported.splice(0),[error])
          results.push(error)
        }
      } finally { await server.close() }
    }
    const server = api.createAssetServer({...options, allowFiles:['app','other'], denyFiles:[],
      mounts:{app:'app', other:'other'}, files:{extensions:['.svg']}})
    try {
      for (const file of ['main.ts','late.ts','style.css','card.css','remote.ts','outside.css','remote.css']) {
        const url = await server.getHref('app/'+file)
        const response = await read(server,url)
        assert.equal(response.status,200)
        results.push([url,response.body])
      }
    } finally { await server.close() }
    return results
  }))

test('installed asset diagnostics preserve transform and import failures through onError and recovery', t =>
  compare(t,{},async (api,options)=>{
    const files = {
      'bad.ts':'export const title: = 3',
      'bad.css':'.icon:: { background-color: #abc }',
      'script.ts':'import "./missing-script.ts";',
      'style.css':'@import "./missing-style.css";',
      'background.css':'.hero { background: url("./missing-logo.png") }',
      'accepted.ts':'if (import.meta.hot) import.meta.hot.accept("./missing-accepted.ts")',
      'loaded.ts':'export const title: string = "physical"'
    }
    const write = (name,source)=>fs.writeFile(join(options.rootDir,'app',name),source)
    for (const [name,source] of Object.entries(files)) await write(name,source)
    const direct = [], reported = [], repaired = []
    function describe({name,code,message,cause}) {
      return {name,code,message,cause:cause && {
        name:cause.name,message:cause.message,syntax:cause instanceof SyntaxError,
        fileName:cause.fileName,source:cause.source,loc:cause.loc,data:cause.data
      }}
    }
    const dependencies = ['missing-script.ts','missing-style.css','missing-loader.ts','missing-logo.png','missing-accepted.ts']
    function load(url,context,next) {
      const result = next(url)
      // This import only exists in the loader output. The compiler must
      // report its original spelling without scanning the file again.
      if (url.endsWith('/loaded.ts')) {
        assert.match(result.source,/physical/)
        return {...result,source:'import "./missing-loader.ts";'}
      }
      return result
    }
    const open = () => api.createAssetServer({...options,files:{extensions:['.png']},scripts:{loaders:[load]},onError(error) {
      reported.push(describe(error))
      return new Response(error.code,{status:422})
    }})
    let server = open()
    const href = async name => name.endsWith('.css') ? server.getHref('app/'+name) :
      (await server.getScriptEntry('app/'+name)).href
    try {
      for (const name of Object.keys(files)) {
        const code = name.startsWith('bad.') ? 'TRANSFORM_FAILED' :
          name==='background.css' ? 'URL_RESOLUTION_FAILED' : 'IMPORT_RESOLUTION_FAILED'
        await assert.rejects(href(name),error=>{
          direct.push(describe(error))
          return error.name === 'AssetServerCompilationError' && error.code === code
        })
        const response = await read(server,'/build/app/'+name)
        assert.equal(response.status,422)
        assert.equal(response.body,code)
      }
      // Transform failures recover on the same server. The pinned resolver
      // caches missing imports with watch disabled, so reopen for those.
      for (const name of ['bad.ts','bad.css',...dependencies]) {
        if (name.endsWith('.png')) {
          await write(name,Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]))
          continue
        }
        await write(name,name.endsWith('.css') ? '.repaired { color: navy }' : 'export const repaired = true')
      }
      async function check(name,pattern) {
        const response = await read(server,await href(name))
        assert.equal(response.status,200)
        assert.match(response.body,pattern)
        repaired.push(response.body)
      }
      await check('bad.ts',/repaired/)
      await check('bad.css',/repaired/)
      await server.close()
      server = open()
      await check('script.ts',/missing-script/)
      await check('style.css',/missing-style/)
      await check('background.css',/missing-logo/)
      await check('accepted.ts',/missing-accepted/)
      await check('loaded.ts',/missing-loader/)
      return {direct,reported,repaired}
    } finally {
      await server.close()
      for (const name of dependencies) await fs.rm(join(options.rootDir,'app',name),{force:true})
    }
  }))

test('installed compiler reports JSX config and minifier failures at the correct stage', t =>
  compare(t,{},async (api,options)=>{
    const trace = []
    for (const [name,jsx] of [['mode.tsx','Preserve'],['mode.jsx','react-native'],['loader.ts','react']]) {
      const file = 'app/'+name
      const dir = join(options.rootDir,'app')
      const loader = name==='loader.ts'
      const errors = []
      // Unsupported JSX modes must be rejected even before parsing bad input.
      await fs.writeFile(join(dir,name),loader ? 'export const count: number = 2' : 'export const view = <')
      await fs.writeFile(join(dir,'tsconfig.json'),JSON.stringify({compilerOptions:{jsx}}))
      const server = api.createAssetServer({...options,minify:true,
        scripts:{loaders:loader ? [(url,context,next)=>({...next(url),source:'export const = ;'})] : []},
        onError(error) {
          errors.push(error.message)
          return new Response(error.code,{status:422})
        }})
      try {
        await assert.rejects(server.getScriptEntry(file),error=>{
          assert.equal(error.code,'TRANSFORM_FAILED')
          assert.match(error.message,loader ? /^Failed to minify script / : /^Unsupported tsconfig compilerOptions\.jsx = /)
          trace.push({name:error.name,code:error.code,message:error.message,cause:error.cause})
          return true
        })
        const response = await read(server,'/build/'+file)
        assert.equal(response.status,422)
        assert.equal(response.body,'TRANSFORM_FAILED')
        assert.deepEqual(errors,[trace.at(-1).message])
      } finally { await server.close() }
    }
    return trace
  }))

test('installed compiler distinguishes omitted and empty defines before resolving imports', t =>
  compare(t,{'lazy':'if (false) import("./absent.ts"); export const ok = true'},async (api,options)=>{
    const results = []
    for (const scripts of [{},{define:{}},{define:{DEBUG:'false'}}]) {
      const server = api.createAssetServer({...options,scripts})
      try {
        if (!scripts.define) {
          await assert.rejects(server.getScriptEntry('app/lazy.ts'),{code:'IMPORT_RESOLUTION_FAILED'})
          continue
        }
        const {href} = await server.getScriptEntry('app/lazy.ts')
        const response = await read(server,href)
        assert.equal(response.status,200)
        assert.doesNotMatch(response.body,/absent/)
        results.push([href,response.body])
      } finally { await server.close() }
    }
    assert.deepEqual(results[0],results[1])
    return results
  }))

test('installed loader maps accept padded and unpadded line and block comments', t => {
  const source = 'export const value: number = 1'
  const files = {line:source, block:source, padded:source}
  return compare(t,files,async (api, options)=>{
    function rewrite(url,context,next) {
      const result = next(url,context)
      const code = result.source.split('//# sourceMappingURL=')[0].trimEnd()
      const map = {version:3,sources:['input.js'],names:[],mappings:';AAAA'}
      let json = JSON.stringify(map)
      if (Buffer.byteLength(json)%3===0) json += ' '
      const padded = Buffer.from(json).toString('base64')
      assert.ok(padded.endsWith('='))
      const data = url.endsWith('/padded.ts') ? padded : padded.replace(/=+$/,'')
      const footer = '# sourceMappingURL=data:application/json;base64,'+data
      const comment = url.endsWith('/block.ts') ? '/*'+footer+' */' : '//'+footer
      return {...result, source:'// moved\n'+code+'\n'+comment}
    }
    const server = api.createAssetServer({...options,sourceMaps:'inline',scripts:{loaders:[rewrite]}})
    const runs = []
    try {
      for (const name of Object.keys(files)) {
        const entry = await server.getScriptEntry('app/'+name+'.ts')
        const output = await read(server,entry.href)
        assert.equal(output.status,200)
        const map = JSON.parse(Buffer.from(output.body.split('base64,').at(-1),'base64'))
        assert.deepEqual(map.sourcesContent,[source])
        assert.equal(map.mappings,';AAAA')
        runs.push({entry, output})
      }
      return runs
    } finally { await server.close() }
  })
})
