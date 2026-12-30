// Live Fetch observations for tests/render_boundaries.rs. The router services
// every URL here, including redirect targets. No network listeners are used.
import assert from 'node:assert/strict'
import { Frame } from 'remix/component'
import { jsx } from 'remix/component/jsx-runtime'
import { csp, inheritCspNonce, getCspNonce } from 'remix/middleware/csp'
import { render } from 'remix/middleware/render'
import { createRouter } from 'remix/router'

const url = 'https://app.test/album/42?private=1'
const types = [
  [], [''], ['text/html'], ['text/html; charset=UTF-8'], ['TEXT/HTML ; weird=é'],
  ['application/xhtml+xml'], ['text/html+foo'], ['text/html, text/plain'],
  ['text/ html'], ['text/html '], [' text/html\t;'], ['text/html\t;\té'],
  ['\u00a0Text/Html\u00a0'], ['text/html\u0085'], ['text/html; filename="ÿ"'],
  ['text/html; charset=utf-8; charset=latin1'], ['text/html;'], [';text/html'],
]
for (const left of ['', 'text/html', 'text/html;', 'text/plain', 'text/html; charset=é']) {
  for (const right of ['', 'text/html', 'text/plain', ';charset=latin1']) {
    types.push([left, right])
  }
}
const mediaHeaders = values => values.map(v => ['content-type', v])

async function policy(input) {
  const { types, status, previous } = input
  const router = createRouter({
    middleware: [csp({
      policy: "default-src 'self'",
      reportOnlyPolicy: 'sandbox',
      reportingEndpoints: { local: '/report' },
    })],
    defaultHandler() {
      return new Response(null, { status, headers: [
        ...mediaHeaders(types),
        ['Set-Cookie', 'first=1; HttpOnly'], ['Set-Cookie', 'second=2; Secure'],
        ['X-Parts', 'é'], ['X-Parts', ''],
        ['Content-Security-Policy', "img-src 'none'"],
        ...previous.map(v => ['Reporting-Endpoints', v]),
      ] })
    },
  })
  const response = await router.fetch(new Request(url))
  const cookies = response.headers.getSetCookie()
  response.headers.delete('set-cookie')
  return { input, headers: Object.fromEntries(response.headers), cookies }
}

// Rust uses native HTTP errors for malformed input. Preserve the distinction
// between a rejected target, a rejected URL and a non-HTML response.
function failure(error) {
  if (error instanceof TypeError) {
    if (/ByteString|invalid header value/.test(error.message)) return 'target'
    if (/Invalid URL|includes credentials/.test(error.message)) return 'url'
  }
  return error.message
}
async function frame(input) {
  const calls = [], errors = []
  const router = createRouter({
    middleware: [render({ onError: error => errors.push(failure(error)) })],
    defaultHandler(ctx) {
      if (ctx.request.method === 'POST') {
        ctx.headers.set('x-token', 'changed')
        return ctx.render(jsx(Frame, { src: input.src, name: input.name }))
      }
      calls.push([ctx.url.href, Object.fromEntries(ctx.headers), getCspNonce(ctx)])
      const redirect = input.redirects?.[calls.length - 1]
      if (redirect) return new Response('moving', {
        status: 302, headers: redirect.map(v => ['Location', v]),
      })
      // Bytes avoid the automatic Content-Type applied to strings.
      return new Response(new TextEncoder().encode('<b>body</b>'), {
        status: 422, headers: mediaHeaders(input.types),
      })
    },
  })
  const request = new Request(url, { method: 'POST', headers: input.headers })
  inheritCspNonce(request, 'document')
  const result = { input, calls, errors }
  try {
    const response = await router.fetch(request)
    const body = await response.text()
    const id = body.match(/<!-- rmx:f:(f[0-9a-f]{8}) -->/)?.[1]
    assert.ok(id)
    result.body = body.replaceAll(id, 'f_ID')
  } catch (error) {
    result.error = failure(error)
  }
  return result
}
const policies = [], frames = [], restricted = []
const capture = extra => frame({
  types: ['text/html'], src: './part', headers: [['x-token', 'original']], ...extra,
}).then(value => frames.push(value))
for (const values of types) {
  await capture({ types: values })
  for (const status of [200, 304, 500]) {
    policies.push(await policy({ types: values, status, previous: ['old="/p"'] }))
  }
}
for (const previous of [[], [''], ['one="/café"'], ['one="/a"', 'two="/b"'], ['\u00a0'], ['\u0085']]) {
  policies.push(await policy({ types: ['text/html'], status: 200, previous }))
}
for (const name of [
  '', 'plain', '\r\tÿ\n ', 'a\tb', ' héritage ', '\u00a0space\u00a0', '\u0085',
  'a\u0000b', 'a\rb', 'a\nb', 'β', '📄', '\ufeffpart', 'a\u2028b',
]) {
  for (const src of ['./part', 'https://other.test/part']) await capture({ name, src })
}
// The Rust HTTP transport additionally rejects C0 controls other than HTAB
// and DEL. Keep these differences visible and test both decisions.
for (let byte = 0; byte < 256; byte++) {
  const name = 'part' + String.fromCharCode(byte) + 'name'
  if (byte === 127 || (byte < 32 && ![0, 9, 10, 13].includes(byte))) {
    restricted.push(await frame({ types: ['text/html'], src: './part', headers: [], name }))
  } else {
    await capture({ name })
  }
}
for (const flag of [[], ['true'], ['TRUE'], ['true', 'true'], ['true', 'false']]) {
  for (const top of [[], [''], ['/one'], ['/café'], ['/first', '/last']]) {
    const headers = [
      ...flag.map(v => ['x-remix-frame', v]),
      ...top.map(v => ['x-remix-top-frame-src', v]),
      ['Authorization', 'Bearer secret'], ['Cookie', 'a=b'], ['Cookie', 'c=d'],
      ['Cookie', ''], ['X-Parts', 'é'], ['X-Parts', ''],
    ]
    await capture({ headers, name: 'slot' })
    await capture({ headers, redirects: [['https://other.test/part'], [url]] })
  }
}
for (const redirect of [
  [''], ['../next'], ['café?ç#one'], ['#next'], ['?after=1'], ['/first', '/last'],
  ['/a', 'https://other.test/next'], ['https://other.test/next', '/b'],
  ['http://[bad'], ['https://user:password@other.test/'],
]) await capture({ redirects: [redirect] })

if (process.argv.includes('--json')) console.log(JSON.stringify({ policies, frames, restricted }))
else console.log(`${policies.length} CSP and ${frames.length} frame responses (${frames.filter(r => r.error).length} rejected), plus ${restricted.length} transport restrictions`)
