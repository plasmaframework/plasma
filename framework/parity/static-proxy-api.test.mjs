import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import fs from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {dirname, join} from 'node:path'
import {test} from 'node:test'
import ts from 'typescript'
import * as referenceProxy from 'remix/fetch-proxy'
import * as referenceStatic from 'remix/middleware/static'
import * as localProxy from '../src/fetch-proxy.js'
import * as localStatic from '../src/static-middleware.js'
import cases from './proxy.json' with {type:'json'}

const {createFetchProxy} = localProxy
const {staticFiles} = localStatic
const target = 'https://upstream.invalid/api/'

test('the proxy and static middleware expose only the pinned runtime functions', () => {
  for (const [actual, expected] of [[localProxy, referenceProxy], [localStatic, referenceStatic]]) {
    assert.deepEqual(Object.keys(actual), Object.keys(expected))
    for (const key of Object.keys(expected)) {
      assert.equal(actual[key].name, expected[key].name)
      assert.equal(actual[key].length, expected[key].length)
    }
  }
  assert.equal(createFetchProxy(target).length, referenceProxy.createFetchProxy(target).length)
  assert.equal(staticFiles('.').length, referenceStatic.staticFiles('.').length)
})

async function exchange(make, row) {
  const request = new Request(row.origin + row.path, {
    method:row.method, body:row.body, headers:cases.requestHeaders, redirect:row.input
  })
  let sent
  const proxy = make(row.target, {
    xForwardedHeaders:false,
    ...row.options,
    async fetch(url, init) {
      const {method, cache, credentials, integrity, keepalive, mode, referrer, referrerPolicy,
        duplex, redirect, headers, body} = init
      sent = {url:url.href, method, cache, credentials, integrity, keepalive, mode, referrer,
        referrerPolicy, duplex, redirect, headers:[...headers], body:body ? await new Response(body).text() : null}
      return new Response(row.upstreamBody, {status:row.status, statusText:'Fixture', headers:row.responseHeaders})
    }
  })
  const result = await proxy(request, row.override ? {redirect:row.override} : undefined)
  return {sent, status:result.status, text:result.statusText, headers:[...result.headers],
    cookies:result.headers.getSetCookie(), body:await result.text()}
}

test('140 injected Fetch exchanges replay URL, redirect, cookie, framing and hop-header behaviour', async () => {
  assert.equal(cases.exchanges.length, 140)
  for (const row of cases.exchanges) {
    const expected = await exchange(referenceProxy.createFetchProxy, row)
    const actual = await exchange(createFetchProxy, row)
    assert.deepEqual(actual, expected, row.method + ' ' + row.target + ' ' + row.path)
  }
})

test('fixed authority, opt-in trusted forwarding and public cookie origin withstand forged metadata', async () => {
  const headers = {
    Forwarded:'for=old', 'X-Forwarded-For':'old', 'X-Forwarded-Host':'old',
    'X-Forwarded-Port':'81', 'X-Forwarded-Proto':'old', 'X-Forwarded-Prefix':'old',
    Connection:'ignored, Bad Name', Ignored:'private', Host:'spoof.invalid', 'X-Other':'kept'
  }
  const publicOrigin = new URL('https://public.invalid:8443')
  for (const options of [{}, Object.create({xForwardedHeaders:false}),
    {xForwardedHeaders:true}, {xForwardedHeaders:false}]) {
    let seen
    const proxy = createFetchProxy(new URL(target), Object.assign(options, {publicOrigin, fetch:async (url, init) => {
      assert.equal(url.href, target + '/third.invalid/file?q=1&q=2')
      seen = Object.fromEntries(init.headers)
      return new Response(null, {status:302, headers:[
        ['Location', '/redirect'],
        ['Set-Cookie', 'a=b; Domain=internal.invalid; Path=/api; HttpOnly'],
        ['Set-Cookie', 'c=d; Path=/apiary']
      ]})
    }}))
    const response = await proxy('http://untrusted.invalid//third.invalid/file?q=1&q=2', {headers})
    const expected = {'x-other':'kept'}
    if (options.xForwardedHeaders === true) {
      Object.assign(expected, {'x-forwarded-host':'public.invalid:8443', 'x-forwarded-port':'8443', 'x-forwarded-proto':'https'})
    } else if (Object.hasOwn(options, 'xForwardedHeaders')) {
      for (const [name, value] of new Headers(headers)) if (name.includes('forwarded')) expected[name] = value
    }
    assert.deepEqual(seen, expected)
    assert.equal(response.headers.get('Location'), '/redirect')
    assert.deepEqual(response.headers.getSetCookie(), ['a=b; Domain=public.invalid; HttpOnly; Path=/', 'c=d; Path=/apiary'])
  }
  const invalid = ['data:text/plain,hello','file:///tmp','ftp://localhost','http://user:password@host.invalid']
  for (const value of invalid) assert.throws(() => createFetchProxy(value), TypeError)
  for (const publicOrigin of [...invalid, 'https://site.invalid/path', 'https://site.invalid/?query', 'https://site.invalid/#hash']) {
    assert.throws(() => createFetchProxy(target, {publicOrigin}), TypeError)
  }
  let called = false
  const blocked = createFetchProxy(target, {fetch() { called = true }})
  await assert.rejects(blocked('data:text/plain,local'), TypeError)
  await assert.rejects(blocked('https://site.invalid/', {method:'GET', body:'invalid'}), TypeError)
  assert.equal(called, false)
})

test('streaming upload and download preserve demand, cancellation reason and transport failures', async () => {
  for (const make of [referenceProxy.createFetchProxy, createFetchProxy]) {
    let pulls = 0, reason, upload
    const source = new ReadableStream({pull(c) {
      if (++pulls === 1) c.enqueue(Uint8Array.of(65))
      else c.close()
    }}, {highWaterMark:0})
    const body = new ReadableStream({
      pull(c) { c.enqueue(Uint8Array.of(66)) },
      cancel(error) { reason = error }
    }, {highWaterMark:0})
    const proxy = make(target, {fetch:async (_, init) => {
      assert.equal(pulls, 0)
      assert.equal(init.duplex, 'half')
      upload = await new Response(init.body).text()
      return new Response(body)
    }})
    const response = await proxy('https://public.invalid', {body:source, method:'POST', duplex:'half'})
    assert.equal(upload, 'A')
    assert.equal(response.body, body)
    const reader = response.body.getReader()
    assert.deepEqual((await reader.read()).value, Uint8Array.of(66))
    const error = Error('caller left')
    await reader.cancel(error)
    assert.equal(reason, error)
    const controller = new AbortController()
    const stalled = make(target, {fetch:(_, {signal}) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), {once:true})
    })})
    const result = stalled('https://public.invalid', {signal:controller.signal})
    controller.abort(error)
    await assert.rejects(result, e => e === error)
  }
})

test('Plasma releases unconsumed bodies on rejected and already aborted calls', async () => {
  const error = Error('aborted')
  let called = 0
  const proxy = createFetchProxy(target, {fetch() {called++; throw error}})
  for (const signal of [AbortSignal.abort(error), undefined]) {
    let cancelled
    const body = new ReadableStream({cancel(reason) {cancelled = reason}})
    await assert.rejects(proxy('https://public.invalid', {signal, method:'POST', body, duplex:'half'}), e => e === error)
    assert.equal(cancelled, error)
  }
  assert.equal(called, 1)
})

async function fixture(t) {
  const tree = await fs.mkdtemp(join(tmpdir(), 'plasma-static-api-'))
  t.after(() => fs.rm(tree, {force:true, recursive:true}))
  return tree
}

function rows(markup) {
  const pattern = /<a href="([^"]*)">[\s\S]*?<\/svg> (.*?)<\/a>[\s\S]*?<td class="size-cell">(.*?)<\/td>\s*<td class="type-cell">(.*?)<\/td>/g
  return Array.from(markup.matchAll(pattern), match => match.slice(1))
}

// Replay the same live fixture used to verify Rust's URL mode. Compare
// rendered listing contents and navigation separately from presentation.
async function serve(root, {raw, method = 'GET', mode = 'weak', headers, index, listFiles}) {
  const url = new URL('http://site.test' + raw)
  const request = new Request(url, {method, headers})
  const trace = []
  const options = {
    index, listFiles, cacheControl:'private', etag:mode === 'off' ? false : mode === 'weak' ? 'weak' : 'strong',
    filter(path) {
      trace.push(['filter', path])
      return path !== 'private.txt' && path !== 'gallery/secret.txt'
    },
    acceptRanges(file) {
      trace.push(['ranges', file.name, file.size, file.type, file.lastModified])
      return !file.name.endsWith('.html')
    }
  }
  if (mode === 'strong') options.digest = 'SHA-384'
  if (['custom','off','failure','invalid'].includes(mode)) {
    options.digest = async file => {
      const bytes = await file.bytes()
      trace.push(['digest', file.name, bytes.length])
      if (mode === 'failure') throw Error('callback failed')
      return mode === 'invalid' ? 'invalid\r\nheader' : Buffer.from(bytes).toString('hex')
    }
  }
  try {
    const result = await staticFiles(root, options)({url, method, request}, () => {trace.push(['next'])})
    if (!result) return {trace}
    const text = await result.text()
    const output = {trace, status:result.status, headers:Object.fromEntries(result.headers)}
    if (/^<!doctype html>/i.test(text)) {
      output.listing = {title:text.match(/<title>(.*?)<\/title>/)[1], rows:rows(text)}
    } else output.text = text
    return output
  } catch (error) {
    if (error.message === 'callback failed') return {trace, error:'callback'}
    if (error instanceof TypeError && mode === 'invalid') return {trace, error:'invalid'}
    throw error
  }
}

test('static middleware replays 282 live URL, index, range, callback and listing cases',
  {skip:process.platform === 'win32'}, async t => {
    const data = execFileSync(process.execPath, [join(import.meta.dirname, 'static-boundaries.mjs'), '--json'])
    const {files, links, cases, stamp} = JSON.parse(data)
    assert.equal(cases.length, 282)
    const tree = await fixture(t)
    for (const [name, body] of Object.entries(files)) {
      const path = join(tree, name)
      await fs.mkdir(dirname(path), {recursive:true})
      await fs.writeFile(path, body)
      await fs.utimes(path, stamp / 1000, stamp / 1000)
    }
    for (const [name, dest] of Object.entries(links)) await fs.symlink(dest, join(tree, name))
    const root = join(tree, 'public')
    const unreadable = join(root, 'unreadable')
    await fs.mkdir(unreadable, {mode:0o111})
    try {
      for (const {result, ...input} of cases) {
        const {html, ...expected} = result
        assert.deepEqual(await serve(root, input), expected, JSON.stringify(input))
      }
    } finally { await fs.chmod(unreadable, 0o700) }
  })

test('trusted root links resolve, external destinations stay private and repeated leading slashes stay local',
  {skip:process.platform === 'win32'}, async t => {
    const tree = await fixture(t)
    const directory = join(tree, 'directory')
    const root = join(tree, 'public')
    await fs.mkdir(directory)
    await fs.symlink(directory, root)
    await fs.writeFile(join(tree, 'external'), 'private bytes')
    await fs.symlink('../external', join(directory, 'index.html'))
    await fs.writeFile(join(directory, 'safe.txt'), 'safe')
    await fs.writeFile(join(directory, '\\host.invalid'), 'local')
    await fs.mkdir(join(directory, 'public.invalid'))
    await fs.writeFile(join(directory, 'public.invalid', 'test.txt'), 'local')
    const run = async (middleware, path) => {
      const url = new URL('https://site.test' + path)
      return middleware({method:'GET', url, request:new Request(url)}, () => null)
    }
    const middleware = staticFiles(root, {listFiles:true})
    assert.equal(await (await run(middleware, '/safe.txt')).text(), 'safe')
    assert.equal(await run(middleware, '/index.html'), null)
    const listing = rows(await (await run(middleware, '/')).text())
    assert.deepEqual(listing.find(row => row[1] === 'index.html'), ['/index.html','index.html','0 B',''])
    assert.ok(listing.some(row => row[0] === '/%5Chost.invalid'))
    const repeated = rows(await (await run(middleware, '//public.invalid/')).text())
    assert.ok(repeated.some(row => row[1] === 'test.txt'))
    for (const [href] of repeated) assert.equal(new URL(href, 'https://site.test').origin, 'https://site.test')
    for (const pathname of ['/../external', '/path/../safe.txt', '/..\\external', '/bad\0name']) {
      assert.equal(await middleware({method:'GET', url:{pathname}}, () => null), null)
    }
    await fs.unlink(root)
    await fs.symlink('missing', root)
    assert.equal(await run(middleware, '/safe.txt'), null)
  })

test('POST fallthrough preserves the body and application callbacks retain their error identity', async t => {
  const root = await fixture(t)
  await fs.writeFile(join(root, 'x'), 'hello')
  const url = new URL('http://public.invalid/x')
  for (const build of [referenceStatic.staticFiles, staticFiles]) {
    const error = Error('blocked')
    const fail = () => {throw error}
    const request = new Request(url)
    for (const options of [{filter:fail}, {acceptRanges:fail}, {etag:'strong', digest:fail}]) {
      await assert.rejects(build(root, options)({method:'GET', request, url}, () => null), e => e === error)
    }
    const post = new Request(url, {method:'POST', body:'untouched'})
    const result = await build(root, {filter:fail})({method:'POST', url, request:post}, () => post.text())
    assert.equal(result, 'untouched')
  }
})

test('strict proxy and static consumers see the pinned roles and the optional public origin', () => {
  const files = new Map()
  for (const [name, proxy, middleware, router] of [
    ['pin','remix/fetch-proxy','remix/middleware/static','remix/router'],
    ['local','../src/fetch-proxy.js','../src/static-middleware.js','../src/package-router.js']
  ]) {
    const text = [
      "import {createFetchProxy, type FetchProxyOptions, type FetchProxy} from '" + proxy + "'",
      "import {staticFiles, type StaticFilesOptions} from '" + middleware + "'",
      '// @ts-expect-error the range callback alias is private',
      "import type {AcceptRangesFunction} from '" + middleware + "'",
      "import type {Middleware} from '" + router + "'",
      'const opts: FetchProxyOptions = {fetch, redirect:"manual", rewriteCookieDomain:false, rewriteCookiePath:true, xForwardedHeaders:true}',
      'const proxy: FetchProxy = createFetchProxy(new URL("https://upstream.invalid"), opts)',
      'const result: Promise<Response> = proxy(new Request("https://public.invalid"), {redirect:"follow"})',
      'proxy("https://public.invalid")',
      'const cfg: StaticFilesOptions = {filter:p=>!p.startsWith("."), index:["home"], listFiles:true,',
      '  acceptRanges:f=>f.type.startsWith("image/"), etag:"strong", digest:async f=>f.name, lastModified:true}',
      'const handler: Middleware = staticFiles("public", cfg)',
      'staticFiles("root", {index:false, acceptRanges:true})',
      '// @ts-expect-error index files come in an array',
      'staticFiles("root", {index:"file"})',
      '// @ts-expect-error filter returns a synchronous boolean',
      'staticFiles("root", {filter:async () => true})',
      '// @ts-expect-error redirect follows Fetch redirect modes',
      'createFetchProxy("url", {redirect:"never"})',
      '// @ts-expect-error forwarding mode must be a boolean',
      'createFetchProxy("url", {xForwardedHeaders:"yes"})',
      ...(name === 'local' ? [
        'createFetchProxy("url", {publicOrigin:new URL("https://public.invalid")})',
        '// @ts-expect-error an origin is a string or URL',
        'createFetchProxy("url", {publicOrigin:1})'
      ] : [])
    ].join('\n')
    files.set(join(import.meta.dirname, name + '-proxy.mts').replaceAll('\\', '/'), text)
  }
  const options = {strict:true, noEmit:true, types:[], target:ts.ScriptTarget.ESNext, module:ts.ModuleKind.NodeNext}
  const host = ts.createCompilerHost(options)
  const {fileExists, readFile} = host
  host.fileExists = path => files.has(path) || fileExists(path)
  host.readFile = path => files.get(path) ?? readFile(path)
  const program = ts.createProgram([...files.keys()], options, host)
  assert.deepEqual(ts.getPreEmitDiagnostics(program).map(d => ts.formatDiagnostic(d, host)), [])
})
