// Direct development comparison. The app and standalone CLI never load these modules.
import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { createRouter } from 'remix/router'
import { staticFiles } from 'remix/middleware/static'
import { compression } from 'remix/middleware/compression'
import { createFileResponse } from 'remix/response/file'

for (const [name, version] of Object.entries({
  remix: '3.5.0', '@remix-run/fetch-router': '1.1.1', '@remix-run/headers': '1.1.2',
  '@remix-run/static-middleware': '1.0.5', '@remix-run/response': '1.0.5',
  '@remix-run/compression-middleware': '1.0.5', '@remix-run/mime': '1.0.1',
})) {
  const path = new URL('./node_modules/' + name + '/package.json', import.meta.url)
  assert.equal(JSON.parse(readFileSync(path)).version, version, name)
}

const root = resolve(process.argv[2])
const router = createRouter({
  middleware: [
    compression({ encodings: ['gzip'] }),
    staticFiles(root, { index: false, cacheControl: 'private, max-age=120' }),
  ],
})
const cases = []
async function probe(path, specs, send = request => router.fetch(request)) {
  const url = 'http://local.test/' + path
  const initial = await send(new Request(url))
  assert.equal(initial.status, 200)
  const tag = initial.headers.get('etag')
  const date = initial.headers.get('last-modified')
  assert(tag?.startsWith('W/"') && date)
  await initial.arrayBuffer()
  for (const spec of specs) {
    const { method = 'GET', ...input } = spec
    const headers = Object.fromEntries(Object.entries(input).map(([key, value]) =>
      [key, value.replaceAll('@date', date).replaceAll('@tag', tag).replaceAll('@opaque', tag.slice(2))]))
    const response = await send(new Request(url, {method, headers}))
    const pick = key => response.headers.get(key) ?? ''
    const encoding = pick('content-encoding')
    let body = Buffer.from(await response.arrayBuffer())
    if (method === 'HEAD') body = Buffer.alloc(0)
    else if (encoding === 'gzip') body = gunzipSync(body)
    const actualTag = pick('etag')
    const actualDate = pick('last-modified')
    if (actualTag) assert.equal(actualTag, tag)
    if (actualDate) assert.equal(actualDate, date)
    cases.push({
      method, path: '/' + path, input, status: response.status,
      etag: Boolean(actualTag), date: actualDate, encoding,
      range: pick('content-range'), accept: pick('accept-ranges'),
      cache: pick('cache-control'), nosniff: pick('x-content-type-options'),
      vary: pick('vary'), type: pick('content-type'), body: body.toString('base64'),
    })
  }
}

const yesterday = 'Sat, 01 Jan 2000 00:00:00 GMT'
const tomorrow = 'Fri, 01 Jan 2100 00:00:00 GMT'
await probe('photo.jpg', [
  {}, {method: 'HEAD'}, {method:'HEAD', Range: 'bytes=1-4'},
  {'If-Match': '*'}, {'If-Match': '"other"'}, {'If-Match': '@tag'}, {'If-Match': '@opaque'},
  {'If-Unmodified-Since': yesterday}, {'If-Match': '*', 'If-Unmodified-Since': yesterday},
  {'If-Unmodified-Since': '@date'}, {'If-Unmodified-Since': 'invalid-date'},
  {'If-None-Match': '*'}, {'If-None-Match': '@tag'}, {'If-None-Match': '@opaque'},
  {'If-None-Match': '"opaque,value", @tag'}, {'If-None-Match': '"other"'},
  {'If-Modified-Since': '@date'}, {'If-Modified-Since': yesterday}, {'If-Modified-Since': tomorrow},
  {'If-Modified-Since': 'invalid-date'}, {'If-Modified-Since': tomorrow, 'If-None-Match':'"other"'},
  {'If-Match': '"other"', 'If-None-Match': '*'}, {method:'HEAD', 'If-None-Match': '@tag'},
  {method:'HEAD', 'If-Match':'"other"'}, {Range:'bytes=2-4', 'If-None-Match': '*'},
  {Range:'bytes=2-4', 'If-Range': '@tag'}, {Range:'bytes=2-4', 'If-Range':'"other"'},
  {Range:'bytes=2-4', 'If-Range':yesterday}, {Range:'bytes=2-4', 'If-Range':'invalid-date'},
  {Range:'bytes=2-4','Accept-Encoding':'gzip'}, {Range:'bytes=2-4', 'If-Range':'@date'},
  {method:'HEAD', 'If-Modified-Since':'@date'}, {Range:'bytes=4096-,5-9,8192-'},
  ...['bytes=0-31', 'bytes=0-0', 'bytes=1-', 'bytes=-8', 'bytes=-4096', 'bytes=9-4096',
    'bytes=4096-', 'bytes=-0', 'bytes=001-002', 'bytes=4096-,1-3', 'bytes=0-1,2-3',
    'bytes=-0,2-3', 'BYTES=2-3', 'items=4-5', 'bytes=wrong', 'bytes=9-2', 'bytes=-',
    'bytes=2-5,abc', 'bytes=2-5,', 'range', 'bytes=9999999999999999999999999999-',
    'bytes=2-99999999999999999999999999', 'bytes=-9999999999999999999999999',
  ].map(Range => ({Range})),
])
await probe('empty.png', [{}, {Range:'bytes=0-0'}, {Range:'bytes=-1'}, {Range:'bytes=bad'}])
await probe('data.gz', [{}, {Range:'bytes=3-5'}, {'Accept-Encoding':'gzip'}])
await probe('small.css', [{}, {'Accept-Encoding':'gzip'}, {Range:'bytes=0-31'}])
await probe('large.css', [
  {}, {method:'HEAD'}, {Range:'bytes=1-5'}, {'If-None-Match':'@tag'},
  {'If-None-Match':'@tag','Accept-Encoding':'gzip'}, {method:'HEAD','Accept-Encoding':'gzip'},
  {Range:'bytes=1-5','Accept-Encoding':'gzip'},
  ...['gzip','identity','br','br, gzip;q=0.5','gzip;q=0, *;q=1', '*', '*;q=0',
    'identity;q=0', 'gzip;q=0, identity;q=0', 'gzip;q=0.1, identity;q=1',
    '*;q=0, identity', 'br;q=1, gzip;q=0.75', 'GZIP', 'gzip;q=0, gzip;q=1',
    'gzip;q=0.000', 'gzip;q=0.001', 'gzip;q=0, identity;q=0, *;q=1',
  ].map(value => ({'Accept-Encoding':value})),
])
assert.equal(cases.length, 90)
if (process.argv[3] === '--media') {
  // Read only the names from the pinned development package. File responses
  // and the middleware decide the actual headers, payloads and refusals.
  const { compressibleMimeTypes } = await import('./node_modules/@remix-run/mime/dist/generated/compressible-mime-types.js')
  const { mimeTypeToContentType } = await import('@remix-run/mime')
  assert.equal(compressibleMimeTypes.size, 41)
  const types = [
    ...compressibleMimeTypes,
    'text/x-demo', 'application/vnd.demo+json', 'application/vnd.demo+xml',
    'application/vnd.demo+text', 'application/vnd.demo+text; charset=utf-8', 'application/toml; version=1',
    'application/vnd.demo+textx', 'application/x-virtualbox-other', 'application/x-ndjson',
    'application/gzip', 'font/woff2',
  ]
  const formats = {}
  const source = resolve(root, 'large.css')
  const data = readFileSync(source)
  const lastModified = statSync(source).mtimeMs
  const encode = compression({ encodings: ['gzip'] })
  const gzip = { 'Accept-Encoding': 'gzip' }
  const specs = [{}, gzip, { method: 'HEAD', ...gzip }, { Range: 'bytes=2-4', ...gzip },
                 { 'Accept-Encoding': 'gzip;q=0, identity;q=0' }]
  async function check(name, type, acceptRanges) {
    formats[name] = mimeTypeToContentType(type)
    const file = new File([data], name, { type, lastModified })
    const options = { cacheControl: 'private, max-age=120', acceptRanges }
    await probe(name, specs, request => encode({ request }, () => createFileResponse(file, request, options)))
  }
  for (const [index, type] of types.entries()) {
    // Remix negotiates this type by default. Plasma requires ranges: false.
    const name = type === 'application/octet-stream' ? 'octets-no-range' : 'media-' + index
    await check(name, type)
  }
  // Exercise Plasma's binary default against Remix's explicit range option.
  await check('octets', 'application/octet-stream', true)
  const statuses = path => cases.filter(row => row.path === path).map(row => row.status)
  assert.deepEqual(statuses('/octets-no-range'), [200, 200, 200, 200, 406])
  assert.deepEqual(statuses('/octets'), [200, 200, 200, 206, 200])
  const start = cases.length
  const weights = ['q=0.123', 'q=0.000', 'q=1.000', 'q=0.', 'Q=0', 'q=1.01', 'q=.5', 'q=0.0001', 'q=1e-3', 'q=+1']
  await probe('large.css', weights.map(weight => ({ 'Accept-Encoding': `gzip;${weight}, identity;q=0` })))
  const weighted = cases.splice(start)
  process.stdout.write(JSON.stringify({ cases, formats, weighted }))
} else {
  process.stdout.write(JSON.stringify(cases))
}
