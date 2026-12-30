// The generated client has no Node dependency. Decode *both* implementations
// independently here so the comparison does not prescribe encoder internals.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { brotliDecompressSync, constants, gunzipSync, inflateSync } from 'node:zlib'
import { compressResponse } from 'remix/response/compress'
import { compression } from 'remix/middleware/compression'

for (const [name, version] of Object.entries({
  remix: '3.5.0', '@remix-run/response': '1.0.5', '@remix-run/compression-middleware': '1.0.5',
})) {
  assert.equal(JSON.parse(readFileSync(new URL('./node_modules/' + name + '/package.json', import.meta.url))).version, version)
}

function decoded(encoding, data) {
  if (!data.length) return ''
  const decode = { br: brotliDecompressSync, gzip: gunzipSync, deflate: inflateSync }[encoding]
  return (decode ? decode(data) : data).toString('hex')
}

async function observe(res, wireHead) {
  const h = name => res.headers.get(name)
  const encoding = h('content-encoding')
  const bytes = Buffer.from(await res.arrayBuffer())
  return {
    status: res.status, encoding, vary: h('vary'), ranges: h('accept-ranges'),
    media: h('content-type'), tag: h('etag'), cache: h('cache-control'),
    cookies: res.headers.getSetCookie(), data: wireHead ? '' : decoded(encoding, bytes),
  }
}

async function check(row) {
  const { method, accept, status, value, count, encodings, threshold, level, quality, route } = row
  const request = new Request('https://site.invalid/', { method,
    headers: accept ? { 'Accept-Encoding': accept } : {} })
  const headers = new Headers(row.headers)
  if (!row.empty && !headers.has('content-type')) headers.set('Content-Type', 'text/html')
  const data = row.empty ? null : Buffer.from(value.repeat(count))
  if (row.known) headers.set('Content-Length', String(data?.length ?? 0))
  const res = new Response(data, { status, headers })
  if (!route) {
    return observe(await compressResponse(res, request, {
      encodings, threshold, zlib: { level }, brotli: { params: { [constants.BROTLI_PARAM_QUALITY]: quality } },
    }))
  }

  const options = {}
  if (route === 'filter') options.filterMediaType = type => type === 'image/png'
  if (route === 'custom') {
    options.encodings = result => result.headers.get('ETag') === '"test"' ? ['deflate', 'gzip'] : []
    options.zlib = () => ({ level: 2 })
  }
  let calls = 0
  const result = route === 'skip' ? res : await compression(options)({ request }, async () => { calls++; return res })
  assert.equal(calls, route === 'skip' ? 0 : 1)
  return observe(result, method === 'HEAD')
}

const { rows, observed } = JSON.parse(readFileSync(0, 'utf8'))
assert.equal(observed.length, rows.length)
const expected = []
for (let i = 0; i < rows.length; i++) {
  expected.push(await check(rows[i]))
  const actual = observed[i]
  assert.ok(actual, JSON.stringify(rows[i]))
  actual.data = decoded(actual.encoding, Buffer.from(actual.data, 'hex'))
}
console.log(JSON.stringify({ expected, observed }))
