// Run against the locked development oracle. --browsers additionally loads
// only the standalone adapter into Chromium, Firefox and WebKit.
import assert from 'node:assert/strict'
import { Worker } from 'node:worker_threads'
import { attempt, digest, runLimited, suffixCases } from './package-pattern-depth.mjs'
import { largeRoutes } from './large-routes.mjs'
import { readFileSync } from 'node:fs'
import { RoutePattern } from 'remix/route-pattern'
import { joinPatterns as compose } from 'remix/route-pattern/join'
import { createMultiMatcher } from 'remix/route-pattern/match'
import { equal } from 'remix/route-pattern/specificity'
import { createMatcher, equalSpecificity, parsePattern, joinPatterns } from '../src/package-pattern.js'

const read = name => JSON.parse(readFileSync(new URL(name + '.json', import.meta.url)))
const ranking = read('ranking')
function outcome(parse, source) {
  try {
    const pattern = parse(source)
    return [String(pattern), pattern.source, pattern.toJSON(), pattern._parts]
  } catch (error) {
    if (error.name !== 'ParseError') throw error
    return [error.message, error.type, error.index, error.source]
  }
}
const syntax = read('syntax')
for (const { source } of syntax) {
  assert.deepEqual(outcome(parsePattern, source), outcome(RoutePattern.parse, source), source)
}
const joins = [...ranking.joined, { a: '/project(/)', b: 'item' }, { a: '(/)', b: '(/:id)' }]
for (const { a, b } of joins) {
  const expected = compose(a, b), actual = joinPatterns(a, b)
  assert.equal(actual.source, expected.source)
  assert.deepEqual(actual._parts, expected._parts)
  assert.deepEqual(joinPatterns('/root', actual).toJSON(), compose('/root', expected).toJSON())
}

const extra = [
  { patterns: ['/:__proto__', '/:constructor', '/:toString', '/*', '/(*rest)', '/:x/:x'],
    rows: ['/', '/a', '/a/b', '/%FF', '/%ZZ', '/a%2Fb', '/%2E%2E/', '/%00'].map(path => ['https://test' + path]) },
  { patterns: ['https://:name.test/:id', 'https://*.test/*tail', 'https://BÜCHER.test/:id', '://:name.test:8080/*'],
    rows: [['https://bücher.test/🎈'], ['https://世界.test/one'], ['https://xn--bcher-kva.test:8080/a%2Fb'],
      ['https://🐈.test/a'], ['https://[::1]/x'], ['file:///x']] },
]
const groups = [...read('branches'), ...read('urls').matches, ...ranking.ranked, ...extra]
const snapshot = hit => [hit.data, hit.params, hit.paramsMeta]
let lookups = 0, pairs = 0
// Replay the URL corpora at the default budget. Exact low-work cut-offs
// are implementation specific to the two different matcher indexes.
for (const group of [...groups, ...read('lookup-limits'), ...read('state-limits')]) {
  const oracle = createMultiMatcher(group), matcher = createMatcher(group)
  const patterns = group.patterns.map(parsePattern)
  patterns.forEach((pattern, i) => {
    matcher.add(pattern, i)
    oracle.add(group.patterns[i], i)
  })
  const rows = group.rows ?? group.results ?? [group]
  for (const url of new Set(rows.map(row => row.url ?? row[0]))) {
    const u = new URL(url)
    const expected = oracle.matchAll(u), hits = matcher.matchAll(u)
    assert.deepEqual(hits.map(snapshot), expected.map(snapshot), url)
    assert.equal(matcher.match(u)?.data, oracle.match(u)?.data, url)
    for (const [i, hit] of hits.entries()) {
      assert.equal(hit.url, u)
      assert.equal(hit.pattern, patterns[hit.data])
      for (let j = 0; j < hits.length; j++) {
        assert.equal(equalSpecificity(hit, hits[j]), equal(expected[i], expected[j]), url)
      }
    }
    lookups++
    pairs += patterns.length
  }
}

// Adjacent optional literals can share prefixes. A greedy local choice
// may leave a longer wildcard than skipping the first optional entirely.
const literals = ['(a)', '(ab)', '(a(b))', '(aa)', '((a)b)', '(a/)', '(a.)', '(%2F)', '(é)', '(a/é)']
const endings = ['', 'a', 'aab', 'abbab', 'aaa', 'ab', 'aa', 'a/', 'a/a', 'a.a', 'a.b',
  'é', 'é/a', '%2F', 'a%2F', '%2Fa', 'a/éa/éa', '🌏']
for (const a of literals) for (const b of literals) for (const prefix of ['/', '/k/']) {
  const source = prefix + a + b + '*tail'
  const service = createMatcher(), oracle = createMultiMatcher()
  service.add(source, 0)
  oracle.add(source, 0)
  for (const ending of endings) {
    const url = new URL('https://test' + prefix + ending)
    assert.deepEqual(snapshot(service.match(url)), snapshot(oracle.match(url)), source + ' ' + ending)
  }
}
console.log('Compared', 2 * literals.length ** 2 * endings.length, 'optional prefixes and captured tails.')

// A supplied matcher sees the parsed object unchanged, including optionals.
for (const [matcher, pattern] of [[createMultiMatcher(), parsePattern('/a(/:id)')],
  [createMatcher(), RoutePattern.parse('/a(/:id)')]]) {
  const entry = { pattern, method: 'HEAD' }
  matcher.add(pattern, entry)
  const hit = matcher.match('/a', { baseURL: 'https://test/' })
  assert.equal(hit.pattern, pattern)
  assert.equal(hit.data, entry)
  assert.deepEqual(hit.params, { id: undefined })
  assert.equal(matcher.match('https://test/a/caf%C3%A9').params.id, 'café')
}

// Reusing the same object on both sides still creates two wildcard slots.
const reused = parsePattern('*part')
const mounted = createMatcher(), reference = createMultiMatcher()
mounted.add(joinPatterns(reused, reused), 0)
reference.add(compose('*part', '*part'), 0)
for (const path of ['a/b', 'a/b/c', 'a', 'a//']) {
  const url = new URL(path, 'https://site.test/')
  assert.deepEqual(mounted.matchAll(url).map(snapshot), reference.matchAll(url).map(snapshot))
}

for (const limits of [{ maxPatternSize: 4 }, { maxMatcherSize: 6 }]) {
  const attempt = factory => {
    const m = factory({ limits })
    m.add('/x', 1)
    const errors = []
    for (const source of ['abcé', 'four', '/a?x', '/:']) {
      assert.throws(() => m.add(source, 2), error => {
        errors.push([error.name, error.message, error.details])
        return true
      })
    }
    m.add('/y', 3)
    return [errors, m.match('https://test/y').data]
  }
  assert.deepEqual(attempt(createMatcher), attempt(createMultiMatcher))
}
const bounded = createMatcher({ limits: { maxMatchWork: 80 } })
bounded.add('/' + '(a)'.repeat(2048) + '*rest', 1)
assert.throws(() => bounded.match('https://test/aaa'), { name: 'MatcherResourceError' })
assert.throws(() => createMatcher({ limits: { maxMatcherSize: -1 } }), RangeError)
console.log('Matched', syntax.length, 'declarations,', joins.length, 'joins and', lookups, 'URLs over', pairs, 'pattern/URL pairs.')


// The oracle worker has a larger stack for deep tries. This adapter must
// accept and reject those same declarations on the main thread.
const expand = recipe => recipe.map(piece => typeof piece === 'string' ? piece : piece[0].repeat(piece[1])).join('')
for (const row of largeRoutes) {
  const matcher = createMatcher(row)
  const add = attempt(() => { matcher.add(expand(row.source), 1); return true })
  assert.deepEqual(add, row.add, JSON.stringify(row.source))
  if (add !== true) continue
  const url = new URL(expand(row.request), 'https://site.test')
  assert.deepEqual(attempt(() => digest(matcher.match(url))), row.best, JSON.stringify(row.source))
  assert.deepEqual(attempt(() => matcher.matchAll(url).map(digest)), row.all, JSON.stringify(row.source))
}

// Check the exact failure at, just below and well below each state budget.
// Compute the cut-off independently of the adapter.
const deepVariable = '('.repeat(256) + ':id' + ')'.repeat(256)
const grids = [
  ['/' + deepVariable, '/item'], ['/p/' + deepVariable, '/p/café'], ['/p/' + deepVariable, '/p/a%2Fb'],
  ['/p/' + deepVariable, '/p/💡%20ü'], ['/p/' + deepVariable, '/p/%FF'],
  ['/v' + '.:x'.repeat(260) + '(.:y)', '/v' + '.a'.repeat(260) + '.end'],
  ['/p/' + '(a)'.repeat(171) + '*tail', '/p/abc'],
  ['/' + '(a)'.repeat(171) + '*tail', '/💡%2Fa%2E%2F'],
  ['/' + '(%2F)'.repeat(171) + '*tail', '/abc'],
  ['/' + '(a/)'.repeat(171) + ':id', '/a/a/💡%2F'],
  ['https://' + '(:x.)'.repeat(135) + 'test/a', 'https://foo.test/a'],
  ['https://' + '(:x.)'.repeat(135) + 'test/:id', 'https://test/42'],
]
let budgets = 0
for (const [pattern, path] of grids) {
  const url = new URL(path, 'https://site.test')
  const oracle = max => runLimited(createMultiMatcher, pattern, url, max)
  let low = -1, high = 1000000
  assert.notEqual(oracle(high)[0], 'maxMatchWork')
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2)
    if (oracle(mid)[0] === 'maxMatchWork') low = mid
    else high = mid
  }
  for (const limit of new Set([0, 1, 4, 8, 12, 20, 60, Math.floor(high / 2), low, high])) {
    assert.deepEqual(runLimited(createMatcher, pattern, url, limit), oracle(limit), path + ' budget ' + limit)
    budgets++
  }
}
console.log('Compared', largeRoutes.length, 'large declarations and', budgets, 'grid budget boundaries.')


// A slash followed by an optional suffix cannot steal the previous
// segment's capture. Walk each depth once, including failed continuations.
// The oracle walks its trie recursively and can overflow the default
// Node stack depending on V8 tiering. Only it receives extra stack space.
const worker = new Worker(new URL('./package-pattern-depth.mjs', import.meta.url), {
  workerData: 'route-suffix', resourceLimits: {stackSizeMb: 64}
})
const suffixResults = await new Promise((accept,reject)=>{
  worker.once('message',accept)
  worker.once('error',reject)
  worker.once('exit',code=>reject(Error('Suffix worker stopped before replying ('+code+')')))
})
assert.equal(suffixResults.length,36)
assert.deepEqual(suffixCases(createMatcher),suffixResults)
console.log('Compared', suffixResults.length, 'nested suffix lookups at depths through 4,000.')

if (process.argv.includes('--browsers')) {
  const { chromium, firefox, webkit } = await import('playwright')
  const source = readFileSync(new URL('../src/package-pattern.js', import.meta.url), 'utf8')
  const cases = groups.map(group => ({
    patterns: group.patterns, ignoreCase: group.ignoreCase,
    urls: (group.rows ?? group.results ?? [group]).map(row => row.url ?? row[0]),
  }))
  for (const [pattern, path] of grids) {
    cases.push({ patterns: [pattern], urls: [new URL(path, 'https://site.test').href] })
  }
  cases.push({ patterns: ['/root' + '(/:x'.repeat(700) + ')'.repeat(700)],
    urls: [0, 699, 700, 701].map(n => 'https://site.test/root' + '/a'.repeat(n)) })
  const expected = cases.map(({ patterns, urls, ignoreCase }) => {
    const m = createMultiMatcher({ ignoreCase })
    patterns.forEach((p, i) => m.add(p, i))
    return urls.map(u => m.matchAll(u).map(snapshot))
  })
  for (const engine of [chromium, firefox, webkit]) {
    const browser = await engine.launch()
    try {
      const page = await browser.newPage()
      const actual = await page.evaluate(async ({ source, cases }) => {
        const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
        try {
          const { createMatcher } = await import(url)
          return cases.map(({ patterns, urls, ignoreCase }) => {
            const m = createMatcher({ ignoreCase })
            patterns.forEach((p, i) => m.add(p, i))
            return urls.map(u => m.matchAll(u).map(h => [h.data, h.params, h.paramsMeta]))
          })
        } finally { URL.revokeObjectURL(url) }
      }, { source, cases })
      for (let i = 0; i < cases.length; i++) {
        assert.deepEqual(actual[i], expected[i], engine.name() + ' ' + cases[i].patterns.join(' '))
      }
      console.log(engine.name(), 'matched', cases.reduce((sum, c) => sum + c.urls.length, 0), 'URL lookups.')
    } finally { await browser.close() }
  }
}
