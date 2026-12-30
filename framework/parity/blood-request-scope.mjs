import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { asyncContext, getContext } from 'remix/middleware/async-context'
import { RequestContext, createContextKey } from 'remix/router'

assert.equal(JSON.parse(readFileSync(new URL('node_modules/remix/package.json', import.meta.url))).version, '3.5.0')
const count = createContextKey(0)
const run = asyncContext()
const context = path => new RequestContext(new Request('https://test.example' + path))
const outside = () => assert.throws(() => getContext(), /No request context/)
const read = () => {
  const ctx = getContext()
  return [ctx.url.pathname, ctx.params.name ?? '-', ctx.get(count)].join(':')
}
const child = async () => {
  await Promise.resolve()
  const ctx = getContext()
  ctx.set(count, ctx.get(count) + 1)
  return ctx.url.pathname
}

const inputs = JSON.parse(readFileSync(0, 'utf8'))
outside()
const outputs = await Promise.all(inputs.map(async path => {
  const outer = context(path)
  outer.params = {name: outer.url.pathname.split('/').pop()}
  const response = await run(outer, async () => {
    const start = read()
    const pair = await Promise.all([child(), child()])
    await new Promise(resolve => setImmediate(resolve))
    const previous = read()
    let inner
    try {
      const nested = await run(context('/nested'), async () => {
        await Promise.resolve()
        if (outer.url.searchParams.has('fail')) throw new Error(read())
        return new Response(read())
      })
      inner = 'ok ' + await nested.text()
    } catch (error) {
      inner = 'caught ' + error.message
    }
    assert.equal(getContext(), outer)
    return Response.json([start, ...pair, previous, inner, read()])
  })
  outside()
  return response.json()
}))
await assert.rejects(() => run(context('/error'), async () => { throw new Error(read()) }), /\/error:-:0/)
outside()
console.log(JSON.stringify(outputs))
