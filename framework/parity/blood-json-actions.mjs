// Development oracle only. Remix passes its Fetch request through formData
// middleware for JSON, so parse the body in a handler as an application would.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRouter } from 'remix/router'
import { formData } from 'remix/middleware/form-data'

for (const [name, version] of Object.entries({
  remix: '3.5.0', '@remix-run/fetch-router': '1.1.1', '@remix-run/form-data-middleware': '1.1.4',
})) {
  const url = new URL('./node_modules/' + name + '/package.json', import.meta.url)
  assert.equal(JSON.parse(readFileSync(url)).version, version)
}

const router = createRouter({ middleware: [formData()] })
const echo = async ({ request }) => {
  try {
    return Response.json(await request.json())
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    return Response.json({ error: 'Invalid JSON' }, { status: 400 })
  }
}
router.post('/json', echo)
router.put('/json', echo)

const json = 'application/json'
const rows = [
  ['{"text":"A & B","done":false,"points":2.5}'],
  [' [null,true,0,-20,{"name":"東京 / ☁"}]\t\n', 'Application/JSON; charset="UTF-8"'],
  ['\ufeff{"revision":1,"state":{"title":"Hello"}}', json, 'PUT'],
  ['"line\\n\\ud83d\\ude80"'],
  ['null'],
  ['false', 'application/json; charset=UTF-8'],
  ['1.5e+3'],
  [''],
  ['[1,]'],
  ['{} {}'],
  ['{ "a": }'],
  ['01'],
  ['{"open":true'],
  ['"bad\nline"'],
  ['{"key":1,"key":2}'],
  // Fetch accepts UTF-8 replacement and ignores the media type. Plasma
  // deliberately rejects these three cases before application validation.
  [Buffer.from([0x22, 0xff, 0x22]), json, 'POST', 400],
  ['{}', 'text/plain', 'POST', 415],
  ['[]', 'application/json; charset=ISO-8859-1', 'POST', 415],
]

const results = []
for (const [source, type = json, method = 'POST', plasmaStatus] of rows) {
  const body = Buffer.from(source)
  const response = await router.fetch('http://fixture.test/json', {
    method, headers: { 'Content-Type': type }, body,
  })
  const value = await response.json()
  if (plasmaStatus) assert.equal(response.status, 200)
  results.push({ method, type, body: body.toString('hex'), status: response.status, value, plasmaStatus })
}
assert.equal(results.length, 18)
assert.equal(results.filter(row => row.status === 400).length, 7)
assert.equal(results.filter(row => row.plasmaStatus).length, 3)
process.stdout.write(JSON.stringify(results))
