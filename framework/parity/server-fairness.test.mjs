import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as turn } from 'node:timers/promises'
import { Frame as ReferenceFrame } from 'remix/component'
import { jsx } from 'remix/component/jsx-runtime'
import { renderToStream as reference } from 'remix/component/server'
import { Frame } from '../src/component.js'
import { jsx as h } from '../src/jsx-runtime.js'
import { renderToStream } from '../src/component-server.js'

const bytes = text => new TextEncoder().encode(text)

// Keep the fixture finite so a scheduler regression fails without hanging CI.
// A timer or disconnect would never run against an unbounded producer that
// kept the promise queue permanently busy.
async function disconnect({ pending, tail, chunk, method }) {
  const limit = 4096
  let count = 0, reader, stopped
  const errors = [], cancellations = []
  const abort = new AbortController()
  const reason = Error('disconnected')
  const data = bytes(chunk)
  const source = new ReadableStream({
    start(controller) {
      if (tail) controller.enqueue(bytes('header'))
    },
    pull(controller) {
      if (count === 0) {
        stopped = turn().then(() => {
          if (method === 'cancel') return reader.cancel(reason)
          abort.abort(reason)
        })
      }
      if (count === limit) controller.close()
      else {
        count++
        controller.enqueue(data)
      }
    },
    cancel(error) { cancellations.push(error) },
  }, { highWaterMark: 0 })
  const frame = h(Frame, { src: '/frames', fallback: pending ? 'loading' : undefined })
  reader = renderToStream(frame, {
    signal: abort.signal,
    onError: error => errors.push(error),
    resolveFrame: () => source,
  }).getReader()
  const shell = Number(pending) + Number(tail)
  let seen = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (seen++ >= shell && tail) assert.deepEqual(value, data)
  }
  reader.releaseLock()
  await stopped
  assert.ok(count > 0 && count < limit, JSON.stringify({ pending, tail, chunk, method, count }))
  if (tail) assert.ok(seen > shell)
  else assert.equal(seen, shell)
  assert.deepEqual(errors, [])
  assert.deepEqual(cancellations, [reason])
  assert.equal(source.locked, false)
}

for (const tail of [false, true]) {
  test('cancellation reaches always-ready ' + (tail ? 'tails' : 'frame prefixes'), { timeout: 3000 }, async () => {
    for (const pending of [false, true]) {
      for (const method of ['abort', 'cancel']) {
        for (const chunk of tail ? ['', 'update'] : ['', ' ', '<!doctype html>']) {
          await disconnect({ pending, tail, chunk, method })
        }
      }
    }
  })
}

test('yielding keeps empty chunks and split code points exactly as forwarded by Remix', async () => {
  async function collect(render, frame) {
    const source = new ReadableStream({
      start(controller) {
        const tea = bytes('🍵')
        for (let i = 0; i < 513; i++) controller.enqueue(bytes(''))
        controller.enqueue(Uint8Array.of(65, ...tea.subarray(0, 2)))
        controller.enqueue(tea.subarray(2))
        for (let i = 0; i < 513; i++) controller.enqueue(bytes(i % 16 === 0 ? 'update' : ''))
        controller.close()
      },
    })
    const chunks = []
    for await (const chunk of render(frame, { resolveFrame: () => source })) {
      chunks.push(Buffer.from(chunk).toString('latin1').replace(/\bf[a-f0-9]{8}\b/g, 'f_ID'))
    }
    return chunks
  }
  for (const fallback of [undefined, 'loading']) {
    const props = { src: '/child', fallback }
    const expected = await collect(reference, jsx(ReferenceFrame, props))
    const actual = await collect(renderToStream, h(Frame, props))
    assert.equal(expected.length, fallback ? 517 : 516)
    assert.deepEqual(actual, expected)
  }
})
