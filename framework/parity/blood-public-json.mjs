// The native public JSON helper offers identity and gzip only.
import { compression } from 'remix/middleware/compression'
import { gunzipSync } from 'node:zlib'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

for (const [name, version] of Object.entries({
  remix: '3.5.0', '@remix-run/response': '1.0.5',
  '@remix-run/compression-middleware': '1.0.5', '@remix-run/headers': '1.1.2',
})) {
  const file = new URL('./node_modules/' + name + '/package.json', import.meta.url)
  assert.equal(JSON.parse(readFileSync(file)).version, version)
}

const source = JSON.stringify('a'.repeat(1022))
const handler = compression({ encodings: ['gzip'] })
const result = []
for (const method of ['GET', 'HEAD']) {
  for (const coding of ['', 'identity', 'gzip', 'gzip;q=0,*;q=1', 'br, GZIP;q=0.001', '*', '*;q=0', 'identity;q=0, gzip;q=0']) {
    const request = new Request('https://folio.example/api/pages', {
      method, headers: coding ? { 'Accept-Encoding': coding } : {},
    })
    const res = await handler({ request }, () => new Response(method === 'HEAD' ? null : source, {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Content-Length': String(source.length) },
    }))
    const header = key => res.headers.get(key)
    const data = Buffer.from(await res.arrayBuffer())
    if (method === 'GET' && res.ok) {
      assert.equal((header('Content-Encoding') === 'gzip' ? gunzipSync(data) : data).toString(), source)
    }
    result.push({ method, coding, status: res.status, encoding: header('Content-Encoding'),
      vary: header('Vary'), range: header('Accept-Ranges') })
  }
}
console.log(JSON.stringify(result))
