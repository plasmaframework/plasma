import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { RequestContext } from 'remix/router'
import { cop } from 'remix/middleware/cop'
import { methodOverride } from 'remix/middleware/method-override'
import { formData } from 'remix/middleware/form-data'

for (const [name, version] of Object.entries({
  remix: '3.5.0', '@remix-run/cop-middleware': '1.0.3', '@remix-run/method-override-middleware': '1.0.3',
})) {
  assert.equal(JSON.parse(readFileSync(new URL('./node_modules/' + name + '/package.json', import.meta.url))).version, version)
}

async function run(row) {
  const { method, path, public_origin, headers, body, custom, field } = row
  let guard
  let denied = 0
  let calls = 0
  try {
    guard = cop({
      trustedOrigins: row.origins,
      insecureBypassPatterns: row.bypass,
      onDeny: custom ? async (reason, context) => {
        denied++
        return new Response(reason, { status: 409, headers: { 'X-Method': context.method } })
      } : undefined,
    })
  } catch (error) {
    assert.match(error.message, /origin|bypass|wildcard/i)
    return null
  }
  const ctx = new RequestContext(new Request(public_origin + path, { method, headers, body: body || null }))
  const action = () => {
    calls++
    return new Response('OK', { status: 202, headers: { 'X-Reached': ctx.request.method, 'X-Method': ctx.method } })
  }
  const inner = () => methodOverride({ fieldName: field })(ctx, action)
  const scoped = () => methodOverride({ fieldName: field })(ctx, () => guard(ctx, action))
  const res = row.override
    ? await formData()(ctx, () => methodOverride()(ctx, () => row.scoped ? scoped() : guard(ctx, inner)))
    : await guard(ctx, action)
  assert.equal(calls, Number(res.status === 202))
  assert.equal(denied, Number(res.status === 409))
  return { status: res.status, body: await res.text(), method: res.headers.get('X-Method'),
    reached: res.headers.get('X-Reached'), outer: ctx.request.method }
}
const output = []
for (const row of JSON.parse(readFileSync(0, 'utf8'))) output.push(await run(row))
console.log(JSON.stringify(output))
