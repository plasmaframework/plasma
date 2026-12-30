import fs from 'node:fs'
import {createRouter} from 'remix/router'
import {form, get, resource, resources, route} from 'remix/routes'
import {createMultiMatcher} from 'remix/route-pattern/match'
import {createHref} from 'remix/route-pattern/href'

const {rows, maps} = JSON.parse(fs.readFileSync(0, 'utf8'))
const matcher = createMultiMatcher({ignoreCase: true})
const entries = []
const names = new Map()
const traces = new WeakMap()
function wrap(key, before) {
  return async (ctx, next) => {
    let trace = traces.get(ctx) || []
    traces.set(ctx, trace)
    trace.push(key)
    const early = before?.(ctx)
    if (early) return early
    let result = await next()
    trace.push(key.toLowerCase())
    if (key === 'G') result.headers.set('X-Trace', trace.join(''))
    return result
  }
}
function reply(label, kind = 'app') {
  const handler = ctx => Response.json(ctx.params, {headers: {'X-Route': label, 'X-Kind': kind}})
  names.set(handler, label)
  return handler
}
const router = createRouter({
  matcher: {
    add(pattern, entry) {
      entries.push([names.get(entry.handler), entry.method, pattern])
      matcher.add(pattern, entry)
    },
    matchAll(url) { return url.href.endsWith('/missing') ? [] : matcher.matchAll(url) },
  },
  middleware: [wrap('G', ctx => {
    if (ctx.url.pathname === '/alias') {
      ctx.method = 'GET'
      ctx.url = new URL('/library/albums/A%2FB', ctx.url)
      ctx.params = {seed: 'yes', id: 'old'}
    }
  })],
})
const albums = resources('/albums', {names: {destroy: 'remove'}})
const library = route('/', {about: get('about'), find: get('find?x=1&flag'), public: '/public/*path', albums})
function controller(scope, fields) {
  const actions = {}
  for (const name of fields) {
    const handler = reply(scope + '.' + name, 'controller')
    actions[name] = name === 'show' ? {
      handler, middleware: [wrap('A', ctx => {
        if (ctx.params.id === 'blocked') return new Response('Blocked', {status: 403})
      })],
    } : handler
  }
  return {actions, middleware: [wrap('C')]}
}
router.mount('https://:team.test/library(/)', builder => {
  builder.map(library, controller('library', ['about', 'find', 'public']))
  builder.map(library.albums, controller('library.albums', Object.keys(albums)))
})
router.head('https://:team.test/library/albums/:id', reply('check'))
router.patch('/library/albums/:id', reply('patch'))
router.get('/library/albums/:id', reply('local'))
router.get('/library/find', reply('other'))
router.get('https://:team.test:8443/library/find', reply('preview'))
router.get('/assets/*file.:id', reply('asset'))
router.get('/:id/:id', reply('repeated'))
router.get('/missing', reply('hidden'))
const link = (p, params) => {
  try { return createHref(p, params) } catch (e) {
    if (e.name === 'CreateHrefError') return '-'
    throw e
  }
}
const values = {team: 'blue', id: 'A/B', file: 'folder/a', path: 'folder/a.jpg'}
const links = entries.map(([name, method, pattern]) => [
  name, method, pattern.source, link(pattern, values), link(pattern, {}),
])
const results = []
for (const {host, target, method} of rows) {
  const res = await router.fetch('https://' + host + target, {method, headers: {'X-Forwarded-Host': 'changed.test'}})
  const header = name => res.headers.get(name) ?? ''
  results.push({status: res.status, body: await res.text(), route: header('X-Route'),
    kind: header('X-Kind'), trace: header('X-Trace'), allow: header('Allow')})
}
const catalogues = maps.map(item => {
  const {many, base, only, param, exclude, names} = item
  try {
    const definitions = item.form
      ? form(base, {formMethod: item.form.method, names: {index: item.form.page, action: item.form.action}})
      : (many ? resources : resource)(base, {only, param, exclude,
          names: Object.fromEntries(names.map(p => [p.name, p.value]))})
    return Object.entries(definitions).map(([name, {method, pattern}]) => ({
      name, method, pattern: pattern.source, asset: false
    }))
  } catch (e) {
    if (e.name === 'ParseError' || /Cannot specify both/.test(e.message)) return null
    throw e
  }
})
process.stdout.write(JSON.stringify({links, results, catalogues}))
