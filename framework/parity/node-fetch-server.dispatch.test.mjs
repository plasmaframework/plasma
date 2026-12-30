// Run HTTP on temporary loopback ports. Synthetic streams below let us
// explicitly schedule both halves of a disconnect in either event order.
import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { createServer, request } from 'node:http'
import { connect, createServer as createHttp2Server } from 'node:http2'
import { Readable } from 'node:stream'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'
import * as pinned from 'remix/node-fetch-server'
import { Response as IndependentResponse } from 'undici'
import * as local from '../src/node-fetch-server.mjs'

const timeout = 12000
const hostname = '127.0.0.1'
const runtimeFields = /^(date|connection|keep-alive)$/i

function exchange(url, path, method = 'GET') {
  return new Promise((resolve, reject) => {
    const client = request(url, { path, method, agent: false }, res => {
      const chunks = []
      const fields = []
      for (let i = 0; i < res.rawHeaders.length; i += 2) {
        const name = res.rawHeaders[i]
        if (!runtimeFields.test(name)) fields.push([name, res.rawHeaders[i + 1]])
      }
      res.on('data', chunk => chunks.push(chunk))
      res.on('error', reject)
      res.on('end', () => resolve({
        status: res.statusCode, reason: res.statusMessage, fields,
        body: Buffer.concat(chunks).toString('hex'),
      }))
    })
    client.on('error', reject)
    client.setTimeout(4000, () => client.destroy(Error('local HTTP timeout')))
    client.end()
  })
}

async function compare(run) {
  const expected = await run(pinned)
  const actual = await run(local)
  assert.deepEqual(actual, expected)
  return actual
}

test('synchronous handlers commit before observers and queued mutations', { timeout }, async () => {
  const traces = await compare(async api => {
    const output = []
    const app = await api.serve({ hostname, port: 0,
      fetch(req) {
        const path = new URL(req.url).pathname
        const response = path === '/native' ? new Response('payload') :
          path === '/empty' ? new Response(null, { status: 204 }) :
          new api.FastResponse('payload')
        queueMicrotask(() => {
          output.push(['microtask', path, response.bodyUsed])
          response.headers.set('x-after', 'mutation')
        })
        return path === '/promise' ? Promise.resolve(response) : response
      },
    })
    app.server.on('request', (req, res) => {
      output.push(['observer', req.url, res.headersSent, res.writableEnded])
    })
    try {
      for (const path of ['/fast', '/empty', '/native', '/promise']) {
        const result = await exchange(app.url, path)
        output.push(['wire', path, result.fields.some(([name]) => name.toLowerCase() === 'x-after')])
      }
      return output
    } finally { await app.stop(true) }
  })
  assert.deepEqual(traces.filter(([event]) => event === 'wire').map(item => item[2]), [false, false, false, true])
})

test('settled handler promises commit or report before the next observer microtask', { timeout }, async () => {
  class Traced extends Promise {}
  const constructors = [Promise, Traced, runInNewContext('Promise')]
  const results = await compare(async api => {
    const rows = []
    let response, reported
    const app = await api.serve({ hostname, port: 0,
      fetch(request) {
        const [, index, mode] = new URL(request.url).pathname.split('/')
        const Result = constructors[index]
        reported = undefined
        response = undefined
        if (mode === 'failure') return Result.reject(Error('handler failed'))
        const Body = mode === 'fast' ? api.FastResponse : Response
        response = new Body('ok', { headers: { 'x-phase': 'returned' } })
        return Result.resolve(response)
      },
      onError(error) {
        reported = error.message
        return new Response('fallback', { status: 503 })
      },
    })
    try {
      // The adapter subscribed in the first request listener. The second
      // listener sees the commitment point without relying on timers.
      app.server.on('request', (req, res) => {
        queueMicrotask(() => {
          rows.push([req.method, req.url, res.headersSent, reported])
          response?.headers.set('x-phase', 'observer')
        })
      })
      for (const index of constructors.keys()) {
        for (const method of ['GET', 'HEAD']) {
          for (const mode of ['fast', 'native', 'failure']) {
            const result = await exchange(app.url, '/' + index + '/' + mode, method)
            const phase = result.fields.find(([name]) => name.toLowerCase() === 'x-phase')?.[1]
            rows.at(-1).push(result.status, phase, result.body)
          }
        }
      }
      return rows
    } finally { await app.stop(true) }
  })
  assert.equal(results.length, 18)
  for (const [method, url, sent, report, status, phase, body] of results) {
    const failed = url.endsWith('/failure')
    assert.equal(sent, !failed)
    assert.equal(report, failed ? 'handler failed' : undefined)
    assert.equal(status, failed ? 503 : 200)
    assert.equal(phase, failed ? undefined : 'returned')
    assert.equal(body, method === 'HEAD' ? '' : Buffer.from(failed ? 'fallback' : 'ok').toString('hex'))
  }
})

test('plain HTTP/1 fields keep original order and casing until Web Headers materialise', { timeout }, async () => {
  const rows = await compare(async api => {
    const app = await api.serve({ hostname, port: 0,
      fetch(req) {
        const mode = new URL(req.url).pathname.slice(1)
        const headers = { 'X-Zebra': 'z', 'X-Apple': 'a' }
        if (mode === 'normalised') headers['X-Pad'] = '  trimmed  '
        if (mode === 'combined') headers['x-apple'] = 'other'
        if (mode === 'cookies') headers['Set-Cookie'] = 'session=sample; HttpOnly'
        if (mode === 'typed') headers['Content-TYPE'] = 'application/x-sample'
        if (mode === 'length') headers['Content-LENGTH'] = '4'
        if (mode === 'reason') headers['X-Label'] = 'café'
        if (mode === 'json') return api.FastResponse.json({ id: 1 }, { headers })
        if (mode === 'redirect') return api.FastResponse.redirect('https://example.test/next')
        if (mode === 'empty') return new api.FastResponse(null, { status: 204, headers })
        const bytes = Buffer.from('ðé')
        const body = mode === 'bytes' ? bytes : mode === 'blob' ?
          new Blob([bytes], { type: 'text/custom' }) : 'ðé'
        const response = new api.FastResponse(body, { headers, statusText: mode === 'reason' ? 'Réussi' : '' })
        headers['X-Zebra'] = 'changed'
        if (mode === 'materialised') void response.headers
        if (mode === 'native') void response.body
        return response
      },
    })
    const rows = []
    try {
      for (const method of ['GET', 'HEAD']) {
        for (const mode of ['plain', 'normalised', 'combined', 'cookies', 'typed', 'length', 'reason',
          'json', 'redirect', 'empty', 'bytes', 'blob', 'materialised', 'native']) {
          rows.push([method, mode, await exchange(app.url, '/' + mode, method)])
        }
      }
      return rows
    } finally { await app.stop(true) }
  })
  assert.equal(rows.length, 28)
  assert.deepEqual(rows[0][2].fields.slice(0, 2), [['X-Zebra', 'z'], ['X-Apple', 'a']])
})

function upload() {
  return Object.assign(new Readable({ read() {} }), {
    socket: { remoteAddress: hostname, remoteFamily: 'IPv4', remotePort: 12345 },
    headers: { host: 'example.test', 'transfer-encoding': 'chunked' },
    url: '/', method: 'POST', httpVersionMajor: 1,
  })
}

test('independent Fetch responses preserve status, repeated cookies and body ownership', { timeout }, async () => {
  const rows = await compare(async api => {
    const rows = []
    let response
    const app = await api.serve({ hostname, port: 0,
      fetch(req) {
        const path = new URL(req.url).pathname
        if (path === '/error') throw Error('rejected')
        response = path === '/empty' ? new IndependentResponse(null, { status: 204 }) :
          new IndependentResponse('café', {
            status: 201, statusText: 'Créé', headers: [['set-cookie', 'a=1'], ['set-cookie', 'b=2']],
          })
        return path === '/deferred' ? Promise.resolve(response) : response
      },
      onError(error) {
        return response = new IndependentResponse(error.message, { status: 422 })
      },
    })
    try {
      for (const method of ['GET', 'HEAD']) {
        for (const path of ['/sync', '/deferred', '/empty', '/error']) {
          const result = await exchange(app.url, path, method)
          rows.push([method, path, result, response.bodyUsed])
        }
      }
      return rows
    } finally { await app.stop(true) }
  })
  for (const [method, path, result, used] of rows) {
    const empty = path === '/empty', failed = path === '/error'
    assert.equal(result.status, empty ? 204 : failed ? 422 : 201)
    assert.equal(used, !empty)
    assert.equal(result.body, method === 'HEAD' || empty ? '' : Buffer.from(failed ? 'rejected' : 'café').toString('hex'))
    if (empty || failed) continue
    assert.equal(result.reason, 'Créé')
    assert.deepEqual(result.fields.filter(([name]) => name === 'set-cookie'), [['set-cookie', 'a=1'], ['set-cookie', 'b=2']])
  }
})

test('independent Fetch streams cancel on close or failed writes and report producer errors', { timeout }, async () => {
  const rows = await compare(async api => {
    const rows = []
    for (const mode of ['preclosed', 'pending', 'head', 'stream']) {
      const events = [], req = upload(), failure = Error(mode)
      req.method = 'GET'
      const res = Object.assign(new EventEmitter(), {
        req, closed: mode === 'preclosed',
        getHeader() {}, hasHeader() { return false },
        writeHead(status) {
          if (mode === 'head' && status === 200) throw failure
          events.push(status)
          this.headersSent = true
        },
        end() { events.push('end') },
        destroy(error) { events.push(['destroy', error === failure]) },
      })
      const response = new IndependentResponse(new ReadableStream({
        start(controller) { if (mode === 'stream') controller.error(failure) },
        cancel() { events.push('cancel') },
      }))
      const listener = api.createRequestListener(() => mode === 'pending' ? Promise.resolve(response) : response, {
        onError(error) {
          events.push(['report', error === failure])
          return new IndependentResponse(mode === 'stream' ? new ReadableStream({
            cancel() { events.push('cancel fallback') },
          }) : null, { status: 422 })
        },
      })
      const result = listener(req, res)
      if (mode === 'pending') {
        res.closed = true
        res.emit('close')
      }
      await result
      await setImmediate()
      req.destroy()
      rows.push([mode, response.bodyUsed, events])
    }
    return rows
  })
  assert.deepEqual(rows, [
    ['preclosed', true, ['cancel']],
    ['pending', true, ['cancel']],
    ['head', true, ['cancel', ['report', true], 422, 'end']],
    ['stream', true, [200, ['destroy', true], ['report', true], 'cancel fallback']],
  ])
})

test('malformed handler results cannot commit response metadata', async () => {
  // A string tag alone cannot stand in for a Web response. Keep invalid
  // objects on a synthetic sink, including a status that Web IDL would wrap.
  const tagged = { [Symbol.toStringTag]: 'Response', clone() {}, status: 201, statusText: '', headers: new Headers(), body: null }
  for (const value of [undefined, null, {}, { ...tagged, [Symbol.toStringTag]: undefined },
    { ...tagged, status: 65737 }, { ...tagged, statusText: 123 }, { ...tagged, headers: {} },
    { ...tagged, body: 'invalid' }, { ...tagged, statusText: 'bad\nreason' }]) {
    const req = upload(), events = []
    req.method = 'GET'
    const res = Object.assign(new EventEmitter(), {
      req, getHeader() {}, hasHeader() { return false },
      writeHead(status) { events.push(status) }, end() { events.push('end') },
    })
    const listener = local.createRequestListener(() => value, {
      onError(error) {
        events.push(error.name)
        return new Response(null, { status: 422 })
      },
    })
    await listener(req, res)
    req.destroy()
    assert.deepEqual(events, ['TypeError', 422, 'end'])
  }
})

test('response close racing upload failure reports only independent application errors', { timeout }, async () => {
  const rows = await compare(async api => {
    const rows = []
    for (const mode of ['text', 'bytes', 'stream', 'clone', 'delayed']) {
      for (const reason of ['aborted', 'error', 'close', 'independent']) {
        const req = upload()
        const res = new EventEmitter()
        const events = []
        const handler = api.createRequestListener(async request => {
          if (mode === 'delayed') await setImmediate()
          try {
            if (mode === 'clone') await Promise.all([request.clone().text(), request.text()])
            else if (mode === 'stream') await request.body.getReader().read()
            else if (mode === 'bytes') await request.bytes()
            else await request.text()
          } catch (error) {
            events.push(['read', error.name, error.message, error === request.signal.reason])
            if (reason === 'independent') throw Error('independent cleanup failure')
            throw error
          }
          throw Error('unexpected EOF')
        }, { onError(error) { events.push(['report', error.message]) } })
        const completed = handler(req, res)
        if (mode !== 'delayed') await setImmediate()
        res.closed = true
        res.emit('close')
        req.aborted = true
        if (reason === 'error' && mode !== 'delayed') req.emit('error', Error('broken upload'))
        else req.emit(reason === 'close' ? 'close' : 'aborted')
        await completed
        req.emit('error', Error('late transport failure'))
        req.destroy()
        rows.push([mode, reason, events])
      }
    }
    return rows
  })
  assert.equal(rows.length, 20)
  const reports = rows.flatMap(([, , events]) => events.filter(([event]) => event === 'report'))
  assert.equal(reports.length, 5)
  assert.ok(reports.every(([, message]) => message === 'independent cleanup failure'))
})

// Never put ambiguous messages on a socket. Verify both direct and
// materialised payloads through the same public writer on a disposable sink.
test('mixed-case fields cannot bypass framing guards and empty responses cannot promise bytes', async () => {
  function sink(method = 'GET', middleware = {}) {
    const writes = []
    return Object.assign(new EventEmitter(), {
      req: { method, httpVersionMajor: 1 }, writes,
      hasHeader(name) { return Object.hasOwn(middleware, name) },
      getHeader(name) { return middleware[name] },
      writeHead(status) { writes.push(status) },
      end() { writes.push('end') },
    })
  }
  const size = { 'CoNtEnT-LeNgTh': '3' }
  for (const ResponseType of [local.FastResponse, Response]) {
    for (const method of ['HEAD', 'GET']) {
      const ok = sink(method)
      const status = method === 'GET' ? 304 : 200
      await local.sendResponse(ok, new ResponseType(null, { status, headers: size }))
      assert.deepEqual(ok.writes, [status, 'end'])
    }
    const short = sink()
    await assert.rejects(local.sendResponse(short, new ResponseType(null, { headers: size })), /does not match/)
    assert.deepEqual(short.writes, [])
  }
  for (const [headers, middleware, expected] of [
    [size, {}, /does not match/],
    [{ ...size, 'tRaNsFeR-EnCoDiNg': 'chunked' }, {}, /Cannot combine/],
    [size, { 'transfer-encoding': 'chunked' }, /Cannot combine/],
    [{ 'tRaNsFeR-EnCoDiNg': 'chunked' }, { 'content-length': '3' }, /Cannot combine/],
    [{ ...size, 'Content-Length': '4' }, {}, /Invalid/],
    [{ 'X-Value': 'x\r\ny' }, {}, TypeError],
  ]) {
    const target = sink('GET', middleware)
    await assert.rejects(local.sendResponse(target, new local.FastResponse('abcd', { headers })), expected)
    assert.deepEqual(target.writes, [])
  }
})

test('startup releases its loopback listener when bound address inspection fails', { timeout }, async t => {
  const { Server } = await import('node:http')
  let server, address
  // Exercise a failed inspection after a real TCP bind. The fixture retains
  // the server handle for cleanup even if a broken implementation leaks it.
  t.mock.method(Server.prototype, 'address', function () {
    server = this
    return address
  })
  for (address of [null, { address: hostname, port: 'invalid' }]) {
    const result = await compare(async api => {
      server = undefined
      try {
        await api.serve({ hostname, port: 0, fetch: () => new Response(null) })
      } catch (error) {
        return [error.name, error.message, server.listening]
      } finally {
        if (server?.listening) await new Promise(resolve => server.close(resolve))
      }
      assert.fail('expected startup failure')
    })
    assert.equal(result[2], false)
  }
})

// A Node callback may finish in the calling stack. A promised response,
// backpressure, error fallback or stream still leaves a promise to observe.
test('listener completion, header validation and error hooks run in the expected turn', { timeout }, async () => {
  const rows = await compare(async api => {
    const rows = []
    let events
    function fetch(req, defaults = { label: 'payload' }) {
      events.push('start')
      queueMicrotask(() => events.push('microtask'))
      switch (new URL(req.url).pathname) {
        case '/fast': return new api.FastResponse(defaults.label)
        case '/empty': return new Response(null, { status: 204 })
        case '/native': return new Response('payload')
        case '/promised': return Promise.resolve(new api.FastResponse('payload'))
        case '/invalid': return new api.FastResponse('x', { headers: { 'bad name': 'value' } })
        case '/throw': throw Error('direct failure')
        case '/reject': return Promise.reject(Error('deferred failure'))
        default: throw Error('unexpected path')
      }
    }
    const listener = api.createRequestListener(fetch, {
      onError(reason) {
        events.push('error')
        return new api.FastResponse(reason.message, { status: 422 })
      },
    })
    const server = createServer((req, res) => {
      const result = listener(req, res)
      events.push(result === undefined ? 'complete' : 'pending', res.headersSent)
    })
    server.listen(0, hostname)
    await once(server, 'listening')
    const url = new URL('http://' + hostname + ':' + server.address().port)
    try {
      for (const path of ['/fast', '/empty', '/native', '/promised', '/invalid', '/throw', '/reject']) {
        events = []
        const reply = await exchange(url, path)
        rows.push([path, events, reply.status, Buffer.from(reply.body, 'hex').toString()])
      }
      return rows
    } finally {
      server.closeAllConnections()
      await new Promise(resolve => server.close(resolve))
    }
  })
  assert.equal(rows[0][3], 'payload')
  assert.deepEqual(rows[0][1], ['start', 'complete', true, 'microtask'])
  assert.deepEqual(rows[4][1], ['start', 'error', 'pending', false, 'microtask'])
  assert.deepEqual(rows[6][1], ['start', 'pending', false, 'microtask', 'error'])
})

test('server counts synchronous, deferred and failed responses through the close event', { timeout }, async () => {
  const rows = await compare(async api => {
    const rows = []
    let observed
    const app = await api.serve({ hostname, port: 0,
      fetch(req) {
        switch (new URL(req.url).pathname) {
          case '/fast': return new api.FastResponse('ok')
          case '/native': return new Response('ok')
          case '/promised': return Promise.resolve(new api.FastResponse('ok'))
          default: throw Error('early')
        }
      },
      onError() { return new Response('fallback', { status: 500 }) },
    })
    app.server.on('request', (_req, res) => {
      const counts = [app.pendingRequests]
      res.once('finish', () => counts.push(app.pendingRequests))
      res.once('close', () => {
        counts.push(app.pendingRequests)
        observed.resolve(counts)
      })
    })
    try {
      for (const path of ['/fast', '/native', '/promised', '/error']) {
        observed = Promise.withResolvers()
        const response = await exchange(app.url, path)
        const counts = await observed.promise
        rows.push([path, response.status, counts, app.pendingRequests])
      }
      return rows
    } finally { await app.stop(true) }
  })
  assert.deepEqual(rows[0], ['/fast', 200, [1, 1, 0], 0])
  assert.deepEqual(rows[1], ['/native', 200, [1, 1, 1], 0])
})

test('a failed local stream preserves the original error without simulating a client abort', { timeout }, async () => {
  const rows = await compare(async api => {
    const rows = []
    for (const [cause, partial] of [[Error('source failed'), false], [Error('late failure'), true], ['plain failure', true]]) {
      const closed = Promise.withResolvers()
      const reports = [], diagnostics = []
      let signal, cancelled = 0
      const app = await api.serve({ hostname, port: 0,
        fetch(req) {
          signal = req.signal
          return new Response(new ReadableStream({
            start(controller) {
              if (partial) {
                controller.enqueue(Buffer.from('partial'))
                setImmediate().then(() => controller.error(cause))
              } else controller.error(cause)
            },
          }))
        },
        onError(error) {
          reports.push(error === cause)
          return new Response(new ReadableStream({ cancel() { cancelled++ } }))
        },
      })
      app.server.on('clientError', (error, socket) => { diagnostics.push(error === cause); socket.destroy() })
      app.server.on('request', (_req, res) => res.once('close', closed.resolve))
      try {
        await assert.rejects(exchange(app.url, '/'))
        await closed.promise
        await setImmediate()
        rows.push([reports, diagnostics, signal.aborted, cancelled, app.pendingRequests])
      } finally { await app.stop(true) }
    }
    return rows
  })
  assert.deepEqual(rows.slice(0, 2), Array(2).fill([[true], [true], false, 1, 0]))
  assert.deepEqual(rows[2], [[true], [], false, 1, 0])
})

test('public transport constructors and functions expose documented argument positions', () => {
  for (const name of ['FastResponse', 'createHeaders', 'createRequest', 'createRequestListener', 'sendResponse', 'serve']) {
    assert.equal(local[name].length, pinned[name].length, name)
  }
  for (const name of ['json', 'redirect', 'error']) {
    assert.equal(local.FastResponse[name].length, pinned.FastResponse[name].length, name)
  }
  assert.equal(local.createRequestListener(() => new Response()).length, 2)
})

test('a failed HTTP/2 body resets only that stream and leaves the session usable', { timeout }, async () => {
  const result = await compare(async api => {
    const cause = Error('HTTP/2 producer failed')
    const notes = []
    let producer, signal
    const listener = api.createRequestListener(req => {
      if (req.url.endsWith('/next')) return new api.FastResponse('still usable')
      signal = req.signal
      return new Response(new ReadableStream({
        start(controller) {
          producer = controller
          controller.enqueue(Buffer.from('started'))
        },
      }))
    }, { onError(error) { notes.push(error === cause) } })
    const server = createHttp2Server(listener)
    server.listen(0, hostname)
    await once(server, 'listening')
    const client = connect('http://' + hostname + ':' + server.address().port)
    const calls = []
    try {
      for (const path of ['/fail', '/next']) {
        const call = client.request({ ':path': path })
        const chunks = []
        let status, code
        call.once('response', fields => { status = fields[':status'] })
        call.on('data', chunk => {
          chunks.push(chunk)
          if (path === '/fail' && chunks.length === 1) producer.error(cause)
        })
        call.on('error', error => { code = error.code })
        await new Promise(resolve => call.once('close', resolve))
        calls.push([status, Buffer.concat(chunks).toString(), code])
      }
      return [calls, notes, signal.aborted]
    } finally {
      client.destroy()
      await new Promise(resolve => server.close(resolve))
    }
  })
  assert.deepEqual(result, [
    [[200, 'started', 'ERR_HTTP2_STREAM_ERROR'], [200, 'still usable', undefined]],
    [true], false,
  ])
})

test('forced shutdown notifies the handler and reader before dropping the request count', { timeout }, async () => {
  const rows = await compare(async api => {
    const rows = []
    for (const mode of ['delayed', 'streaming']) {
      const started = Promise.withResolvers(), release = Promise.withResolvers()
      const app = await api.serve({ hostname, port: 0,
        fetch(req) {
          req.signal.addEventListener('abort', () => rows.push([mode, 'abort', app.pendingRequests]))
          started.resolve()
          if (mode === 'delayed') return release.promise
          return new Response(new ReadableStream({
            cancel() { rows.push([mode, 'cancel', app.pendingRequests]) },
          }))
        },
      })
      app.server.on('request', (_req, res) => {
        res.once('close', () => rows.push([mode, 'close', app.pendingRequests]))
      })
      const client = assert.rejects(exchange(app.url, '/'))
      try {
        await started.promise
        await app.stop(true)
        rows.push([mode, 'stopped', app.pendingRequests])
      } finally {
        release.resolve(new Response(null))
        await app.stop(true)
        await client
      }
    }
    return rows
  })
  assert.deepEqual(rows, [
    ['delayed', 'abort', 1], ['delayed', 'close', 0], ['delayed', 'stopped', 0],
    ['streaming', 'abort', 1], ['streaming', 'cancel', 1],
    ['streaming', 'close', 0], ['streaming', 'stopped', 0],
  ])
})

test('request-only consumers leave socket peer properties untouched', async () => {
  const rows = await compare(async api => {
    const rows = []
    for (const kind of ['request', 'single', 'peer']) {
      const req = upload(), res = new EventEmitter()
      req.method = 'GET'
      const reads = []
      for (const [key, value] of Object.entries(req.socket)) {
        Object.defineProperty(req.socket, key, { get() { reads.push(key); return value } })
      }
      res.writeHead = () => {}
      res.end = () => {}
      res.getHeader = () => undefined
      res.req = req
      const handler = kind === 'single' ? request => new Response(null) :
        (request, peer) => new Response(null)
      if (kind === 'request') api.createRequest(req, res)
      else await api.createRequestListener(handler)(req, res)
      rows.push(reads)
      req.destroy()
    }
    return rows
  })
  assert.deepEqual(rows, [[], [], ['remoteAddress', 'remoteFamily', 'remotePort']])
})

test('a lazy FastResponse keeps the consumed-body guard after sending', { timeout }, async () => {
  for (const api of [pinned, local]) {
    let sent
    const server = await api.serve({hostname, port: 0, fetch(req) {
      const kind = new URL(req.url).pathname
      const payload = kind === '/bytes' ? new Uint8Array([111,107]) : kind === '/blob' ? new Blob(['ok']) : 'ok'
      return sent = new api.FastResponse(payload)
    }})
    try {
      for (const path of ['/text', '/bytes', '/blob']) {
        const reply = await exchange(server.url,path)
        assert.equal(reply.body,'6f6b')
        assert.equal(sent.bodyUsed,true)
        assert.equal(sent.body.locked,false)
        // Materialising the pinned lazy stream permits a second text read.
        if (api === pinned) assert.equal(await sent.text(),'ok')
        else await assert.rejects(sent.text(),TypeError)
      }
    } finally { await server.stop(true) }
  }
})

test('rebinding a stopped Node server does not reactivate the Fetch handler', { timeout }, async () => {
  const rows = await compare(async api => {
    let calls = 0
    const app = await api.serve({ hostname, port: 0, fetch() {
      calls++
      return new Response('unexpected')
    } })
    const server = app.server
    try {
      const first = app.stop()
      await first
      server.listen({ host: hostname, port: 0 })
      await once(server, 'listening')
      const url = 'http://' + hostname + ':' + server.address().port
      await assert.rejects(exchange(url, '/again'), { code: 'ECONNRESET' })
      assert.equal(app.stop(true), first)
      await app[Symbol.asyncDispose]()
      return [calls, app.pendingRequests, server.listening]
    } finally {
      server.closeAllConnections()
      if (server.listening) await new Promise(resolve => server.close(resolve))
    }
  })
  assert.deepEqual(rows, [0, 0, true])
})

test('graceful, forced and failed shutdowns retain one promise and stop touching settled transports', { timeout }, async () => {
  await compare(async api => {
    const rows = []
    for (const mode of ['graceful', 'force', 'escalate', 'failed', 'external']) {
      const app = await api.serve({ hostname, port: 0, fetch: () => new Response() })
      const server = app.server
      const calls = []
      const close = server.close.bind(server)
      if (mode === 'external') await new Promise(resolve => close(resolve))
      const failure = Error('close failed')
      server.close = cb => {
        calls.push('close')
        if (mode !== 'failed') return close(cb)
        queueMicrotask(() => cb(failure))
        return server
      }
      for (const method of ['closeIdleConnections','closeAllConnections']) {
        const original = server[method].bind(server)
        server[method] = () => { calls.push(method); return original() }
      }
      try {
        const first = app.stop(mode === 'force')
        assert.equal(app.stop(mode === 'escalate'), first)
        if (mode === 'failed') await assert.rejects(first, err => err === failure)
        else await first
        const settled = calls.length
        assert.equal(app.stop(true), first)
        assert.equal(app.stop(), first)
        assert.equal(app[Symbol.asyncDispose](), first)
        rows.push([mode, calls.slice(0, settled), calls.slice(settled)])
      } finally {
        if (server.listening) await new Promise(resolve => close(resolve))
      }
    }
    return rows
  })
})
