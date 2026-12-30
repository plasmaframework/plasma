import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createMultiMatcher } from 'remix/route-pattern/match'
import { createMatcher } from '../src/package-pattern.js'

// Reproducible, with independent streams so adding host cases leaves paths alone.
function chooser(seed) {
  return values => {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    return values[(seed >>> 0) % values.length]
  }
}

function evaluate(matcher, method, url) {
  try {
    const result = matcher[method](url)
    return (method === 'matchAll' ? result : result ? [result] : [])
      .map(hit => [hit.data, hit.params, hit.paramsMeta])
  } catch (error) {
    if (error.name !== 'MatcherResourceError' || error.details.limit !== 'maxMatchWork') throw error
    return error.details
  }
}

function pairFor({ patterns, ignoreCase }) {
  const cache = new Map()
  return maxMatchWork => {
    if (!cache.has(maxMatchWork)) {
      cache.set(maxMatchWork, [createMultiMatcher, createMatcher].map(create => {
        const matcher = create({ limits: { maxMatchWork }, ignoreCase })
        patterns.forEach((pattern, i) => matcher.add(pattern, i))
        return matcher
      }))
    }
    return cache.get(maxMatchWork)
  }
}

// Find each cut-off from the locked matcher, never from the implementation
// under test. Compare the complete error, including the size of the overrun.
function compare(groups) {
  let hits = 0, misses = 0, limits = 0
  for (const group of groups) {
    const { patterns, urls } = group
    const pair = pairFor(group)
    for (const url of urls) for (const method of ['match', 'matchAll']) {
      const check = maxMatchWork => {
        const [reference, local] = pair(maxMatchWork)
        const expected = evaluate(reference, method, url)
        const actual = evaluate(local, method, url)
        assert.deepEqual(actual, expected, [method, patterns, url.href, maxMatchWork].join(' '))
        if (!Array.isArray(expected)) { limits++; return false }
        if (expected.length) hits++
        else misses++
        return true
      }
      let low = -1, high = url.pathname.length
      check(0)
      while (!check(high)) high *= 2
      while (high - low > 1) {
        const mid = Math.floor((high + low) / 2)
        if (check(mid)) high = mid
        else low = mid
      }
      check(high + 1)
    }
  }
  assert.ok(hits && misses && limits)
}

function* paths() {
  yield { patterns: ['/:id.:ext'], urls: [new URL('https://a.example.test/record.js')] }
  const choose = chooser(0xacc3de)
  for (let i = 0; i < 48; i++) {
    const base = choose(['/', '/files/', '/:team/', '/files/:team/', '/src/assets/'])
    const stem = choose(['', 'item-', 'Résumé-', '💡-'])
    const suffix = choose(['', '/:action', '/view', '/view/:action'])
    const query = choose(['', '?view', '?view=raw'])
    const pattern = base + stem + ':id.' + choose([':ext', 'js', ':ext.:compression']) + suffix + query
    const path = base.replace(':team', 'Acme') + stem
    const end = suffix.replace(':action', 'save')
    const id = choose(['record', '日本語', '%61lpha', 'a%2Eb', 'a%2Fb', '📄'])
    const patterns = [pattern, ...choose([
      [], [base + '*rest', '/*all'], [base + ':name.js' + suffix, base + ':first.:second' + suffix],
      [base + ':slug', '/files/:id.:format?view=raw'], [base + 'entry.js', base + ':slug.:format?view'],
    ])]
    const urls = [path + id + '.js' + end + '?view=raw', path + 'entry.js' + end,
      path + id + '.js.gz' + end + '?view=raw', path + 'ok.' + end,
      path + '.js' + end, path + 'report.txt' + end + '?view', path + '%FF.js' + end,
      path.slice(0, -1), '/missing/index.js', '/'].map(path => new URL('https://a.example.test' + path))
    yield { patterns, urls, ignoreCase: choose([false, true]) }
  }
}

function* origins() {
  yield { patterns: ['https://:org.example.test/items/:id'], urls: [new URL('https://a.example.test/items/key')] }
  const choose = chooser(0x51f15e)
  for (let i = 0; i < 48; i++) {
    const host = choose(['a', ':org', '*org', ':team.:org', '*sub.:org']) + '.example.test'
    const origin = choose(['https', 'http', 'http(s)', '']) + '://' + host + choose(['', '', ':443', ':8080'])
    const patterns = [origin + '/items/:id', ...choose([
      [], [origin + '/items/*rest', origin + '/items/:slug?view=raw'],
      ['https://a.example.test/items/key', 'https://:org.example.test/items/:x', '/items/:fallback'],
      ['http://*name.test/items/*rest', '://:org.example.test/items/:id', '/*all'],
      [origin + '/items/:id.:ext', origin + '/items/key', 'https://:team.:org.example.test/*rest'],
      ['https://*alias/items/:id', 'https://*/items/key', '/items/key?view=raw'],
    ])]
    const urls = ['a.example.test/items/key', 'A.example.test/items/key?view=raw',
      'eng.a.example.test/items/key', 'a.example.test:8080/items/🎈', 'b.example.test/items/key.js',
      'b.example.test/items/k%2Ejs', 'a.example.test/assets', 'example.test/items/key',
      'x.y.z.example.test/items/key?view=raw', 'other.test/items/key']
      .map(tail => new URL(choose(['https', 'https', 'http']) + '://' + tail))
    yield { patterns, urls, ignoreCase: choose([false, true]) }
  }
}

test('split segments share prefixes and suffixes before the bounded capture program', () => compare(paths()))
test('host label visits include misses, scheme and port conflicts and path fallbacks', () => compare(origins()))

function* labels() {
  const names = ['a', 'bücher', 'δοκιμή', '世界', '🌏世界', 'a猫🚙𝕏', 'b', 'eβaé', '⚽世界', 'विकि']
  const urls = names.flatMap(name => ['/', '/items/key', '/items/k%2Ejs', '/items/café.js']
    .map(path => new URL('https://' + name + '.example.test' + path)))
  const sets = [
    ['https://:org.example.test/items/:id', 'https://bücher.example.test/items/:key', '/items/*rest'],
    ['https://a%2Eb.example.test/', 'https://:org.example.test/', 'https://%FF%2Ea.example.test/'],
    ['https://*prefix(.:zone).test/items/:id', 'https://*name.test/items/:id.:ext', 'https://*.test/*any'],
    ['https://(a%2Eb.)example.test/', 'https://:name.example.test/items/:id', '/*any'],
    ['https://*prefix.:name.test/items/:id', 'https://*name(.:zone).test/items/:id', '/items/key'],
  ]
  for (const patterns of sets) yield { patterns, urls, ignoreCase: false }
}

test('host captures preserve Unicode offsets and escaped dots stay inside labels', () => compare(labels()))

// The native matcher already records these exact failure boundaries.
// Replay every one with the locked module as well as the Fetch implementation.
for (const [file, size] of [['lookup-limits', 16335], ['state-limits', 197239]]) {
  test('replay ' + file + ' with exact error details and ordered results', () => {
    let samples = 0
    const groups = JSON.parse(readFileSync(new URL(file + '.json', import.meta.url), 'utf8'))
    for (const group of groups) {
      const pair = pairFor(group)
      for (const row of group.rows) {
        const url = new URL(row.url)
        for (const [work, recorded] of row.samples) {
          const [reference, local] = pair(work)
          const expected = evaluate(reference, row.mode, url)
          const data = !Array.isArray(expected) ? expected
            : row.mode === 'matchAll' ? expected.map(hit => hit[0]) : expected[0]?.[0] ?? null
          const label = [row.mode, group.patterns, row.url, work].join(' ')
          assert.deepEqual(data, recorded, label)
          assert.deepEqual(evaluate(local, row.mode, url), expected, label)
          samples++
        }
      }
    }
    assert.equal(samples, size)
  })
}
