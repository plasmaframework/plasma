// Development oracle for composing two origin-form patterns and ranking the result.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { RoutePattern } from 'remix/route-pattern'
import { createHref } from 'remix/route-pattern/href'
import { joinPatterns } from 'remix/route-pattern/join'
import { createMatcher, createMultiMatcher } from 'remix/route-pattern/match'
import { compare } from 'remix/route-pattern/specificity'
import { createRouter } from 'remix/router'

for (const [name, version] of Object.entries({
  remix: '3.5.0', '@remix-run/route-pattern': '1.1.0', '@remix-run/fetch-router': '1.1.1',
})) {
  const file = new URL('./node_modules/' + name + '/package.json', import.meta.url)
  assert.equal(JSON.parse(readFileSync(file)).version, version)
}

const groups = [
  ['/', '/'],
  ['/?home', '/'],
  ['/?who=me', '/account/:team'],
  ['/teams/:team', '/cards/*rest'],
  ['/teams/:team', '/cards/:id'],
  ['/teams/:team?mode', '/cards/:id'],
  ['/teams/:team?mode=board', '/cards/:id'],
  ['/teams/:team?mode=board&tag=a', '/cards/:id?tag=b'],
  ['/teams/:team?mode=board&tag=a', '/cards/:id?tag=b&open'],
  ['/teams/:team?mode=board&tag=a', '/cards/new?tag=b&open'],
  ['/teams/alpha', '/cards/:id'],
  ['/teams/:team', '/cards/new'],
  ['/archive/', '/'],
  ['/archive/', '/entries'],
  ['/archive', '/?stage=old'],
  ['/docs(/:lang/)', '/guide(.:type)'],
  ['/api', '/(/v:version)/index'],
  ['/packages(/v:version(.:minor))', '/:name(.:type)'],
  ['/project(/)', '/summary'],
  ['/nested((/))', '/summary'],
  ['/images/', '/*rest?size=small'],
  ['/marks\\:set', '/v\\(beta\\)'],
  ['/day/:day?view=map&active', '/?active=yes&view=map&view=grid'],
  ['/inbox?tag=blue&tag=red&tag=blue', '/items?tag=red&tag=grey&open'],
  ['/q?q=North+Sea&check', '/find?%71=North%20Sea&%2B=%2B&check='],
  ['/empty?a=&b', '/child?b=2&a=1&b=2'],
  ['/coast?region=%E9%9B%AA', '/:name?region=%E9%9B%AA&other=%25'],
  ['/flags?debug', '/test?debug&trace'],
  ['/flags?debug=1', '/test'],
  ['/flags?debug=1', '/test?trace'],
]
const values = {
  team: 'north', id: 'x.y/2', day: '2025-05-01', lang: 'en', name: 'café',
  type: 'json', version: '2', minor: '8', rest: 'one/two.jpg',
}
const extra = [
  [8, { team: 'north', id: '1' }],
  [8, { team: 'north', id: '1' }, [['tag', 'b'], ['open', 'true'], ['q', 'A+B'], ['q', 'A B']]],
  [8, { team: 'north' }],
  [15, {}],
  [16, {}],
  [17, { name: 'draft' }],
  [17, { version: '1', name: 'new' }],
  [20, { rest: 'left/A B/ø.jpg' }],
  [20, { rest: 'left/../right' }],
  [22, values, [['view', 'grid'], ['active', 'no']]],
  [23, {}, [['tag', 'red'], ['tag', 'blue'], ['open', '1']]],
  [24, {}, [['q', 'North Sea'], ['+', '+']]],
]
const wanted = new Set([
  '/other', '/?home=true', '/account/test', '/account/test?who=you',
  '/teams/north/cards/1', '/teams/north/cards/1?mode',
  '/teams/north/cards/1?mode=list', '/teams/north/cards/1?tag=b&mode=board&open',
  '/teams/north/cards/1?tag=b&tag=b&mode=board', '/teams/north/cards/1?tag=b&tag=a&mode=board',
  '/teams/north/cards/1?open=1&tag=b&mode=board&tag=a',
  '/teams/alpha/cards/1?open&mode=board&tag=a&tag=b',
  '/teams/north/cards/new?mode=list', '/teams/north/cards/new?mode=board&tag=a&tag=b',
  '/teams/north/cards/new?mode=board&tag=a&tag=b&open',
  '/teams/north/cards/a/b?mode=board&tag=a&tag=b&open',
  '/archive', '/archive//entries', '/docs/guide.html', '/docs/fr/guide', '/api/v3/index',
  '/project//summary', '/day/2025-05-01?view=grid&active=yes',
  '/flags/test?debug=yes&trace', '/flags/test?debug=1&trace', '/flags/test?trace',
  '/empty/child?b=2', '/q/find?q=North+Sea&check&%2B=+', '/inbox/items?tag=blue&tag=red&open',
])
const origin = 'https://plasma.test'
const matcher = createMultiMatcher()
const router = createRouter()
let routedParams
const joins = groups.map(([base, child], i) => {
  const pattern = joinPatterns(base, child)
  assert.deepEqual(pattern.toJSON(), joinPatterns(RoutePattern.parse(base), RoutePattern.parse(child)).toJSON())
  const name = 'mount' + i
  matcher.add(pattern, name)
  router.route('GET', pattern, ctx => {
    routedParams = { ...ctx.params }
    return Response.json(ctx.params, { headers: { 'X-Action': name } })
  })
  // The joined object can retain empty optional wrappers that the source parser refuses.
  const source = [18, 19].includes(i) ? null : String(pattern)
  return { name, base, child, source }
})
const entries = items => items.map(([name, value]) => ({ name, value }))
const links = [...groups.map((_, i) => [i, values]), ...extra].map(([i, params, search = []]) => {
  const { name, base, child } = joins[i]
  const pattern = joinPatterns(base, child)
  let href = null
  try {
    href = createHref(pattern, params, { searchParams: new URLSearchParams(search) })
  } catch (error) {
    assert.match(error.details.type, /^(missing-params|invalid-pathname-wildcard)$/)
  }
  if (href !== null) {
    const url = new URL(href, origin)
    assert.equal(url.origin, origin)
    assert.ok(createMatcher(pattern).match(url), href)
    wanted.add(href)
  }
  return { name, params: entries(Object.entries(params)), search: entries(search), href }
})
assert.equal(links[30].href, '/teams/north/cards/1?mode=board&tag=a&tag=b&open=')
assert.equal(links.filter(row => row.href === null).length, 2)

const observations = []
for (const target of wanted) {
  const url = new URL(target, origin)
  const matches = matcher.matchAll(url)
  const winner = matches[0]
  for (const other of matches.slice(1)) assert.ok(compare(winner, other) >= 0, target)
  assert.equal(matcher.match(url)?.data, winner?.data)
  for (const method of ['GET', 'HEAD', 'POST']) {
    routedParams = undefined
    const response = await router.fetch(new Request(url, { method }))
    const action = response.headers.get('X-Action') ?? ''
    if (method === 'GET') assert.equal(action, winner?.data ?? '', target)
    const body = action ? await response.text() : ''
    const params = body ? JSON.parse(body) : {}
    if (method === 'GET' && winner) {
      // The matcher keeps absent optional keys. JSON omits their undefined values.
      assert.deepEqual(routedParams, { ...winner.params }, target)
      assert.deepEqual(params, JSON.parse(JSON.stringify(winner.params)), target)
    }
    observations.push({ target, method, status: response.status, action, params,
      allow: response.headers.get('Allow') ?? '', body: body !== '', matching: matches.length })
  }
}

const invalid = ['/bad/:', '/bad/:1', '/p/()', '/p/((x)', '/bad/:a-:b', '/a(/:one)(/:two)', '/bad\\']
  .flatMap(bad => [[bad, '/ok'], ['/ok', bad]])
  .map(([base, child]) => {
    assert.throws(() => joinPatterns(base, child))
    return { base, child }
  })
const differences = [
  ['/', 'child'], ['items', '/:id'], ['/a', '//host'], ['https://site.test/a', '/b'],
  ['/a', 'https://site.test/b'], ['/a/:id', '/:id'], ['/a/*rest', '/more'],
  ['/a', '/..'], ['/a', '/#anchor'], ['/a(/:first)', '/(/:next)'],
].map(([base, child]) => {
  assert.doesNotThrow(() => joinPatterns(base, child))
  return { base, child }
})

console.log(JSON.stringify({ joins, links, observations, invalid, differences }))
