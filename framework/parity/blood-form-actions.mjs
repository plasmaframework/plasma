// Development reference for the URL-encoded form workflow in blood/tests/named_actions.py.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createAction, createController, createRouter } from 'remix/router'
import { form, get, route } from 'remix/routes'
import { formData } from 'remix/middleware/form-data'
import { redirect } from 'remix/response/redirect'
import * as schema from 'remix/data-schema'
import * as fields from 'remix/data-schema/form-data'

const manifest = new URL('./node_modules/remix/package.json', import.meta.url)
assert.equal(JSON.parse(readFileSync(manifest)).version, '3.5.0')

const albums = route('/albums', { show: get('/:id'), edit: form('/:id/edit') })
const router = createRouter()
const activity = Symbol('activity')
const trimmed = schema.string().transform((value) => value.trim())
const album = fields.object({
  title: fields.field(trimmed.refine((value) => value.length > 0 && [...value].length <= 12)),
  year: fields.field(
    trimmed.refine((value) => /^[0-9]+$/.test(value) && +value >= 1900 && +value <= 2099),
  ),
})

const log = async (context, next) => {
  const events = ['start']
  context.set(activity, events)
  const response = await next()
  events.push('end')
  response.headers.set('X-Trace', events.join(','))
  return response
}
const guard = async (context, next) => {
  const events = context.get(activity)
  events.push('guard')
  if (context.url.searchParams.has('readonly')) return new Response('Read only', { status: 403 })
  const result = await next()
  events.push('done')
  return result
}

router.map(
  albums.edit,
  createController(albums.edit, {
    middleware: [log],
    actions: {
      index(context) {
        context.get(activity).push('page')
        return new Response(albums.edit.action.href(context.params))
      },
      action: createAction(albums.edit.action, {
        middleware: [guard, formData()],
        handler(context) {
          context.get(activity).push('save')
          const data = context.formData
          const parsed = schema.parseSafe(album, data)
          if (!parsed.success) {
            return Response.json(
              {
                title: data.get('title') ?? '',
                tags: data.getAll('tag'),
                issues: parsed.issues.map((issue) => issue.path[0]),
              },
              { status: 422 },
            )
          }
          return redirect(albums.show.href(context.params), 303)
        },
      }),
    },
  }),
)

const url = albums.edit.index.href({ id: 'blue hour' })
const encoded = 'application/x-www-form-urlencoded'
const valid = 'title=Night+Swim&year=2025'
const cases = [
  ['GET', url],
  ['HEAD', url],
  ['GET', '/albums/sides%2Fa/edit'],
  ['POST', url, valid],
  ['POST', url + '?readonly', valid],
  ['POST', url, 'title=+++&year=1.5&tag=a+b&tag=A%2FB&tag='],
  ['POST', url, 'title=%E2%98%81&year=1800&tag=+%2B&tag&tag=%ZZ'],
  ['POST', url, 'title=%E2%98%81&year=%202026%20', encoded + '; charset=UTF-8'],
  ['POST', url, 'title=two%3Dwords&title=second&tag=%FF&year=0'],
  ['POST', url, 'title=abcdefghijklmn&year=2020'],
  ['POST', url, 'title=sleeve&year=2100'],
  ['POST', url, 'year=1997'],
  ['POST', url, ''],
  ['POST', url, valid, 'text/plain'],
  ['POST', '/albums/a%2Fb/edit', valid],
  ['POST', '/albums/a%252Fb/edit', valid],
  ['PUT', url],
  ['GET', '/albums/1/other'],
]

const custom = createRouter({
  defaultHandler: ({ url }) => new Response('Missing ' + url.pathname, { status: 404 }),
})
custom.map(get('/present'), () => new Response('Present'))
const unmatched = [
  ['GET', '/present'],
  ['HEAD', '/present'],
  ['POST', '/present'],
  ['GET', '/elsewhere?x=1'],
  ['POST', '/elsewhere'],
  ['GET', '/%ZZ'],
]
const results = []
for (const [method, path, body, type = encoded] of [...cases, ...unmatched]) {
  const headers = body === undefined ? {} : { 'Content-Type': type }
  const req = new Request('https://example.test' + path, { method, body, headers })
  const fallback = results.length >= cases.length
  const res = await (fallback ? custom : router).fetch(req)
  results.push({
    fallback,
    method,
    path,
    body,
    headers,
    status: res.status,
    location: res.headers.get('Location'),
    trace: res.headers.get('X-Trace'),
    allow: res.headers.get('Allow'),
    output: res.headers.get('Content-Type')?.includes('application/json')
      ? await res.json()
      : await res.text(),
  })
}
assert.deepEqual(
  results.map((r) => r.status),
  [
    200, 200, 200, 303, 403, 422, 422, 303, 422, 422, 422, 422, 422, 422, 303, 303, 405, 404, 200,
    200, 405, 404, 404, 404,
  ],
)
assert.equal(results[3].trace, 'start,guard,save,done,end')
assert.equal(results[4].trace, 'start,guard,end')
assert.equal(results[14].location, '/albums/a%2Fb')
process.stdout.write(JSON.stringify(results))
