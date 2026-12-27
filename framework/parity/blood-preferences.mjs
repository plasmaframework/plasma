// The public header value classes are only loaded in this development comparison.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Accept } from 'remix/headers/accept'
import { AcceptLanguage } from 'remix/headers/accept-language'
import { AcceptEncoding } from 'remix/headers/accept-encoding'
import { Vary } from 'remix/headers/vary'

for (let [name, version] of [['remix', '3.5.0'], ['@remix-run/headers', '1.1.2']]) {
  let file = new URL('./node_modules/' + name + '/package.json', import.meta.url)
  assert.equal(JSON.parse(readFileSync(file)).version, version)
}

let classes = { Accept, 'Accept-Language': AcceptLanguage, 'Accept-Encoding': AcceptEncoding }
let cases = JSON.parse(readFileSync(0, 'utf8'))

function compare({ name, lines, offer, vary }) {
  let request = new Headers()
  for (let line of lines) request.append(name, line)
  let header = classes[name].from(request.get(name))
  let result = Vary.from(vary.join(', '))
  result.add(name)
  result.add(name.toLowerCase())
  return {
    preferred: header.getPreferred(offer) ?? '',
    accepts: offer.map(item => header.accepts(item)),
    weights: offer.map(item => Math.round(1000 * header.getWeight(item))),
    vary: result.toString(),
  }
}

let rows = cases.map(compare)
assert.equal(rows.length, cases.length)
process.stdout.write(JSON.stringify(rows))
