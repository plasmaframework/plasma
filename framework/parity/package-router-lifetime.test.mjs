import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as turn } from 'node:timers/promises'
import { Route } from 'remix/routes'
import { local, pinned, requireAt } from './ui-fixture.mjs'
import { forwardedOrigins } from './router-method-work.mjs'

test('nested dispatch preserves the original tenant, query and HEAD semantics after middleware rewrites', async () => {
  const expected = await forwardedOrigins()
  assert.equal(expected.length, 8)
  for (const { method, response } of expected) {
    if (method === 'POST') {
      assert.deepEqual(response, [405, 'GET, HEAD, PATCH', null, 'Method Not Allowed: POST'])
    } else {
      const team = method === 'PATCH' ? 'east' : 'west'
      const target = 'https://' + team + '.example.org:8443/' + team + '/listen?view=full'
      assert.deepEqual(response, [307, null, target, method === 'HEAD' ? '' : 'a/b'])
    }
  }
  assert.deepEqual(await forwardedOrigins(requireAt(local)('plasma/router').createRouter), expected)
})

const url = 'https://app.test/items/42'
const path = '/items/:id'
const pass = (_, next) => next()

function makeRouter(dir, layer, middleware, handler) {
  const { createRouter } = requireAt(dir)(dir === pinned ? 'remix/router' : 'plasma/router')
  if (layer === 'default') return createRouter({ defaultHandler: handler })
  const router = createRouter(layer === 'router' ? { middleware } : {})
  if (layer === 'controller') {
    const show = dir === pinned ? new Route('GET', path) : { method: 'GET', pattern: path }
    router.map({ show }, { middleware, actions: { show: handler } })
  } else if (layer === 'action') router.get(path, { middleware, handler })
  else router.get(path, handler)
  return router
}

function responseWithBody(onCancel) {
  return new Response(new ReadableStream({
    start(c) {
      c.enqueue(new TextEncoder().encode('details'))
      c.close()
    },
    cancel: onCancel,
  }), { status: 409 })
}

async function thrown(dir, layer, outcome, when, asynchronous) {
  const stop = new AbortController(), reason = Error('aborted'), failure = Error('failed')
  const cancelled = []
  const response = responseWithBody(value => cancelled.push(value))
  function middleware(_, next) {
    next()
    if (when === 'inside') stop.abort(reason)
    if (when === 'queued') queueMicrotask(() => stop.abort(reason))
    const error = outcome === 'response' ? response : failure
    if (asynchronous) return Promise.reject(error)
    throw error
  }
  const router = makeRouter(dir, layer, [middleware], () => response)
  const pending = router.fetch(url, { signal: stop.signal })
  if (when === 'after') stop.abort(reason)
  const error = await pending.then(() => assert.fail('unexpected response'), error => error)
  await turn()
  const describe = value => value === response ? 'response' :
    value === reason ? 'aborted' : value === failure ? 'failed' : assert.fail('unknown reason')
  return [describe(error), cancelled.map(describe), response.bodyUsed ? null : await response.text()]
}

test('a later abort cannot cancel a response already handed to the error boundary', async () => {
  for (const layer of ['router', 'controller', 'action']) {
    for (const when of ['inside', 'queued', 'after', 'never']) {
      for (const outcome of ['response', 'failure']) for (const asynchronous of [false, true]) {
        const args = [layer, outcome, when, asynchronous]
        const expected = await thrown(pinned, ...args)
        const aborted = when === 'inside' || asynchronous && when !== 'never'
        assert.deepEqual(expected, aborted ? ['aborted', ['aborted'], null] :
          outcome === 'response' ? ['response', [], 'details'] : ['failed', ['failed'], null])
        assert.deepEqual(await thrown(local, ...args), expected, args.join('/'))
      }
    }
  }
})

// Instrumentation libraries can return a Promise subclass. Assimilating
// it into a new Promise adds microtasks before the abort check.
class Traced extends Promise {}
async function settled(dir, layer, position, method, rejected, delay) {
  const stop = new AbortController(), reason = Error('left'), failure = Error('failed')
  const cancelled = []
  const body = responseWithBody(value => cancelled.push(value === reason ? 'abort' : 'head'))
  const produce = () => rejected ? Traced.reject(failure) : Traced.resolve(body)
  const middleware = position === 'handler' ? [pass] : position === 'next' ? [pass, produce] : [produce]
  const router = makeRouter(dir, layer, middleware, produce)
  const pending = router.fetch(url, { method, signal: stop.signal })
  const result = pending.then(response => {
    assert.equal(response.status, 409)
    if (response !== body) assert.equal(response.body, null)
    return response === body ? 'body' : 'head'
  }, error => error === reason ? 'aborted' : error === failure ? 'failed' : assert.fail('unknown error'))
  for (let i = 0; i < delay; i++) await Promise.resolve()
  stop.abort(reason)
  const status = await result
  const trace = [pending instanceof Traced, status, [...cancelled], body.bodyUsed]
  if (rejected) await body.body.cancel()
  return trace
}

test('direct and layered Promise subclasses preserve the settlement point and HEAD cleanup', async () => {
  for (const layer of ['direct', 'default', 'router', 'controller', 'action']) {
    const positions = ['direct', 'default'].includes(layer) ? ['handler'] : ['handler', 'middleware', 'next']
    for (const position of positions) for (const method of ['GET', 'HEAD']) {
      for (const rejected of [false, true]) for (const delay of [0, 1, 2, 3]) {
        const args = [layer, position, method, rejected, delay]
        const expected = await settled(pinned, ...args)
        if (layer === 'direct' && !rejected && delay === 1) {
          assert.deepEqual(expected, method === 'HEAD'
            ? [true, 'head', ['head'], true] : [true, 'body', [], false])
        }
        assert.deepEqual(await settled(local, ...args), expected, args.join('/'))
      }
    }
  }
})

test('downstream cleanup cannot replace a middleware failure or reject outside the request', async () => {
  for (const dir of [pinned, local]) for (const layer of ['router', 'controller', 'action']) {
    for (const mode of ['locked', 'throw', 'reject']) {
      const error = Error('failed'), calls = []
      class Source extends ReadableStream {
        cancel(reason) {
          calls.push(reason)
          if (mode === 'throw') throw Error('cleanup')
          return Promise.reject(Error('cleanup'))
        }
      }
      const source = new Source(), response = new Response(source)
      const reader = mode === 'locked' ? source.getReader() : null
      const fail = (_, next) => { next(); throw error }
      const router = makeRouter(dir, layer, [fail], () => response)
      await assert.rejects(router.fetch(url), reason => reason === error)
      await turn()
      assert.equal(calls.length, reader ? 0 : 1)
      if (!reader) assert.equal(calls[0], error)
      reader?.releaseLock()
      await ReadableStream.prototype.cancel.call(source)
    }
  }
})

// A direct handler can replace ctx.request synchronously. Keep the signal
// of the request that entered dispatch, just as middleware already does.
test('a replacement request cannot disconnect a direct handler from its caller', async () => {
  for (const dir of [pinned, local]) for (const layer of ['direct', 'default', 'action']) {
    for (const original of [true, false]) for (const delayed of [true, false]) {
      const caller = new AbortController(), replacement = new AbortController()
      const stop = original ? caller : replacement
      const cancelled = [], reason = Error('left')
      const response = responseWithBody(value => cancelled.push(value))
      const handler = ctx => {
        ctx.request = new Request(ctx.url, { signal: replacement.signal })
        if (!delayed) stop.abort(reason)
        return delayed ? Promise.resolve(response) : response
      }
      const router = makeRouter(dir, layer, [pass], handler)
      const pending = router.fetch(url, { signal: caller.signal })
      if (delayed) stop.abort(reason)
      const usesCaller = dir === local || layer === 'action'
      if (usesCaller === original) {
        await assert.rejects(pending, error => error === reason)
        assert.equal(cancelled.length, 1)
        assert.equal(cancelled[0], reason)
      } else {
        assert.equal(await pending, response)
        assert.deepEqual(cancelled, [])
        assert.equal(await response.text(), 'details')
      }
    }
  }
})

async function replacement(dir, layer, original, outcome, late) {
  const { createRouter } = requireAt(dir)(dir === pinned ? 'remix/router' : 'plasma/router')
  const caller = new AbortController(), replacement = new AbortController(), cancelled = []
  const reason = Error('left'), failure = Error('failed')
  const reply = responseWithBody(value => cancelled.push(value))
  const handler = ctx => {
    const change = () => {
      ctx.request = new Request(ctx.url, { signal: replacement.signal })
      ;(original ? caller : replacement).abort(reason)
      if (outcome === 'throw') throw failure
      if (outcome === 'reject') return Promise.reject(failure)
      return outcome === 'promise' ? Promise.resolve(reply) : reply
    }
    return late ? Promise.resolve().then(change) : change()
  }
  const router = createRouter({
    ...dir === local ? { compatibility: 'remix-3.5.0' } : {},
    defaultHandler: handler,
    middleware: layer === 'router' ? [pass] : [],
  })
  if (layer !== 'default') router.get(layer === 'static' ? '/items/42' : path,
    layer === 'action' ? { handler, middleware: [pass] } : handler)
  const result = await router.fetch(url, { signal: caller.signal }).then(
    r => r === reply ? 'ok' : assert.fail('unexpected response'),
    e => e === failure ? 'failure' : e === reason ? 'abort' : assert.fail('unexpected error'))
  const trace = [result, cancelled.length, cancelled[0] === reason, reply.bodyUsed]
  if (!reply.bodyUsed) await reply.body.cancel()
  return trace
}

test('migration samples the direct request after the synchronous handler and before awaiting', async () => {
  for (const layer of ['static', 'matched', 'default', 'router', 'action']) {
    for (const original of [true, false]) for (const late of [false, true]) {
      for (const outcome of ['response', 'promise', 'throw', 'reject']) {
        const args = [layer, original, outcome, late]
        const expected = await replacement(pinned, ...args)
        const usesCaller = late || layer === 'router' || layer === 'action'
        assert.equal(expected[0] === 'abort', usesCaller === original, args.join('/'))
        assert.deepEqual(await replacement(local, ...args), expected, args.join('/'))
      }
    }
  }
})
