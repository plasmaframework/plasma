import assert from 'node:assert/strict'
import {constants,cpSync,mkdirSync,readFileSync,readdirSync,symlinkSync,writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {here} from './ui-fixture.mjs'
import {dirname,join} from 'node:path'
import {test} from 'node:test'
import {AwsClient} from 'aws4fetch'
import {chromium,firefox,webkit} from 'playwright'
import {chapter,local,pinned,usingPage} from './blood-workflows.mjs'

const project = chapter('11-files-and-assets.md',
  '88a0183a249f5cca41a80e52ee1e3105aa7a63b67ec5ec2de799c23a10c45185',38,24)
const base = 'https://albums.test'
const request = (path,init={}) => new Request(new URL(path,base),init)
function put(name,body) {
  mkdirSync(dirname(name),{recursive:true})
  writeFileSync(name,body)
}

async function storage(p,bucket) {
  const disk = p.code(34)
  const s3 = p.code(35)
  const tracks = 'export const trackStorage = createFsFileStorage("./storage/tracks")'
  if (!bucket) {
    p.write('app/storage',disk+'\n'+tracks)
    p.write('app/example-s3',s3)
    return
  }
  // Use two fresh buckets on the launcher-owned loopback instance. Never
  // read an AWS profile or let a redirected request leave the fixture.
  const {PLASMA_TEST_S3:endpoint,PLASMA_TEST_ACCESS:accessKeyId,PLASMA_TEST_SECRET:secretAccessKey} = process.env
  assert.match(endpoint,/^http:\/\/127\.0\.0\.1:\d+$/)
  assert.match(accessKeyId,/^[0-9a-f]{24}$/)
  assert.match(secretAccessKey,/^[0-9a-f]{48}$/)
  const admin = new AwsClient({accessKeyId,secretAccessKey,region:'us-east-1',service:'s3'})
  const start = await admin.sign(endpoint+'/'+bucket,{method:'PUT'})
  assert.equal((await fetch(start,{redirect:'error'})).status,200)
  p.write('app/storage',disk.split('\n')[0]+'\n'+tracks+'\n'+s3
    .replace('process.env.AWS_ACCESS_KEY_ID','process.env.PLASMA_TEST_ACCESS')
    .replace('process.env.AWS_SECRET_ACCESS_KEY','process.env.PLASMA_TEST_SECRET')
    .replace('bucket: "album-covers",',`bucket: "${bucket}", endpoint:process.env.PLASMA_TEST_S3,
      async fetch(req){
        const url = new URL(req.url)
        if(url.origin!==process.env.PLASMA_TEST_S3 || (url.pathname!=='/${bucket}' && !url.pathname.startsWith('/${bucket}/')))
          throw Error('Unexpected storage target')
        return fetch(req,{redirect:'error',signal:AbortSignal.timeout(10000)})
      },`))
}

async function uploads(p,bucket) {
  const prefix = 'app/actions/albums/', edit = prefix+'edit-cover/'
  await storage(p,bucket)
  const {coverStorage,trackStorage} = await p.read('app/storage')
  p.write('app/cover-routes',`import {form,route,get} from 'remix/routes'
    export const routes = route({albums:{
      show:get('/albums/:albumId'), cover:get('/albums/:albumId/cover'),
      editCover:form('/albums/:albumId/edit-cover')
    }})`)
  p.write(prefix+'data',`let item
    export const getAlbum = async id => item?.id === id ? item : undefined
    export const updateAlbum = async (id,fields) => {
      if(id==='failure') throw Error('Update refused')
      if(id!=='thriller') return
      return item={id,...fields}
    }`)
  p.write(prefix+'permissions',`export const requireAlbumEditor = () => (c,next) =>
    c.auth.identity.role === 'editor' ? next() : new Response('Editor required',{status:403})`)
  p.entry(edit+'upload',29)
  p.entry(edit+'upload-errors',31)
  p.entry(edit+'track',32,{after:'export {parseTracks}'})
  p.write(edit+'page',`import {routes} from '../../../cover-routes.ts'
    export function CoverForm(){const album={id:'thriller'};return () => (${p.code(28)})}`)
  const controller = p.code(33).replace('../../../routes.ts','../../../cover-routes.ts')
    .replace('// render the upload form','return context.render(<CoverForm/>)')
  p.write(edit+'controller',controller+'\nimport {CoverForm} from "./page.tsx"')
  p.write(prefix+'cover',p.code(36).replace('../../routes.ts','../../cover-routes.ts')
    .replace('// ...','show:() => new Response("Album"),'))
  const download = p.code(37).replace('// inside an action:', 'export async function download({request}){')+'\n}'
  p.write(prefix+'download',download)
  put('downloads/thriller-liner-notes.pdf','%PDF-1.4\nTemporary liner notes\n%%EOF')
  p.write('app/upload-router',p.code(30).replace('    uploadErrors,',`    identify, render(), uploadErrors,`)
    .replace('export const router',`import {auth, createAPIAuthScheme} from 'remix/middleware/auth'
      import {render} from 'remix/middleware/render'
      const identify=auth({schemes:[createAPIAuthScheme({verify:role=>({role})})]})
      export const router`)+`
    import {routes} from './cover-routes.ts'
    import edit from './actions/albums/edit-cover/controller.tsx'
    import cover from './actions/albums/cover.tsx'
    import {download} from './actions/albums/download.ts'
    router.map(routes.albums,cover)
    router.map(routes.albums.editCover,edit)
    router.get('/notes',download)`)
  const {router} = await p.read('app/upload-router')
  const trace = []
  const path = '/albums/thriller/edit-cover'
  const first = await router.fetch(request(path,{headers:{'X-API-Key':'editor'}}))
  assert.equal(first.status,200)
  const page = await first.text()
  assert.match(page,/multipart\/form-data/)
  assert.match(page,/type="file"/)
  trace.push(page)
  const png = new Uint8Array([0x89,0x50,0x4e,0x47,0,1,2,3])
  const jpeg = new Uint8Array([0xff,0xd8,0xff,0x00,0x11])
  const upload = (items,role='editor',id='thriller')=>{
    const body = new FormData()
    for (const bytes of items) body.append('cover',new File([bytes],'cover.bin',{type:'application/octet-stream'}))
    const headers = role ? {'X-API-Key':role} : {}
    return router.fetch(request('/albums/'+id+'/edit-cover',{method:'POST',body,headers}))
  }
  const read = async (path,status,headers={}) => {
    const res = await router.fetch(request(path,{headers}))
    assert.equal(res.status,status,path)
    const keep = ['content-type','cache-control','content-disposition','content-range','content-length']
    trace.push([status,keep.map(name=>res.headers.get(name)),[...await res.bytes()]])
    return res.headers
  }
  await read('/albums/thriller/cover',404)
  for (const [status,items,role,id] of [
    [401,[png],''],[403,[png],'reader'],[400,[]],[415,['bad']],[400,[jpeg,png]],
    [413,[new Uint8Array(5*1024*1024+1)]],[404,[png],'editor','gone'],
  ]) {
    const res = await upload(items,role,id)
    const text = await res.text()
    assert.equal(res.status,status,text)
    trace.push([res.status,text])
  }
  await assert.rejects(upload([jpeg],'editor','failure'),/Update refused/)
  assert.equal((await coverStorage.list()).files.length,0)
  for (const [bytes,type] of [[png,'image/png'],[jpeg,'image/jpeg']]) {
    const res = await upload([bytes])
    assert.equal(res.status,303)
    assert.equal(res.headers.get('Location'),'/albums/thriller')
    const path = '/albums/thriller/cover'
    const headers = await read(path,200)
    assert.equal(headers.get('Cache-Control'),'no-cache')
    assert.equal(headers.get('Content-Type'),type)
    assert.deepEqual(trace.at(-1)[2],[...bytes])
    await read(path,206,{Range:'bytes=1-3'})
    assert.deepEqual(trace.at(-1)[2],[...bytes.slice(1,4)])
    await read(path,416,{Range:'bytes=100-'})
  }
  const notes = await read('/notes',200)
  assert.match(notes.get('Content-Disposition'),/^attachment; filename="Thriller liner notes.pdf"$/)
  await read('/notes',206,{Range:'bytes=0-3'})
  const {parseTracks} = await p.read(edit+'track')
  const tracks = p.load('router').createRouter({middleware:[parseTracks]})
  tracks.post('/tracks',c=>new Response(c.formData.get('track')))
  const form = new FormData()
  const bytes = new Uint8Array(193*1024+37)
  bytes.set([1,2,3],bytes.length-3)
  form.append('track',new File([bytes],'track.bin'))
  const parsed = await tracks.fetch(request('/tracks',{body:form,method:'POST'}))
  const key = await parsed.text()
  assert.match(key,/^[\da-f-]{36}$/)
  assert.deepEqual(new Uint8Array(await (await trackStorage.get(key)).arrayBuffer()),bytes)
  assert.equal((await coverStorage.list()).files.length,2)
  return trace
}

async function inProject(dir,run) {
  const p=project(dir)
  const previous=process.cwd()
  mkdirSync(p.root,{recursive:true})
  process.chdir(p.root)
  try { return await run(p) } finally { process.chdir(previous) }
}

if (process.env.PLASMA_GUIDE_BUCKET==='1') {
  test('11 S3 album cover upload, failed save cleanup and byte range reads',async()=>{
    const expected = await inProject(pinned,p=>uploads(p,'album-covers-reference'))
    assert.deepEqual(await inProject(local,p=>uploads(p,'album-covers-candidate')),expected)
  })
} else {
  test('11 scripts, HMR, transforms, multipart cover, streamed track, cleanup and byte ranges',async()=>{
    const inspect = async p => {
      const trace = [await uploads(p),await sources(p),await development(p)]
      p.complete()
      return trace
    }
    const expected = await inProject(pinned,inspect)
    assert.deepEqual(await inProject(local,inspect),expected)
  })
}

function setup(p) {
  const lib = 'node_modules/'
  const tools = process.env.PLASMA_GUIDE_MODULES
  const manifest = name=>JSON.parse(readFileSync(join(tools,name,'package.json')))
  assert.equal(manifest('date-fns').version,'4.1.0')
  assert.equal(manifest('sharp').version,'0.35.6')
  mkdirSync(lib)
  cpSync(join(tools,'date-fns'),lib+'date-fns',{recursive:true,mode:constants.COPYFILE_FICLONE})
  symlinkSync(join(tools,'sharp'),lib+'sharp','dir')
  if (p.dir===local) {
    cpSync(join(local,lib,'plasma'),lib+'plasma',{recursive:true})
    for (const name of ['picomatch','magic-string','oxc-transform','oxc-parser','oxc-resolver',
      'oxc-minify','lightningcss','get-tsconfig','source-map-js','@typescript-eslint/scope-manager',
      '@oxc-project/runtime','typescript']) {
      mkdirSync(dirname(lib+name),{recursive:true})
      symlinkSync(join(here,lib,name),lib+name,'dir')
    }
  } else {
    // Copy only the browser importer and its transitive dependency
    // inside the package mount. Reuse the other installed packages.
    for (const pkg of ['remix','es-module-lexer']) {
      cpSync(join(here,lib,pkg),lib+pkg,{recursive:true,dereference:true})
    }
    mkdirSync(lib+'@remix-run')
    for (const leaf of readdirSync(join(here,lib,'@remix-run'))) {
      const pkg = '@remix-run/'+leaf
      if (leaf==='multiple-import-maps-polyfill') cpSync(join(here,lib,pkg),lib+pkg,{recursive:true})
      else symlinkSync(join(here,lib,pkg),lib+pkg,'dir')
    }
  }
  const layout = JSON.parse(p.code(11))
  assert.equal(layout.sideEffects,false)
  put('package.json',JSON.stringify({...layout,type:'module',private:true}))
  put('public/favicon.ico','icon')
  put('public/.private','hidden')
  put('public/index.html','index')
  put('app/routes.ts',p.code(3))
  put('app/ui/public/release-date.ts',p.code(5))
  put('app/ui/public/bad.test.ts','throw Error("unexpected")')
  put('app/ui/private.ts','export const hidden=true')
  put('app/ui/public/cart.ts','export const cart: number = 7')
  put('app/ui/public/barrel.ts','export {cart} from "./cart.ts"; export {stock} from "./stock.ts"')
  put('app/ui/public/stock.ts','export const stock: number = 2')
  put('app/actions/public/entry.ts',`import {cart} from '../../ui/public/barrel.ts'
    import {formatReleaseDate} from '../../ui/public/release-date.ts'
    const count: number = cart
    document.body.dataset.release = formatReleaseDate(new Date(2000,0,2))
    document.body.dataset.cart = String(count)`)
  put('app/actions/public/app.css',p.code(14))
  put('app/actions/public/reset.css','body { margin: 0; }')
  put('app/actions/public/fonts/inter.woff2','temporary-font-bytes')
  put('app/ui/public/cover-placeholder.svg','<svg xmlns="http://www.w3.org/2000/svg"/>')
  return createRequire(join(p.root,'package.json'))('sharp')
}

function config(p,index) {
  return p.code(index).replace('allowPackages: ["remix"]','allowPackages: ["'+p.pkg+'", "date-fns"]')
}

async function sources(p) {
  const sharp = setup(p)
  const trace = []
  const script = '/assets/app/actions/public/entry.ts'
  p.write('app/assets',config(p,2)+'\n'+p.code(7))
  p.entry('app/routes',3)
  p.entry('app/actions/document',8)
  p.write('app/actions/controller',p.code(4).replace('// ...',`async home(context){
    const albums = ['Blue']
    ${p.code(9)}
  }`)+`
    import {Document} from './document.tsx'
    import {getMainScriptEntry} from '../assets.ts'
    function AlbumList(handle){ return () => <main>{handle.props.albums[0]}</main> }`)
  const map = `import controller from './actions/controller.tsx'
    import {routes} from './routes.ts'
    router.map(routes,controller)`
  p.entry('app/router',0,{after:map})
  p.write('app/filter',p.code(0).replace('staticFiles("./public", { index: false })',p.code(1).trim().replace(/;$/,'')))
  p.entry('details',6,{before:'const console = {log(...values){reported.push(values)}};export const reported=[]'})
  const {assets,getMainScriptEntry} = await p.read('app/assets')
  try {
    const {router} = await p.read('app/router')
    const filter = (await p.read('app/filter')).router
    const icon = await filter.fetch(request('/favicon.ico'))
    assert.equal(await icon.text(),'icon')
    assert.equal(icon.headers.get('Cache-Control'),'public, max-age=3600')
    assert.equal((await filter.fetch(request('/.private'))).status,404)
    assert.equal((await filter.fetch(request('/'))).status,404)
    const main = await router.fetch(request('/'))
    assert.equal(main.status,200)
    const page = await main.text()
    assert.match(page,/<main>Blue<\/main>/)
    assert.ok(page.includes('modulepreload') && page.includes(script))
    const entry = await getMainScriptEntry()
    assert.equal(entry.href,script)
    assert.ok(entry.preloads.some(path=>path.endsWith('/cart.ts')))
    trace.push(entry.href,entry.preloads,await browserAssets(p,router,page))
    for (const path of [script,'/assets/app/ui/public/bad.test.ts','/assets/app/ui/private.ts',
      '/assets/app/ui/public/absent.ts','/assets/app/ui/public/release-date.ts']) {
      const res = await router.fetch(request(path))
      const info = await assets.getAssetDetails(path)
      const content = await res.text()
      assert.equal(res.status, [script,'/assets/app/ui/public/release-date.ts'].includes(path)?200:404,path)
      if (path===script) assert.ok(!content.includes(': number'))
      trace.push([res.status,info.status])
    }
    const date = await assets.getScriptEntry('app/ui/public/release-date.ts')
    assert.ok(date.preloads.some(href=>href.includes('/date-fns/')))
    assert.deepEqual((await p.read('details')).reported,[['reachable',undefined]])
    p.write('manual',`import {assets} from './app/assets.ts'
      import {clientEntry} from 'remix/component'
      import {renderToStream} from 'remix/component/server'
      const AlbumPage=clientEntry(new URL('./app/ui/public/cart.ts#Cart',import.meta.url).href,function Cart(handle){
        return () => <main>{handle.props.album}</main>
      })
      const album='Blue'
      export async function display(){${p.code(10)}}`)
    const manual = await (await p.read('manual')).display()
    const html = await manual.text()
    assert.match(html,/\/cart\.ts/)
    assert.match(html,/Cart/)
    trace.push(manual.headers.get('Content-Type'))
  } finally {await assets.close()}

  p.write('app/styles',config(p,12))
  p.write('app/ui/cover-placeholder',p.code(15).replace('../assets.ts','../styles.ts'))
  p.write('app/view',`import {getCoverPlaceholderHref} from './ui/cover-placeholder.ts'
    import {getStylesheetHref} from './styles.ts'
    const album='Blue'
    function AlbumPage(handle){
      return () => <html><head>${p.code(13)}</head><body><img src={handle.props.placeholderHref}/></body></html>
    }
    export async function display(context){
      ${p.code(16).replace('album={album}', 'stylesheetHref={await getStylesheetHref()} album={album}')}
    }`)
  const {assets:styles,getStylesheetHref} = await p.read('app/styles')
  try {
    const href = await getStylesheetHref()
    const css = await (await styles.fetch(request(href))).text()
    assert.match(css,/reset\.css/)
    assert.match(css,/fonts\/inter\.woff2/)
    const {display} = await p.read('app/view')
    const router = p.load('router').createRouter({middleware:[p.load('middleware/render').render()]})
    router.get('/album',display)
    const html = await (await router.fetch(request('/album'))).text()
    assert.ok(html.includes(href) && html.includes('cover-placeholder.svg'))
    trace.push(href,html)
    for(const file of ['app/actions/public/fonts/inter.woff2','app/ui/public/cover-placeholder.svg']) {
      const res = await styles.fetch(request(await styles.getHref(file)))
      trace.push([res.status,await res.text()])
    }
  } finally {await styles.close()}
  await sharp({create:{width:40,height:20,channels:3,background:'#164c83'}}).jpeg().toFile('app/ui/public/thriller.jpg')
  const common = config(p,2).split('createAssetServer({')[1].split('});')[0]
  p.write('app/photos',p.code(17).replace('// ...',common+'\n  onError(error){ if(!error.message.includes("Expected a width")) throw error },')+'\n'+p.code(18)+'\nexport {coverHref}')
  const {assets:photos,coverHref} = await p.read('app/photos')
  try {
    const one = await photos.fetch(request(coverHref))
    assert.equal(one.status,200)
    const bytes = await one.bytes()
    const info = await sharp(bytes).metadata()
    assert.deepEqual([info.format,info.width,info.height],['webp',400,200])
    assert.deepEqual(await (await photos.fetch(request(coverHref))).bytes(),bytes)
    const rejected = await photos.fetch(request(coverHref.replace('400','13')))
    assert.equal(rejected.status,500)
    trace.push(coverHref,one.headers.get('Content-Type'),rejected.status)
  } finally {await photos.close()}
  return trace
}

async function development(p) {
  const common = config(p,2).split('createAssetServer({')[1].split('});')[0]
  const trace = []
  const env = process.env.NODE_ENV
  const listeners = ['SIGINT','SIGTERM']
  const before = new Set(listeners.flatMap(key=>process.rawListeners(key)))
  try {
    process.env.NODE_ENV='development'
    const command = JSON.parse(p.code(20)).scripts.hmr
    assert.equal(command,'NODE_ENV=development node hmr.ts')
    p.write('app/watch',p.code(21).replace('// ...',common))
    const startup = p.code(19).replace('run("server.ts"','export const runner=run("server.ts"')
    p.write('hmr',startup)
    put('app/ui/public/now-playing.ts','function updateProgress(){};\n'+p.code(23))
    put('app/actions/public/hot.ts','declare const app:any;\n'+p.code(22))
    put('server.ts',`import {emitServerReady} from '${p.pkg}/node-hmr/runtime'
      import {writeFileSync} from 'node:fs'
      import {assets} from './app/watch.mjs'
      if (!process.env.REMIX_NODE_HMR) throw Error('Expected hot worker')
      const result = []
      for (const file of ['app/ui/public/now-playing.ts','app/actions/public/hot.ts']) {
        const script=await assets.getScriptEntry(file)
        const res=await assets.fetch(new Request('http://127.0.0.1'+script.href))
        const body=await res.text()
        result.push([res.status,body.includes(file.includes('playing')?'updateProgress':'server:update')])
      }
      writeFileSync('ready.json',JSON.stringify(result))
      emitServerReady()
      setInterval(()=>{},10000)`)
    const {runner} = await p.read('hmr')
    let timeout
    try {
      await Promise.race([runner.ready(),new Promise((_,reject)=>{
        timeout=setTimeout(()=>reject(Error('Guide supervisor did not become ready')),15000)
      })])
      assert.deepEqual(JSON.parse(readFileSync('ready.json')),[[200,true],[200,true]])
    } finally {
      clearTimeout(timeout)
      await runner.close()
      // The pinned runner retains its two once handlers on manual close.
      if (p.dir===pinned) for (const key of listeners) for (const fn of process.rawListeners(key)) {
        if (!before.has(fn)) process.off(key,fn)
      }
    }
    const watch = p.code(24).replace('// ...',common)
    for (const mode of ['development','production']) {
      process.env.NODE_ENV=mode
      p.write('app/'+mode,'import {createAssetServer} from "remix/assets"\n'+watch)
      const {assets} = await p.read('app/'+mode)
      try {
        const path = 'app/ui/public/cart.ts'
        const entry = await assets.getScriptEntry(path)
        const res = await assets.fetch(request(entry.href))
        assert.equal(res.status,200)
        const code = await res.text()
        const cache = res.headers.get('Cache-Control')
        if (mode==='production') {
          const sample = Object.entries(JSON.parse(p.code(25)).imports)
          assert.equal(sample[0][0],'/assets/'+path)
          assert.match(sample[0][1],/cart\.@\w+\.ts/)
          assert.match(entry.href,/cart\.@[\w-]+\.ts/)
          assert.match(cache,/immutable/)
        } else {
          assert.equal(entry.href,'/assets/'+path)
          assert.match(code,/sourceMappingURL/)
          const map = await assets.fetch(request(entry.href+'.map'))
          assert.equal(map.status,200)
          assert.equal((await map.json()).version,3)
          assert.equal(cache,'no-cache')
        }
        trace.push([mode,cache,code.includes('sourceMappingURL')])
      } finally {await assets.close()}
    }
    p.write('app/errors',`import {createAssetServer} from 'remix/assets'
      const nodeEnv='production'
      export const errors=[]
      const console={error:(name,e)=>errors.push(name)}
      ${p.code(26).replace('// ...',common)}`)
    put('app/ui/public/build.ts','export const environment=process.env.NODE_ENV')
    put('app/ui/public/invalid.ts','export const broken=;')
    const {assets,errors} = await p.read('app/errors')
    try {
      const content = await (await assets.fetch(request('/assets/app/ui/public/build.ts'))).text()
      assert.match(content,/production/)
      assert.ok(!content.includes('process.env.NODE_ENV'))
      const res=await assets.fetch(request('/assets/app/ui/public/invalid.ts'))
      assert.equal(res.status,500)
      assert.equal(await res.text(),'Internal Server Error')
      assert.deepEqual(errors,['Asset compilation failed'])
      p.write('shutdown',`export function shutdown(server,assets,process){${p.code(27)}}`)
      const {shutdown} = await p.read('shutdown')
      const steps=[]
      const done = Promise.withResolvers()
      shutdown({close:callback=>{steps.push('server');callback()}},
        {async close(){await assets.close();steps.push('assets')}},
        {exit:status=>{steps.push(status);done.resolve()}})
      await done.promise
      assert.deepEqual(steps,['server','assets',0])
      trace.push(steps)
    } finally {await assets.close()}
    return trace
  } finally {
    if (env===undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV=env
  }
}

async function browserAssets(p,router,html) {
  const script = `
    const seen=[]
    let dispose, update
    const hot = {
      on(name,fn){seen.push(name);update=fn},
      dispose(fn){dispose=fn},accept(){seen.push('accept')}
    }
    const app={async ready(){seen.push('ready')},frames:{top:{async reload(){seen.push('reload')}}}}
    function updateProgress(){}
    function setInterval(fn,ms){seen.push(ms);return 7}
    function clearInterval(key){seen.push(['clear',key])}
    ${p.code(22).replaceAll('import.meta.hot','hot')}
    ${p.code(23).replaceAll('import.meta.hot','hot')}
    export async function exercise(){
      await update()
      dispose()
      return seen
    }`
  const results=[]
  for (const engine of [chromium,firefox,webkit]) {
    if(process.env.PLASMA_GUIDE_ENGINE && engine.name()!==process.env.PLASMA_GUIDE_ENGINE) continue
    const browser=await engine.launch()
    const failed=[]
    const route=async (r,url)=>{
      if(!url.pathname.startsWith('/assets/'))return false
      const res=await router.fetch(request(url.pathname+url.search))
      if(res.status!==200)failed.push([url.pathname,res.status])
      await r.fulfill({status:res.status,contentType:res.headers.get('Content-Type'),body:Buffer.from(await res.arrayBuffer())})
      return true
    }
    try {
      results.push(await usingPage(browser,{html,script,route},async page=>{
        const result=await page.evaluate(async()=>[document.body.dataset.cart,document.body.dataset.release,
          await window.guide.exercise()])
        assert.deepEqual(failed,[])
        assert.deepEqual(result,['7','January 2, 2000',['server:update',1000,'accept','ready','reload',['clear',7]]])
        return result
      }))
    } finally {await browser.close()}
  }
  return results
}
