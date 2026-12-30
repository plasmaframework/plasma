import test from 'node:test'
import assert from 'node:assert/strict'
import * as local from '../src/component.js'
import { jsx as localJsx } from '../src/jsx-runtime.js'
import { renderToString } from '../src/component-server.js'
import { cases, contextCase } from './server-mixins.mjs'
import expected from './server-mixins.json' with { type: 'json' }

test('server mixins compose host props in pinned order and isolate failures', async () => {
  const trace = []
  const actual = []
  for (const [name, type, props, options = {}] of cases(local, localJsx, trace)) {
    const errors = []
    const before = trace.length
    const html = await renderToString(localJsx(type, props), {
      onError: value => errors.push(value.message),
      nonce: options.nonce,
    })
    actual.push({ name, html, trace: trace.slice(before), errors })
  }
  const context = contextCase(local, localJsx)
  actual.push({
    name: context.name,
    html: await renderToString(context.root),
    trace: [],
    errors: [],
  })
  assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected)
})
