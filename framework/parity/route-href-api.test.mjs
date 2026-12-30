import assert from 'node:assert/strict'
import {test} from 'node:test'
import {RoutePattern} from 'remix/route-pattern'
import {joinPatterns as joinReference} from 'remix/route-pattern/join'
import * as oracle from 'remix/route-pattern/href'
import * as local from '../src/route-href.js'
import {parsePattern, joinPatterns} from '../src/package-pattern.js'
import {urls} from './urls.mjs'

function outcome(api, pattern, params, options) {
  try {
    return {href: api.createHref(pattern, params, options)}
  } catch (error) {
    const result = {name: error.name, message: error.message}
    if (error instanceof api.CreateHrefError) {
      assert.ok(error instanceof Error)
      assert.equal(api.CreateHrefError.message(error.details), error.message)
      assert.deepEqual(Object.keys(error), ['details', 'name'])
      result.details = {...error.details}
      if ('pattern' in error.details) {
        if (typeof pattern !== 'string') assert.equal(error.details.pattern, pattern)
        result.details.pattern = error.details.pattern.toJSON()
      }
      if (params != null && 'params' in error.details) assert.equal(error.details.params, params)
    }
    return result
  }
}

function compare(source, params, options) {
  const expected = outcome(oracle, source, params, options)
  assert.deepEqual(outcome(local, source, params, options), expected, source)
  if (expected.name !== 'ParseError') {
    assert.deepEqual(outcome(local, parsePattern(source), params, options), expected, source)
  }
  return expected
}

test('href exports, arities and structured error identity match the public API', () => {
  assert.deepEqual(Object.keys(local), Object.keys(oracle))
  for (const key of Object.keys(local)) {
    assert.equal(local[key].length, oracle[key].length)
    assert.equal(local[key].name, oracle[key].name)
  }
  assert.equal(local.CreateHrefError.message.length, oracle.CreateHrefError.message.length)
  const cases = [
    ['https:///path', {}], ['/*', {}], ['/:a/:b/:a', {other: 2}],
    ['https://:name.local/', {name: 'west.east'}], ['https://*name.local/', {name: 'x:y'}],
    ['/:name', {name: ''}], ['/*name', {name: 'a/../b'}]
  ]
  const types = new Set()
  for (const [source, params] of cases) {
    const {details} = compare(source, params)
    types.add(details.type)
    const copy = new local.CreateHrefError(details)
    assert.equal(copy.details, details)
    assert.equal(copy.message, new oracle.CreateHrefError(details).message)
  }
  assert.equal(types.size, 7)
  const empty = {type:'missing-params', missingParams:[], params:{}, pattern:parsePattern('/')}
  assert.equal(local.CreateHrefError.message(empty), oracle.CreateHrefError.message(empty))
  for (const source of ['/:', '/bad(', 'ftp://local/a', '/invalid()']) {
    assert.equal(compare(source).name, 'ParseError')
  }
})

test('route href generation accepts the complete live Rust link and record corpus', () => {
  for (const {source, params, search, base, result} of urls.links) {
    const options = {searchParams: new URLSearchParams(search), baseURL: base ?? undefined}
    const actual = outcome(local, parsePattern(source), params, options)
    assert.deepEqual(actual.href ?? actual.details, JSON.parse(JSON.stringify(result)), source)
    assert.deepEqual([...options.searchParams], search)
  }
  for (const {source, params, search} of urls.records) compare(source, params, {searchParams: search})
})

test('joined and nested optional groups discard abandoned captures and duplicate separators', () => {
  for (const parent of ['/root(/)', '/root((/))', 'https://:team.local/(:a(/:b)/:c)/']) {
    const child = '(:locale)/file/*tail?tag=x&tag=y&preview'
    const expected = joinReference(parent, child)
    const actual = joinPatterns(parent, child)
    for (const options of [undefined, {baseURL: new URL('https://dev.local/root/here')}]) {
      for (const params of [{}, {team:'dev', a:'.', tail:'a/b'}, {team:'dev', a:'x', c:'z', locale:'en', tail:'a b'}]) {
        assert.deepEqual(outcome(local, actual, params, options), outcome(oracle, expected, params, options))
      }
    }
  }
  const pattern = RoutePattern.parse('/album/:id')
  assert.equal(local.createHref(pattern, {id: 'a/b.c'}), oracle.createHref(pattern, {id:'a/b.c'}))
  const deep = '/a' + '('.repeat(15000) + '/:id' + ')'.repeat(15000) + '/end'
  compare(deep)
  compare(deep, {id: 42})
})

test('relative references protect variable dot segments across suffixes, schemes and URL whitespace', () => {
  const sources = ['/a/:v', '/a/.:v', '/a/%:v', '/a/%2:v', '/a/%2\t:v', '/a/:v. ',
    '/a/:v#suffix', '/a/prefix\\\\:v', '/a/(:v/:missing)/next', '/a/x\\:y/:v', '/a///:v']
  for (const baseURL of [undefined, 'https://site.test/a/current', 'file:///tmp/', 'app://site.test/a/']) {
    for (const source of sources) {
      for (const v of ['.', '..', '2e', 'E', '...', '%2e', 'a/b', '💡']) compare(source, {v}, {baseURL})
    }
  }
  for (const baseURL of ['bad base', 'mailto:foo@example.test', 'data:text/plain,name']) {
    assert.equal(compare('/path', null, {baseURL}).name, 'TypeError')
  }
  for (const source of ['/a', '/a/', '/a//folder/', '/a/x\\:y', '/a/\\\\prefix', '/a/:v. ?x']) {
    compare(source, {v:'.'}, {baseURL:'https://site.test/a/prev'})
  }
})

test('authority characters, query order, value coercion and exceptions remain observable', () => {
  for (const token of [':name', '*name']) {
    for (const char of '@:/\\?#%.\0\n\r\u001f\u007f') {
      compare('http(s)://' + token + '.local:8080/', {name:'p' + char + 'x'})
    }
  }
  const searchParams = new URLSearchParams('a=1&a=1&skip=0&x=%2B')
  const before = String(searchParams)
  const source = '/:id?x=+&x=%2B&a=1&a=2&flag&skip'
  for (const id of [0, -0, 1e21, true, 'é😀', '\ud800', null, undefined]) {
    compare(source, {id}, {searchParams})
    compare(source, {id}, {searchParams:{a:[1, null, 2, undefined, 1], q:'雪', flag:'', extra:null}})
  }
  assert.equal(String(searchParams), before)
  const trace = api => {
    const reads = []
    const params = {get x(){ reads.push('x'); return 0 }, get skip(){ reads.push('skip') },
      get y(){ reads.push('y'); return 'unused' }}
    const href = api.createHref('/:x(/:skip/:y)/:x', params)
    return {reads, href}
  }
  assert.deepEqual(trace(local), trace(oracle))
  const model = Object.create({get id(){return 'from model'}})
  compare('/items/:id', model)
  const reason = new Error('getter')
  assert.throws(() => local.createHref('/:x', {get x(){throw reason}}), error => error === reason)
})
