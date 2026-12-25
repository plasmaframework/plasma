// Development oracle only. Each observation is replayed through both Blood adapters.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRouter, createContextKey } from 'remix/router'
import { form } from 'remix/routes'
import { formData } from 'remix/middleware/form-data'
import { methodOverride } from 'remix/middleware/method-override'
import { redirect } from 'remix/response/redirect'
import { MaxPartsExceededError } from 'remix/form-data-parser'

for (const [pkg, version] of Object.entries({
  remix: '3.5.0', '@remix-run/fetch-router': '1.1.1', '@remix-run/form-data-middleware': '1.1.4',
  '@remix-run/form-data-parser': '1.1.3', '@remix-run/method-override-middleware': '1.0.3',
})) {
  const file = new URL('./node_modules/' + pkg + '/package.json', import.meta.url)
  assert.equal(JSON.parse(readFileSync(file)).version, version)
}

const trace = createContextKey('new')
const stamp = (ctx, mark) => ctx.set(trace, ctx.get(trace) + '/' + mark)
const wrap = name => async (ctx, next) => {
  stamp(ctx, name)
  const result = await next()
  stamp(ctx, name.toUpperCase())
  result.headers.set('X-Trace', ctx.get(trace))
  return result
}
const parse = formData({ maxParts: 6 })
const router = createRouter({ middleware: [
  wrap('outer'),
  (ctx, next) => ctx.url.searchParams.has('blocked') ? new Response('Blocked', { status: 403 }) : next(),
  async (ctx, next) => {
    try { return await parse(ctx, next) }
    catch (error) {
      if (error instanceof MaxPartsExceededError) return new Response('Too many fields', { status: 413 })
      throw error
    }
  },
  methodOverride(), wrap('inner'),
] })
const routes = form('/albums/:id')
const handler = ctx => {
  stamp(ctx, ctx.params.id)
  const fields = ctx.formData
  if (ctx.method === 'POST' && !fields.get('title')?.trim()) return new Response('Missing title', { status: 422 })
  if (ctx.method === 'POST') return redirect(routes.index.href({ id: ctx.params.id }), 303)
  return new Response([ctx.request.method, ctx.method, fields.get('title') ?? '-', ...fields.getAll('tag')].join('|'))
}
router.map(routes, { middleware: [wrap('controller')], actions: {
  index: handler,
  action: { middleware: [wrap('action')], handler },
} })
router.patch('/albums/:id', {
  middleware: [wrap('edit'), (ctx, next) => ctx.params.id === 'locked' ? new Response('Locked', { status: 409 }) : next()],
  handler,
})
router.get('/nested', async ctx => {
  const child = await ctx.router.fetch('https://local.test/albums/inner')
  return new Response(child.headers.get('X-Trace'))
})
const encoded = 'application/x-www-form-urlencoded'
const cases = [
  ['GET'], ['HEAD'], ['POST', 'title=Rain+%26+sun', '/albums/a%2Fb'],
  ['POST', 'title=+'], ['POST', 'title=rain', '/albums/1?blocked'],
  ['POST', '_method=patch&title=a+b%3Dc&tag=one&tag=two&tag&tag=%2B'],
  ['POST', '_method=PATCH&_method=DELETE&title=x&title=y&tag=%FF&tag=%2G+ok'],
  ['POST', '_method=patch', '/albums/locked'],
  ['POST', '_method=DELETE'], ['POST', '_method=made-up&title=rain'],
  ['POST', '_method=patch&title=rain', '/albums/1', 'text/plain'],
  ['PATCH', 'title=%E2%98%81&&tag=&=empty&tag=a=b', '/albums/1', 'Application/X-Www-Form-Urlencoded; charset=UTF-8'],
  ['PATCH', 'title=+&tag=a&tag=b&tag=c&tag=d&tag=e&tag=f'],
  ['POST', '_method=HEAD&title=hidden'], ['POST', '_method=GET&title=visible'],
  ['PATCH', '?title=leading&tag=two'], ['PATCH', 'title=%EF%BB%BF%26'],
  ['GET', '', '/nested'], ['GET', '', '/missing'], ['DELETE'], ['GET'],
]
const results = []
for (const [method, body = '', path = '/albums/1', type = encoded] of cases) {
  const res = await router.fetch('https://local.test' + path, {
    method, ...(body ? { body, headers: { 'Content-Type': type } } : {}),
  })
  const header = key => res.headers.get(key) ?? ''
  results.push({ input: [method, path, type, body], status: res.status, body: await res.text(),
    trace: header('X-Trace'), location: header('Location'), allow: header('Allow') })
}
console.log(JSON.stringify(results))
