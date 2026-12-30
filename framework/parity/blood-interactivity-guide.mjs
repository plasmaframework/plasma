import assert from 'node:assert/strict'
import {test} from 'node:test'
import {chapter, compareBrowsers, local, pinned, usingPage} from './blood-workflows.mjs'

const project = chapter('05-interactivity.md',
  'dce58eb6f0d26de6cd4237562386f78b50ffa341c7bfe59c2fe0e65d63bf9006', 25, 16)
const location = 'actions/albums/edit/public/'
const album = {id:'blue hour', title:'Blue', artist:'A & B', year:2000}
const cache = new Map()

function prepare(dir) {
  if (cache.has(dir)) return cache.get(dir)
  const p = project(dir)
  const {entry, write, bundle} = p
  write('routes', `import {route, get, form} from "remix/routes"
    export const routes = {albums:route('/albums', {show:get('/:albumId'), edit:form('/:albumId/edit')})}`)
  for (const n of [0,1,21]) entry(location + n, n)
  entry('boot', 2, {after:'export {app}'})
  entry('widget', 3)
  for (const [n, name] of Object.entries({4:'Counter',5:'RenameButton',9:'AlbumForm',10:'TitleInputs',
    11:'SaveButton',12:'MeasuredPanel',17:'AlbumLink',18:'AlbumNavigation'})) {
    entry('ui/' + n, Number(n), {after:'export {' + name + '}'})
  }
  entry('ui/6', 6, {
    before:`import {on} from 'remix/component'
      export function Save(handle){
        let status = 'initial', href = handle.props.href
        return () => <button mix={on("click", async () => {`, after:'})}>{status}</button> }'})
  entry('ui/7', 7, {
    before:`import {on,ref} from 'remix/component'
      export function Details(handle) {
        let showDetails = false, detailsSection
        return () => <><button mix={on("click", () => {`,
    after:`})}>More</button>
        {showDetails && <section mix={ref(n => {detailsSection=n})}>Details</section>}</> }`})
  for (const i of [8,13,14,16,22]) entry('ui/' + i, i)
  entry('ui/cart-model', 15)
  entry('ui/19', 19, {before:`import {routes} from '../routes.ts'
    export function Intent(handle){return () => (`,after:')}'})
  entry('ui/prefetch', 20)
  entry('ui/long-press', 23)
  entry('ui/24', 24, {
    before:`import {on} from 'remix/component'
      import {longPress, longPressType} from './long-press.tsx'
      export function Hold(){return () => (`, after:')}'})
  p.complete()
  const script = bundle(`import {createElement, createRoot} from 'remix/component'
    export {AlbumEditForm} from './${location}21.mjs'
    export {ViewportWidth} from './ui/13.mjs'
    export {Cart} from './ui/16.mjs'
    export const boot = () => import('./boot.mjs')
    export const startWidget = () => import('./widget.mjs')
    export const prefetch = () => import('./ui/prefetch.mjs')
    ${[4,5,6,7,8,9,10,11,12,13,14,16,17,18,19,22,24].map(n=>"import * as u"+n+" from './ui/"+n+".mjs'").join('\n')}
    const ui = {...u4,...u5,...u6,...u7,...u8,...u9,...u10,...u11,...u12,...u13,...u14,...u16,...u17,...u18,...u19,...u22,...u24}
    let root
    export function draw(name, props) {
      root ??= createRoot(document.querySelector('main'))
      root.render(createElement(ui[name], props || {}))
      root.flush()
    }
    export const dispose = () => root.dispose()`)
  cache.set(dir, {...p, script})
  return cache.get(dir)
}

async function markup(dir, number) {
  const {load, read} = prepare(dir)
  const {createElement:h} = load('component')
  const {renderToStream} = load('component/server')
  const {AlbumEditForm} = await read(location + number)
  const {ViewportWidth} = await read('ui/13')
  const {Cart} = await read('ui/16')
  const tree = h('html', {}, h('head', {}, h('title', {}, 'Edit')), h('body', {},
    h('main', {}, h(AlbumEditForm, {album})),
    h('aside', {}, h(ViewportWidth), h(Cart, {initialItems:[{id:'x',quantity:2}], product:{id:'y',name:'Light'}})),
    h('div', {id:'support-widget'})))
  return new Response(renderToStream(tree, {resolveClientEntry(id, component) {
    assert.equal(component.$entryId, id)
    return {href:'/entry.js', exportName:component.name}
  }})).text()
}

test('05 enhance a normal POST with an explicit client boundary', async () => {
  for (const number of [0,1,21]) {
    const html = await markup(pinned, number)
    assert.match(html, /action="\/albums\/blue%20hour\/edit" method="post"/)
    assert.equal(html.includes('name="year"'), number !== 1)
    assert.match(html, /Measuring…/)
    function identities(text) {
      const ids = [...text.matchAll(/<!-- rmx:h:(h[\da-f]{8}) -->/g)].map(m => m[1])
      assert.equal(ids.length, number === 0 ? 2 : 3)
      assert.equal(new Set(ids).size, ids.length)
      const meta = JSON.parse(text.match(/id="rmx-data">(.*?)<\/script>/)[1])
      assert.deepEqual(Object.keys(meta.h), ids)
      return ids.reduce((s,id,i) => s.replaceAll(id, 'host-' + i), text)
    }
    assert.equal(identities(await markup(local, number)), identities(html))
  }
})

const draw = (page,name,props) => page.evaluate(([name,props]) => window.guide.draw(name,props), [name,props])
const matches = (page, selector, value) => page.waitForFunction(([s,v]) =>
  document.querySelector(s)?.textContent === v, [selector, value])

compareBrowsers('05 hydrate the server form, preserve edits, reject, retry and navigate', async (browser,dir) => {
  const {script} = prepare(dir)
  const html = await markup(dir,21)
  const saved = [], gates = [Promise.withResolvers(), Promise.withResolvers()]
  async function route(r, url) {
    const req = r.request()
    if (url.pathname === '/albums/blue%20hour/edit') {
      const body = await new Response(req.postDataBuffer(), {headers:req.headers()}).formData()
      saved.push([req.method(), Object.fromEntries(body)])
      await gates[saved.length - 1].promise
    }
    return false
  }
  const record = '<!doctype html><html><head><title>Album</title></head><body><main>Saved</main></body></html>'
  return usingPage(browser, {script, html, route, record}, async page => {
    const title = page.locator('input[name=title]')
    assert.equal(await title.inputValue(), 'Blue')
    const fields = await page.evaluate(() => {
      const form = document.querySelector('form')
      window.firstForm = form
      return [form.method, new URL(form.action).pathname, Object.fromEntries(new FormData(form))]
    })
    assert.deepEqual(fields, ['post','/albums/blue%20hour/edit',{title:'Blue', artist:'A & B', year:'2000'}])
    await title.fill('Early edit')
    await page.evaluate(async () => {
      await window.guide.startWidget()
      window.app = (await window.guide.boot()).app
    })
    assert.equal(await page.evaluate(() => document.querySelector('form') === firstForm), true)
    assert.equal(await title.inputValue(), 'Early edit')
    await matches(page, 'aside span', '1280px')
    await page.setViewportSize({width:730,height:640})
    await matches(page, 'aside span', '730px')
    await page.getByText('Add Light').click()
    await page.getByText('Add Light').click()
    await page.getByText('Cart (4)').click()
    await matches(page, 'aside p', '4 items in your cart.')
    const anchor = page.locator('#support-widget a')
    assert.equal(await anchor.getAttribute('href'), '/support')
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    assert.equal(await anchor.count(), 0)
    const before = await page.evaluate(() => history.length)
    await title.fill('   ')
    for (const i of [0,1]) {
      await page.getByText('Save album').click()
      await matches(page, 'form button', 'Saving…')
      assert.equal(await page.locator('form button').isDisabled(), true)
      gates[i].resolve()
      if (i === 0) {
        await matches(page, '[role=alert]', 'Enter a title')
        assert.equal(await title.inputValue(), '   ')
        await title.fill('New title')
      }
    }
    await matches(page, 'main', 'Saved').catch(async err => {
      throw Error(page.url() + ' ' + await page.locator('body').innerText(), {cause:err})
    })
    assert.equal(new URL(page.url()).pathname, '/albums/blue%20hour')
    assert.equal(await page.evaluate(() => history.length), before)
    assert.deepEqual(saved.map(([method,fields]) => [method,fields.title]), [['POST','   '],['POST','New title']])
    return {fields, saved}
  })
})

async function behaviours() {
  const {draw, dispose} = window.guide
  const main = document.querySelector('main')
  const all = s => [...main.querySelectorAll(s)]
  const next = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  const click = async i => {all('button')[i].click(); await next()}
  draw('Counter', {initialCount:3})
  await click(0)
  const count = main.textContent
  draw('RenameButton')
  await click(0)
  const focused = document.activeElement === all('input')[0]
  const scrolls = []
  const scroll = Element.prototype.scrollIntoView
  try {
    Element.prototype.scrollIntoView = function (opts) { scrolls.push([this.isConnected, this.textContent, opts.block]) }
    draw('Details')
    await click(0)
  } finally { Element.prototype.scrollIntoView = scroll }
  draw('KeyedList')
  const field = all('input')[1]
  field.value = 'Keep me'
  const order = () => all('input').map(n => n === field ? n.value : n.placeholder)
  const moves = [order()]
  for (const i of [0,7,6]) {
    await click(i)
    moves.push(order())
  }
  const set = window.setInterval, clear = window.clearInterval, random = Math.random
  const interval = []
  try {
    Math.random = () => 0
    window.setInterval = (fn,ms) => {interval.push(ms); return 55}
    window.clearInterval = id => interval.push(id)
    await click(1)
    moves.push(order())
    await click(2)
    draw('TitleInputs')
    await next()
  } finally {
    Math.random = random
    window.setInterval = set
    window.clearInterval = clear
  }
  for (const input of all('input')) {
    input.value = 'Changed'
    input.dispatchEvent(new Event('input', {bubbles:true}))
  }
  await next()
  const fields = [all('input').map(i => i.value)]
  await click(0)
  fields.push(all('input').map(i => i.value))
  const logs = [], log = console.log
  const timeouts = [], effects = []
  const start = window.setTimeout, stop = window.clearTimeout
  try {
    console.log = message => logs.push(message)
    draw('AlbumForm')
    const form = all('form')[0]
    const input = document.createElement('input')
    input.name = 'title'
    input.value = 'A title'
    form.append(input)
    effects.push(form.dispatchEvent(new Event('submit', {bubbles:true,cancelable:true})))
    draw('SaveButton')
    await click(0)
    const button = all('button')[0]
    effects.push(button.type, getComputedStyle(button).minWidth)
    draw('Hold')
    await next()
    const hold = all('button')[0]
    const pending = new Map()
    let id = 200
    window.setTimeout = (fn,ms,...args) => {
      if (ms !== 500) return start(fn,ms,...args)
      timeouts.push(ms)
      pending.set(++id,fn)
      return id
    }
    window.clearTimeout = key => {if (!pending.delete(key)) stop(key)}
    const send = name => hold.dispatchEvent(new PointerEvent(name, {bubbles:true}))
    for (const reason of ['pointerup','pointercancel','pointerleave']) {
      send('pointerdown')
      send(reason)
      effects.push(pending.size)
    }
    send('pointerdown')
    for (const fn of pending.values()) fn()
    pending.clear()
    send('pointerdown')
    draw('Counter', {initialCount:0})
    effects.push(pending.size)
  } finally {
    console.log = log
    window.setTimeout = start
    window.clearTimeout = stop
  }
  const optimistic = []
  draw('FavoriteForm', {action:'/favourite',favorite:false})
  const see = () => optimistic.push([all('button')[0].getAttribute('aria-pressed'),
    all('input')[0].value, all('span')[0].textContent])
  see()
  for (const ok of [false,true]) {
    const form = all('form')[0]
    const finished = Promise.withResolvers()
    form.dispatchEvent(Object.assign(new Event('rmx:navigation'), {
      formData:new FormData(form), finished:finished.promise
    }))
    await next()
    see()
    if (ok) {
      draw('FavoriteForm', {action:'/favourite',favorite:true})
      finished.resolve()
    } else finished.reject(Error('cancelled'))
    await next()
    see()
  }
  return {count, focused, scrolls, moves, interval, fields, logs, effects, timeouts, optimistic}
}

compareBrowsers('05 tasks, controlled fields, keyed moves, custom mixins and optimistic events', async (browser,dir) => {
  const {script} = prepare(dir)
  return usingPage(browser, {script}, async page => {
    const result = await page.evaluate(behaviours)
    assert.equal(result.count, 'Count: 4')
    assert.equal(result.focused, true)
    assert.deepEqual(result.scrolls, [[true,'Details','nearest']])
    assert.deepEqual(result.moves.map(row => row.indexOf('Keep me')), [1,2,1,2,1])
    assert.deepEqual(result.interval, [1000,55])
    assert.deepEqual(result.fields, [['Changed','Changed'],['Changed','Thriller']])
    assert.deepEqual(result.logs, ['A title','Mounted','Save album','Long press'])
    assert.deepEqual(result.effects, [false,'button','128px',0,0,0,0])
    assert.deepEqual(result.timeouts, [500,500,500,500,500])
    assert.deepEqual(result.optimistic, [['false','true',''],['true','false',''],
      ['false','true','Couldn’t save. Try again.'],['true','false',''],['true','false','']])
    await page.evaluate(() => {
      const Real = window.ResizeObserver
      window.disconnections = 0
      window.ResizeObserver = class extends Real {
        disconnect() { window.disconnections++; super.disconnect() }
      }
      document.querySelector('main').style.width = '257px'
    })
    await draw(page,'MeasuredPanel')
    await matches(page,'main','Panel width: 257px')
    await page.evaluate(() => {document.querySelector('main').style.width = '348px'})
    await matches(page,'main','Panel width: 348px')
    await page.evaluate(() => window.guide.dispose())
    assert.equal(await page.evaluate(() => window.disconnections), 1)
    return result
  })
})

compareBrowsers('05 pending requests, cancellation and late data', async (browser,dir) => {
  const {script} = prepare(dir)
  return usingPage(browser, {script}, async page => {
    await page.evaluate(() => {
      window.jobs = []
      // Release even aborted responses to exercise the late-result guard.
      window.fetch = (url, init) => {
        const gate = Promise.withResolvers()
        jobs.push({url:new URL(url, location.href), signal:init.signal, ...gate})
        return gate.promise
      }
    })
    const release = (i,text,status=200) => page.evaluate(([i,text,status]) =>
      jobs[i].resolve(new Response(text,{status})), [i,text,status])
    const jobs = () => page.evaluate(() => window.jobs.map(({url,signal}) => [url.search,signal.aborted]))
    await draw(page, 'Save', {href:'/save'})
    for (const [i,status] of [503,200].entries()) {
      await page.locator('button').click()
      await page.waitForFunction(n => window.jobs.length === n, i+1)
      await release(i,'',status)
      await matches(page,'button',status === 200 ? 'saved' : 'error')
    }
    await draw(page, 'AlbumSearch', {searchHref:'/search'})
    const field = page.locator('input')
    await field.fill('old')
    await matches(page,'main','Searching…')
    await field.fill('Blue & Gold')
    const pending = await jobs()
    assert.deepEqual(pending.slice(-2), [['?query=old',true],['?query=Blue+%26+Gold',false]])
    await release(3,'New album')
    await matches(page,'main','New album')
    await release(2,'Stale album')
    await field.fill('bad')
    await release(4,'failed',502)
    await matches(page,'[role=alert]','Search failed with status 502')
    assert.ok((await page.locator('main').textContent()).endsWith('New album'))
    await field.fill('leaving')
    await page.evaluate(() => window.guide.dispose())
    const disposed = await jobs()
    assert.deepEqual(disposed.at(-1), ['?query=leaving',true])
    await release(5,'Should not appear')
    assert.equal(await page.locator('main').textContent(), '')
    return {pending,disposed}
  })
})

compareBrowsers('05 native links, intent, programmatic prefetch and navigation', async (browser,dir) => {
  const {script} = prepare(dir)
  const record = '<!doctype html><html><head><title>Record</title></head><body><main>Record</main></body></html>'
  const requests = []
  const route = async (r,url) => {
    if (url.pathname.startsWith('/albums/')) {
      requests.push([url.pathname, r.request().headers()['x-remix-prefetch'] === 'true'])
    }
    return false
  }
  const results = []
  for (const mode of ['anchor','article','replace']) {
    await usingPage(browser, {script, route, record}, async page => {
      const {can, length} = await page.evaluate(async () => {
        window.app = (await window.guide.boot()).app
        return {can:!!window.navigation && 'sourceElement' in NavigateEvent.prototype, length:history.length}
      })
      const props = {albumId:'blue hour',title:'Blue'}
      if (mode === 'anchor') {
        for (const [path,act] of [['/albums/thriller', () => page.evaluate(() => window.guide.prefetch())],
          ['/albums/intent', async () => {
            await draw(page,'Intent',{albumId:'intent',title:'Intent'})
            await page.locator('a').focus()
          }]]) {
          const pending = can && page.waitForRequest(r => new URL(r.url()).pathname === path)
          await act()
          if (can) assert.equal((await pending).headers()['x-remix-prefetch'], 'true')
        }
        await draw(page,'AlbumLink',props)
        assert.equal(await page.locator('a').getAttribute('href'), '/albums/blue%20hour')
      } else await draw(page, 'AlbumNavigation', props)
      await page.locator({anchor:'a',article:'article',replace:'button'}[mode]).click()
      await page.waitForURL('**/albums/blue%20hour')
      await matches(page, 'main', 'Record')
      const delta = await page.evaluate(() => history.length) - length
      assert.equal(delta, mode === 'replace' ? 0 : 1)
      results.push([mode,can,delta])
    })
  }
  return {requests,results}
})
