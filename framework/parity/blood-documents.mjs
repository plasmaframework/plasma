import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { html, isSafeHtml } from 'remix/html-template'
import { createHtmlResponse } from 'remix/response/html'
import { createRedirectResponse, redirect } from 'remix/response/redirect'

assert.equal(JSON.parse(readFileSync(new URL('node_modules/remix/package.json', import.meta.url))).version, '3.5.0')
assert.equal(redirect, createRedirectResponse)
assert.throws(() => html(['<b>']), TypeError)
assert.throws(() => html.raw('raw'), TypeError)
assert.equal(isSafeHtml(new String('a')), false)

function template(x, n) {
  const inner = html`<i>${x}</i>`
  const values = [null, true, false, n, [], [x, [inner, undefined]]]
  const result = html`<p data-q="${x}">${values}</p>`
  const raw = html.raw`<p data-q="${x}">${values}</p>`
  assert.equal(isSafeHtml(inner), true)
  assert.equal(isSafeHtml(raw), true)
  assert.equal(isSafeHtml(result), true)
  assert.equal(isSafeHtml(x), false)
  assert.equal(isSafeHtml(values), false)
  return {escaped: String(result), raw: String(raw), inner: String(inner)}
}

async function observe({kind, value, n, status, headers, data}) {
  if (kind === 'template') return template(value, n)
  const init = status === 0 ? undefined : {status, headers}
  try {
    let body = value
    if (kind === 'markup') body = html`${value}`
    if (kind === 'redirect' || kind === 'url') {
      const response = redirect(kind === 'url' ? new URL(value) : value, init)
      assert.equal(response.body, null)
      if (!headers.length) assert.equal(response.status, createRedirectResponse(value, status || 302).status)
      return describe(response)
    }
    if (kind === 'bytes') body = new Uint8Array(data).buffer
    if (kind === 'view') {
      const storage = new Uint8Array([0, ...data, 255])
      body = new DataView(storage.buffer, 1, data.length)
    }
    if (kind === 'blob') body = new Blob([new Uint8Array(data)], {type: 'image/png'})
    const response = createHtmlResponse(body, init)
    return describe(response)
  } catch (error) {
    if (!(error instanceof TypeError || error instanceof RangeError)) throw error
    return {error: true}
  }
}

async function describe(r) {
  return {error: false, status: r.status, media: r.headers.get('Content-Type'),
    location: r.headers.get('location'), cookies: r.headers.getSetCookie(),
    extra: r.headers.get('x-note'), data: Buffer.from(await r.arrayBuffer()).toString('hex')}
}

async function stream(chunks, waitForRead = true) {
  let index = 0
  let advance
  const bytes = []
  const source = new ReadableStream({
    async pull(controller) {
      // The native transport asks for another chunk after the previous
      // one has been accepted. Make that ordering explicit on both sides.
      if (waitForRead && index > bytes.length) {
        await new Promise(resolve => { advance = resolve })
      }
      if (index === chunks.length) { controller.close(); return }
      const item = chunks[index++]
      if (item === null) controller.error(new Error('stopped'))
      else controller.enqueue(Buffer.from(item, 'hex'))
    }
  }, {highWaterMark: 0})
  const response = createHtmlResponse(source)
  try {
    for await (let chunk of response.body) {
      bytes.push(Buffer.from(chunk).toString('hex'))
      advance?.()
      advance = undefined
    }
    return {bytes, aborted: false}
  } catch (error) {
    assert.equal(error.message, 'stopped')
    return {bytes, aborted: true}
  }
}

async function cancellation() {
  let reason
  let release
  const pending = new Promise(resolve => { release = resolve })
  const source = new ReadableStream({
    start(controller) { controller.enqueue(Buffer.from('<p>')) },
    pull() { return pending },
    cancel(value) { reason = value; release() },
  })
  const reader = createHtmlResponse(source).body.getReader()
  assert.equal(Buffer.from((await reader.read()).value).toString(), '<!DOCTYPE html><p>')
  await reader.cancel('finished')
  assert.equal(reason, 'finished')
}

async function queued(steps) {
  let writer
  let cancellation
  const src = new ReadableStream({
    start(c) { writer = c },
    cancel(reason) { cancellation = reason; throw new Error('source already gone') }
  })
  const reader = createHtmlResponse(src).body.getReader()
  reader.closed.catch(() => {})
  const observations = []
  for (const step of steps) {
    try {
      if (step === 'read') {
        const result = await reader.read()
        observations.push(result.done ? 'end' : Buffer.from(result.value).toString('hex'))
      } else if (step === 'cancel') await reader.cancel('finished')
      else if (step === 'close') writer.close()
      else if (step === 'fail') writer.error(new Error('stopped'))
      else writer.enqueue(Buffer.from(step, 'hex'))
    } catch (error) {
      assert.equal(error.message, 'stopped')
      observations.push('error/' + error.message)
    }
    // Let the wrapper consume the offered source value before the next
    // operation. The reader and source can advance independently.
    await new Promise(resolve => setImmediate(resolve))
  }
  observations.push(cancellation ?? '-')
  return observations
}

const {cases, streams, schedules} = JSON.parse(readFileSync(0, 'utf8'))
await cancellation()
const expected = []
for (const row of cases) expected.push(await observe(row))
const outputs = []
for (const chunks of streams) outputs.push(await stream(chunks))
// Keep a separate, unconstrained producer. An eager error can discard
// bytes still queued by the JavaScript wrapper.
const eager = await stream(['61', '62', '00ff', null], false)
const traces = await Promise.all(schedules.map(queued))
process.stdout.write(JSON.stringify({expected, outputs, eager, traces}))
