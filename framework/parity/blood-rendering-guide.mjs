import assert from 'node:assert/strict'
import {test} from 'node:test'
import {chapter, compareBrowsers, local, pinned, response, usingPage} from './blood-workflows.mjs'

const project = chapter('04-rendering-ui.md',
  '2d2f22c34fc6efec78f87bff0a0cfc87f42cf1867074668266ff8666b04cd766', 20, 10)
const albums = [{id:'blue hour', artist:'A & B', title:'<Blue>', year:2000},
  {id:'light', artist:'Ada', title:'Light', year:2026}]
const examples = new Map()
function prepare(dir) {
  if (examples.has(dir)) return examples.get(dir)
  const p = project(dir)
  const {entry, write, code} = p
  for (const i of [0,1,2,4,6,7,12,13,17,18]) entry('ui/' + i, i)
  entry('ui/3', 3, {after:'export {AlbumTitle}'})
  entry('ui/5', 5, {after:'export {AlbumSearch}'})
  entry('ui/8', 8, {before:'export function Clock(handle) {',
    after:'return () => <output>{String(handle.signal.aborted)}</output> }'})
  write('routes', `import {route, get} from "remix/routes"
    export const routes = {albums:route('/albums', {show:get('/:albumId')})}`)
  write('actions/albums/data', 'export async function getAlbum(id) {return ' +
    JSON.stringify(albums) + '.find(a => a.id === id)}')
  write('actions/albums/show-page', `import {AlbumHeading} from '../../ui/0.mjs'
    export function AlbumPage(handle) {return () => <AlbumHeading {...handle.props.album} />}`)
  entry('actions/albums/controller', 9)
  entry('actions/albums/missing', 10, {
    before:`import {AlbumPage} from './show-page.tsx'
      export function missing(context, album){`, after:'}'})
  entry('document', 11)
  assert.equal(code(15), 'npm i @remix-run/ui')
  entry('ui/16', 16, {after:'export {css, accordion}'})
  entry('actions/albums/feed', 19)
  const css = code(14)
  p.complete()
  examples.set(dir, {...p, css})
  return examples.get(dir)
}

async function server(dir) {
  const {load, read} = prepare(dir)
  const {createElement:h} = load('component')
  const {renderToString:html} = load('component/server')
  const {AlbumHeading} = await read('ui/0')
  const {AlbumByline} = await read('ui/1')
  const {Catalog, AlbumPrice} = await read('ui/6')
  const {RecentlyViewed} = await read('ui/7')
  const {AlbumNotes} = await read('ui/18')
  const {Document} = await read('document')
  const {renderAlbumFeed} = await read('actions/albums/feed')
  const {accordion, css} = await read('ui/16')
  assert.equal(typeof accordion.trigger, 'function')
  assert.equal(css, load('component').css)
  const heading = await html(h(AlbumHeading, albums[0]))
  assert.match(heading, /A &amp; B.*&lt;Blue&gt;/)
  const byline = await html(h(AlbumByline, albums[0]))
  assert.match(byline, /2000/)
  const price = await html(h(Catalog, {}, h(AlbumPrice, {amount:1.2})))
  assert.match(price, /USD.*1\.20/)
  const recent = await html(h(RecentlyViewed, {}))
  assert.match(recent, /Loading recently viewed/)
  const notes = await html(h(AlbumNotes, {notesHtml:'<b>Approved</b>'}))
  assert.equal(notes, '<section><b>Approved</b></section>')
  for (const tree of [h(AlbumPrice, {amount:1}), h('div', {innerHTML:'<i>test</i>'}),
    h('iframe', {srcDoc:'<i>test</i>'})]) await assert.rejects(html(tree))
  const shells = []
  for (const title of [undefined, 'A & <B>']) {
    const scriptEntry = {href:'/app.js', preloads:['/a.js','/b.js'], importMap:{imports:{'a':'/a.js'}}}
    const shell = await html(h(Document, {scriptEntry, title, head:h('meta', {name:'theme-color', content:'navy'})},
      h(AlbumHeading, albums[1])))
    assert.match(shell, /<html lang="en">/)
    assert.match(shell, /<title>(Albums|A &amp; &lt;B&gt;)<\/title>/)
    assert.match(shell, /theme-color.*importmap.*modulepreload.*modulepreload.*app\.js.*Light/)
    shells.push(shell)
  }
  const feed = await response(renderAlbumFeed(albums))
  assert.match(feed[2], /\/albums\/blue%20hour">&lt;Blue&gt;/)
  const {routes} = await read('routes')
  const controller = (await read('actions/albums/controller')).default
  const {missing} = await read('actions/albums/missing')
  const {render} = load('middleware/render')
  const router = load('router').createRouter({middleware:[render()], defaultHandler:c=>missing(c, albums[0])})
  router.map(routes.albums, controller)
  const pages = []
  for (const path of ['/albums/blue%20hour','/albums/missing','/elsewhere']) {
    pages.push(await response(router.fetch(new Request('https://albums.invalid' + path))))
  }
  assert.deepEqual(pages.map(row => row[0]), [200,404,404])
  assert.ok(pages[0][2].includes(heading))
  assert.equal(pages[1][2], 'Album not found')
  assert.equal(pages[2][1]['cache-control'], 'no-store')
  return {heading, byline, price, recent, notes, shells, feed, pages}
}

test('04 request rendering, escaping, context, document and feed', async () => {
  const expected = await server(pinned)
  assert.deepEqual(await server(local), expected)
})

async function interactions(data) {
  const {h, createRoot, ui} = window.guide
  const main = document.querySelector('main')
  const root = createRoot(main)
  const draw = (view, props={}) => {root.render(h(ui[view], props)); root.flush()}
  const next = () => new Promise(resolve => requestAnimationFrame(() => {root.flush(); resolve()}))
  const all = s => [...main.querySelectorAll(s)]
  const texts = s => all(s).map(n => n.textContent)
  draw('ComponentModelDemo')
  const votes = [texts('strong')]
  for (const i of [1,0,1]) {
    all('button')[i].click()
    await next()
    votes.push(texts('strong'))
  }
  draw('AlbumTitle', data[0])
  draw('AlbumTitle', data[1])
  const title = [main.textContent, main.querySelector('h1').title]
  draw('AlbumList', {albums:data})
  const saved = all('li')[1]
  const filtered = [texts('li')]
  for (const term of ['LIGHT', 'g', 'no result', '']) {
    const input = main.querySelector('input')
    input.value = term
    input.dispatchEvent(new Event('input', {bubbles:true}))
    await next()
    filtered.push([texts('li'), saved === main.querySelector('li')])
  }
  root.render(h('div', {}, h(ui.AlbumSearch, {}), h(ui.AlbumSearch, {})))
  root.flush()
  const labels = all('label').map((n,i) => !!n.htmlFor && n.control === all('input')[i])
  const recent = []
  for (const value of [null, ['Blue','Light']]) {
    if (value) localStorage.setItem('recently-viewed', JSON.stringify(value))
    else localStorage.removeItem('recently-viewed')
    draw('RecentlyViewed')
    await next()
    recent.push(main.textContent)
    draw('AlbumTitle', data[0])
  }
  const oldSet = window.setInterval, oldClear = window.clearInterval
  const timers = []
  try {
    window.setInterval = (_,ms) => {timers.push(ms); return 42}
    window.clearInterval = id => timers.push(id)
    draw('Clock')
    await next()
    draw('AlbumTitle', data[0])
    await next()
  } finally {
    window.setInterval = oldSet
    window.clearInterval = oldClear
  }
  main.className = 'album-grid'
  draw('AlbumCard', {title:'Track', soldOut:false})
  const readCard = () => {
    const s = getComputedStyle(main.querySelector('article'))
    return [s.opacity, s.borderRadius, main.querySelector('p').textContent, s.borderTopColor]
  }
  const card = readCard()
  draw('AlbumCard', {title:'Track', soldOut:true})
  const theme = [getComputedStyle(main).getPropertyValue('--color-accent').trim(), getComputedStyle(main).gap]
  window.controls = {draw, readCard, root}
  return {votes, title, filtered, labels, recent, timers, card, theme}
}

compareBrowsers('04 component model, cascade layers, live props and primitives', async (browser,dir) => {
  const {css, bundle} = prepare(dir)
  const script = bundle(`export {createElement as h, createRoot} from 'remix/component'
    ${[2,3,4,5,7,8,12,13,17].map(i=>'import * as x'+i+" from './ui/"+i+".mjs'").join('\n')}
    export const ui = {...x2,...x3,...x4,...x5,...x7,...x8,...x12,...x13,...x17}`)
  return usingPage(browser, {script, css}, async page => {
    await page.setViewportSize({width:900,height:720})
    await page.mouse.move(850,700)
    const client = await page.evaluate(interactions, albums)
    assert.deepEqual(client.votes, [['12','9'],['12','10'],['13','10'],['13','11']])
    assert.deepEqual(client.title, ['Light','Originally <Blue>'])
    assert.deepEqual(client.filtered, [['<Blue>','Light'],[['Light'],true],[['Light'],true],[[],false],[['<Blue>','Light'],false]])
    assert.deepEqual(client.labels, [true,true])
    assert.deepEqual(client.recent, ['', 'BlueLight'])
    assert.deepEqual(client.timers, [1000,42])
    assert.deepEqual(client.card.slice(0,3), ['1','12px','In stock'])
    assert.deepEqual(client.theme, ['#6d28d9','36px'])
    await page.setViewportSize({width:480,height:720})
    await page.locator('article').hover()
    const small = await page.evaluate(() => window.controls.readCard())
    assert.deepEqual(small, ['0.55','0px','Sold out','rgb(109, 40, 217)'])
    await page.mouse.move(470,700)
    await page.evaluate(() => window.controls.draw('StylingCardDemo'))
    const columns = () => page.locator('article').evaluate(n => getComputedStyle(n).gridTemplateColumns.split(' ').length)
    assert.equal(await columns(), 1)
    await page.setViewportSize({width:900,height:720})
    assert.equal(await columns(), 2)
    await page.locator('article').hover()
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.title')).color === 'rgb(216, 58, 90)' &&
      getComputedStyle(document.querySelector('button')).backgroundColor === 'rgb(184, 50, 77)')
    await page.evaluate(() => window.controls.draw('AccordionPrimitives'))
    const state = () => page.locator('button').evaluateAll(ns => ns.map(n => n.getAttribute('aria-expanded')))
    const initial = await state()
    assert.deepEqual(initial, ['true','false','false'])
    await page.getByRole('button', {name:'Billing'}).press('Enter')
    await page.waitForFunction(() => document.querySelectorAll('button')[1].getAttribute('aria-expanded') === 'true')
    const toggled = await state()
    await page.locator('button').nth(2).evaluate(n => n.click())
    await page.evaluate(() => window.controls.root.flush())
    assert.deepEqual(await state(), toggled)
    await page.evaluate(() => window.controls.root.dispose())
    assert.equal(await page.locator('main').textContent(), '')
    return {client, small, initial, toggled}
  })
})
