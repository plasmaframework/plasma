import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { Accept } from 'remix/headers/accept'
import { AcceptLanguage } from 'remix/headers/accept-language'
import { AcceptEncoding } from 'remix/headers/accept-encoding'
import { IfRange } from 'remix/headers/if-range'

assert.equal(JSON.parse(readFileSync(new URL('node_modules/remix/package.json', import.meta.url))).version, '3.5.0')
const cases = JSON.parse(readFileSync(0, 'utf8'))
const classes = {media: Accept, language: AcceptLanguage, coding: AcceptEncoding}
function observe({kind, raw, offers, init, stamp}) {
  if (kind === 'date') {
    const h = new IfRange(raw)
    return {text: String(h), accepted: [stamp, stamp - 1, stamp + 999, stamp + 1000].map(
      lastModified => h.matches({lastModified}))}
  }
  const [first, second] = offers
  const Header = classes[kind]
  const options = [[first, .25], [second, .5], raw, [first.toLowerCase(), .75]]
  const h = Header.from(init ? options : raw)
  const names = h.mediaTypes ?? h.languages ?? h.encodings
  const seen = []
  h.forEach((name, n, header) => { assert.equal(header, h); seen.push([name, n]) })
  assert.deepEqual(seen, [...h.entries()])
  assert.deepEqual(seen, [...h])
  assert.deepEqual(seen.map(([name]) => name), names)
  assert.deepEqual(seen.map(([, n]) => n), h.weights)
  if (init) {
    const entries = seen.map(([name,n]) => [name,n])
    assert.equal(String(new Header(Object.fromEntries(entries))), String(h))
  }
  const result = {text: String(h), names, weights: h.weights.map(String), size: h.size,
    accepted: offers.map(x => h.accepts(x)), present: offers.map(x => h.has(x)),
    exact: offers.map(x => h.get(x) === null ? null : String(h.get(x))),
    derived: offers.map(x => String(h.getWeight(x))), selected: [h.getPreferred(offers), h.getPreferred([])],
    changes: []}
  for (const apply of [
    () => h.set(first), () => h.set(second, 1), () => h.set(first.toUpperCase(), .375),
    () => h.delete(second.toUpperCase()), () => h.delete('never-seen'),
    () => h.set('*', 0), () => h.clear()
  ]) {
    apply()
    result.changes.push(String(h))
    result.selected.push(h.getPreferred(offers))
  }
  return result
}
process.stdout.write(JSON.stringify(cases.map(observe)))
