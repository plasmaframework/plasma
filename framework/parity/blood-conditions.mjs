// Check an existing representation, after successful routing and authorisation.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { IfMatch } from 'remix/headers/if-match'
import { IfNoneMatch } from 'remix/headers/if-none-match'

for (let [name, version] of [['remix','3.5.0'], ['@remix-run/headers','1.1.2']]) {
  let url = new URL('./node_modules/' + name + '/package.json', import.meta.url)
  assert.equal(JSON.parse(readFileSync(url)).version, version)
}

let cases = JSON.parse(readFileSync(0, 'utf8'))
let results = cases.map(({ method, tag, headers }) => {
  let request = new Request('http://example.test/item', { method, headers })
  assert.match(tag, /^(W\/)?"[^"]*"$/)
  let matches = new IfMatch(request.headers.get('if-match')).matches(tag)
  let cached = new IfNoneMatch(request.headers.get('if-none-match')).matches(tag)
  let read = method === 'GET' || method === 'HEAD'
  let status = !matches ? 412 : cached ? (read ? 304 : 412) : 200
  return { matches, cached, status }
})
process.stdout.write(JSON.stringify(results))
