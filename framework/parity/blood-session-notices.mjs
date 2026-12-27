// Compare the visibility of an incoming flash across successful and refused
// requests. The original session oracle checks the dependency versions.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createCookie } from 'remix/cookie'
import { createRouter } from 'remix/router'
import { session } from 'remix/middleware/session'
import { csrf, getCsrfToken } from 'remix/middleware/csrf'
import { createMemorySessionStorage } from 'remix/session-storage/memory'

const cookie = createCookie('__Host-plasma', { secrets: [randomBytes(32).toString('hex')], path: '/' })
const router = createRouter({ middleware: [
  session(cookie, createMemorySessionStorage()),
  csrf({ allowMissingOrigin: false, headerNames: ['X-CSRF-Token'] }),
] })
router.get('/start', ctx => Response.json({ csrf: getCsrfToken(ctx) }))
router.post('/login', ctx => {
  ctx.session.regenerateId(true)
  ctx.session.unset('_csrf')
  ctx.session.set('user', 'ada')
  ctx.session.flash('notice', 'Welcome')
  return Response.json({ csrf: getCsrfToken(ctx) })
})
router.post('/write', ctx => Response.json({ user: ctx.session.get('user') }))
router.get('/who', ctx => Response.json({
  user: ctx.session.get('user'), notice: ctx.session.get('notice') || '',
}))

const origin = 'https://notes.example'
const results = []
for (const route of ['direct', 'write', 'refused']) {
  const headers = new Headers({ Origin: origin })
  async function request(path, method = 'GET') {
    const res = await router.fetch(new Request(origin + path, { method, headers }))
    const value = res.headers.get('Set-Cookie')
    if (value) headers.set('Cookie', value.split(';')[0])
    return res
  }
  for (const path of ['/start', '/login']) {
    const res = await request(path, path === '/start' ? 'GET' : 'POST')
    assert.equal(res.status, 200)
    headers.set('X-CSRF-Token', (await res.json()).csrf)
  }
  if (route === 'refused') headers.delete('X-CSRF-Token')
  if (route !== 'direct') {
    const res = await request('/write', 'POST')
    assert.equal(res.status, route === 'refused' ? 403 : 200)
    results.push([route, res.status, res.ok ? await res.json() : {}])
  }
  for (let i = 0; i < 2; i++) {
    const res = await request('/who')
    const value = await res.json()
    assert.deepEqual(value, { user: 'ada', notice: i === 0 && route === 'direct' ? 'Welcome' : '' })
    results.push([route, res.status, value])
  }
}
process.stdout.write(JSON.stringify(results))
