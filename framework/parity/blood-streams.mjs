// Capture real stream boundaries. A deferred sibling must be readable while
// the first promise is still held. Only per-render frame IDs are normalised.
import assert from 'node:assert/strict'
import { Frame } from 'remix/component'
import { jsx } from 'remix/component/jsx-runtime'
import { renderToStream } from 'remix/component/server'

async function capture(mode) {
  const first = Promise.withResolvers()
  const second = Promise.withResolvers()
  const errors = []
  const frames = [
    jsx(Frame, { src: '/title' }),
    jsx(Frame, { src: '/first', fallback: jsx('p', { children: 'First pending' }) }),
    jsx(Frame, { src: '/second', fallback: jsx('p', { children: 'Second pending' }) }),
  ]
  const main = jsx('main', { children: frames })
  const node = mode === 'fragment' ? main : jsx('html', { children: [
    jsx('head', { children: jsx('title', { children: 'News' }) }),
    jsx('body', { children: main }),
  ] })
  const reader = renderToStream(node, {
    async resolveFrame(src) {
      if (src === '/first') return first.promise
      if (src === '/second') return second.promise
      if (mode === 'blocked') throw Error('unavailable')
      return '<h1>Today</h1>'
    },
    onError(error) { errors.push(error.message) },
  }).getReader()
  if (mode === 'blocked') {
    await assert.rejects(reader.read(), /unavailable/)
    return { errors, chunks: [] }
  }
  const chunks = []
  const read = async () => {
    const { value, done } = await reader.read()
    assert.equal(done, false)
    chunks.push(Buffer.from(value).toString())
  }
  await read()
  second.resolve('<b>Second</b>')
  await read()
  if (mode === 'failure') first.reject(Error('unavailable'))
  else {
    first.resolve('<b>First</b>')
    await read()
  }
  assert.equal((await reader.read()).done, true)
  const ids = Array.from(chunks[0].matchAll(/<!-- rmx:f:(f[a-f0-9]{8}) -->/g), m => m[1])
  assert.equal(new Set(ids).size, 3)
  return { errors, chunks: chunks.map(chunk =>
    ids.reduce((s, id, i) => s.replaceAll(id, 'frame-' + i), chunk)) }
}

const cases = {}
for (const mode of ['document', 'fragment', 'failure', 'blocked']) cases[mode] = await capture(mode)
console.log(JSON.stringify(cases))
