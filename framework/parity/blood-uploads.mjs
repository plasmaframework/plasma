// Development only. Replay identical multipart bytes through both Blood adapters.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRouter } from 'remix/router'
import { formData } from 'remix/middleware/form-data'
import { methodOverride } from 'remix/middleware/method-override'

for (const [pkg, version] of Object.entries({
  remix: '3.5.0', '@remix-run/form-data-middleware': '1.1.4',
  '@remix-run/form-data-parser': '1.1.3', '@remix-run/multipart-parser': '1.1.3',
})) {
  const path = new URL('./node_modules/' + pkg + '/package.json', import.meta.url)
  assert.equal(JSON.parse(readFileSync(path)).version, version)
}

const limits = { maxFileSize: 32, maxTotalSize: 50, maxParts: 5, maxFiles: 2, maxHeaderSize: 180 }
const errors = {
  MaxHeaderSizeExceededError: 'Part headers too large',
  MaxFilesExceededError: 'Too many files',
  MaxFileSizeExceededError: 'Part too large',
  MaxPartsExceededError: 'Too many parts',
  MaxTotalSizeExceededError: 'Form too large',
}
const parse = formData(limits)
const router = createRouter({ middleware: [
  async (ctx, next) => {
    const res = await next()
    res.headers.set('X-After', 'yes')
    return res
  },
  async (ctx, next) => {
    try { return await parse(ctx, next) }
    catch (e) {
      if (errors[e.name]) return new Response(errors[e.name], { status: 413 })
      if (e.name === 'FormDataParseError' || e instanceof TypeError)
        return new Response('Invalid multipart form', { status: 400 })
      throw e
    }
  },
  methodOverride(),
] })
async function show(ctx) {
  const parts = []
  for (const [field, value] of ctx.formData) {
    if (typeof value === 'string') parts.push({ field, kind: 'text', name: '', media: '', data: value })
    else parts.push({ field, kind: 'file', name: value.name, media: value.type,
      data: Buffer.from(await value.arrayBuffer()).toString('hex') })
  }
  return Response.json({ method: ctx.method, parts })
}
router.post('/inspect', show)
router.patch('/inspect', show)

const type = 'multipart/form-data; boundary="xY"'
const field = name => 'Content-Disposition: form-data; name="' + name + '"'
const file = (name, key = 'doc') => field(key) + '; filename="' + name + '"'
const part = (header, value) => Buffer.concat([Buffer.from(header + '\r\n\r\n'), Buffer.from(value)])
const text = (name, value) => part(field(name), value)
const body = (...parts) => Buffer.concat([
  ...parts.flatMap(p => [Buffer.from('--xY\r\n'), p, Buffer.from('\r\n')]), Buffer.from('--xY--'),
])
const sample = part(file('one.bin'), [0, 255, 128, 13, 10])
const cases = []
function add(label, data, media = type) { cases.push({ label, media, data }) }
add('mixed', body(text('tag', 'a+b'), sample, text('tag', '東京'), part(file('two.txt'), ''), text('empty', '')))
add('method', body(text('_method', 'patch'), sample))
add('file method', body(part(file('not-a-method', '_method'), 'PATCH'), text('_method', 'PATCH')))
add('blank file', body(part(file(''), '')))
add('default name', body(part(field('key') + '\r\nContent-Type: application/octet-stream', [0xfe])))
add('unnamed', body(part('X: 1', 'ignored'), text('', 'skip'), text('last', 'ok')))
add('utf8', body(part(file('café.txt') + '\r\nContent-Type: TEXT/PLAIN; charset=UTF-8', '🍋')))
add('extended', body(part(file('fallback') + "; filename*=UTF-8''f%C3%B6o%2B.txt", 'data')))
add('escaped', body(part(file('a;\\"b.txt'), 'x')))
add('path metadata', body(part(file('../../other.txt'), 'contents')))
add('bom', body(text('tag', '\ufeffvalue')))
add('partial delimiter', body(part(file('x'), 'abc\r\n--xZ\r\n--x\r\n--\r\n')))
add('duplicate names', body(text('doc', 'one'), sample, text('doc', 'two')))
add('no parts', body())
add('epilogue', '--xY-- \t\r\nextra')
add('padding', 'ignore\r\n--xY \t\r\n' + text('v', 'hi') + '\r\n--xY--\r\n')
add('case', body(sample), 'Multipart/Form-Data; Boundary=xY')
add('first boundary', body(sample), 'multipart/form-data; boundary=xY; boundary=other')
add('mixed type', body(sample), 'multipart/mixed; boundary=xY')
add('quoted boundary', '--a;b\r\n' + text('v', 'x') + '\r\n--a;b--', 'multipart/form-data; boundary="a;b"')
add('missing boundary', body(sample), 'multipart/form-data')
add('long boundary', body(sample), 'multipart/form-data; boundary=' + 'q'.repeat(71))
add('empty', '')
add('truncated', body(sample).subarray(0, -2))
add('bad closing', Buffer.concat([body(sample), Buffer.from('!')]))
add('partial closing', '--xY--\r')
add('bad ending', body(text('a', 'x\r\n--xY?extra')))
add('bad header', '--xY\r\nmissing')
add('invalid text', body(part(field('tag'), [0xff])))
add('file count', body(sample, sample, sample))
for (const n of [32, 33]) {
  add('file size ' + n, body(part(file('x'), 'f'.repeat(n))))
  add('text size ' + n, body(text('a', 't'.repeat(n))))
}
for (const n of [50, 51]) add('aggregate ' + n, body(text('a', 't'.repeat(23)), part(file('x'), 'f'.repeat(n - 23))))
for (const n of [5, 6]) add('count ' + n, body(...Array(n).fill(text('a', ''))))
for (const n of [180, 181]) add('header ' + n, body(part((field('a') + '\r\nX: ').padEnd(n, 'a'), 'x')))
add('unnamed count', body(...Array(6).fill(part('X: y', ''))))
add('unnamed aggregate', body(part('X: y', 'a'.repeat(30)), text('b', 'b'.repeat(21))))
const results = []
for (const { label, media, data } of cases) {
  const res = await router.fetch('https://local.test/inspect', {
    method: 'POST', headers: { 'Content-Type': media }, body: data,
  })
  assert.ok([200, 400, 413].includes(res.status), label)
  const result = res.ok ? await res.json() : await res.text()
  results.push({ label, media, hex: Buffer.from(data).toString('hex'), status: res.status,
    after: res.headers.get('X-After'), result })
}
console.log(JSON.stringify(results))
