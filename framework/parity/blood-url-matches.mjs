import fs from 'node:fs'
import {createMultiMatcher, MatcherResourceError} from 'remix/route-pattern/match'
import {ParseError} from 'remix/route-pattern'
import {compare} from 'remix/route-pattern/specificity'
import {urls} from './urls.mjs'

const data = JSON.parse(fs.readFileSync(0, 'utf8'))
function attempt(fn) {
  try { return fn() } catch (e) {
    if (e instanceof MatcherResourceError) {
      const {limit: kind, maximum, actual} = e.details
      return {kind, maximum, actual}
    }
    if (e instanceof ParseError) return {kind: 'pattern', maximum: 0, actual: 0}
    if (e.code === 'ERR_INVALID_URL') return {kind: 'invalid-url', maximum: 0, actual: 0}
    throw e
  }
}

const spans = ranges => ranges.map(({type: kind, ...rest}) => ({kind, ...rest}))
function run({patterns, input, base, fold, single, total, work}) {
  const m = createMultiMatcher({ignoreCase: fold, limits: {
    maxPatternSize: single, maxMatcherSize: total, maxMatchWork: work,
  }})
  const errors = patterns.map((source, i) => attempt(() => m.add(source, 'item-' + i))).filter(Boolean)
  const options = {baseURL: base || undefined}
  const first = attempt(() => m.match(input, options)?.data ?? null)
  const all = attempt(() => m.matchAll(input, options).map((hit, i, list) => [
    hit.url.href, hit.pattern.source, hit.data, spans(hit.paramsMeta.hostname), spans(hit.paramsMeta.pathname),
    hit.params, list.map(other => compare(hit, other))
  ]))
  return [errors, first, all]
}

const corpus = [
  ...urls.matches.flatMap(({patterns, ignoreCase: fold, results}) => results.map(([input]) => ({patterns, fold, input}))),
  ...urls.work.map(({url: input, limit: work}) => ({patterns: ['/x'], input, work}))
]
process.stdout.write(JSON.stringify(data === 'corpus' ? corpus : data.map(run)))
