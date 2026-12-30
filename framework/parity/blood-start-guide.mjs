import assert from 'node:assert/strict'
import {once} from 'node:events'
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {test} from 'node:test'
import {chapter, compareBrowsers, local, pinned, response} from './blood-workflows.mjs'

const project=chapter('01-start-here.md',
  'e6b791ce6beb0c53169d41f3ac38b80103c30ac0d140b70d3143fadde35e88bd',34,7)
const show='/albums/thriller',edit=show+'/edit'
const album='app/actions/albums/'
const typedForm=album+'edit/public/album-edit-form'

async function create(p){
  const {code,root,dir}=p
  const template=JSON.parse(code(2))
  const name=template.name
  assert.equal(code(0),'npx remix new '+name)
  assert.equal(code(1),'cd '+name+'\nnpm i')
  assert.equal(code(3),'npm run dev')
  assert.deepEqual(Object.keys(template.dependencies),['remix'])
  assert.equal(template.private,true)
  assert.equal(template.type,'module')
  mkdirSync(root,{recursive:true})
  const binary=process.env.PLASMA_BINARY
  process.env.PLASMA_BINARY=resolve(import.meta.dirname,'../target/debug/plasma')
  try{
    const {runRemix}=p.load('cli')
    assert.equal(await runRemix(['new',name],{cwd:root,remixVersion:'3.5.0'}),0)
  }finally{
    if(binary)process.env.PLASMA_BINARY=binary
    else delete process.env.PLASMA_BINARY
  }
  const file=path=>join(root,name,path)
  if(dir===pinned){
    const pkg=JSON.parse(readFileSync(file('package.json')))
    assert.equal(pkg.name,name)
    assert.ok(pkg.scripts.dev)
    for(const entry of ['server.ts','app/actions/public/entry.ts','app/router.ts','app/assets.ts'])assert.ok(existsSync(file(entry)),entry)
  }else{
    assert.equal(readFileSync(file('APP_NAME'),'utf8').trim(),name)
    for(const entry of ['workspace.blood','app/main.blood','app/route_map.blood','runtime/catalogue.blood'])assert.ok(existsSync(file(entry)),entry)
  }
  // Use the existing offline installations. The real native development
  // command and the optional Node entry each have a separate process check.
  for(const item of ['server.ts','routes.ts','router.ts','actions/','ui/','entry.ts','assets.ts'])assert.ok(code(4).includes(item))
  for(const [n,path] of [[7,'controller.tsx'],[12,'show-page.tsx'],[15,'data.ts'],
    [21,'edit/page.tsx'],[28,'edit/public/album-edit-form.tsx']])assert.ok(code(n).includes(album+path))
}

// Apply the successive guide edits in distinct module directories. A new
// module URL is essential. Otherwise Node silently reuses an older controller.
function assemble(p,base,stage){
  const {code,entry}=p
  const put=(name,source)=>p.write(base+'/'+name,source)
  const use=(name,n)=>entry(base+'/'+name,n)
  const form=stage>=22,client=stage>=31
  use('app/routes',form?20:6)
  use(album+'controller',stage===8?8:stage===14?14:17)
  use(album+'data',16)
  use(album+'show-page',stage===14?13:stage===18?18:19)
  put('app/actions/document',`export function Document(handle){return ()=>
    <html><head><title>{handle.props.title}</title></head>
    <body>{handle.props.children}${client?'<script type="module" src="/assets/entry.js"></script>':''}</body></html>}`)
  put('app/actions/controller',`import {createController} from "remix/router"
    import {routes} from "../routes.ts"
    import {readFileSync} from "node:fs"
    export default createController(routes,{actions:{
      home(){return new Response('Albums')},
      assets({params}){return params.path==='entry.js'?
        new Response(readFileSync(new URL('./public/entry.js', import.meta.url)),{headers:{'Content-Type':'text/javascript'}}):
        new Response(null,{status:404})}
    }})`)
  // The tour omits the starter's asset configuration. Only one bundled
  // module can cross this boundary, with the named component as its export.
  put('app/assets',`export const assets={async getScriptEntry(url){
    if(url!==new URL('./actions/albums/edit/public/album-edit-form.mjs',import.meta.url).href)throw Error(url)
    return {href:'/assets/entry.js',preloads:['/assets/entry.js'],importMap:{imports:{}}}
  }}`)
  if(form){
    use(album+'edit/controller',stage===22?22:stage===25?25:27)
    use(album+'edit/page',stage>=29?30:24)
  }
  if(stage>=29){
    const original=code(29)
    const fields=original.slice(original.indexOf('<label>'),original.indexOf('<button'))
    assert.equal(fields.match(/<label>/g).length,3)
    let body=original
    if(stage===31)body=code(31).replace('// ...',original.slice(original.indexOf('return ()'),original.lastIndexOf('}')))
    if(stage===32){
      const render=original.slice(original.indexOf('let { album }'),original.lastIndexOf('};'))
      body=code(31).slice(0,code(31).indexOf('export const'))+code(32).slice(code(32).indexOf('export const')).replace('// ...',render)
    }
    if(stage===33)body=code(33).replace('{/* ... */}',fields)
    put(typedForm,body)
  }
  const core=code(form?23:9)
  const setup=code(26)
  // Block 26 supplies the missing middleware and router declaration.
  put('app/router',core.replace('// ...',setup.slice(setup.indexOf('export const router'),setup.lastIndexOf('// ...')))
    .replace('import { render }', 'import {formData} from "remix/middleware/form-data"\nimport { render }'))
  return p.read(base+'/app/router')
}

function stable(html){
  const ids=[...html.matchAll(/<!-- rmx:h:(h[\da-f]{8}) -->/g)].map(m=>m[1])
  assert.equal(ids.length,1)
  const data=JSON.parse(html.match(/id="rmx-data">(.*?)<\/script>/)[1])
  assert.deepEqual(Object.keys(data.h),ids)
  return html.replaceAll(ids[0],'entry-marker')
}

async function steps(dir){
  const p=project(dir)
  await create(p)
  p.entry('hello',11,{after:'export {MyComponent}'})
  const {createElement:h}=p.load('component')
  const {renderToStream}=p.load('component/server')
  const greeting=await new Response(renderToStream(h((await p.read('hello')).MyComponent,{}))).text()
  assert.equal(greeting,'<div>Hello, Remix</div><!-- rmx:flush fragment -->')
  const entries=[greeting]
  for(const stage of [8,14,18,19,22,25,27,29,31,32,33]){
    const {router}=await assemble(p,'my-remix-app/step-'+stage,stage)
    const request=(path,body)=>response(router.fetch(new Request('http://app.invalid'+path,body?
      {method:'POST',body:new URLSearchParams(body)}:{})))
    const data=await request(show)
    assert.equal(data[0],200)
    if(stage===8)assert.equal(data[2],p.code(10))
    else if(stage===14)assert.match(data[2],/<h1>thriller<\/h1>/)
    else{
      assert.equal((await request('/albums/missing'))[0],404)
      assert.match(data[2],/Michael Jackson · 1983/)
      assert.equal(data[2].includes('44rem'),stage>=19)
    }
    entries.push(data)
    if(stage<22)continue
    const first=await request(edit)
    assert.equal(first[0],200)
    if(stage>=25){
      assert.equal((await request('/albums/missing/edit'))[0],404)
      assert.match(first[2],/name="title"/)
      assert.match(first[2],/action="\/albums\/thriller\/edit"/)
    }
    if(stage>=31)first[2]=stable(first[2])
    entries.push(first)
    const invalid=await request(edit,{title:'x',artist:'a',year:'not-a-number'})
    assert.equal(invalid[0],stage===22?200:stage===25?501:400)
    entries.push(invalid)
    if(stage>=27)assert.equal((await request('/albums/missing/edit',{title:'x',artist:'a',year:'1984'}))[0],404)
  }
  assert.match(p.code(5),/createRequestListener\(router\.fetch\)/)
  p.complete()
  return entries
}

test('01 create a starter and run every successive route, page and form revision',async()=>{
  const expected=await steps(pinned)
  assert.deepEqual(await steps(local),expected)
})

compareBrowsers('01 submit a real hydrated form through the guide HTTP entry',async(browser,dir)=>{
  const p=project(dir),name='my-remix-app/live-'+browser.browserType().name()
  await assemble(p,name,33)
  const host=p.code(5)
  assert.match(host,/server\.listen\(44100,/)
  p.write(name+'/server',host.slice(0,host.indexOf('server.listen'))+
    'server.listen(0,"127.0.0.1");export {server}', 'ts')
  const script=p.bundle(`import {run} from "remix/component"
    export {AlbumEditForm} from "./${name}/${typedForm}.mjs"
    const app=run({async loadModule(url,name){return (await import(url))[name]}})
    app.ready().then(()=>{window.hydrated=true})`)
  const path=join(p.root,name,'app/actions/public')
  mkdirSync(path,{recursive:true})
  writeFileSync(join(path,'entry.js'),script)
  const {server}=await p.read(name+'/server')
  const events=[],errors=[]
  const page=await browser.newPage()
  try{
    if(!server.listening)await once(server,'listening')
    const origin='http://127.0.0.1:'+server.address().port
    page.setDefaultTimeout(7000)
    page.on('pageerror',e=>errors.push(e.message))
    page.on('response',r=>{
      const url=new URL(r.url())
      if(url.pathname.startsWith('/albums/'))events.push([r.request().method(),r.status(),url.pathname])
    })
    await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
    assert.equal((await page.goto(origin+edit)).status(),200)
    await page.waitForFunction(()=>window.hydrated)
    const title=page.getByLabel('Title')
    assert.equal(await title.inputValue(),'Thriller')
    const save=page.locator('button')
    await title.fill('')
    await save.click()
    assert.equal(await title.evaluate(n=>n.validity.valueMissing),true)
    assert.equal(await save.textContent(),'Save album')
    await title.fill('Blue & <Sky>')
    await page.getByLabel('Year').fill('2004')
    await page.evaluate(()=>{window.sessionMarker=1})
    await save.click({noWaitAfter:true})
    await page.waitForFunction(()=>document.querySelector('button:disabled')?.textContent==='Saving…')
    await page.waitForURL(origin+show)
    await page.waitForFunction(()=>document.querySelector('h1')?.textContent==='Blue & <Sky>')
    assert.equal(await page.evaluate(()=>window.sessionMarker),1)
    assert.equal(await page.locator('main p').textContent(),'Michael Jackson · 2004')
    assert.deepEqual(errors,[])
    assert.deepEqual(events,[['GET',200,edit],['POST',303,edit],['GET',200,show]])
    assert.equal((await fetch(origin+'/assets/unknown')).status,404)
    return {events,title:await page.title(),content:await page.locator('main').textContent()}
  }finally{
    await page.close()
    server.closeAllConnections()
    await new Promise(resolve=>server.close(resolve))
  }
})
