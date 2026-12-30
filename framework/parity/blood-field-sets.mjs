import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import SuperHeaders, { SuperHeaders as Named, ContentRange, Range, parse, stringify } from 'remix/headers'

assert.equal(JSON.parse(readFileSync(new URL('node_modules/remix/package.json', import.meta.url))).version, '3.5.0')
assert.equal(SuperHeaders, Named)

function observe({kind, name, one, two, start, end, length, size}) {
  const lines = [], ok = [], optional = []
  const h = new SuperHeaders()
  const save = fn => {
    try { fn(); ok.push(true) }
    catch (e) { assert(e instanceof TypeError); ok.push(false) }
    lines.push(stringify(h))
  }
  if (kind === 'apply') {
    save(() => h.set(name, one))
    save(() => h.apply([[name.toUpperCase(), two]]))
    save(() => h.append(name, one))
    save(() => h.apply(parse(name + ': ' + one + '\r\n' + name + ': ' + two)))
    save(() => h.set(name, two))
    if (ok[0]) {
      ok.push(h.has(name))
      optional.push(h.get(name))
      lines.push(...h.getSetCookie())
      h.delete(name)
      lines.push(stringify(h))
    }
  } else if (kind === 'types') {
    save(() => {
      h.etag = one
      h.allow = ['GET', 'POST']
      h.contentLength = size
      h.date = new Date(0)
      h.set('Age', two)
    })
    optional.push(h.etag, h.allow, String(h.contentLength), h.date.toUTCString(),
      h.age === null ? null : String(h.age))
    save(() => h.apply({allow: ['PUT'], contentLength: 4, date: null, 'X-Case': name, age: null}))
    save(() => h.apply({allow: null, contentLength: null, 'X-Case': null}))
  } else if (kind === 'edit') {
    save(() => h.apply(new SuperHeaders(parse(one))))
    save(() => { h.accept.set('text/plain', .75); h.acceptEncoding.set('br'); h.acceptLanguage.set('EN-AU') })
    save(() => { h.cacheControl.noStore = true; h.cacheControl.maxAge = 7 })
    save(() => { h.contentDisposition.type = 'attachment'; h.contentDisposition.filename = two })
    save(() => { h.contentType.mediaType = 'text/plain'; h.contentType.charset = 'utf-8' })
    save(() => { h.contentRange.unit = 'bytes'; h.contentRange.start = 0; h.contentRange.end = 3; h.contentRange.size = 4 })
    save(() => { h.ifMatch.tags.push('"a"'); h.ifNoneMatch.tags.push('W/"b"'); h.ifRange.value = '"c"' })
    save(() => { h.cookie.set('app', two); h.vary.add('Origin') })
    save(() => { h.range.unit = 'bytes'; h.range.ranges.push({start: 2, end: 7}); h.range.ranges[0].end = 4 })
    save(() => { h.setCookie.push({name: 'user', value: two}, 'id=two; Path=/'); h.setCookie[0].secure = true })
    save(() => {
      let removed = h.setCookie.splice(0, 1)[0]
      h.setCookie.reverse()
      removed.value = 'stale'
    })
    const stale = h.contentType
    save(() => { h.set('Content-Type', 'text/next'); stale.charset = 'stale' })
    save(() => { h.contentType.mediaType = undefined; h.accept.clear(); h.vary.clear() })
    lines.push(...h.getSetCookie())
  } else if (kind === 'bounds') {
    const part = {start: start ?? undefined, end: end ?? undefined}
    const range = Range.from({unit: name, ranges: [part, {start: 1, end: 1}]})
    const content = ContentRange.from({unit: name, start, end, size: one === '*' ? '*' : length ?? undefined})
    lines.push(String(range), String(content), content.unit)
    optional.push(...[content.start, content.end, content.size].map(x => x == null ? null : String(x)))
    ok.push(range.canSatisfy(size))
    for (let {start, end} of range.normalize(size)) lines.push(start + '-' + end)
    content.start = 0
    content.end = 1
    lines.push(String(content))
  } else throw Error('Bad field set')
  return {lines, ok, optional}
}
process.stdout.write(JSON.stringify(JSON.parse(readFileSync(0, 'utf8')).map(observe)))
