import assert from 'node:assert/strict'
import {test} from 'node:test'
import {chapter, compareBrowsers, local, pinned, response, usingPage} from './blood-workflows.mjs'

const project = chapter('06-streaming-ui-with-frames.md',
  'b5788d62f635ee79f3be10803ce10bdcaa6164f5a0fb5dbea99f98bd7ab3eea5', 12, 11)
const cache = new Map()
function prepare(dir) {
  if (cache.has(dir)) return cache.get(dir)
  const p = project(dir)
  const {entry,write,code} = p
  const head = `import {Frame} from "remix/component"
    import {routes} from "./routes.ts"
    const album = {id:"blue",title:"Blue"}`
  entry('routes', 0)
  entry('actions/albums/controller', 1)
  entry('actions/albums/show-page', 2)
  write('actions/albums/data', `const albums = [{id:"blue",title:"Blue"},{id:"light",title:"Light"}]
    export async function getAlbum(id){return albums.find(a => a.id === id)}
    export async function getRecommendations(album){return albums.filter(a => a.id !== album.id)}`)
  write('actions/albums/recommendations', `export function AlbumRecommendations(handle) {
    return () => <ul>{handle.props.albums.map(a => <li key={a.id}>{a.title}</li>)}</ul>
  }`)
  write('actions/document', `export function Document(handle) {
    return () => <html><head><title>{handle.props.title}</title></head><body>{handle.props.children}</body></html>
  }`)
  for (const n of [3,6,8,10]) entry('view' + n, n, {before:head + '\nexport const view = (', after:')'})
  entry('router', 4)
  write('assets', 'export const assets={getScriptEntry(){throw Error("Unexpected asset lookup")}}')
  entry('string', 5, {before:`import {AlbumRecommendations} from './actions/albums/recommendations.tsx'
    import {getAlbum,getRecommendations} from './actions/albums/data.ts'
    const recommendations = await getRecommendations(await getAlbum("blue"))`,
    after:'export {html}'})
  entry('reload', 7, {before:'export async function reload(handle){',after:'}'})
  // The guide supplies the form expression and its imports, leaving the
  // containing client entry and the application's album fields to the reader.
  write('edit', head + '\n' + code(9).replace('// Inside a client-entry component\'s render function:',
    `import {clientEntry} from 'remix/component'
      export const Edit = clientEntry(import.meta.url, function Edit(handle) {
        handle.queueTask(() => {window.editor = handle})
        return () =>`) + '\n})')
  // A controller owns a map's direct leaves. Use the album map as the
  // standalone browser entry, retaining the original nested href builders.
  write('spa/routes', `import {routes as all} from '../routes.ts'
    export const routes = all.albums`)
  write('spa/actions/controller', "export {default} from '../../actions/albums/controller.mjs'")
  entry('spa/main', 11, {after:'export {app}'})
  p.complete()
  cache.set(dir,p)
  return p
}

function stable(text) {
  const ids = new Map()
  for (const [,id] of text.matchAll(/<!-- rmx:[hf]:([hf][a-f0-9]{8}) -->/g)) {
    assert.ok(!ids.has(id))
    ids.set(id, id[0] + ids.size)
  }
  return text.replace(/[hf][a-f0-9]{8}/g, id => ids.get(id) ?? id)
}

async function server(dir) {
  const {load,read} = prepare(dir)
  const {router} = await read('router')
  const {routes} = await read('routes')
  const controller = (await read('actions/albums/controller')).default
  router.map(routes.albums, controller)
  const pages = []
  for (const path of ['/albums/blue','/albums/blue/recommendations','/albums/light','/albums/missing',
    '/albums/missing/recommendations']) {
    const [status,headers,html] = await response(router.fetch('https://albums.invalid' + path))
    pages.push([status,headers,stable(html)])
  }
  assert.deepEqual(pages.map(r => r[0]), [200,200,200,404,404])
  assert.match(pages[0][2], /Blue — Albums.*<h1>Blue<\/h1>.*<li>Light<\/li>/s)
  assert.match(pages[2][2], /<h1>Light<\/h1>.*<li>Blue<\/li>/s)
  assert.ok(pages[1][2].includes((await read('string')).html))
  assert.ok(pages.slice(3).every(r => r[2] === 'Album not found'))
  const {renderToStream} = load('component/server')
  const {createElement:h} = load('component')
  const streams = []
  for (const number of [3,6]) {
    const {view} = await read('view' + number)
    const pending = Promise.withResolvers()
    const calls = []
    const tree = h('html', {}, h('body', {}, view))
    const reader = renderToStream(tree, {resolveFrame(src, target){
      calls.push([src, target])
      return pending.promise
    }}).getReader()
    const decoder = new TextDecoder()
    const first = decoder.decode((await reader.read()).value)
    assert.match(first,/Loading recommendations…/)
    assert.doesNotMatch(first, /<li>/)
    pending.resolve((await read('string')).html)
    let tail = ''
    for (;;) {
      const {done,value} = await reader.read()
      if (done) break
      tail += decoder.decode(value)
    }
    assert.match(tail, /<li>Light<\/li>/)
    assert.equal(calls.length,1)
    assert.ok(calls[0][0].endsWith('/albums/blue/recommendations'))
    assert.equal(calls[0][1],number === 6 ? 'album-recommendations' : undefined)
    streams.push([stable(first + tail),calls])
  }
  return {pages, streams}
}
test('06 album controller, nested request, blocking and deferred streams', {timeout:12000}, async () => {
  const expected = await server(pinned)
  assert.deepEqual(await server(local), expected)
})

compareBrowsers('06 use the same controller without a server resolver', async (browser,dir) => {
  const {bundle} = prepare(dir)
  const script = bundle("export const start = () => import('./spa/main.mjs')")
  const fetched = []
  const route = (r,url) => {if (url.pathname.startsWith('/albums/')) fetched.push(url.pathname)}
  return usingPage(browser, {script,route}, async page => {
    await page.evaluate(async () => {
      history.replaceState(null, '', '/albums/blue')
      window.app = (await window.guide.start()).app
    })
    await page.waitForFunction(() => document.querySelector('li')?.textContent === 'Light')
    const state = await page.evaluate(async () => {
      const read = () => [document.title,document.querySelector('h1').textContent,document.querySelector('li').textContent]
      const rows = [read()]
      await app.frames.top.reload({src:'/albums/light'})
      rows.push(read())
      app.dispose()
      return rows
    })
    assert.deepEqual(fetched,[])
    assert.deepEqual(state, [['Blue — Albums','Blue','Light'],['Light — Albums','Light','Blue']])
    return state
  })
})

async function pageSource(p) {
  const {createElement:h} = p.load('component')
  const {renderToStream} = p.load('component/server')
  const {Edit} = await p.read('edit')
  const views = await Promise.all([6,8,10].map(n => p.read('view'+n)))
  const tree = h('html',{}, h('head',{},h('title',{},'Edit')), h('body',{},
    h('input',{id:'notes'}),h('main',{},views[0].view),views[1].view,views[2].view,h(Edit)))
  return new Response(renderToStream(tree, {resolveFrame:() => '<p>First</p>',
    resolveClientEntry:() => ({href:'/entry.js',exportName:'Edit'})})).text()
}

const recs = '/albums/blue/recommendations'
const frame = 'album-recommendations'

compareBrowsers('06 named frame, mutation, cancellation, form and targeted link', async (browser,dir) => {
  const p = prepare(dir)
  const html = await pageSource(p)
  const script = p.bundle(`export {Edit} from './edit.mjs'
    export {run} from 'remix/component'
    export {reload} from './reload.mjs'`)
  const requests = [], late = Promise.withResolvers()
  let counter = 0
  const route = async (r, url) => {
    const req = r.request()
    const headers = req.headers()
    if (url.pathname === '/late' || url.pathname === recs || url.pathname === '/' && headers['x-remix-frame']) {
      requests.push([req.method(),url.pathname,headers['x-remix-frame'],headers['x-remix-target']])
      if (url.pathname === '/') return false
      if (url.pathname === '/late') {
        await late.promise
        await r.fulfill({contentType:'text/html', body:'<p>Late</p>'})
      } else {
        await r.fulfill({contentType:'text/html',body:'<p>Album ' + (++counter) + '</p>'})
      }
      return true
    }
    return false
  }
  return usingPage(browser,{script,html,route}, async page => {
    const can = await page.evaluate(async frame => {
      window.app = window.guide.run({async loadModule(url,name){return (await import(url))[name]}})
      await app.ready()
      window.target = () => app.frames.get(frame)
      window.notes = document.getElementById('notes')
      notes.value = 'Unsaved'
      return !!window.navigation && 'sourceElement' in NavigateEvent.prototype
    },frame)
    const content = page.locator('main p')
    assert.equal(await content.textContent(), 'First')
    assert.equal(await page.evaluate(() => !!window.editor), true)
    const started = page.waitForRequest(r => new URL(r.url()).pathname === '/late')
    await page.evaluate(() => {
      window.first = target().reload({src:'/late'}).then(signal => signal.aborted)
    })
    await started
    const result = await page.evaluate(async src => {
      const current = await target().reload({src})
      return [await window.first, current.aborted]
    }, recs)
    assert.deepEqual(result, [true,false])
    late.resolve()
    assert.equal(await content.textContent(), 'Album 1')
    const mutate = async title => {
      const response = page.waitForResponse(r => r.request().method() === 'POST')
      await page.evaluate(title => {
        const form = document.querySelector('form[method=post]')
        const input = document.createElement('input')
        input.name = 'title'
        input.value = title
        form.replaceChildren(input)
        form.requestSubmit()
      }, title)
      return (await response).status()
    }
    assert.equal(await mutate(' '), 422)
    assert.equal(await content.textContent(), 'Album 1')
    assert.equal(await mutate('Changed'), 303)
    const waitFor = n => page.waitForFunction(n =>
      document.querySelector('main p')?.textContent === 'Album ' + n, n)
    await waitFor(2)
    assert.equal(await page.evaluate(() => notes === document.querySelector('#notes') && notes.value), 'Unsaved')
    // Run all three reload expressions with the instance's real handles.
    await page.evaluate(async () => {await window.guide.reload(window.editor)})
    assert.equal(await content.textContent(), 'First')
    assert.equal(counter,3)
    if (can) {
      await page.locator('#notes').fill('Keep')
      await page.locator('form[method=get] button').click()
      await waitFor(4)
      await page.locator('a').click()
      await waitFor(5)
      assert.equal(new URL(page.url()).pathname, '/albums/blue')
      assert.equal(await page.locator('#notes').inputValue(), 'Keep')
    }
    assert.ok(requests.filter(row => row[1] !== '/').every(([method,,header,name]) =>
      method === 'GET' && header === 'true' && name === frame))
    assert.equal(requests.filter(row => row[1] === '/').length,2)
    await page.evaluate(() => app.dispose())
    return {can,requests}
  })
})
