// Exercise the installed public constructors and edits in a separate process.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { ContentType } from 'remix/headers/content-type'
import { ContentDisposition } from 'remix/headers/content-disposition'
import { ContentSecurityPolicy } from 'remix/headers/content-security-policy'
import { Cookie } from 'remix/headers/cookie'
import { SetCookie } from 'remix/headers/set-cookie'
import { CacheControl } from 'remix/headers/cache-control'
import { Vary } from 'remix/headers/vary'
import { IfMatch } from 'remix/headers/if-match'
import { IfNoneMatch } from 'remix/headers/if-none-match'

assert.equal(JSON.parse(readFileSync(new URL('node_modules/remix/package.json', import.meta.url))).version, '3.5.0')
// A legacy asctime value has no explicit offset. The JS Date constructor
// uses host local time. Prove the distinction before comparing in GMT.
const legacyDate = 'x=1; Expires=Sun Nov  6 08:49:37 1994'
process.env.TZ = 'Australia/Sydney'
assert.equal(String(new SetCookie(legacyDate)), 'x=1; Expires=Sat, 05 Nov 1994 21:49:37 GMT')
process.env.TZ = 'UTC'
assert.equal(String(new SetCookie(legacyDate)), 'x=1; Expires=Sun, 06 Nov 1994 08:49:37 GMT')
const cases = JSON.parse(readFileSync(0, 'utf8'))
function outcome(run) {
  try { return String(run()) } catch (e) { assert(e instanceof TypeError); return e.message }
}
function observe({kind, value, init}) {
  const r = {text: '', names: [], values: [], fields: [], flags: [], edits: []}
  switch (kind) {
    case 'media': {
      const h = ContentType.from(init ? {mediaType: value, boundary: 'a; b', charset: 'utf-8'} : value)
      r.text = String(h)
      r.fields = [h.mediaType, h.charset, h.boundary]
      h.charset = 'x"\\ 2'
      h.boundary = ''
      r.edits.push(String(h))
      break
    }
    case 'disposition': {
      const h = new ContentDisposition(init ? {type: 'attachment', name: 'f', filename: 'first', filenameSplat: value} : value)
      r.text = String(h)
      let warned = false
      const warn = console.warn
      console.warn = (message, e) => {
        assert.match(message, /Failed to decode filename from charset not-a-charset/)
        assert(e instanceof RangeError)
        warned = true
      }
      try { r.fields = [h.type, h.name, h.filename, h.filenameSplat, h.preferredFilename] }
      finally { console.warn = warn }
      assert.equal(warned, !!h.filenameSplat?.startsWith("not-a-charset''"))
      h.filenameSplat = undefined
      h.name = 'x y'
      r.fields.push(h.preferredFilename)
      r.edits.push(String(h))
      break
    }
    case 'cache': {
      const h = new CacheControl(init ? {
        maxAge: 90, maxStale: 12, minFresh: 45, private: true, public: true, sMaxage: 0,
        noCache: true, noStore: true, noTransform: true, mustRevalidate: true,
        mustUnderstand: true, immutable: true, proxyRevalidate: true, onlyIfCached: true,
        staleIfError: 1, staleWhileRevalidate: 2
      } : value)
      r.text = String(h)
      r.fields = [h.maxAge, h.maxStale, h.minFresh, h.sMaxage, h.staleIfError,
        h.staleWhileRevalidate].map(n => n == null ? null : String(n))
      r.flags = [h.public, h.private, h.noCache, h.noStore, h.noTransform, h.mustRevalidate,
        h.mustUnderstand, h.immutable, h.proxyRevalidate, h.onlyIfCached].map(Boolean)
      h.public = undefined
      h.noStore = true
      h.maxAge = 0
      r.edits.push(String(h))
      break
    }
    case 'vary': {
      const names = ['Origin', value, ' X ', 'x', 'Cookie']
      const h = Vary.from(init ? {headerNames: names} : value)
      r.text = String(h)
      r.names = h.headerNames
      const seen = []
      h.forEach((name, original) => { assert.equal(original, h); seen.push(name) })
      assert.deepEqual([...h], seen)
      if (init) assert.equal(String(new Vary(names)), r.text)
      r.values = seen
      r.flags = ['origin', ' ORIGIN ', '*', value].map(s => h.has(s))
      r.edits.push(String(h.size))
      h.add('x')
      h.add('Origin')
      h.delete('X')
      h.delete('unknown')
      r.edits.push(String(h))
      h.add(' * ')
      h.add('Other')
      r.edits.push(String(h))
      h.delete('*')
      h.add(' y ')
      r.edits.push(String(h))
      h.clear()
      r.edits.push(String(h))
      break
    }
    case 'cookie': {
      const h = Cookie.from(init ? [['x', '1'], ['a', value], ['a', '2'], ['X', '3']] : value)
      r.text = String(h)
      r.names = h.names
      r.values = h.values
      r.fields = [h.get('a'), h.get('A'), h.get('absent'), ...h.getAll('a')]
      r.flags = [h.has('a'), h.has('A')]
      const pairs = []
      h.forEach((name, value, original) => { assert.equal(original, h); pairs.push([name, value]) })
      assert.deepEqual([...h], pairs)
      assert.deepEqual([...h.entries()], pairs)
      r.edits = [String(h.size), ...pairs.flat()]
      h.append('a', 'b;c')
      h.append('x', 'u v')
      r.edits.push(String(h))
      h.set('a', 'new')
      h.set('other', '\\z')
      h.delete('x')
      h.delete('missing')
      r.edits.push(String(h))
      h.clear()
      r.edits.push(String(h), String(Cookie.from({q: value, a: '2'})))
      break
    }
    case 'set': {
      const h = SetCookie.from(init ? {name: 'a', value, path: '/', expires: new Date(0), httpOnly: true,
        maxAge: -10, domain: 'example.test', partitioned: true, secure: true, sameSite: 'lax'} : value)
      r.text = String(h)
      r.fields = [h.name, h.value, h.path, h.domain, h.sameSite,
        h.maxAge == null ? null : String(h.maxAge), h.expires?.toUTCString()]
      r.flags = [!!h.secure, !!h.httpOnly, !!h.partitioned]
      h.path = '/a'
      h.sameSite = 'Strict'
      h.secure = false
      r.edits.push(String(h))
      break
    }
    case 'csp': {
      let h
      r.text = outcome(() => h = ContentSecurityPolicy.from(init ? {
        scriptSrcElem: ["'self'", value], upgradeInsecureRequests: true,
        sandbox: [], defaultSrc: undefined, reportTo: 'group'
      } : value))
      if (!h) break
      r.names = h.get('ScRiPt-SrC') ?? []
      const copy = new ContentSecurityPolicy(h)
      h.get('script-src')?.push('stale')
      const words = ["'self'", 'test']
      h.set('SCRIPT-SRC', words)
      words.push('stale')
      r.values = h.get('script-src')
      r.edits.push(String(h), String(copy))
      h.delete('ScRiPt-SrC')
      h.delete('absent')
      r.edits.push(String(h))
      for (let [name, tokens] of [['report-to', []], ['a b', []], ['report-to', ['foo:bar']],
        ['report-to', ['a','b']], ['test', [value]]]) {
        r.edits.push(outcome(() => { h.set(name, tokens); return h }), String(h))
      }
      break
    }
    case 'tags': {
      const items = ['a', value, 'W/"x"', '']
      const strong = IfMatch.from(init ? {tags: items} : value)
      const weak = IfNoneMatch.from(init ? items : value)
      r.text = String(strong)
      r.names = [...strong.tags]
      r.values = [...weak.tags]
      if (init) {
        assert.equal(String(new IfMatch(items)), r.text)
        assert.equal(String(new IfNoneMatch({tags: items})), r.text)
      }
      for (const tag of ['a', '"a"', 'W/"a"', 'b', '', '*', 'x', value]) {
        r.flags.push(strong.has(tag), weak.has(tag), strong.matches(tag), weak.matches(tag))
      }
      strong.tags.push('W/"late"')
      weak.tags.push('W/"late"')
      r.edits.push(String(strong), String(weak))
      r.flags.push(strong.matches('late'), weak.matches('late'),
        IfMatch.from(null).matches(value), IfNoneMatch.from(null).matches(value))
      break
    }
    default: throw Error('Unknown header ' + kind)
  }
  return r
}
process.stdout.write(JSON.stringify(cases.map(observe)))
