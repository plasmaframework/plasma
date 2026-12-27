// Resource declarations enter both implementations. Only the pinned helpers
// choose the reference methods, suffixes, captures, names and links.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRouter } from 'remix/router'
import { get, RequestMethods, resource, resources, Route, route } from 'remix/routes'

for (const [name, version] of Object.entries({
  remix: '3.5.0', '@remix-run/route-pattern': '1.1.0', '@remix-run/fetch-router': '1.1.1',
})) {
  const file = new URL('./node_modules/' + name + '/package.json', import.meta.url)
  assert.equal(JSON.parse(readFileSync(file)).version, version)
}

const one = (name, base, options = {}) => ({ many: false, name, base, options })
const many = (name, base, options = {}) => ({ many: true, name, base, options })
const group = (items, siblings = {}, prefix = '', scope = '') => ({ items, siblings, prefix, scope })

const groups = [
  group([
    many('cards', '/cards'),
    one('profile', '/profile'),
    many('news', '/updates', {
      param: 'post', only: ['edit', 'show', 'index', 'show'],
      names: { index: 'home', show: 'read', edit: 'revise' },
    }),
    one('account', '/account', {
      exclude: ['new', 'edit', 'destroy'], names: { show: 'details', create: 'open', update: 'save' },
    }),
    many('drafts', '/drafts', {
      param: 'draft', exclude: ['index', 'show', 'new', 'edit'],
      names: { create: 'insert', update: 'replace', destroy: 'remove' },
    }),
    many('empty', '/none', { only: [] }),
    one('emptyOne', '/none-single', { exclude: ['new', 'show', 'create', 'edit', 'update', 'destroy'] }),
  ], { stats: '/cards/stats' }),
  group([
    many('documents', '/documents/?mode=board&label=open&label=review', {
      param: 'doc', only: ['update', 'index', 'new', 'edit', 'show'], names: { update: 'save-doc' },
    }),
    one('access', '/settings', { only: ['show', 'update'] }),
    one('home', '/', { only: ['show', 'edit'], names: { show: 'details' } }),
  ], { members: '/members' }, '/teams/:team', 'teams'),
  group([many('back', '/after', { only: ['create'] })], { outside: '/outside' }),
]

const fields = data => Object.entries(data).map(([name, value]) => ({ name, value }))
function declarations(values) {
  return {
    groups: values.map(({ items, siblings, prefix, scope }) => ({
      prefix, scope,
      items: items.map(({ many, name, base, options }) => ({
        many, name, base, param: options.param ?? 'id',
        only: options.only ?? null, exclude: options.exclude ?? null,
        names: fields(options.names ?? {}),
      })),
      siblings: Object.entries(siblings).map(([name, pattern]) => ({ name, method: 'GET', pattern })),
    })),
  }
}

function build(item) {
  return (item.many ? resources : resource)(item.base, item.options)
}

const router = createRouter()
const routes = new Map()
function install(defs, prefix) {
  for (const [key, endpoint] of Object.entries(defs)) {
    const name = prefix + key
    if (!(endpoint instanceof Route)) {
      install(endpoint, name + '.')
      continue
    }
    assert.ok(!routes.has(name))
    routes.set(name, endpoint)
    router.map(endpoint, ctx => Response.json(ctx.params, { headers: { 'X-Action': name } }))
  }
}
for (const { items, siblings, prefix, scope } of groups) {
  const defs = Object.fromEntries(items.map(item => [item.name, build(item)]))
  for (const [name, path] of Object.entries(siblings)) defs[name] = get(path)
  if (prefix) install(route(prefix, defs), scope + '.')
  else install(defs, '')
}
assert.equal(routes.size, 35)
assert.deepEqual([...routes.keys()].slice(0, 7), ['index', 'new', 'show', 'create', 'edit', 'update', 'destroy']
  .map(key => 'cards.' + key))
assert.deepEqual([...routes.keys()].filter(name => name.startsWith('news.')), ['news.home', 'news.read', 'news.revise'])

const targets = [
  '/cards', '/cards/new', '/cards/stats', '/cards/34', '/cards/34/edit',
  '/cards/new/edit', '/cards/a%2Fb%2Ec', '/cards/AA.BB', '/cards/', '/cards/34/archive',
  '/profile', '/profile/new', '/profile/edit', '/profile/1',
  '/updates', '/updates/new', '/updates/45', '/updates/45/edit',
  '/account', '/account/new', '/account/edit',
  '/drafts', '/drafts/draft', '/drafts/draft/edit',
  '/none', '/none/1', '/none-single',
  '/teams/north/documents/?mode=board&label=open&label=review',
  '/teams/north/documents/new?mode=board&label=open&label=review',
  '/teams/north/documents/9?mode=board&label=open&label=review',
  '/teams/north/documents/9/edit?mode=board&label=open&label=review',
  '/teams/north/documents/9', '/teams/north/documents/9?mode=board&label=open',
  '/teams/N%2FE/documents/a%2Fb%2Ec?label=review&label=open&mode=board',
  '/teams/north/settings', '/teams/north/settings/edit', '/teams/north', '/teams/north/edit',
  '/teams/north/members', '/teams/north/after', '/after', '/outside', '/missing',
]
assert.equal(new Set(targets).size, 43)
const origin = 'https://plasma.test'
async function observe(method, target) {
  const res = await router.fetch(new Request(origin + target, { method }))
  const action = res.headers.get('X-Action') ?? ''
  const text = await res.text()
  const params = action && text ? JSON.parse(text) : {}
  return { method, target, action, params, status: res.status, body: text !== '', allow: res.headers.get('Allow') ?? '' }
}
const observations = []
for (const target of targets) {
  for (const method of RequestMethods) observations.push(await observe(method, target))
}

const links = []
const trips = []
const plain = { id: '34', post: '45', draft: 'draft', team: 'north', doc: '9' }
const encoded = { id: 'a/b.c', post: 'é space', draft: 'd+e', team: 'N/E', doc: '10.5/雪' }
const extra = [['q', 'one two'], ['q', 'x/y'], ['label', 'review']]
for (const [name, endpoint] of routes) {
  const href = endpoint.href(plain)
  assert.ok(targets.includes(href), name + ' ' + href)
  links.push({ name, params: fields(plain), search: [], href })
  const second = endpoint.href(encoded, { searchParams: new URLSearchParams(extra) })
  links.push({ name, params: fields(encoded), search: extra.map(([name, value]) => ({ name, value })), href: second })
  const row = await observe(endpoint.method, second)
  assert.equal(row.action, name, second)
  trips.push(row)
}
for (const [name, params] of [
  ['cards.show', {}], ['cards.edit', { id: '..' }], ['news.read', { id: 'ignored' }],
  ['teams.documents.save-doc', { doc: '9' }], ['teams.home.details', { team: '.' }],
]) {
  assert.throws(() => routes.get(name).href(params), error =>
    ['missing-params', 'invalid-pathname-variable'].includes(error.details.type))
  links.push({ name, params: fields(params), search: [], href: null })
}
for (const name of [
  'profile.index', 'account.edit', 'news.show', 'drafts.new', 'empty.index',
  'emptyOne.show', 'teams.documents.update', 'teams.outside', 'cards.stats', 'teams.home.members',
]) {
  assert.ok(!routes.has(name))
  links.push({ name, params: fields(plain), search: [], href: null })
}

const invalid = []
for (const helper of [one, many]) {
  for (const options of [{ only: [], exclude: [] }, { only: ['show'], exclude: ['edit'] }]) {
    const item = helper('bad', '/bad', options)
    assert.throws(() => build(item), /Cannot specify both/)
    invalid.push(declarations([group([item])]))
  }
  for (const base of ['/bad/:', '/bad/()', '/bad/((a)']) {
    const item = helper('bad', base)
    assert.throws(() => build(item))
    invalid.push(declarations([group([item])]))
  }
}

// The pinned JavaScript helpers accept these at construction, including
// options outside their TypeScript declarations. Check admission only here.
const differences = []
for (const [item, size] of [
  [many('cards', '/cards', { only: ['patch'] }), 0],
  [many('cards', '/cards', { exclude: ['unknown'] }), 7],
  [one('profile', '/profile', { only: ['index'] }), 0],
  [one('profile', '/profile', { param: 'slug' }), 6],
  [many('cards', '/cards', { param: 'id/extra' }), 7],
  [many('cards', '/cards', { names: { show: 'create' } }), 6],
  [many('cards', '/cards', { names: { edit: 'edit.form' } }), 7],
  [many('cards', '/cards', { names: { edit: '' } }), 7],
  [one('profile', '/profile', { names: { index: 'home' } }), 6],
  [many('cards', '/cards', { only: Array(33).fill('show') }), 1],
  [many('cards', '/cards', { names: { show: 's'.repeat(129) } }), 7],
]) {
  assert.equal(Object.keys(build(item)).length, size)
  differences.push(declarations([group([item])]))
}

console.log(JSON.stringify({ plan: declarations(groups), observations, links, trips, invalid, differences }))
