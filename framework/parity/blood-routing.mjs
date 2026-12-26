// Compare named route resolution, HTTP method selection and links on the pinned runtime.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRouter } from 'remix/router'
import { RoutePattern } from 'remix/route-pattern'
import { createHref } from 'remix/route-pattern/href'
import { createMatcher } from 'remix/route-pattern/match'

for (const [name, version] of Object.entries({
  remix: '3.5.0', '@remix-run/route-pattern': '1.1.0', '@remix-run/fetch-router': '1.1.1',
})) {
  const file = new URL('./node_modules/' + name + '/package.json', import.meta.url)
  assert.equal(JSON.parse(readFileSync(file)).version, version)
}

const routes = [
  ['GET', '/files/:id.json', 'json'],
  ['GET', '/assets/:key.:ext', 'asset'],
  ['POST', '/assets/:key.:ext', 'save'],
  ['GET', '/assets/archive.:ext', 'archive'],
  ['GET', '/assets/archive.zip', 'zip'],
  ['HEAD', '/assets/:key.:ext', 'metadata'],
  ['GET', '/items(/:id)', 'item'],
  ['GET', '/docs/(:lang/)api(/v:version)/:topic(.html)', 'topic'],
  ['GET', '/packages(/v:major(.:minor))/:name(.:format)', 'pkg'],
  ['GET', '/station(/:city(/:terminal))', 'station'],
  ['GET', '/page/(print)', 'print'],
  ['GET', '/search', 'search'],
  ['GET', '/search?q', 'query'],
  ['GET', '/search?kind=jet', 'jet'],
  ['GET', '/search?kind=jet&kind=plane&kind=jet', 'aircraft'],
  ['GET', '/search?kind=jet&mode=map&q', 'map'],
  ['POST', '/search?kind=jet&kind=plane', 'post'],
  ['GET', '/flag?flag&flag=&q=A+B&value=%2B', 'flag'],
  ['GET', '/line/:id?line=1&tab=notes', 'notes'],
  ['GET', '/line/local', 'local'],
  ['GET', '/line/:id', 'line'],
  ['GET', '/atlas/*path', 'all'],
  ['GET', '/atlas/part-:id', 'part'],
  ['ANY', '/atlas/:key', 'any'],
  ['GET', '/places/caf%C3%A9/:city', 'place'],
  ['GET', '/time/12\\:30', 'time'],
  ['GET', '/versions/v:major.:minor.:patch', 'version'],
  ['GET', '/compare/:a.:b', 'first'],
  ['GET', '/compare/:x.:y', 'second'],
  ['GET', '/marks/:a(.:b)', 'marks'],
  ['GET', '/marks/a%2Eb', 'encoded'],
  ['GET', '/marks/a.b', 'literal'],
  ['GET', '/more/:id', 'more'],
  ['GET', '/prefix(/:year)/events?local', 'events'],
  ['GET', '/coast/*', 'coast'],
  ['GET', '/short/(pre):id', 'short'],
  ['GET', '/team/:tenant/reports(/:year(.:month))/v:major.:minor', 'report'],
  ['GET', '/flags?value=%FF&lit=%ZZ', 'raw'],
  ['GET', '/?index', 'index'],
  ['GET', '/', 'home'],
  ['GET', '/flights(/:day)/:code(.:format)?mode=map&layer=air&layer=labels', 'flight'],
  ['GET', '/script/:id\\.js', 'script'],
  ['GET', '/view/\\(raw\\)/\\*', 'escaped'],
  ['GET', '/:stem.*tail', 'download'],
  ['GET', '/file/:stem.*tail', 'file'],
  ['POST', '/file/:stem/*rest', 'post-file'],
  ['GET', '/bundle/:stem.:ext.*tail', 'bundle'],
  ['GET', '/variant/:stem(.*tail)', 'variant'],
  ['GET', '/catalog(/:id)', 'catalog'],
  ['GET', '/:tenant/inventory(/:id)', 'inventory'],
  ['GET', '/news(stand)/:id', 'news'],
  ['GET', '/chart(/:id).json', 'chart'],
  ['GET', '/:locale/graph(/:id)(.json)', 'graph'],
].map(([method, pattern, name]) => ({ method, pattern, name }))

const requests = [
  '/files/sky.json', '/files/sky.css', '/files/.json', '/files/a.b.json', '/files/a%2Eb.json',
  '/files/a%2fb.json', '/files/a%252Fb.json', '/files/two%20words.json', '/files/%C3%A9.json',
  '/files/a%2Ejson', '/files/x.json/', '/files/a.JSON', '/assets/sky.css', '/assets/sky',
  '/assets/archive.tar', '/assets/archive.zip', '/assets/archive.tar.gz', '/assets/.zip',
  '/assets/sky.', '/assets/a%2Fb.c%2Ed', '/assets/%E2%98%81%2E2.svg', '/assets/sky.css?v=1',
  'POST /assets/archive.zip', 'HEAD /assets/archive.zip', 'HEAD /assets/sky.css',
  'HEAD /assets/archive.tar', 'PATCH /assets/archive.zip', 'PUT /assets/sky.css',
  '/items', '/items/42', '/items/x%2Fy', '/items/', '/items/42/edit', '/items/A-B',
  '/docs/api/arrays', '/docs/en/api/v2/arrays', '/docs/api/v2/arrays.html',
  '/docs/fr/api/arrays.html', '/docs/api//arrays', '/docs/api/arrays.htm', '/docs/api/v1',
  '/packages/plasma', '/packages/v1/plasma', '/packages/v1.2/plasma.json',
  '/packages/v1.2/air%2Espace.wasm', '/packages/v1.2.3/plasma', '/packages/v2/plasma.json.zip',
  '/station', '/station/CDG', '/station/CDG/2F', '/station/CDG/2F/3',
  '/page/', '/page/print', '/page/pdf', '/search', '/search?q', '/search?q=', '/search?Q',
  '/search?q=x&kind=jet', '/search?kind=jet&kind=jet', '/search?kind=plane&kind=jet&extra',
  '/search?mode=map&kind=jet&q=a&kind=plane', '/search?kind=JET&kind=plane',
  '/search?kind=je%74&k%69nd=plane', '/search?kind=jet&kind=plane&kind=prop',
  'POST /search?kind=jet&kind=plane', 'POST /search?kind=jet', 'DELETE /search?kind=plane&kind=jet',
  '/flag?value=%2b&flag=yes&q=A%20B', '/flag?flag&q=A+B&value=+', '/flag?q=A+B&value=%2B',
  '/line/local?line=1&tab=notes', '/line/blue?line=1&tab=notes', '/line/blue?line=1',
  '/atlas/a', '/atlas/part-blue', '/atlas/part-', '/atlas/', '/atlas/part-1/tail',
  '/places/caf%c3%a9/%E2%98%81', '/time/12:30', '/time/12%3A30',
  '/versions/v0.1.0', '/versions/v0.1', '/versions/0.1.0', '/compare/abc.json',
  '/marks/a.b', '/marks/a%2Eb', '/marks/a.b.c', '/marks/x', '/marks/x.y',
  '/more/a.b', '/more/a%2eb', '/more/42', '/prefix/events?local',
  '/prefix/2026/events?local=true', '/prefix/2026/events', '/missing',
  '/', '/?index&random=yes', '/?other', '/files/%ZZ.json', '/files/%FF.json',
  '/files/%2E.json', '/files/%2E%2E.json', '/flags?value=%FF&lit=%25ZZ',
  'POST /atlas/part-blue', 'HEAD /atlas/a', 'OPTIONS /atlas/a', 'DELETE /atlas/abc/file',
  '/coast/', '/coast/nsw', '/coast/east/nsw/a.b', '/short/pre', '/short/prex', '/short/AB',
  '/team/air/reports/v0.5', '/team/air/reports/2026/v1.0',
  '/team/air/reports/2026.12/v1.2', '/team/air/reports/2026.12.10/v1.2',
  '/flights/QF1', '/flights/QF1?mode=map&layer=air',
  '/flights/2026-12-01/QF1?layer=labels&mode=map&layer=air',
  '/script/test.js', '/script/test.css', '/script/test%2Ejs', '/view/(raw)/*',
  '/report.csv', '/report.csv/orders', '/report', '/.csv', '/report%2Ecsv',
  '/a%2Fb.csv', '/a%2Fb.csv/incoming/one', 'POST /report.csv', 'HEAD /report.csv',
  '/file/f%2Fg.tar', '/file/f%2Fg.tar/orders', 'POST /file/f%2Fg/orders', '/file/tar',
  '/bundle/a.b.c/d', '/bundle/a%2Fb.c.d/e', '/bundle/name.csv',
  '/variant/item', '/variant/item.zip', '/variant/a%2Fb', '/variant/a%2Fb.txt/daily',
  '/catalog', '/catalog/42', '/catalogue/42', '/east/inventory', '/east/inventory/42',
  '/news/7', '/newsstand/7', '/newspaper/7', '/chart.json', '/chart/7.json', '/chart',
  '/au/graph', '/au/graph.json', '/au/graph/7', '/au/graph/7.json',
].map(request => request.includes(' ') ? request.split(' ') : ['GET', request])

const specs = [
  ['json', { id: 'sky' }], ['json', { id: 'a/b.c +?' }], ['json', { id: '🌏' }],
  ['asset', { key: 'x.y/z', ext: 'foo.bar' }], ['asset', { key: "!~*'()", ext: 'js' }],
  ['archive', { ext: 'tar' }], ['item', {}], ['item', { id: 'east' }],
  ['topic', { topic: 'dates' }], ['topic', { lang: 'fr', version: 3, topic: 'dates' }],
  ['pkg', { name: 'plasma' }], ['pkg', { major: 1, name: 'hello', format: 'js' }],
  ['pkg', { major: 1, minor: 2, name: 'air.space', format: 'json' }],
  ['station', {}], ['station', { city: 'CDG' }], ['station', { city: 'CDG', terminal: '2F' }],
  ['print', {}], ['query', {}], ['query', {}, [['q', 'one two'], ['q', 'a/b'], ['other', '~*+']]],
  ['aircraft', {}], ['aircraft', {}, [['kind', 'plane'], ['kind', 'jet'], ['view', '3d']]],
  ['map', {}, [['kind', 'jet'], ['kind', 'prop']]], ['flag', {}],
  ['notes', { id: 'metro' }, [['tab', 'news'], ['line', '1']]],
  ['all', { path: 'departure/abc def/x.y/' }], ['part', { id: 'EU.42' }],
  ['version', { major: 0, minor: 1, patch: 3 }], ['events', { year: 2026 }],
  ['marks', { a: 'east.coast' }], ['marks', { a: 'a/b', b: 'x.y' }],
  ['json', {}], ['item', { id: '..' }], ['all', { path: 'a/../b' }], ['asset', { key: 'no extension' }],
  ['time', {}], ['json', { id: '.' }], ['json', { id: '..' }], ['item', { id: '' }],
  ['coast', {}], ['coast', { '*': 'east/new town' }], ['short', { id: 'x' }],
  ['report', { tenant: 'AU', year: 2026, month: 12, major: 1, minor: 0 }],
  ['report', { tenant: 'central', major: 1, minor: 4 }], ['index', {}], ['home', {}], ['raw', {}],
  ['flight', { code: 'QF.1/2', format: 'json' }, [['q', 'North Sea'], ['layer', 'air']]],
  ['flight', { code: 'NZ123' }], ['script', { id: 'a.b' }], ['escaped', {}],
  ['download', { stem: 'report', tail: 'csv/orders' }],
  ['download', { stem: 'a/b', tail: 'csv' }],
  ['file', { stem: 'f/g', tail: 'tar/orders' }],
  ['bundle', { stem: 'a/b', ext: 'c', tail: 'd/e' }],
  ['variant', { stem: 'item' }], ['variant', { stem: 'a/b', tail: 'txt/daily' }],
  ['inventory', { tenant: 'east', id: 42 }], ['chart', {}], ['chart', { id: 7 }],
]

const origin = 'https://plasma.test'
const declarations = new Map(routes.map(row => [row.name, row.pattern]))
const router = createRouter()
for (const { method, pattern, name } of routes) {
  router.route(method, pattern, ctx => Response.json(ctx.params, { headers: { 'X-Action': name } }))
}

const links = specs.map(([name, params, search = []]) => {
  const pattern = declarations.get(name)
  const fields = Object.entries(params).map(([name, value]) => ({ name, value: String(value) }))
  const query = search.map(([name, value]) => ({ name, value }))
  let href = null
  try {
    href = createHref(pattern, params, { searchParams: new URLSearchParams(search) })
  } catch (error) {
    assert.match(error.details.type, /^(missing-params|nameless-wildcard|invalid-pathname-(variable|wildcard))$/)
  }
  if (href !== null) {
    const url = new URL(href, origin)
    assert.equal(url.origin, origin)
    const match = createMatcher(pattern).match(url)
    assert.ok(match, href)
    for (const { name, value } of fields) {
      if (name !== '*') assert.equal(match.params[name], value, href)
    }
    if (!requests.some(([m, p]) => m === 'GET' && p === href)) requests.push(['GET', href])
  }
  return { name, params: fields, search: query, href }
})

const observations = []
for (const [method, target] of requests) {
  const response = await router.fetch(new Request(origin + target, { method }))
  const action = response.headers.get('X-Action') ?? ''
  const text = action ? await response.text() : ''
  const params = text ? JSON.parse(text) : {}
  observations.push({
    method, target, status: response.status, action, params, body: text !== '',
    allow: response.headers.get('Allow') ?? '',
  })
}

const invalid = [
  '/x/:', '/x/:1', '/x/:a-:b', '/x/:a:b', '/x/:a(b)', '/x/:a(:b)',
  '/a(/:one)(/:two)', '/a(.:one)(.:two)', '/x/()', '/x/((a)', '/x/a)', '/x/abc\\',
  '/x/*a*b', '/x/*a(*b)', '/x/:a(.:b)text', '/a(:b)z',
]
for (const source of invalid) assert.throws(() => RoutePattern.parse(source), undefined, source)
console.log(JSON.stringify({ routes, observations, links, invalid }))
