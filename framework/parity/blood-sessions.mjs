// Development oracle. Cookies, IDs, keys and tokens are fresh in both processes.
// Compare the observable lifecycle of each session, never a private wire format.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createCookie } from 'remix/cookie'
import { createRouter } from 'remix/router'
import { session } from 'remix/middleware/session'
import { auth, createSessionAuthScheme, requireAuth } from 'remix/middleware/auth'
import { csrf, getCsrfToken } from 'remix/middleware/csrf'
import { formData } from 'remix/middleware/form-data'
import { createMemorySessionStorage } from 'remix/session-storage/memory'

for (const [name, version] of Object.entries({
  remix: '3.5.0', '@remix-run/session': '1.0.2', '@remix-run/session-middleware': '1.0.5',
  '@remix-run/cookie': '1.0.4', '@remix-run/csrf-middleware': '1.0.4', '@remix-run/auth-middleware': '1.0.4',
})) {
  assert.equal(JSON.parse(readFileSync(new URL('./node_modules/' + name + '/package.json', import.meta.url))).version, version)
}

const origin = 'https://notes.example'
const random = () => randomBytes(32).toString('hex')
const credentials = { ada: random(), bill: random() }
const cookie = (keys, ttl = 600) => createCookie('__Host-plasma', { secrets: keys, maxAge: ttl, sameSite: 'Lax', path: '/' })
const storage = createMemorySessionStorage()
assert.throws(() => session(createCookie('sid'), storage), /must be signed/)
const first = random(), second = random()
const scheme = createSessionAuthScheme({
  read: s => s.get('user'),
  verify: name => Object.hasOwn(credentials, name) ? name : null,
})
function build(keys, ttl) {
  const router = createRouter({ middleware: [
    session(cookie(keys, ttl), storage), formData(),
    csrf({ allowMissingOrigin: false, headerNames: ['X-CSRF-Token'] }), auth({ schemes: [scheme] }),
  ] })
  router.get('/start', ctx => Response.json({ csrf: getCsrfToken(ctx) }))
  router.post('/login', ctx => {
    const name = ctx.formData.get('name')
    if (!Object.hasOwn(credentials, name) || ctx.formData.get('code') !== credentials[name])
      return new Response(null, {status: 401})
    ctx.session.regenerateId(true)
    ctx.session.unset('_csrf')
    ctx.session.set('user', name)
    ctx.session.flash('notice', 'Welcome')
    return Response.json({ csrf: getCsrfToken(ctx) })
  })
  router.get('/who', { middleware: [requireAuth()], handler: ctx =>
    Response.json({ user: ctx.auth.identity, notice: ctx.session.get('notice') || '' }) })
  router.post('/write', { middleware: [requireAuth()], handler: ctx =>
    Response.json({ user: ctx.auth.identity }) })
  router.post('/logout', { middleware: [requireAuth()], handler: ctx => {
    ctx.session.destroy()
    return new Response(null, {status: 204})
  } })
  return router
}
let router = build([first])
const rows = []
const peers = {}
async function run(label, peer, path, status, {
  token = 'good', name = peer, requestOrigin = origin, formToken = false, valid = true,
} = {}) {
  const client = peers[peer] ??= {}
  const headers = new Headers()
  if (client.cookie) headers.set('Cookie', client.cookie)
  let body
  if (path !== '/who' && path !== '/start') {
    if (requestOrigin) headers.set('Origin', requestOrigin)
    body = new URLSearchParams({ name, code: valid ? credentials[name] : 'invalid' })
    const provided = token === 'good' ? client.token : token
    if (provided && formToken) body.set('_csrf', provided)
    else if (provided) headers.set('X-CSRF-Token', provided)
  }
  const reply = await router.fetch(new Request(origin + path, { method: body ? 'POST' : 'GET', body, headers }))
  assert.equal(reply.status, status, label)
  const row = { label, status: reply.status }
  const value = reply.headers.getSetCookie().find(line => line.startsWith('__Host-plasma='))
  if (path === '/login' && status === 200 || path === '/start') {
    for (const part of ['Path=/', 'HttpOnly', 'Secure', 'SameSite=Lax', 'Max-Age=']) assert.ok(value.includes(part), part)
    const next = value.split(';')[0]
    const json = await reply.json()
    assert.match(json.csrf, /^[0-9a-f]{64}$/)
    assert.notEqual(next, client.cookie)
    assert.notEqual(json.csrf, client.token)
    client.cookie = next
    client.token = json.csrf
    row.issued = true
  } else if (path === '/logout' && status === 204) {
    // The pinned middleware clears the value and retains Max-Age. Plasma
    // additionally expires the empty cookie immediately.
    assert.match(value, /^__Host-plasma=;/)
    assert.match(value, /Max-Age=600/)
    row.cleared = true
  } else if (status === 200) {
    const { user, notice } = await reply.json()
    Object.assign(row, { user, notice })
  }
  rows.push(row)
}
await run('no cookie', 'guest', '/who', 401)
await run('new session', 'ada', '/start', 200)
await run('anonymous', 'ada', '/who', 401)
await run('missing token', 'ada', '/login', 403, { token: '' })
await run('wrong token', 'ada', '/login', 403, { token: random() })
await run('wrong origin', 'ada', '/login', 403, { requestOrigin: 'https://wrong.example' })
await run('missing origin', 'ada', '/login', 403, { requestOrigin: '' })
await run('wrong credentials', 'ada', '/login', 401, { valid: false })
peers.before = { ...peers.ada }
await run('login by form', 'ada', '/login', 200, { formToken: true })
await run('replay old id', 'before', '/who', 401)
await run('authenticated', 'ada', '/who', 200)
await run('flash consumed', 'ada', '/who', 200)
await run('replay old token', 'ada', '/write', 403, { token: peers.before.token })
await run('second client', 'bill', '/start', 200)
await run('login by header', 'bill', '/login', 200)
await run('isolated identity', 'bill', '/who', 200)
await run('other token', 'ada', '/write', 403, { token: peers.bill.token })
await run('own token', 'ada', '/write', 200)
const [key, raw] = peers.ada.cookie.split('=')
peers.tamper = { cookie: key + '=' + (raw[0] === 'a' ? 'b' : 'a') + raw.slice(1) }
await run('changed cookie', 'tamper', '/who', 401)
router = build([second, first])
await run('old signing key accepted', 'ada', '/who', 200)
router = build([second])
await run('old signing key retired', 'ada', '/who', 401)
router = build([first])
await run('unverified logout', 'ada', '/logout', 403, { token: '' })
await run('logout', 'ada', '/logout', 204)
await run('replay logged out', 'ada', '/who', 401)
await run('other session retained', 'bill', '/who', 200)
router = build([first], 1)
await run('short session', 'ada', '/start', 200)
await run('short login', 'ada', '/login', 200)
const original = Date.now
const future = original() + 5000
try {
  Date.now = () => future
  await run('expired', 'ada', '/who', 401)
} finally {
  Date.now = original
}
process.stdout.write(JSON.stringify(rows))
