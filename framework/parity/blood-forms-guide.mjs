import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {test} from 'node:test'
import {chapter, compareBrowsers, local, pinned, response} from './blood-workflows.mjs'

const project = chapter('09-forms-and-mutations.md',
  '00a56306ffe972801be5127430768a3d7d809644016927d8cb84fdb06fdc69de',9,7)
const data = chapter('08-data-and-validation.md',
  'aff9bf0a3d896742257c3e6c5dfe5d22da0f33fc669f8796d12c38276a9688b7',19,11)
const show = '/albums/thriller', edit = show + '/edit'
const fields = {title:' Sea & Sky ',artist:' Sun ',year:'2026',id:'other'}

async function application(p, name, {pending=false, patch=false}={}) {
  const source = data(p.dir)
  const base = name + '/app/'
  const action = 'actions/albums/edit/'
  const write = (file,body) => p.write(base+file,body)
  const read = file => p.read(base+file)
  write('data/tables',source.code(0))
  write('db',`import {createSqliteDatabase} from "remix/data-table/sqlite"
    export const db = createSqliteDatabase({filename:":memory:",foreignKeys:true})`)
  write('middleware/database',source.code(5))
  write('routes',`import {route, form} from "remix/routes"
    export const routes = route({albums:{
      show:{method:'GET',pattern:'/albums/:albumId'},
      edit:form('/albums/:albumId/edit',{formMethod:'${patch?'PATCH':'POST'}'})
    }})`)
  write('actions/document',`export function Document(handle) {
    return () => <html><head><title>{handle.props.title}</title></head>
      <body>{handle.props.children}${pending?'<script type="module" src="/button.js"></script>':''}</body></html>
  }`)
  write('assets',`export const assets = {async getScriptEntry(url) {
    if (url !== new URL('./actions/albums/edit/public/save-button.mjs',import.meta.url).href) throw Error(url)
    return {href:'/button.js',preloads:['/button.js'],importMap:{imports:{}}}
  }}`)
  write(action+'schema',p.code(2))
  let page = p.code(1)
  if (pending) {
    write(action+'public/save-button',p.code(5))
    const addition = p.code(6)
    const section = page.slice(page.indexOf('{fields.map'),page.indexOf('<button'))
    const form = addition.slice(addition.indexOf('<form'),addition.lastIndexOf(';'))
      .replace(/\{\/\* Keep [^\n]+\*\/\}/,section)
    page = addition.split('\n')[0]+'\n'+page.slice(0,page.indexOf('<form'))+form+page.slice(page.indexOf('</form>')+7)
  }
  if (patch) page = page.replace('{fields.map',p.code(7)+'\n{fields.map')
  write(action+'page',page)
  write(action+'first',p.code(0))
  write(action+'controller',p.code(3)+`
    export const errors = []
    const console = {error:(label,e) => errors.push([label,e.name])}`)
  const router = source.code(6)
  const imports = router.slice(0,router.indexOf('export const router'))
  const declaration = patch ? imports+p.code(8) : router
  write('router',declaration+`
    import {routes} from './routes.ts'
    import first from './actions/albums/edit/first.tsx'
    import full from './actions/albums/edit/controller.tsx'
    import {albums} from './data/tables.ts'
    export const start = createRouter({middleware:[loadDatabase(),formData(),render({assets})]})
    start.map(routes.albums.edit, first)
    router.map(routes.albums.edit, full)
    router.get('/albums/:albumId',async c => {
      const album = await c.db.find(albums,c.params.albumId)
      return c.render(<html><head><title>Saved</title></head><body>
        <main><h1>{album.title}</h1><p>{album.artist} {album.year}</p></main>
      </body></html>)
    })`)
  const {db} = await read('db')
  try {
    await db.executeScript(source.code(2))
    await db.executeScript("create trigger fail_save before update on albums when NEW.title='Unavailable' begin select raise(abort,'store unavailable'); end;")
    p.write(name+'/seed',source.code(7))
    await p.read(name+'/seed')
    const {albums} = await read('data/tables')
    const {router,start} = await read('router')
    const {errors} = await read(action+'controller')
    if (pending) {
      const script = p.bundle(`import {run} from 'remix/component'
        export {SaveButton} from './${base+action}public/save-button.mjs'
        const app=run({async loadModule(url,name){return (await import(url))[name]}})
        app.ready().then(()=>{window.hydrated=true})`)
      router.get('/button.js',() => new Response(script,{headers:{'Content-Type':'text/javascript'}}))
    }
    return {router,start,errors,read:() => db.find(albums,'thriller'), close:() => db.close()}
  } catch (error) {
    await db.close()
    throw error
  }
}

async function actions(dir) {
  const p = project(dir)
  const trace = []
  for (const patch of [false,true]) {
    const app = await application(p,patch?'override':'standard',{patch})
    const request = (path,body,router=app.router) => response(router.fetch(new Request('https://records.invalid'+path,
      body ? {method:'POST',body:body instanceof FormData ? body : new URLSearchParams(body)} : {})))
    try {
      const method = patch ? {_method:'PATCH'} : {}
      const first = await request(edit,null,app.start)
      assert.equal(first[0],200)
      assert.match(first[2],/Edit Thriller/)
      assert.deepEqual(await request(edit),first)
      trace.push(first,await request('/albums/missing/edit',null,app.start))
      assert.equal(trace.at(-1)[0],404)
      for (const body of [null,{...fields,...method}]) {
        const absent = await request('/albums/missing/edit',body)
        assert.equal(absent[0],404)
        trace.push(absent)
      }
      const original = await app.read()
      for (const change of [{title:' '},{year:'3.5'},{artist:''},{title:'<title>',artist:'',year:'-4'},
        {title:new File(['content'],'name.txt')}]) {
        const form = new FormData()
        for (const [key,val] of Object.entries({...fields,...change,...method})) form.append(key,val)
        const invalid = await request(edit,form)
        assert.equal(invalid[0],400)
        assert.match(invalid[2],/role="alert"/)
        assert.match(invalid[2],/aria-invalid="true"/)
        assert.match(invalid[2],/aria-describedby="album-\w+-error"/)
        if (change.title === '<title>') assert.match(invalid[2],/&lt;title&gt;/)
        trace.push(invalid)
      }
      const failed = await request(edit,{...fields,title:'Unavailable',...method})
      assert.equal(failed[0],500)
      assert.equal(failed[2],'Unable to save album')
      assert.deepEqual(app.errors,[['Failed to save album:','DataTableDatabaseError']])
      trace.push(failed,app.errors)
      if (patch) {
        const refused = await request(edit,fields)
        assert.ok([404,405].includes(refused[0]))
        trace.push(refused)
      }
      assert.deepEqual(await app.read(),original)
      const saved = await request(edit,{...fields,...method})
      assert.equal(saved[0],303)
      assert.equal(saved[1].location,show)
      assert.deepEqual(await app.read(),{id:'thriller',title:'Sea & Sky',artist:'Sun',year:2026})
      trace.push(saved,await request(show))
      assert.match(trace.at(-1)[2],/Sea &amp; Sky/)
    } finally {await app.close()}
  }
  const example = p.code(4)
  for (const line of ['POST '+edit,'303 Location: '+show,'GET '+show]) assert.ok(example.includes(line))
  const enhanced = await application(p,'enhanced',{pending:true})
  await enhanced.close()
  p.complete()
  return trace
}

test('09 initial page, schema, errors, store failure, redirect and PATCH override',async()=>{
  const expected = await actions(pinned)
  assert.deepEqual(await actions(local), expected)
})

async function navigationSignals(page) {
  // Settle promises in a controlled order. A later save must own the live
  // button even if an earlier handler fails after that save was started.
  const states = await page.evaluate(async () => {
    const button = document.querySelector('button')
    const status = document.querySelector('[role=status]')
    const seen = []
    const paint = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
    const observe = async () => {
      await paint()
      seen.push([button.textContent,button.disabled,status.textContent])
    }
    const dispatch = element => {
      const task = Promise.withResolvers()
      element.dispatchEvent(Object.assign(new Event('rmx:navigation',{bubbles:true}),{finished:task.promise}))
      return task
    }
    const unrelated = dispatch(document.querySelector('form'))
    unrelated.resolve(new AbortController().signal)
    await observe()
    const old = dispatch(button)
    await observe()
    const newer = dispatch(button)
    old.reject(new Error('Old reply'))
    await observe()
    newer.resolve(AbortSignal.abort())
    await observe()
    const failed = dispatch(button)
    failed.reject(new Error('Interrupted'))
    await observe()
    const retry = dispatch(button)
    await observe()
    retry.resolve(new AbortController().signal)
    await observe()
    return seen
  })
  const resting = ['Save album',false,''], waiting = ['Saving…',false,'']
  assert.deepEqual(states,[resting,waiting,waiting,resting,
    ['Save album',false,'Couldn’t save the album. Try again.'],waiting,resting])
  return states
}

async function browserForm(browser, dir, pending, patch) {
  const p = project(dir)
  const name = browser.browserType().name()+(pending?'-client':patch?'-override':'-plain')
  const app = await application(p,name,{pending,patch})
  const {createRequestListener} = p.load('node-fetch-server')
  const events = [], errors = []
  let hold
  const server = createServer(createRequestListener(async request => {
    if (request.method === 'POST' && hold) await hold.promise
    const reply = await app.router.fetch(request)
    const path = new URL(request.url).pathname
    if (path.startsWith('/albums/')) events.push([request.method,path,reply.status,reply.headers.get('location')])
    return reply
  }))
  const page = await browser.newPage({javaScriptEnabled:pending})
  const trace = []
  page.setDefaultTimeout(7000)
  page.on('pageerror',error => errors.push(error.message))
  try {
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    const origin = 'http://127.0.0.1:'+server.address().port
    await page.route('**/*', r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort())
    assert.equal((await page.goto(origin+edit)).status(),200)
    const title = page.getByLabel('Title'), year = page.getByLabel('Year')
    const button = page.getByRole('button')
    const original = await app.read()
    assert.equal(await title.inputValue(),original.title)
    if (pending) {
      await page.waitForFunction(()=>window.hydrated)
      trace.push(await navigationSignals(page))
      await page.evaluate(() => {
        window.marker = 1
        document.querySelector('form').addEventListener('submit',e=>e.preventDefault(),{once:true})
      })
      await button.click()
      assert.equal(await button.textContent(),'Save album')
      assert.equal(events.length,1)
    } else if (patch) {
      assert.equal(await page.locator('[name=_method]').inputValue(),'PATCH')
    }
    await title.fill('  A & B  ')
    await year.fill('1.5')
    const invalid = page.waitForResponse(r => r.request().method()==='POST')
    if (pending) hold = Promise.withResolvers()
    await year.press('Enter',{noWaitAfter:true})
    if (pending) {
      await page.getByText('Saving…').waitFor()
      assert.equal(await button.isEnabled(),true)
      hold.resolve()
    }
    assert.equal((await invalid).status(),400)
    await page.getByRole('alert').waitFor()
    assert.equal(await title.inputValue(),'  A & B  ')
    assert.equal(await year.inputValue(),'1.5')
    assert.equal(await year.getAttribute('aria-describedby'),'album-year-error')
    assert.equal(await page.locator('#album-year-error').textContent(),'Enter a positive whole year')
    assert.deepEqual(await app.read(),original)
    await page.getByText('Save album').waitFor()
    if (pending) {
      assert.equal(await page.evaluate(()=>window.marker),1)
      assert.equal(await page.getByRole('status').textContent(),'')
    }
    await year.fill('2001')
    if (pending) hold = Promise.withResolvers()
    await button.click({noWaitAfter:true})
    if (pending) {
      await page.getByText('Saving…').waitFor()
      hold.resolve()
    }
    await page.waitForURL(origin+show)
    await page.getByRole('heading',{name:'A & B'}).waitFor()
    if (pending) assert.equal(await page.evaluate(()=>window.marker),1)
    const saved = await app.read()
    assert.deepEqual(saved,{...original,title:'A & B',year:2001})
    assert.equal((await page.reload()).status(),200)
    assert.equal(await page.locator('h1').textContent(),'A & B')
    assert.deepEqual(events,[
      ['GET',edit,200,null],['POST',edit,400,null],['POST',edit,303,show],
      ['GET',show,200,null],['GET',show,200,null],
    ])
    assert.deepEqual(errors,[])
    return {events,saved,trace}
  } finally {
    hold?.resolve()
    await page.close()
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    await app.close()
  }
}

for (const [title, pending, patch] of [
  ['native POST without JavaScript',false,false],
  ['PATCH via POST without JavaScript',false,true],
  ['hydrated pending feedback and retry',true,false],
]) {
  compareBrowsers('09 '+title,(browser,dir)=>browserForm(browser,dir,pending,patch))
}
