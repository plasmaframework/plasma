import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {parentPort,workerData} from 'node:worker_threads'
import {createMultiMatcher} from 'remix/route-pattern/match'

export function attempt(call) {
  try { return call() } catch (error) {
    if (error.name !== 'MatcherResourceError') throw error
    const { limit, maximum, actual } = error.details
    return [limit, maximum, actual]
  }
}
const spans = list => list.map(x => [x.type, x.name, x.value, x.begin, x.end])
export function digest(hit) {
  if (!hit) return null
  const { params, paramsMeta: { hostname, pathname } } = hit
  const values = [Object.entries(params).sort(), spans(hostname), spans(pathname)]
  return createHash('sha256').update(JSON.stringify(values)).digest('hex')
}
export function runLimited(factory, pattern, url, maxMatchWork) {
  const matcher = factory({ limits: { maxMatchWork } })
  matcher.add(pattern, 0)
  return attempt(() => matcher.matchAll(url).map(digest))
}

export function suffixCases(factory) {
  const rows = []
  for (const depth of [700, 2048, 4000]) {
    const source = '/root' + '(/:x'.repeat(depth) + ')'.repeat(depth)
    for (const count of [0, depth - 1, depth, depth + 1]) {
      const url = new URL('https://site.test/root' + '/a'.repeat(count))
      const visits = Math.min(depth + 2, count + 1)
      const boundary = url.pathname.length - 1 + visits + Number(count <= depth)
      for (const limit of [boundary - 1, boundary, 1000000]) {
        const expected = runLimited(factory, source, url, limit)
        assert.equal(expected[0] === 'maxMatchWork', limit < boundary)
        rows.push(expected)
      }
    }
  }
  return rows
}
if (parentPort && workerData==='route-suffix') parentPort.postMessage(suffixCases(createMultiMatcher))
