import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { RequestContext } from 'remix/router'
import { cors } from 'remix/middleware/cors'
import { CspNonce, csp, getCspNonce, inheritCspNonce } from 'remix/middleware/csp'
import { ContentSecurityPolicy } from 'remix/headers/content-security-policy'

for (const [name, version] of Object.entries({
  remix: '3.5.0', '@remix-run/cors-middleware': '1.0.5', '@remix-run/csp-middleware': '1.0.3',
})) {
  assert.equal(JSON.parse(readFileSync(new URL('./node_modules/' + name + '/package.json', import.meta.url))).version, version)
}

const fields = ['Vary', 'Access-Control-Allow-Origin', 'Access-Control-Allow-Credentials',
  'Access-Control-Allow-Headers', 'Access-Control-Allow-Methods', 'Access-Control-Max-Age',
  'Access-Control-Expose-Headers', 'Access-Control-Allow-Private-Network',
  'X-Method', 'Content-Security-Policy', 'Content-Security-Policy-Report-Only', 'Reporting-Endpoints']

const seen = new Set()
const base = 'https://site.example'
const reportOnlyPolicy = ({nonce, context}) => {
  assert.equal(nonce, context.get(CspNonce))
  return {styleSrc: ["'nonce-" + nonce + "'"]}
}

async function check(row) {
  const {method, path, headers, status, media, forward} = row
  const ctx = new RequestContext(new Request(base + path, {method, headers}))
  let inherited = false
  let res
  let nonce
  if (row.kind === 'cors') {
    const handler = cors({
      origin: async (value, ctx) => {
        if (ctx.url.pathname === '/public') return '*'
        if (ctx.url.pathname === '/fixed') return 'https://service.example'
        return value.startsWith('https://') && value.endsWith('.allowed.example')
      },
      allowedHeaders: async (request, context) => {
        assert.equal(context.request, request)
        if (context.url.pathname === '/fixed') return [' X-Mode', 'x-mode', 'X-Name', '']
        if (context.url.pathname === '/empty') return []
      },
      credentials: path !== '/public', exposedHeaders: ['X-Note', 'x-Note', ' X-Method '],
      allowPrivateNetwork: true, maxAge: 45, preflightContinue: forward,
      methods: ['get', '', 'POST', 'GET', 'delete'],
    })
    res = await handler(ctx, () => new Response('next', {
      status: 201, headers: {Vary: 'Accept, Origin', 'X-Method': ctx.method},
    }))
  } else {
    assert.equal(getCspNonce(ctx), undefined)
    const outer = csp({
      policy: async ({nonce, context}) => {
        assert.equal(nonce, getCspNonce(context))
        assert.equal(context.url.pathname, '/page')
        return ContentSecurityPolicy.from("default-src 'none'; script-src 'self' 'nonce-" + nonce + "'")
      },
      reportOnlyPolicy, reportingEndpoints: {app: '/a"b', 'app-2': '/b'},
      ...(row.filtered ? {filter: response => response.status !== 201} : {}),
    })
    res = await outer(ctx, async () => {
      nonce = getCspNonce(ctx)
      assert.ok(nonce && !seen.has(nonce))
      assert.equal(Buffer.from(nonce,'base64').length,16)
      assert.equal(Buffer.from(nonce,'base64').toString('base64'),nonce)
      seen.add(nonce)
      const child = new Request(base + '/child', { headers: { 'X-Nonce': 'ignore' } })
      inheritCspNonce(child, nonce)
      assert.equal(getCspNonce(new RequestContext(child.clone())), undefined)
      const inner = new RequestContext(child)
      assert.equal(getCspNonce(inner), nonce)
      const render = csp({policy: "img-src 'self'", reportOnlyPolicy})
      return render(inner, () => {
        inherited = getCspNonce(inner) === nonce
        return new Response(null, {status, headers: {
          'Content-Type': media, 'Content-Security-Policy': "object-src 'none'",
          'Reporting-Endpoints': 'site="/site"',
        }})
      })
    })
  }
  const get = name => {
    const value = res.headers.get(name) ?? ''
    return nonce ? value.replaceAll(nonce, 'NONCE') : value
  }
  return {status: res.status, fields: fields.map(get), body: await res.text(), inherited}
}

const output = []
for (const row of JSON.parse(readFileSync(0, 'utf8'))) output.push(await check(row))
console.log(JSON.stringify(output))
