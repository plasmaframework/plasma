import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Route } from 'remix/routes'
import { local, pinned, requireAt } from './ui-fixture.mjs'

const api = dir => requireAt(dir)((dir === pinned ? 'remix' : 'plasma') + '/router')
const base = 'https://app.test'

// Exercise public Fetch calls on the offline-installed package. No real
// traffic is needed for Request constructor, abort or stream semantics.
async function mixed(dir, order) {
  const { createRouter } = api(dir)
  const router = createRouter()
  const rows = []
  function label(name) {
    return ctx => new Response(name, { headers: {
      'x-winner': name, 'x-context': ctx.method, 'x-request': ctx.request.method,
      'x-param': ctx.params.id ?? '',
    } })
  }
  for (const method of order) router.route(method, '/fixed', label(method))
  router.get('/items/:id', label('record'))
  router.post('/items/new', label('create'))
  router.patch('/items/:id', label('modify'))
  router.options('/items/:id', label('negotiate'))
  router.head('/items/*tail', label('head'))
  router.route('ANY', '/public/:id', label('any'))
  for (const path of ['/fixed', '/fixed?q=1', '/items/new', '/items/one', '/items/a%2Fb', '/items/new/',
    '/public/%CE%B1', '/missing', '/items/%FF']) {
    for (const method of ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE', 'OPTIONS', 'propfind', 'LOCK', 'TRACE', 'CONNECT']) {
      const url = new URL(path, base)
      try {
        const r = await router.fetch(url, { method })
        rows.push([path, method, r.status, Object.fromEntries(r.headers), r.body === null, await r.text()])
      } catch (error) {
        if (!(error instanceof TypeError)) throw error
        rows.push([path, method, error.name, error.message])
      }
    }
  }
  return rows
}
test('mixed dispatch, equivalent HEAD routes, extensions and forbidden Fetch methods', async () => {
  for (const order of [['GET', 'ANY'], ['ANY', 'GET'], ['GET', 'HEAD', 'ANY'], ['GET', 'ANY', 'HEAD']]) {
    const expected = await mixed(pinned, order)
    assert.ok(expected.some(row => row[2] === 405 && row[3].allow.includes('HEAD')))
    assert.ok(expected.some(row => row[1] === 'LOCK' && row[2] === 200))
    assert.deepEqual(await mixed(local, order), expected, order.join(', '))
  }
})

async function inputs(dir) {
  const { createRouter } = api(dir)
  const router = createRouter()
  const rows = []
  let incoming
  router.map('/echo', async ctx => {
    const r = ctx.request
    return Response.json([r === incoming, r.method, ctx.method, r.url, ctx.url.href,
      ctx.headers.get('x-input'), r.bodyUsed, await r.text()])
  })
  async function send(label, input, init) {
    incoming = input
    let pending
    try {
      pending = router.fetch(input, init)
      const r = await pending
      rows.push([label, r.status, await r.json(), input?.bodyUsed])
    } catch (error) {
      rows.push([label, error.name, error.message, input?.bodyUsed])
    }
    assert.ok(pending instanceof Promise, label)
  }
  const url = new URL('/echo?q=1#fragment', base)
  const post = () => new Request(url, { method: 'POST', headers: { 'x-input': 'one' }, body: 'payload' })
  await send('string', url.href)
  await send('url', url)
  await send('request', post())
  await send('null init', post(), null)
  await send('clone', post(), {})
  await send('override', post(), { method: 'PUT', body: 'override', headers: { 'x-input': 'two' } })
  const used = post()
  await used.text()
  await send('consumed', used)
  await send('consumed clone', used, {})
  const locked = post(), reader = locked.body.getReader()
  try { await send('locked clone', locked, {}) } finally { reader.releaseLock() }
  await send('invalid body', url, { method: 'GET', body: 'bad' })
  await send('invalid URL', '/relative')
  const controller = new AbortController(), reason = { gone: true }
  controller.abort(reason)
  class Aborted extends Request {
    get method() { throw Error('read method after abort') }
  }
  await assert.rejects(router.fetch(new Aborted(url, { signal: controller.signal })), error => error === reason)
  return rows
}
test('single-argument Fetch handler, URL and Request identity, consumed and locked bodies', async () => {
  assert.equal(api(local).createRouter().fetch.length, api(pinned).createRouter().fetch.length)
  assert.deepEqual(await inputs(local), await inputs(pinned))
})

async function reads(dir, mode) {
  const { createRouter } = api(dir)
  const counts = { url: 0, headers: 0, calls: 0, same: 0 }
  const target = new URL('/fixed?x=1', base)
  const request = new Request(mode === 'encoded' ? base + '/%66ixed' : target, { headers: { x: 'initial' } })
  const response = new Response(null, { status: 204 })
  let original
  const router = createRouter({ middleware: mode === 'direct' ? undefined : [(ctx, next) => {
    original = ctx.params
    if (mode === 'rewrite') ctx.url = target
    if (mode === 'read') {
      assert.equal(ctx.url, ctx.url)
      ctx.headers.set('x', 'copy')
      assert.equal(ctx.headers.get('x'), 'copy')
    }
    return next()
  }] })
  router.get('/fixed', ctx => {
    counts.calls++
    if (ctx.params === original) counts.same++
    return response
  })
  if (mode === 'complex') router.get('/other?required', () => new Response('other'))
  const NativeURL = globalThis.URL, NativeHeaders = globalThis.Headers
  try {
    globalThis.URL = class extends NativeURL {
      constructor(...args) { super(...args); counts.url++ }
    }
    globalThis.Headers = class extends NativeHeaders {
      constructor(...args) { super(...args); counts.headers++ }
    }
    for (let i = 0; i < 64; i++) {
      const pending = router.fetch(request)
      assert.equal(counts.calls, i + 1, 'synchronous invocation')
      assert.equal(await pending, response, 'direct response identity')
    }
  } finally {
    globalThis.URL = NativeURL
    globalThis.Headers = NativeHeaders
  }
  assert.equal(request.headers.get('x'), 'initial')
  return counts
}
test('static requests preserve context identity and allocate URL and header copies on first read', async () => {
  for (const mode of ['direct', 'pass', 'rewrite', 'read', 'encoded', 'complex']) {
    const expected = await reads(pinned, mode)
    if (mode === 'direct') assert.deepEqual(expected, { url: 0, headers: 0, calls: 64, same: 0 })
    if (mode === 'read') assert.equal(expected.headers, 64)
    assert.deepEqual(await reads(local, mode), expected, mode)
  }
})

test('public function arities and explicit undefined context keys', () => {
  function inspect({ createRouter, createContextKey, ...exports }) {
    const arities = values => Object.fromEntries(Object.entries(values)
      .filter(([, value]) => typeof value === 'function')
      .map(([key, fn]) => [key, fn.length]))
    return [arities({ createRouter, createContextKey, ...exports }), arities(createRouter()),
      createContextKey(), createContextKey(undefined), createContextKey(false)]
  }
  assert.deepEqual(inspect(api(local)), inspect(api(pinned)))
})

test('literal fast path cannot turn escaped path data into a structural separator', async () => {
  const router = api(local).createRouter()
  router.get('/a\\/b', () => new Response('data'))
  assert.equal((await router.fetch(base + '/a/b')).status, 404)
  assert.equal(await (await router.fetch(base + '/a%2Fb')).text(), 'data')
})

// Abort ordering is observable by outer middleware before fetch settles.
// Compare both the rejection identity and ownership of cancelled bodies.
async function trace(dir, placement, delivery, point, method, outcome) {
  const { createRouter } = api(dir)
  const ctrl = new AbortController(), reason = { why: 'abort' }, failure = { why: 'failure' }
  const log = []
  const name = error => error === reason ? 'reason' : error === failure ? 'failure' : error?.message ?? String(error)
  const abort = () => ctrl.abort(reason)
  function inner(ctx, next) {
    const result = next()
    if (point === 'inHook') abort()
    switch (delivery) {
      case 'next': return result
      case 'passthrough': return
      case 'implicit': return Promise.resolve()
      case 'async': return result.then(r => r)
      case 'throw': throw failure
      case 'reject': return Promise.reject(failure)
      case 'replace': return new Response('replacement')
    }
  }
  function outer(ctx, next) {
    return next().then(response => {
      log.push('outer:success')
      return response
    }, error => {
      log.push('outer:' + name(error))
      throw error
    })
  }
  const stack = [outer, inner]
  const middleware = placement === 'router' ? stack : placement === 'split' ? [outer] : undefined
  const router = createRouter({ middleware })
  function handler() {
    log.push('handler')
    if (point === 'handler') abort()
    if (point === 'handlerJob') queueMicrotask(abort)
    if (outcome === 'throw') throw failure
    if (outcome === 'reject') return Promise.reject(failure)
    const stream = new ReadableStream({ cancel(error) { log.push('cancel:' + name(error)) } })
    const response = new Response(stream)
    return outcome === 'resolve' ? Promise.resolve(response) : response
  }
  if (placement === 'action' || placement === 'split') {
    router.get('/test', { middleware: placement === 'split' ? [inner] : stack, handler })
  } else router.get('/test', handler)
  try {
    const pending = router.fetch(base + '/test', { method, signal: ctrl.signal })
    if (point === 'parent') abort()
    if (point === 'parentJob') queueMicrotask(abort)
    if (point === 'late') queueMicrotask(() => queueMicrotask(abort))
    const response = await pending
    log.push(response.body === null ? 'head' : 'response')
    await response.body?.cancel('client')
  } catch (error) {
    log.push('failed:' + name(error))
  }
  await new Promise(setImmediate)
  return log
}

for (const placement of ['direct', 'router', 'action', 'split']) {
  test('response ownership and abort timing, ' + placement, async () => {
    const deliveries = ['next', 'passthrough', 'implicit', 'async', 'throw', 'reject', 'replace']
    const points = ['handler', 'handlerJob', 'inHook', 'parent', 'parentJob', 'late', 'never']
    for (const delivery of placement === 'direct' ? ['next'] : deliveries) {
      for (const point of points) for (const method of ['GET', 'HEAD']) {
        for (const outcome of ['sync', 'resolve', 'throw', 'reject']) {
          const args = [placement, delivery, point, method, outcome]
          const expected = await trace(pinned, ...args)
          assert.deepEqual(await trace(local, ...args), expected, args.join(' '))
        }
      }
    }
  })
}

test('a synchronous handler cannot re-enter its upstream middleware continuation', async () => {
  async function attempt(dir) {
    let resume, calls = 0
    const router = api(dir).createRouter({ middleware: [(ctx, next) => {
      resume = next
      return next()
    }] })
    router.post('/write', async () => {
      if (++calls > 1) return new Response('duplicate')
      try { return await resume() } catch (error) { return new Response(error.message) }
    })
    const response = await router.fetch(base + '/write', { method: 'POST' })
    return [calls, await response.text()]
  }
  const expected = await attempt(pinned)
  assert.deepEqual(expected, [1, 'next() called multiple times'])
  assert.deepEqual(await attempt(local), expected)
})

async function controllerKeys(dir, bare) {
  const { createRouter, createContextKey, RequestContext } = api(dir)
  const router = createRouter()
  const keys = ['method', 'pattern', 'actions', 'handler', 'then', 'prototype', '_parts',
    'constructor', 'toString', 'hasOwnProperty', '__proto__']
  const entries = make => {
    const record = Object.fromEntries(keys.map((key, i) => [key, make(key, i)]))
    return bare ? Object.setPrototypeOf(record, null) : record
  }
  const routes = entries((key, i) => dir === pinned
    ? new Route('GET', '/named/' + i)
    : { method: 'GET', pattern: '/named/' + i })
  router.map(routes, { actions: entries(key => () => new Response(key)) })
  const results = []
  for (const [index, key] of keys.entries()) {
    for (const method of ['GET', 'POST']) {
      const response = await router.fetch(base + '/named/' + index, { method })
      results.push([key, method, response.status, response.headers.get('allow'), await response.text()])
    }
    const ctx = new RequestContext(new Request(base)), token = createContextKey('initial')
    try { ctx.set(token, 'updated', { property: key }) } catch (error) {
      results.push([key, error.name, error.message, ctx.has(token), ctx.get(token)])
    }
    assert.equal(Object.getPrototypeOf(ctx), RequestContext.prototype)
  }
  return results
}
test('controller names may include method, pattern and own prototype keys', async () => {
  for (const bare of [false, true]) {
    const expected = await controllerKeys(pinned, bare)
    assert.equal(expected.filter(row => row[2] === 200).length, 11)
    assert.deepEqual(await controllerKeys(local, bare), expected)
  }
})

async function shorthand(dir) {
  const router = api(dir).createRouter()
  const target = path => dir === pinned ? new Route('ANY', path) : { pattern: path }
  const describe = ctx => new Response(ctx.method + ':' + ctx.params.id)
  router.map(target('/direct/:id'), describe)
  const pattern = new Route('ANY', '/compiled/:id').pattern
  router.map(dir === pinned ? pattern : { pattern }, describe)
  router.mount('/team', group => {
    group.map({ index: target('/record/:id') }, { actions: { index: describe } })
    group.post(target('/post/:id'), describe)
  })
  const results = []
  for (const path of ['/direct/a', '/compiled/c', '/team/record/a%2Fb', '/team/post/b']) {
    for (const method of ['GET', 'HEAD', 'POST', 'OPTIONS', 'LOCK']) {
      const r = await router.fetch(base + path, { method })
      results.push([r.status, r.headers.get('allow'), r.body === null, await r.text()])
    }
  }
  return results
}
test('a string pattern descriptor without a method maps to ANY unless a verb is explicit', async () => {
  assert.deepEqual(await shorthand(local), await shorthand(pinned))
})

test('inherited route entries and actions are never installed', async () => {
  const router = api(local).createRouter()
  const action = () => new Response('unexpected')
  for (const key of ['method', 'pattern', 'constructor', 'toString', '__proto__']) {
    const routes = { [key]: { method: 'GET', pattern: '/guarded' } }
    const actions = { [key]: action }
    assert.throws(() => router.map(Object.create(routes), { actions }), /Unknown action/)
    assert.throws(() => router.map(routes, { actions: Object.create(actions) }), /Missing action/)
  }
  const inherited = Object.create({ method: 'DELETE' })
  inherited.pattern = '/guarded'
  assert.throws(() => router.map(inherited, action), TypeError)
  assert.equal((await router.fetch(base + '/guarded')).status, 404)
})

async function workByMethod(dir) {
  const rows = []
  for (const groups of [8, 64, 128, 169, 175, 192]) {
    const router = api(dir).createRouter()
    router.get('/*value', ctx => new Response('get ' + ctx.params.value.length))
    router.post('/' + '(a)'.repeat(groups) + '*rest', ctx => new Response('post ' + ctx.params.rest.length))
    const url = base + '/' + 'a'.repeat(9000)
    for (const method of ['GET', 'POST', 'HEAD', 'DELETE']) {
      try {
        const r = await router.fetch(url, { method })
        rows.push([groups, method, r.status, r.headers.get('allow'), await r.text()])
      } catch (error) {
        assert.equal(error.name, 'MatcherResourceError')
        rows.push([groups, method, error.details])
      }
    }
  }
  return rows
}
test('unrelated methods cannot exhaust the work budget for a successful route', async () => {
  const expected = await workByMethod(pinned)
  assert.equal(expected.filter(row => row[2] === 200).length, 16)
  assert.equal(expected.filter(row => row[2].limit === 'maxMatchWork').length, 4)
  assert.deepEqual(await workByMethod(local), expected)
})

async function queryWork(dir) {
  const router = api(dir).createRouter(), rows = []
  router.get('/news/:id', ctx => new Response(ctx.params.id))
  router.post('/news/:id?tag=first&tag=last', () => new Response('tagged'))
  for (const query of ['value=' + 'x'.repeat(1_000_010), 'tag=' + 'x'.repeat(1_000_010) + '&tag=last&tag=first']) {
    for (const method of ['GET', 'POST', 'HEAD', 'DELETE']) {
      const r = await router.fetch(base + '/news/key?' + query, { method })
      rows.push([method, r.status, r.headers.get('allow'), await r.text()])
    }
  }
  return rows
}
test('query constraints charge field scans independently of the size of one field', async () => {
  const expected = await queryWork(pinned)
  assert.deepEqual(expected.map(row => row[1]), [200, 405, 200, 405, 200, 200, 200, 405])
  assert.deepEqual(await queryWork(local), expected)
})

const migrated = dir => api(dir).createRouter(dir === local ? { compatibility: 'remix-3.5.0' } : {})

async function registrationGetters(dir, failure) {
  const trace = []
  const router = api(dir).createRouter({
    ...dir === local ? { compatibility: 'remix-3.5.0' } : {},
    get defaultHandler() { trace.push('default') },
    get matcher() { trace.push('matcher') },
    get middleware() { trace.push('stack') },
  })
  let prepared = false, reads = 0
  const respond = value => () => new Response(value)
  router.get('/direct', {
    get handler() { trace.push('handler'); return respond('direct-' + prepared) },
    get middleware() { trace.push('own'); prepared = true; return [] },
  })
  const show = dir === pinned ? new Route('GET', '/mapped') : { method: 'GET', pattern: '/mapped' }
  try {
    router.map({ show }, {
      get actions() {
        trace.push('actions')
        if (++reads === 3 && failure) return {}
        return { show: respond('controller-' + reads) }
      },
      get middleware() { trace.push('outer'); return [] },
    })
  } catch (error) {
    trace.push(error.message)
  }
  for (const path of ['/direct', '/mapped']) {
    const r = await router.fetch(base + path)
    trace.push([r.status, await r.text()])
  }
  return trace
}

test('migration reads registration getters in order and checks actions at installation', async () => {
  for (const failure of [false, true]) {
    const expected = await registrationGetters(pinned, failure)
    assert.deepEqual(expected.at(-2), [200, 'direct-false'])
    if (failure) {
      assert.match(expected.at(-3), /Missing action/)
      assert.equal(expected.at(-1)[0], 404)
    } else assert.deepEqual(expected.at(-1), [200, 'controller-4'])
    assert.deepEqual(await registrationGetters(local, failure), expected)
  }
})

test('default registration takes one validated snapshot of each action', async () => {
  const router = api(local).createRouter()
  let reads = 0, handlers = 0
  router.map({ show: { method: 'GET', pattern: '/' } }, {
    get actions() {
      if (++reads > 1) return Object.create({ show: () => new Response('inherited') })
      return { show: { get handler() {
        if (++handlers > 1) throw Error('handler changed')
        return () => new Response('own')
      } } }
    },
  })
  assert.equal(await (await router.fetch(base)).text(), 'own')
  assert.deepEqual([reads, handlers], [1, 1])
})

async function matcherGetters(dir, legacy, first, method, explicit) {
  const routes = [], trace = []
  const matcher = {
    ignoreCase: false,
    add(pattern, entry) { routes.push(entry) },
    match() { throw Error('expected matchAll') },
    matchAll(url) {
      const hit = index => {
        let reads = 0
        return {
          url, pattern: routes[index].pattern, paramsMeta: { hostname: [], pathname: [] },
          get data() { trace.push('entry-' + index); return routes[reads++ ? 1 : index] },
          get params() { trace.push('params-' + index); return { id: String(index) } },
        }
      }
      return explicit ? [hit(0), hit(2)] : [hit(0)]
    },
  }
  const router = api(dir).createRouter({
    matcher, ...legacy && dir === local ? { compatibility: 'remix-3.5.0' } : {},
  })
  for (const verb of [first, 'POST', 'HEAD']) {
    router.route(verb, '/', ctx => new Response(verb, { headers: { 'x-route': verb + ctx.params.id } }))
  }
  const r = await router.fetch(base, { method })
  return [r.status, r.headers.get('x-route'), r.headers.get('allow'), await r.text(), trace]
}

test('custom matcher getters preserve the chosen entry, HEAD arbitration and failed methods', async () => {
  for (const args of [['GET', 'GET'], ['ANY', 'GET'], ['GET', 'HEAD', true], ['GET', 'DELETE']]) {
    const expected = await matcherGetters(pinned, true, ...args)
    for (const legacy of [true, false]) assert.deepEqual(await matcherGetters(local, legacy, ...args), expected)
  }
  // The reference looks up the delayed HEAD fallback again. The default
  // retains the GET entry it checked, even if the match now offers POST.
  const expected = await matcherGetters(pinned, true, 'GET', 'HEAD')
  assert.deepEqual(expected, [200, 'POST0', null, '', ['entry-0', 'entry-0', 'params-0']])
  assert.deepEqual(await matcherGetters(local, true, 'GET', 'HEAD'), expected)
  assert.deepEqual(await matcherGetters(local, false, 'GET', 'HEAD'),
    [200, 'GET0', null, '', ['entry-0', 'params-0']])
})

async function inheritedMap(dir, key, mode) {
  const router = migrated(dir)
  const route = path => dir === pinned ? new Route('GET', path) : { method: 'GET', pattern: path }
  const routes = Object.create({ [key]: route('/inherited') })
  const actions = { [key]: () => new Response('ancestor') }
  if (mode === 'shadow') routes[key] = route('/own')
  if (mode === 'nested') routes[key] = { child: route('/child') }
  if (mode === 'hidden') Object.defineProperty(routes, key, { value: route('/own'), enumerable: false })
  if (mode === 'unknown') Object.setPrototypeOf(actions, { extra: () => new Response('bad') })
  const rows = []
  try {
    router.mount('/group', group => group.map(routes, {
      actions: mode === 'missing' ? Object.create(actions) : actions,
      middleware: [async (_, next) => {
        const r = await next()
        r.headers.set('x-controller', 'installed')
        return r
      }]
    }))
  } catch (error) {
    rows.push([error.name, error.message])
  }
  for (const path of ['/inherited', '/own']) {
    const r = await router.fetch(base + '/group' + path)
    rows.push([r.status, r.headers.get('x-controller'), await r.text()])
  }
  return rows
}

test('migration preserves controller enumeration, own actions and shadowing across mounts', async () => {
  for (const key of ['show', 'constructor', 'toString', '__proto__', 'pattern', 'method']) {
    for (const mode of ['direct', 'shadow', 'hidden', 'nested', 'unknown', 'missing']) {
      const expected = await inheritedMap(pinned, key, mode)
      if (mode === 'direct') assert.deepEqual(expected[0], [200, 'installed', 'ancestor'])
      if (mode === 'shadow') assert.deepEqual(expected[1], [200, 'installed', 'ancestor'])
      if (mode === 'missing') assert.match(expected[0][1], /Missing action/)
      if (mode === 'unknown') assert.match(expected[0][1], /Unknown action/)
      assert.deepEqual(await inheritedMap(local, key, mode), expected, key + ' ' + mode)
    }
  }
})

async function staticBoundary(dir, mode, method) {
  const router = api(dir).createRouter({
    ...dir === local ? { compatibility: 'remix-3.5.0' } : {},
    middleware: mode === 'middleware' ? [async (ctx, next) => { void ctx.url; return next() }] : [],
  })
  const action = winner => () => new Response(winner, { headers: { 'x-winner': winner } })
  router.mount('/group', routes => {
    routes.route(method, '/a\\/b', action('data'))
    if (mode === 'competing') routes.get('/a/b', action('segments'))
    if (mode === 'head') routes.head('/unrelated', action('head'))
  })
  const rows = []
  for (const fast of [true, false]) {
    if (!fast) router.get('/another(/:value)', action('dynamic'))
    for (const path of ['/a/b', '/a%2Fb', '/a%2fb', '/a/b?filter=yes', '/a%252Fb']) {
      for (const verb of ['GET', 'HEAD', 'POST']) {
        const r = await router.fetch(base + '/group' + path, { method: verb })
        rows.push([r.status, r.headers.get('x-winner'), r.headers.get('allow'), await r.text()])
      }
    }
  }
  return rows
}

test('migration preserves escaped slash dispatch only while the static shortcut applies', async () => {
  for (const mode of ['direct', 'middleware', 'competing', 'head']) for (const method of ['GET', 'ANY']) {
    const expected = await staticBoundary(pinned, mode, method)
    assert.equal(expected[0][1], 'data')
    assert.equal(expected[15][1], mode === 'competing' ? 'segments' : null)
    assert.equal(expected[18][1], 'data')
    assert.deepEqual(await staticBoundary(local, mode, method), expected, mode + ' ' + method)
  }
})

test('migration requires a recognised, explicit option and is scoped to one router', async () => {
  const { createRouter } = api(local)
  assert.throws(() => createRouter({ compatibility: 'unrecognised' }), TypeError)
  const options = { compatibility: 'remix-3.5.0' }
  const router = createRouter(options)
  delete options.compatibility
  const plain = createRouter(Object.create({ compatibility: 'remix-3.5.0' }))
  for (const current of [router, plain, createRouter()]) {
    current.get('/a\\/b', () => new Response('data'))
    assert.equal((await current.fetch(base + '/a/b')).status, current === router ? 200 : 404)
  }
})
