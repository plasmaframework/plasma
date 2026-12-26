// Reference for the conditional form server contract, not the browser store.
// The revision and conflict policy here belongs to the sample application.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRouter } from 'remix/router'
import { formData } from 'remix/middleware/form-data'
import { redirect } from 'remix/response/redirect'

for (const [name, version] of Object.entries({
  remix: '3.5.0', '@remix-run/fetch-router': '1.1.1',
  '@remix-run/form-data-middleware': '1.1.4', '@remix-run/form-data-parser': '1.1.3',
})) {
  const manifest = new URL('./node_modules/' + name + '/package.json', import.meta.url)
  assert.equal(JSON.parse(readFileSync(manifest)).version, version)
}

// This example keeps all replies private, including failures and the native
// redirect. Plasma's dispatcher supplies this header on every response.
const noStore = async (_, next) => {
  const result = await next()
  result.headers.set('Cache-Control', 'no-store')
  return result
}
const router = createRouter({ middleware: [noStore, formData()] })
let record = { revision: 0, state: { value: 'Start', changes: 0 } }

function snapshot(status) {
  return Response.json(record, { status })
}

router.post('/edit', ({ formData: fields, headers }) => {
  const fail = (status, error) => Response.json({ error }, { status })
  const [raw, ...duplicates] = fields.getAll('revision')
  if (duplicates.length || !/^[0-9]+$/.test(raw) || !Number.isSafeInteger(Number(raw)))
    return fail(400, 'Invalid revision')
  const enhanced = headers.get('Accept') === 'application/json'
  if (enhanced && headers.get('X-Custom-Key') !== 'demo') return fail(403, 'Missing key')
  if (Number(raw) !== record.revision) return snapshot(409)
  if (fields.get('action') === 'form' &&
      (fields.get('submit') !== 'save' || fields.getAll('tag').join('|') !== 'a b|a+b'))
    return fail(422, 'Form controls changed')
  const value = fields.get('value')?.trim()
  if (!value) return fail(422, 'Enter a value')
  record = { revision: record.revision + 1, state: { value, changes: record.state.changes + 1 } }
  return enhanced ? snapshot(200) : redirect('/', 303)
})

const encoded = 'application/x-www-form-urlencoded'
const cases = [
  ['revision=0&value=Native', 'native'],
  ['revision=0&value=Stale'],
  ['revision=1&value=Missing', 'unpaired'],
  ['revision=1&value=+++'],
  ['revision=1&action=form&tag=a+b&tag=a%2Bb&value=Sea+%26+Sky&submit=save'],
  ['revision=2&action=form&tag=a+b&value=Lost&submit=save'],
  ['revision=2&value=%E2%98%81&value=second', 'paired', encoded + '; charset=UTF-8'],
  ['revision=3&revision=3&value=Duplicate'],
  ['revision=3&value=Wrong', 'paired', 'text/plain'],
  ['revision=3.0&value=Decimal'],
  ['revision=9007199254740991&value=Stale'],
  ['revision=9007199254740992&value=Unsafe'],
  ['value=No+revision'],
  ['revi%73ion=3&value=A%3DB+%2B+%25'],
]
const rows = []
for (const [body, mode = 'paired', type = encoded] of cases) {
  const headers = { 'Content-Type': type }
  if (mode !== 'native') headers.Accept = 'application/json'
  if (mode === 'paired') headers['X-Custom-Key'] = 'demo'
  const reply = await router.fetch('http://example.test/edit', { method: 'POST', body, headers })
  rows.push({
    body, headers, status: reply.status, cache: reply.headers.get('Cache-Control'),
    location: reply.headers.get('Location'), output: reply.status === 303 ? null : await reply.json(),
  })
}
assert.deepEqual(rows.map(row => row.status),
  [303, 409, 403, 422, 200, 422, 200, 400, 400, 400, 409, 400, 400, 200])
console.log(JSON.stringify(rows))
