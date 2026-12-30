import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as reference from 'remix/route-pattern'
import * as referenceJoin from 'remix/route-pattern/join'
import * as local from '../src/route-pattern.js'
import * as localJoin from '../src/route-join.js'

function describe(api, pattern) {
  assert.ok(pattern instanceof api.RoutePattern)
  const captures = api.getRoutePatternCaptures(pattern)
  const fresh = api.getRoutePatternCaptures(pattern)
  assert.notEqual(captures, fresh)
  if (captures.length) captures[0].name = 'mutated'
  assert.deepEqual(api.getRoutePatternCaptures(pattern), fresh)
  return {
    source: pattern.source, string: String(pattern), json: pattern.toJSON(),
    encoded: JSON.stringify(pattern), captures: fresh
  }
}

function failure(api, run) {
  try { run() } catch (error) {
    assert.ok(error instanceof Error)
    assert.equal(error instanceof api.ParseError, error.name === 'ParseError')
    return { name: error.name, message: error.message, keys: Object.keys(error), ...error }
  }
  assert.fail('Expected a rejected pattern')
}

test('pattern and join expose only the public class, methods, inspector, error and composition API', () => {
  for (const [actual, expected] of [[local, reference], [localJoin, referenceJoin]]) {
    assert.deepEqual(Object.keys(actual), Object.keys(expected))
    for (const key of Object.keys(expected)) {
      assert.equal(actual[key].length, expected[key].length)
      assert.equal(actual[key].name, expected[key].name)
    }
  }
  const A = local.RoutePattern, B = reference.RoutePattern
  assert.deepEqual(Object.getOwnPropertyNames(A), Object.getOwnPropertyNames(B))
  assert.deepEqual(Object.getOwnPropertyNames(A.prototype), Object.getOwnPropertyNames(B.prototype))
  assert.equal(A.parse.length, B.parse.length)
  for (const api of [reference, local]) {
    const { parse } = api.RoutePattern
    const original = parse('project/:id?preview')
    const copy = new api.RoutePattern(original._parts)
    assert.equal(copy._parts, original._parts)
    assert.equal(copy.source, '/project/:id?preview=')
    copy.toJSON = () => ({})
    assert.equal(String(copy), original.source)
    assert.throws(() => new api.RoutePattern().source, TypeError)
  }
})

test('normalisation and capture inspection preserve source order, duplicates, scopes and escapes', () => {
  const sources = [
    '', '/', '//docs', 'https://*', '://:site.example.test:8443', 'http(s)://(:org.)example.test:0080/:id(/:file(/*tail))?flag&flag=ok',
    'https://*.example.test/*/:id/*', '://*labels.test/asset/:stem.:ext?code=:id&to=http://a.test/',
    '/:__proto__/:constructor/:$value/:id/:id*tail', '/:id(/:id(/:id))/*', '/docs/雪/%2f?x&x=&x=1&x=2&x=1&a=%20&b=+',
    '/\\(\\:literal\\*\\)/\\\\/\\//:name', '/asset/(' + '('.repeat(2048) + ':id' + ')'.repeat(2049),
    new String('thing/:name')
  ]
  for (const source of sources) {
    const actual = describe(local, local.RoutePattern.parse(source))
    const expected = describe(reference, reference.RoutePattern.parse(source))
    assert.deepEqual(actual, expected, String(source))
    assert.equal(actual.string, actual.source)
    assert.deepEqual(JSON.parse(actual.encoded), actual.json)
  }
})

test('parse diagnostics retain the original input, UTF-16 caret, type and error precedence', () => {
  const kinds = new Set()
  for (const source of [
    '/🍅:1', '/:id-suffix', '/a**tail', '/x(y(', '/foo)', '/a()',
    '/a(/:id)(/:slug)', 'https://:1234/path', 'ftp://a.test/', '/x\\',
    'ftp://:22/x', 'http(s)://foo(:x-y).example.test/', '/()(', '/()/:', '/*one(/x)*two'
  ]) {
    const actual = failure(local, () => local.RoutePattern.parse(source))
    assert.deepEqual(actual, failure(reference, () => reference.RoutePattern.parse(source)))
    assert.equal(actual.name, 'ParseError')
    assert.equal(actual.source, source)
    kinds.add(actual.type)
    const direct = new local.ParseError(actual.type, source, actual.index)
    assert.equal(direct.message, actual.message)
    assert.equal(direct.message.split('\n').at(-1), ' '.repeat(actual.index) + '^')
  }
  assert.equal(kinds.size, 10)
  for (const input of [undefined, null, false, 42, {}, []]) {
    for (const run of [api => api.RoutePattern.parse(input), api => api.getRoutePatternCaptures(input)]) {
      assert.deepEqual(failure(local, () => run(local)), failure(reference, () => run(reference)))
    }
  }
})

test('joins compose parsed tokens and query sets without mutating either operand', () => {
  function compose(api, joins, left, right, mask) {
    const a = api.RoutePattern.parse(left), b = api.RoutePattern.parse(right)
    const before = [a.source, b.source]
    const result = joins.joinPatterns(mask & 1 ? a : left, mask & 2 ? b : right)
    assert.deepEqual([a.source, b.source], before)
    return describe(api, result)
  }
  for (const [left, right] of [
    ['', ''], ['a', ''], ['', '/b'], ['a/', '/b'], ['a//', '//b'], ['a', '(/b)'],
    ['(a/)', '(b)'], ['(a/)', '(/b)'], ['project(/)', 'item'], ['project((/))', '(/:id)'],
    ['a?flag&v=a&v=b', '/b?v=b&v=c&flag=on&other'], ['/a?x=one', '?y=two&x'],
    ['https://:org.example.test:8443/a', 'http://:tenant.host/b'],
    ['https://a.example/a', '://*.test:7777/(/:user)'], ['/\\:post\\//', '/\\(x\\)/*tail']
  ]) {
    for (let mask = 0; mask < 4; mask++) {
      assert.deepEqual(compose(local, localJoin, left, right, mask),
        compose(reference, referenceJoin, left, right, mask), left + ' + ' + right)
    }
  }
  const joined = localJoin.joinPatterns('/project(/)', 'item', '/third')
  assert.equal(joined.source, '/project()/item')
  assert.throws(() => local.RoutePattern.parse(joined.source), local.ParseError)
  assert.equal(localJoin.joinPatterns(joined, '/:id').source, '/project()/item/:id')
})

test('join arity and invalid operands report the first applicable parse or argument error', () => {
  for (const args of [[], ['/one'], ['/one', {}], [null, '/b'], [false, false], [null, '/('], ['/)', '/('], ['/a', '/:']]) {
    assert.deepEqual(failure(local, () => localJoin.joinPatterns(...args)),
      failure(reference, () => referenceJoin.joinPatterns(...args)))
  }
  assert.deepEqual(describe(local, localJoin.joinPatterns('a', 'b', '/(')),
    describe(reference, referenceJoin.joinPatterns('a', 'b', '/(')))
})
