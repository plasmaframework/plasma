import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { constants, brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib'
import ts from 'typescript'
import * as context from '../src/async-context-middleware.js'
import * as compression from '../src/compression-middleware.js'
import * as override from '../src/method-override-middleware.js'
import { createRouter, createContextKey } from '../src/package-router.js'
import { defineMimeType } from '../src/mime.js'
import * as pinnedContext from 'remix/middleware/async-context'
import * as pinnedCompression from 'remix/middleware/compression'
import * as pinnedOverride from 'remix/middleware/method-override'
import * as pinnedRouter from 'remix/router'
import * as pinnedMime from 'remix/mime'

const local = { ...context, ...compression, ...override, createRouter, createContextKey, defineMimeType }
const pin = { ...pinnedContext, ...pinnedCompression, ...pinnedOverride, ...pinnedRouter, ...pinnedMime }
const origin = 'https://middleware.test'

test('Fetch middleware paths expose matching factories and fail clearly outside async context', () => {
  for (const [api, reference] of [[context, pinnedContext], [compression, pinnedCompression], [override, pinnedOverride]]) {
    assert.deepEqual(Object.keys(api), Object.keys(reference))
    for (const [name, fn] of Object.entries(api)) {
      assert.equal(fn.length, reference[name].length)
      if (name !== 'getContext') assert.equal(fn().length, reference[name]().length)
    }
  }
  function outside(api) {
    try { api.getContext() } catch (error) { return [error.name, error.message] }
    assert.fail('Unexpected context outside dispatch')
  }
  assert.deepEqual(outside(local), outside(pin))
})

async function concurrent(api) {
  const key = api.createContextKey()
  const router = api.createRouter({ middleware: [api.asyncContext()] })
  const gate = Promise.withResolvers(), entered = Promise.withResolvers()
  const failure = new Error('nested failure')
  let active = 0
  router.get('/nested/:id', async ctx => {
    await Promise.resolve()
    assert.equal(api.getContext(), ctx)
    assert.equal(ctx.has(key), false)
    if (ctx.params.id === 'reject') throw failure
    return new Response(api.getContext().params.id)
  })
  router.get('/outer/:id', async ctx => {
    const id = ctx.params.id
    ctx.set(key, id, { property: 'user' })
    if (++active === 3) entered.resolve()
    await gate.promise
    assert.equal(api.getContext(), ctx)
    const nested = router.fetch(new Request(origin + '/nested/' + id))
    let result
    if (id === 'reject') await assert.rejects(nested, error => error === failure)
    else result = await (await nested).text()
    assert.equal(api.getContext(), ctx)
    return Response.json([ctx.user, api.getContext().get(key), result])
  })
  const abort = new AbortController()
  const first = router.fetch(origin + '/outer/first')
  const second = router.fetch(origin + '/outer/reject')
  const cancelled = router.fetch(origin + '/outer/aborted', { signal: abort.signal })
  await entered.promise
  assert.throws(api.getContext, /No request context/)
  const reason = new Error('abort while waiting')
  abort.abort(reason)
  gate.resolve()
  await assert.rejects(cancelled, error => error === reason)
  const results = await Promise.all([first, second].map(async pending => (await pending).json()))
  assert.throws(api.getContext, /No request context/)
  return results
}

test('async context stays isolated through overlapping requests, nested dispatch, exceptions and abort', async () => {
  const results = await concurrent(local)
  assert.deepEqual(results, await concurrent(pin))
  assert.deepEqual(results, [['first', 'first', 'first'], ['reject', 'reject', null]])
})

async function dispatch(api, values, fieldName, install = true, method = 'POST') {
  const body = new URLSearchParams()
  for (const value of values) body.append(fieldName ?? '_method', value)
  const form = new FormData()
  form.set('_method', new File(['DELETE'], 'verb.txt'))
  const request = new Request(origin + '/row/21', { method, body: values.length ? body : form })
  const options = { fieldName }
  const before = async (ctx, next) => {
    if (install) ctx.set(FormData, await ctx.request.formData())
    return next()
  }
  const router = api.createRouter({ middleware: [
    api.asyncContext(), before, api.methodOverride(options),
    api.compression({ filterMediaType(type) {
      assert.equal(api.getContext().request, request)
      return type === 'application/json'
    } })
  ] })
  options.fieldName = 'later'
  let trace
  for (const verb of ['GET', 'HEAD', 'OPTIONS', 'POST', 'PATCH', 'PUT', 'DELETE']) {
    router.route(verb, '/row/:id', ctx => {
      trace = [verb, api.getContext().method, ctx.request.method, ctx.params.id, ctx.request.bodyUsed]
      return Response.json(trace)
    })
  }
  const result = await router.fetch(request)
  return [trace, result.status, result.headers.get('vary'), await result.text()]
}

test('method override reads the first installed string before dispatch and preserves the original Request', async () => {
  for (const [values, expected, field, install, method] of [
    [['get'], 'GET'], [['pAtCh', 'DELETE'], 'PATCH'], [['options'], 'OPTIONS', 'verb'],
    [['PUT'], 'PUT', ''], [['DELETE'], 'DELETE', 'verb', true, 'PUT'], [['HEAD'], 'HEAD'],
    [['post'], 'POST', undefined, true, 'PUT'], [[' delete '], 'POST'], [['TRACE'], 'POST'],
    [['', 'DELETE'], 'POST'], [[], 'POST'], [['PUT'], 'POST', undefined, false]
  ]) {
    const input = [values, field, install, method]
    const result = await dispatch(local, ...input)
    assert.deepEqual(result, await dispatch(pin, ...input))
    assert.deepEqual(result[0], [expected, expected, method ?? 'POST', '21', install !== false])
    assert.equal(result[2], 'Accept-Encoding')
  }
})

test('a failing form reader stops dispatch without masking its exception', async () => {
  for (const api of [pin, local]) {
    const error = new Error('bad form field')
    const router = api.createRouter({ middleware: [
      (ctx, next) => { ctx.set(FormData, { get() { throw error } }); return next() },
      api.methodOverride()
    ] })
    router.post('/', () => assert.fail('unexpected dispatch'))
    await assert.rejects(router.fetch(origin, { method: 'POST' }), cause => cause === error)
  }
})

const decode = { br: brotliDecompressSync, gzip: gunzipSync, deflate: inflateSync }
const payload = Buffer.from('A small JSON response\n'.repeat(60))

async function transfer(api, type, accept, { method = 'GET', dynamic, threshold, skip } = {}) {
  let original
  const calls = []
  function record(key, output) {
    return function (response) {
      calls.push([key, response === original, this === options, api.getContext().params.id])
      return output
    }
  }
  const options = dynamic ? {
    threshold,
    filterMediaType(type) { calls.push(['filter', type, this === undefined]); return !skip },
    encodings: record('encodings', ['deflate', 'gzip', 'br']),
    zlib: record('zlib', { level: 1 }),
    brotli: record('brotli', { params: { [constants.BROTLI_PARAM_QUALITY]: 3 } })
  } : { threshold }
  const router = api.createRouter({ middleware: [
    api.asyncContext(),
    (ctx, next) => { ctx.headers.set('Accept-Encoding', 'identity'); return next() },
    api.compression(options)
  ] })
  router.get('/data/:id', () => {
    const headers = new Headers({ 'Content-Length': payload.length, 'ETag': '"original"', Vary: 'Origin' })
    if (type != null) headers.set('Content-Type', type)
    return original = new Response(payload, { headers })
  })
  const result = await router.fetch(new Request(origin + '/data/17', { method, headers: { 'Accept-Encoding': accept } }))
  const bytes = Buffer.from(await result.arrayBuffer())
  const coding = result.headers.get('Content-Encoding')
  if (method === 'HEAD') assert.equal(bytes.length, 0)
  else if (result.ok) assert.deepEqual(coding ? decode[coding](bytes) : bytes, payload)
  return { same: result === original, status: result.status, headers: [...result.headers], calls, bytes }
}

test('compression uses the shared MIME registry and original request, skips ineligible fields and negotiates 406 and HEAD', async () => {
  const custom = 'application/x-test-compressible'
  for (const api of [pin, local]) api.defineMimeType({ extensions: 'custom-test', mimeType: custom, compressible: true })
  for (const input of [
    [custom, 'gzip'], ['application/problem+json', 'gzip, br'], ['text/html; charset=utf-8', 'gzip', { method: 'HEAD' }],
    ['image/png', 'gzip'], ['text/plain', '*;q=0'], ['text/plain', 'identity'],
    ['application/json', 'br', { threshold: payload.length + 1 }], ['application/json', 'br', { threshold: payload.length }],
    [undefined, 'gzip', { dynamic: true }], [';charset=utf-8', 'gzip', { dynamic: true }]
  ]) assert.deepEqual(await transfer(local, ...input), await transfer(pin, ...input))
})

test('response-dependent codec options are evaluated in order after filtering and before threshold checks', async () => {
  for (const [accept, options] of [
    ['br,gzip,deflate', {}], ['br', {}], ['gzip', { skip: true }], ['gzip', { threshold: payload.length + 1 }]
  ]) {
    const args = ['Image/PNG ; version=1', accept, { ...options, dynamic: true }]
    const result = await transfer(local, ...args)
    assert.deepEqual(result, await transfer(pin, ...args))
    assert.deepEqual(result.calls[0], ['filter', 'Image/PNG', true])
    assert.equal(result.calls.length, options.skip ? 1 : 4)
  }
})

test('failed handlers and failed option callbacks propagate the original error and release pending responses', async () => {
  for (const failure of ['handler', 'filterMediaType', 'encodings', 'zlib', 'brotli']) {
    for (const api of [pin, local]) {
      const error = new Error(failure), cancelled = []
      const options = { [failure]() { throw error } }
      const router = api.createRouter({ middleware: [api.asyncContext(), api.compression(options)] })
      router.get('/', () => {
        if (failure === 'handler') throw error
        const body = new ReadableStream({ cancel(reason) { cancelled.push(reason) } })
        return new Response(body, { headers: { 'Content-Type': 'text/plain' } })
      })
      await assert.rejects(router.fetch(origin), cause => cause === error)
      assert.deepEqual(cancelled, failure === 'handler' ? [] : [error])
      assert.throws(api.getContext, /No request context/)
    }
  }
})

test('middleware types accept dynamic settings and augmented context entries while rejecting invalid options', () => {
  const files = new Map()
  for (const [name, router, root] of [
    ['local', '../src/package-router.js', '../src/package.js'], ['reference', 'remix/router', 'remix']
  ]) {
    const path = key => name === 'local' ? '../src/' + key + '-middleware.js' : 'remix/middleware/' + key
    files.set(join(import.meta.dirname, name + '-middleware.mts'), [
      "import type { RouterTypes } from '" + root + "'",
      "import * as r from '" + router + "'",
      "import { asyncContext, getContext, type AsyncRequestContext } from '" + path('async-context') + "'",
      "import { methodOverride, type MethodOverrideOptions } from '" + path('method-override') + "'",
      "import { compression, type CompressionOptions } from '" + path('compression') + "'",
      'const user = r.createContextKey<string>()',
      'type App = r.ContextWithEntry<r.RequestContext, {key: typeof user, value: string, property: "user"}>',
      "declare module '" + root + "' { interface RouterTypes { context: App } }",
      'const ctx: AsyncRequestContext = getContext()',
      'const id: string = ctx.params.id, value: string = ctx.get(user), alias: string = getContext().user',
      'const method: MethodOverrideOptions = { fieldName: "verb" }',
      'const options: CompressionOptions = {threshold: 1, filterMediaType: type => type.startsWith("text/"),',
      '  encodings: r => r.ok ? ["br", "gzip"] : [], zlib: r => ({level: r.ok ? 2 : 0}),',
      '  brotli: r => ({chunkSize: r.status === 201 ? 1024 : 2048})}',
      'const stack = r.createMiddleware(asyncContext(), methodOverride(method), compression(options))',
      'r.createRouter({middleware: stack})',
      'const fixed: r.Middleware = compression({encodings: ["deflate"], zlib: {level: 1}, brotli: {params: {1: 3}}})',
      '// @ts-expect-error middleware has no options',
      'asyncContext({})',
      '// @ts-expect-error there is no argument to getContext',
      'getContext(user)',
      '// @ts-expect-error the alias is read only',
      'ctx.user = "changed"',
      '// @ts-expect-error field names must be strings',
      'methodOverride({fieldName: false})',
      '// @ts-expect-error only server codecs are selectable',
      'compression({encodings: ["identity"]})',
      '// @ts-expect-error codec selection must be synchronous',
      'compression({encodings: async () => ["br"]})',
      '// @ts-expect-error zlib levels are numeric',
      'compression({zlib: () => ({level: "fast"})})',
      '// @ts-expect-error a MIME filter is a predicate',
      'compression({filterMediaType: type => type})'
    ].join('\n'))
  }
  const options = {
    strict: true, noEmit: true, module: ts.ModuleKind.NodeNext, target: ts.ScriptTarget.ESNext,
    types: ['node'], typeRoots: [join(import.meta.dirname, 'node_modules/@types')]
  }
  const host = ts.createCompilerHost(options)
  const { readFile, fileExists } = host
  host.readFile = file => files.get(file) ?? readFile(file)
  host.fileExists = file => files.has(file) || fileExists(file)
  const program = ts.createProgram([...files.keys()], options, host)
  assert.deepEqual(ts.getPreEmitDiagnostics(program).map(d => ts.formatDiagnostic(d, host)), [])
})
