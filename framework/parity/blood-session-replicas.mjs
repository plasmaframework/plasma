// Independent routers share a fresh file store. The lifecycle oracle checks versions.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCookie } from 'remix/cookie'
import { createRouter } from 'remix/router'
import { session } from 'remix/middleware/session'
import { csrf, getCsrfToken } from 'remix/middleware/csrf'
import { createFsSessionStorage } from 'remix/session-storage/fs'

const origin = 'https://notes.example'
const secret = randomBytes(32).toString('hex')
function replica(directory, onRead) {
  const cookie = createCookie('__Host-plasma', { secrets: [secret], path: '/', maxAge: 600 })
  const router = createRouter({ middleware: [
    session(cookie, createFsSessionStorage(directory)),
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
  router.get('/who', async ctx => {
    const user = ctx.session.get('user')
    if (!user) return new Response(null, { status: 401 })
    const notice = ctx.session.get('notice') || ''
    if (onRead) await onRead()
    return Response.json({ user, notice })
  })
  router.post('/write', ctx => Response.json({ user: ctx.session.get('user') }))
  router.post('/logout', ctx => {
    ctx.session.destroy()
    return new Response(null, { status: 204 })
  })
  return router
}

async function check(overlap) {
  const directory = await mkdtemp(join(tmpdir(), 'remix-portal-'))
  try {
    const loaded = Promise.withResolvers()
    const resume = Promise.withResolvers()
    const a = replica(directory, overlap ? () => {
      loaded.resolve()
      return resume.promise
    } : null)
    const b = replica(directory)
    const headers = new Headers({ Origin: origin })
    const steps = []
    async function request(router, path, status, record = true) {
      const method = path === '/who' || path === '/start' ? 'GET' : 'POST'
      const reply = await router.fetch(new Request(origin + path, { method, headers }))
      assert.equal(reply.status, status, path)
      const line = reply.headers.get('Set-Cookie')
      if (status === 204) {
        // Keep the client unchanged so the next request checks the backing store.
        assert.match(line, /^__Host-plasma=;/)
      } else if (line && status === 200) headers.set('Cookie', line.split(';')[0])
      let data = {}
      if (status === 200) {
        const body = await reply.json()
        if (path === '/start' || path === '/login') {
          assert.ok(line && body.csrf)
          headers.set('X-CSRF-Token', body.csrf)
        } else data = body
      }
      if (record) steps.push([path, reply.status, data])
      return data
    }
    await request(a, '/start', 200)
    await request(b, '/login', 200)
    const notices = []
    if (overlap) {
      // Finish B while A is in its handler, before the middleware can save A.
      const first = request(a, '/who', 200, false)
      await Promise.race([loaded.promise, first.then(() => assert.fail("Expected the first read to pause"))])
      const second = await request(b, '/who', 200, false)
      resume.resolve()
      notices.push(await first, second)
      for (const value of notices) assert.deepEqual(value, { user: 'ada', notice: 'Welcome' })
    } else {
      assert.deepEqual(await request(a, '/who', 200), { user: 'ada', notice: 'Welcome' })
      assert.deepEqual(await request(b, '/who', 200), { user: 'ada', notice: '' })
    }
    for (const router of [a, b]) {
      assert.deepEqual(await request(router, '/who', 200), { user: 'ada', notice: '' })
    }
    await request(a, '/write', 200)
    await request(b, '/logout', 204)
    await request(a, '/who', 401)
    await request(replica(directory), '/who', 401)
    return { steps, notices }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

process.stdout.write(JSON.stringify([await check(false), await check(true)]))
