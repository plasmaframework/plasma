import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as reference from 'remix/route-pattern/match'
import * as referencePatterns from 'remix/route-pattern'
import * as local from '../src/route-match.js'
import * as localPatterns from '../src/route-pattern.js'

function failure(api, run) {
  const patterns = api === local ? localPatterns : referencePatterns
  try { run() } catch (error) {
    assert.ok(error instanceof Error)
    assert.equal(error instanceof api.MatcherResourceError, error.name === 'MatcherResourceError')
    assert.equal(error instanceof patterns.ParseError, error.name === 'ParseError')
    return { name: error.name, message: error.message, keys: Object.keys(error), ...error }
  }
  assert.fail('Expected a matcher error')
}

function compareError(run) {
  const expected = failure(reference, () => run(reference))
  assert.deepEqual(failure(local, () => run(local)), expected)
  return expected
}

function hit(value) {
  if (value === null) return null
  assert.ok(value.url instanceof URL)
  assert.ok(Object.hasOwn(value, 'data'))
  return { ...value, url: value.url.href, pattern: value.pattern.source }
}

test('public matcher factories expose only the single and multi APIs with the correct receiver contracts', () => {
  function describe(api) {
    const single = api.createMatcher('/x')
    const multi = api.createMultiMatcher()
    const { match } = single
    assert.equal(hit(match('/x', { baseURL: 'https://site.test/' })).pattern, '/x')
    assert.throws(() => (0, multi.match)('https://site.test/x'), TypeError)
    assert.throws(() => (0, multi.add)('/x'), TypeError)
    const method = fn => [fn.name, fn.length]
    return {
      exports: Object.entries(api).map(([key, fn]) => [key, method(fn)]),
      single: [Object.keys(single), method(match)],
      multi: [Object.keys(multi), Object.getOwnPropertyNames(Object.getPrototypeOf(multi)),
        ...[multi.constructor, multi.add, multi.match, multi.matchAll].map(method)]
    }
  }
  assert.deepEqual(describe(local), describe(reference))
})

test('single matches retain pattern and URL identity, absent params, decoded spans and undefined data', () => {
  function run(api, patterns, source, url, options) {
    const pattern = patterns.RoutePattern.parse(source)
    const raw = api.createMatcher(source, options)
    const parsed = api.createMatcher(pattern, options)
    const result = parsed.match(url)
    assert.ok(result, source)
    assert.equal(result.pattern, pattern)
    assert.equal(result.url, url)
    assert.equal(result.data, undefined)
    assert.deepEqual(hit(result), hit(raw.match(url.href)))
    return hit(result)
  }
  for (const [source, target, options] of [
    ['https://:org.test/:id(/:file)?flag=ok', 'https://bücher.test/☃?flag=ok#view'],
    ['/:__proto__/:constructor/:toString', 'https://site.test/one/two/three'],
    ['/asset/:name.:ext', 'https://site.test/ASSET/test%2Epdf.jpg', { ignoreCase: true }],
    ['/*tail', 'https://site.test/hello%2Fworld/a%20b'],
    ['/:id/:id(/*tail)', 'https://site.test/one/two/three/four'],
    ['http(s)://*labels.test:443/*', 'https://a.b.test/path']
  ]) {
    const url = new URL(target)
    assert.deepEqual(run(local, localPatterns, source, url, options),
      run(reference, referencePatterns, source, url, options), source)
  }
})

test('multi registration preserves data identity and ranking across host, search, wildcard and tied routes', () => {
  function run(api, patterns) {
    const multi = api.createMultiMatcher({ ignoreCase: true })
    assert.equal(multi.ignoreCase, true)
    const entries = [
      '/*path', '/:name', '/:name', '/item?sort', '/ITEM?sort=asc',
      'https://:team.test/:item', 'https://a.test/ITEM?sort=asc', '/item(/:part)'
    ].map((source, id) => ({ pattern: patterns.RoutePattern.parse(source), data: { id } }))
    for (const { pattern, data } of entries) assert.equal(multi.add(pattern, data), undefined)
    const baseURL = new URL('https://a.test/')
    return ['/item?sort=asc', '/ITEM?sort=desc', '/item/a', 'https://b.test/x', 'http://site/x', '/%FF', 'ftp://a.test/item'].map(url => {
      const all = multi.matchAll(url, { baseURL }), best = multi.match(url, { baseURL })
      for (const result of all) {
        const entry = entries[result.data.id]
        assert.equal(result.data, entry.data)
        assert.equal(result.pattern, entry.pattern)
      }
      assert.deepEqual(hit(best), hit(all[0] ?? null))
      return all.map(hit)
    })
  }
  const expected = run(reference, referencePatterns)
  assert.ok(expected[0].length >= 6)
  assert.deepEqual(expected.slice(-2), [[], []])
  assert.deepEqual(run(local, localPatterns), expected)
})

test('malformed URLs, unsupported protocols, invalid pattern operands and option shapes follow the pin', () => {
  for (const args of [[], [null], [{}], [false], ['/:'], ['('], ['ftp://a.test/']]) {
    compareError(api => api.createMatcher(...args))
    compareError(api => api.createMultiMatcher().add(...args))
  }
  for (const args of [[], [null], ['/relative'], ['/relative', { baseURL: 'bad' }], ['https://[']]) {
    compareError(api => api.createMatcher('/').match(...args))
    compareError(api => api.createMultiMatcher().match(...args))
    compareError(api => api.createMultiMatcher().matchAll(...args))
  }
  for (const options of [undefined, null, { limits: null }, { ignoreCase: null }, { ignoreCase: true }]) {
    const a = local.createMultiMatcher(options), b = reference.createMultiMatcher(options)
    assert.equal(a.ignoreCase, b.ignoreCase)
    for (const matcher of [a, b]) matcher.add('/x', 1)
    for (const target of ['https://site.test/X', 'https://site.test/y', 'http://site.test/%C3', 'ws://site.test/x']) {
      assert.deepEqual(a.matchAll(target).map(hit), b.matchAll(target).map(hit))
    }
  }
})

test('invalid numeric limits are rejected at creation and structured resource errors retain their details', () => {
  for (const key of ['maxPatternSize', 'maxMatcherSize', 'maxMatchWork', 'extra']) {
    for (const value of [undefined, null, false, '2', -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      const options = { limits: { [key]: value } }
      assert.equal(compareError(api => api.createMultiMatcher(options)).name, 'RangeError')
      assert.equal(compareError(api => api.createMatcher('/(', options)).name, 'RangeError')
    }
  }
  const details = { limit: 'maxMatchWork', maximum: 3, actual: 5 }
  const error = new local.MatcherResourceError(details)
  assert.equal(error.details, details)
  assert.equal(error.message, new reference.MatcherResourceError(details).message)
  assert.equal(error.name, 'MatcherResourceError')
  assert.ok(error instanceof Error)
})

test('raw and canonical UTF-8 byte limits are checked before committing registration', () => {
  for (const [source, maximum] of [['/(', 1], ['雪', 3], ['/x?flag', 7], ['/\\x', 2], ['/', 0]]) {
    const options = { limits: { maxPatternSize: maximum } }
    const error = compareError(api => api.createMatcher(source, options))
    assert.equal(error.details.limit, 'maxPatternSize')
    assert.ok(error.details.actual > maximum)
  }
  function register(api, patterns) {
    const matcher = api.createMultiMatcher({ limits: { maxMatcherSize: 6 } })
    matcher.add('/a', 1)
    const failures = [
      failure(api, () => matcher.add('/(', 2)),
      failure(api, () => matcher.add('abcd', 3)),
      failure(api, () => matcher.add(patterns.RoutePattern.parse('abcd'), 4))
    ]
    matcher.add('雪', 5)
    failures.push(failure(api, () => matcher.add('/', 6)))
    assert.equal(matcher.match('https://site.test/abcd'), null)
    assert.equal(matcher.match('https://site.test/a').data, 1)
    assert.equal(matcher.match('https://site.test/雪').data, 5)
    return failures
  }
  const expected = register(reference, referencePatterns)
  assert.equal(expected[0].name, 'ParseError')
  assert.equal(expected[1].details.limit, 'maxMatcherSize')
  assert.deepEqual(register(local, localPatterns), expected)
})

test('malformed UTF-16 cannot understate the registration budget', () => {
  // The pin advances over two code units after a high surrogate even when
  // the next one is not a low surrogate. Account for the replacement and
  // the following non-ASCII character separately, as TextEncoder does.
  for (const source of ['/\ud800雪', '/\ud800é']) {
    const actual = new TextEncoder().encode(source).length
    for (const limit of ['maxPatternSize', 'maxMatcherSize']) {
      const options = { limits: { [limit]: actual - 1 } }
      assert.doesNotThrow(() => reference.createMatcher(source, options))
      const error = failure(local, () => local.createMatcher(source, options))
      assert.deepEqual(error.details, { limit, maximum: actual - 1, actual })
      for (const api of [reference, local]) {
        assert.doesNotThrow(() => api.createMatcher(source, { limits: { [limit]: actual } }))
      }
    }
  }
})

test('lone surrogates stay distinct from replacement characters and optional literals can still be omitted', () => {
  function run(api, literal) {
    const matcher = api.createMultiMatcher()
    matcher.add('/foo(/' + literal + ')', 'optional')
    matcher.add('/foo/�雪', 'replacement')
    matcher.add('/foo/' + literal, 'required')
    return ['https://site.test/foo', 'https://site.test/foo/' + literal].map(url =>
      matcher.matchAll(url).map(hit))
  }
  for (const literal of ['\ud800雪', '\udc00雪', 'é\ud800🎈']) {
    const expected = run(reference, literal)
    assert.equal(expected[0][0].data, 'optional')
    assert.ok(expected[1].every(item => item.data === 'replacement'))
    assert.deepEqual(run(local, literal), expected)
  }
})

test('per-lookup work limits reset after failed single and multi requests', () => {
  function exercise(api) {
    const options = { limits: { maxMatchWork: 4 } }
    const single = api.createMatcher('/x', options)
    const multi = api.createMultiMatcher(options)
    assert.deepEqual(multi.matchAll('https://site.test/longpath'), [])
    multi.add('/x', 'item')
    return [[single, 'match'], [multi, 'match'], [multi, 'matchAll']].map(([matcher, method]) => {
      const error = failure(api, () => matcher[method]('https://site.test/longpath'))
      assert.equal(error.details.limit, 'maxMatchWork')
      const result = matcher[method]('https://site.test/x')
      return [error, hit(Array.isArray(result) ? result[0] : result)]
    })
  }
  assert.deepEqual(exercise(local), exercise(reference))
})
