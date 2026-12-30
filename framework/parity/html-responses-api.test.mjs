import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {test} from 'node:test'
import {setImmediate} from 'node:timers/promises'
import ts from 'typescript'
import * as tags from '../src/html-template.js'
import * as documents from '../src/response-html.js'
import * as redirects from '../src/response-redirect.js'
import * as pinnedTags from 'remix/html-template'
import * as pinnedDocuments from 'remix/response/html'
import * as pinnedRedirects from 'remix/response/redirect'

const eager = {compatibility:'remix-3.5.0'}
const bytes = text => new TextEncoder().encode(text)
const declaration = '<!DOCTYPE html>'

test('public tags, guards, aliases and response builders keep names and arities', () => {
  for (const [actual, expected] of [[tags,pinnedTags], [documents,pinnedDocuments],
    [redirects,pinnedRedirects], [tags.html,pinnedTags.html]]) {
    assert.deepEqual(Object.keys(actual), Object.keys(expected))
    for (const key of Object.keys(expected)) {
      assert.equal(actual[key].name, expected[key].name)
      assert.equal(actual[key].length, expected[key].length)
    }
  }
  assert.equal(redirects.redirect, redirects.createRedirectResponse)
})

function describeTag({html, isSafeHtml}, value) {
  const leaf = html`<q>${value}</q>`
  const list = [undefined, false, [leaf, null, 0, [value]], , true]
  const safe = html`<div title="${value}">${list}${String(leaf)}</div>`
  const raw = html.raw`\t<main>${list}${safe}</main>`
  assert.ok(safe instanceof String)
  assert.equal(JSON.parse(JSON.stringify(safe)), String(safe))
  return {
    leaf:String(leaf), safe:String(safe), raw:String(raw),
    flags:[leaf,safe,raw,String(safe),new String(safe),null,list,undefined].map(isSafeHtml)
  }
}

test('tags escape text once, preserve nested fragments and use cooked template strings', () => {
  for (const value of [
    '', '"<img src=x onerror=send()>&\'', 'a/b=\u0000&copy;', '🙂\t雪\n',
    ...Array.from({length:128}, (_,i) => String.fromCharCode(i)),
    0, -0, 1e-7, 1e21, NaN, Infinity, false, true, null, undefined,
    new String('<text>'), 3n, Symbol('<item>'), {toString:() => '<tag>'},
    [{[Symbol.toPrimitive]:() => '<value>'},null,['&',1]]
  ]) assert.deepEqual(describeTag(tags,value), describeTag(pinnedTags,value))
  assert.equal(String(tags.html``), '')
  assert.equal(String(tags.html`${'&<>"\''}`), '&amp;&lt;&gt;&quot;&#39;')
  const foreign = pinnedTags.html`<p>ok</p>`
  assert.equal(tags.isSafeHtml(foreign), false)
  assert.equal(String(tags.html`${foreign}`), '&lt;p&gt;ok&lt;/p&gt;')
})

test('invalid tag calls and interpolation exceptions remain visible to the caller', () => {
  for (const [actual, reference] of [[tags.html,pinnedTags.html],[tags.html.raw,pinnedTags.html.raw]]) {
    for (const arg of [null,{},['text'],'<strong>',{raw:[]},42]) {
      const failure = tag => {
        try { tag(arg) } catch (error) { return [error.name,error.message] }
        assert.fail('invalid template call succeeded')
      }
      assert.deepEqual(failure(actual),failure(reference))
    }
    const failure = new Error('coercion')
    for (const tag of [actual, reference]) {
      assert.throws(() => tag`${[{toString(){throw failure}}]}`, e => e === failure)
    }
  }
})

test('reflecting or inheriting the visible marker cannot grant HTML trust', () => {
  const markup = '<b>untrusted</b>'
  for (const copy of [fragment => ({...fragment}), Object.create]) {
    const forged = api => Object.assign(copy(api.html`<em>safe</em>`), {toString:() => markup})
    assert.equal(pinnedTags.isSafeHtml(forged(pinnedTags)), true)
    const value = forged(tags)
    assert.equal(tags.isSafeHtml(value), false)
    assert.equal(String(tags.html`${value}`), '&lt;b&gt;untrusted&lt;/b&gt;')
    assert.throws(() => documents.createHtmlResponse(value), TypeError)
    assert.throws(() => documents.createHtmlResponse(value, eager), TypeError)
  }
})

async function inspect(create) {
  try {
    const response = create()
    return {
      status:response.status, statusText:response.statusText, headers:[...response.headers],
      cookies:response.headers.getSetCookie(), empty:response.body === null,
      body:new Uint8Array(await response.arrayBuffer())
    }
  } catch (error) {
    return {error:error.name, message:error.message}
  }
}

test('HTML text, templates, byte views and blobs share the Fetch response contract', async () => {
  const bad = Uint8Array.of(239,187,191,60,112,62,255,226,130)
  const headers = new Headers([['set-cookie','a=1'],['set-cookie','b=2; HttpOnly'],['x-one','1']])
  const before = [...headers]
  for (const [body,init] of [
    [() => ''], [() => '\ufeff \n<!dOcTyPe hTmLx>unchanged'], [() => '<html>',{status:201,statusText:'Created here',headers}],
    [({html}) => html`<p>${'&<>'}</p>`], [({html}) => html.raw`${declaration}<h1>ok</h1>`],
    [() => bad], [() => bad.buffer], [() => new DataView(bad.buffer,3,5)],
    [() => new Blob([bad])], [() => new Blob([declaration,'\n<p>'])],
    [() => 'a',{headers:[['Content-Type',''],['location','/docs']]}],
    [() => 'a',{headers:{'content-type':'application/xhtml+xml'}}],
    [() => null,{status:204}], [() => undefined], [() => '',{status:205}],
    [() => '<p>',{status:199}], [() => '<p>',{status:304}], [() => 'hi',{statusText:'bad\nstatus'}],
    [() => 'hi',{headers:{'bad header':'bad'}}]
  ]) {
    const actual = await inspect(() => documents.createHtmlResponse(body(tags),init))
    const expected = await inspect(() => pinnedDocuments.createHtmlResponse(body(pinnedTags),init))
    assert.deepEqual(actual, expected)
  }
  assert.deepEqual([...headers],before)
  assert.equal(await documents.createHtmlResponse(tags.html`<p>${'<'}</p>`).text(), declaration + '<p>&lt;</p>')
})

function stream(chunks) {
  return new ReadableStream({
    start(c) {
      for (const chunk of chunks) c.enqueue(chunk)
      c.close()
    }
  })
}

async function collect(api, chunks, options) {
  const response = api.createHtmlResponse(stream(chunks), options)
  const output = []
  for await (const chunk of response.body) output.push(chunk)
  return output
}

test('only the first stream chunk determines the prefix and every byte boundary survives', async () => {
  const doctype = bytes(declaration)
  for (const chunks of [
    [], [bytes('')], [bytes(''),doctype], [doctype,bytes('later')], [bytes('<!DOC'),bytes('TYPE html>')],
    [bytes('\ufeff \n<!doctype html>ok')], [bytes(' '.repeat(63) + '\u2003' + declaration)],
    [bytes('\u2000'.repeat(500) + declaration)], [bytes('\u0085' + declaration)],
    [Uint8Array.of(255),doctype], [Uint8Array.of(...doctype,0xf0,0x80), Uint8Array.of(0xed,0xa0)],
    [bytes(' '.repeat(52) + declaration), bytes(''), bytes('a')]
  ]) {
    const expected = await collect(pinnedDocuments,chunks)
    for (const mode of [undefined,eager]) {
      const observed = await collect(documents,chunks,mode)
      assert.deepEqual(observed, expected)
      for (const [i, chunk] of chunks.entries()) {
        assert.equal(observed[i] === chunk, expected[i] === chunk)
      }
    }
  }
  const [empty] = await collect(documents,[])
  empty.fill(0)
  assert.deepEqual(await collect(documents,[]),[doctype])
})

test('default pulls are bounded and finite compatibility streams drain like the pin', async () => {
  async function counts(api, init) {
    let calls = 0
    const source = new ReadableStream({
      pull(c) {
        c.enqueue(bytes(String(++calls)))
        if (calls === 6) c.close()
      }
    }, {highWaterMark:0})
    const response = api.createHtmlResponse(source,init)
    await setImmediate()
    const before = calls
    const reader = response.body.getReader()
    const first = await reader.read()
    await setImmediate()
    const after = calls
    const out = [first.value]
    for (;;) {
      const {done,value} = await reader.read()
      if (done) break
      out.push(value)
    }
    return {before, after, calls, out}
  }
  const expected = await counts(pinnedDocuments)
  assert.deepEqual([expected.before,expected.after,expected.calls],[6,6,6])
  assert.deepEqual(await counts(documents,eager),expected)
  for (const mode of [undefined,Object.create(eager)]) {
    assert.deepEqual(await counts(documents,mode),{...expected,before:1,after:2})
  }
  const source = stream([])
  assert.throws(() => documents.createHtmlResponse(source,{compatibility:'unknown'}), TypeError)
  assert.equal(source.locked, false)
})

test('stream cancellation, failed cleanup, upstream errors and locked sources', async () => {
  for (const [api,init] of [[pinnedDocuments],[documents],[documents,eager]]) {
    const abort = new DOMException('stopped','AbortError')
    const cancelled = []
    const pending = new ReadableStream({
      cancel(reason) { cancelled.push(reason); throw new Error('cleanup') }
    })
    const reader = api.createHtmlResponse(pending,init).body.getReader()
    const waiting = reader.read()
    await reader.cancel(abort)
    assert.equal((await waiting).done,true)
    assert.equal(cancelled.length,1)
    assert.equal(cancelled[0],abort)
    for (const first of [false,true]) {
      let control
      const source = new ReadableStream({start(controller){control = controller}})
      const output = api.createHtmlResponse(source,init).body.getReader()
      if (first) {
        control.enqueue(bytes('ok'))
        assert.deepEqual((await output.read()).value,bytes(declaration+'ok'))
      }
      control.error(abort)
      await assert.rejects(output.read(), error => error === abort)
    }
    const locked = stream([])
    const lock = locked.getReader()
    assert.throws(() => api.createHtmlResponse(locked,init),TypeError)
    lock.releaseLock()
    for (const invalid of ['not bytes',null]) {
      await assert.rejects(api.createHtmlResponse(stream([invalid]),init).arrayBuffer(),TypeError)
    }
  }
  for (const init of [{status:204}, {headers:{'bad header':'x'}}, {...eager,status:600}]) {
    let reason
    const source = new ReadableStream({cancel(error){reason = error}})
    assert.throws(() => documents.createHtmlResponse(source,init), error => error === reason)
  }
})

test('redirect overloads preserve header precedence, header lists and native failures', async () => {
  const headers = new Headers([['location','/first'],['location','/second'],['set-cookie','one=1'],['set-cookie','two=2']])
  const before = [...headers]
  for (const [location,init] of [
    ['/next'], [new URL('https://example.test/雪/a b'),307], [' \t/next  ',303],
    ['https://example.test/é?q=1',{status:308,statusText:'Moved'}], ['/',{status:undefined}],
    ['/😀',{status:204,headers}], ['bad\nvalue',{headers:{Location:''}}],
    [{toString(){throw new Error('must not coerce')}},{headers}],
    ['/blocked\0value'], ['bad\r\nvalue'], ['/😀'], [null], ['/',199], ['/',600],
    ['/',{headers:{x:'a\nb'}}], ['/',{statusText:'broken\rline'}]
  ]) {
    const result = await inspect(() => redirects.redirect(location,init))
    assert.deepEqual(result, await inspect(() => pinnedRedirects.createRedirectResponse(location,init)))
    if (!result.error) assert.equal(result.empty,true)
  }
  assert.deepEqual([...headers],before)
})

test('strict consumers narrow the local brand and reject unsupported interpolation and body types', () => {
  const files = new Map()
  for (const pin of [true,false]) {
    const path = resolve(import.meta.dirname, pin ? 'pin.mts' : 'local.mts').replaceAll('\\','/')
    const specifier = name => pin ? 'remix/' + name : '../src/' + name.replace('/','-') + '.js'
    const lines = [
      "import {html,isSafeHtml,type HtmlTemplateTag,type SafeHtml} from '" + specifier('html-template') + "'",
      "import {createHtmlResponse} from '" + specifier('response/html') + "'",
      "import {redirect,createRedirectResponse} from '" + specifier('response/redirect') + "'",
      'const tag:HtmlTemplateTag = html',
      'const leaf:SafeHtml = tag`<p>${[[1, null], true, "text", undefined]}</p>`',
      'const fragment:SafeHtml = tag.raw`${[leaf, [leaf]]}`',
      'declare const input:unknown',
      'if (isSafeHtml(input)) { const safe:SafeHtml = input; createHtmlResponse(safe) }',
      'const response:Response = createHtmlResponse(fragment,{status:201})',
      'createHtmlResponse(new Uint8Array(4)); createHtmlResponse(new Blob()); createHtmlResponse(new ReadableStream<Uint8Array>())',
      'const next:Response = redirect(new URL("https://example.test"), 303)',
      'createRedirectResponse("/next",{headers:{Location:"/override"}})',
      '// @ts-expect-error An ordinary string lacks the brand',
      'const forged:SafeHtml = "<p>"',
      '// @ts-expect-error Require a tagged call',
      'html("<em>")',
      '// @ts-expect-error Interpolations must be renderable values',
      'html`${[{key:"x"}]}`',
      '// @ts-expect-error Raw interpolation has the same input constraints',
      'html.raw`${1n}`',
      '// @ts-expect-error HTML streams carry bytes',
      'createHtmlResponse(new ReadableStream<string>())',
      '// @ts-expect-error HTML status needs a response initialiser',
      'createHtmlResponse("hello", 201)',
      '// @ts-expect-error A redirect needs a URL or string',
      'redirect({href:"/path"})',
      '// @ts-expect-error A numeric status is not a string',
      'createRedirectResponse("/next","303")'
    ]
    if (!pin) lines.push(
      'createHtmlResponse(leaf,{compatibility:"remix-3.5.0"})',
      '// @ts-expect-error Only the pinned finite profile is supported',
      'createHtmlResponse(leaf,{compatibility:"latest"})'
    )
    files.set(path,lines.join('\n'))
  }
  const options = {noEmit:true, strict:true, types:[], target:ts.ScriptTarget.ESNext,
    module:ts.ModuleKind.NodeNext, lib:['lib.esnext.d.ts','lib.dom.d.ts','lib.dom.iterable.d.ts']}
  const host = ts.createCompilerHost(options)
  const {readFile,fileExists} = host
  host.readFile = path => files.get(path) ?? readFile(path)
  host.fileExists = path => files.has(path) || fileExists(path)
  const program = ts.createProgram([...files.keys()],options,host)
  assert.deepEqual(ts.getPreEmitDiagnostics(program).map(d => ts.formatDiagnostic(d,host)),[])
})
