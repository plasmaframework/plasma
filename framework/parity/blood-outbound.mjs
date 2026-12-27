// Development-only comparison. Propagate a real request signal to a local Fetch.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequestListener } from 'remix/node-fetch-server'
import { createRouter } from 'remix/router'
import { get } from 'remix/routes'

for (const [name, version] of [
  ['remix', '3.5.0'],
  ['@remix-run/node-fetch-server', '1.2.0'],
  ['@remix-run/fetch-router', '1.1.1'],
]) {
  const file = new URL('./node_modules/' + name + '/package.json', import.meta.url)
  assert.equal(JSON.parse(readFileSync(file)).version, version)
}

const port = Number(process.argv[2])
assert(Number.isInteger(port) && port > 0 && port < 65536)
const base = 'http://127.0.0.1:' + port
const router = createRouter()
for (const name of ['pass', 'again']) {
  router.map(get('/' + name), ({ request }) => fetch(base + '/' + name, { signal: request.signal }))
}
for (const name of ['head', 'body']) {
  router.map(get('/hold/' + name), async ({ request: { signal } }) => {
    const done = await fetch(base + '/done', { signal })
    assert.equal(done.status, 200)
    assert.equal(await done.text(), 'complete')
    const held = await fetch(base + '/' + name, { signal }).then(r => r.text()).catch(error => error)
    assert(signal.aborted && held instanceof Error)
    await assert.rejects(fetch(base + '/queued', { signal }))
    writeFileSync('stopped-' + name, '')
    return new Response(null, { status: 503 })
  })
}

const server = createServer(createRequestListener(request => router.fetch(request)))
server.listen(0, '127.0.0.1', () => console.log('Outbound · http://127.0.0.1:' + server.address().port))
process.on('SIGTERM', () => server.close())
