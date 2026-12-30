import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {resolve} from 'node:path'
import {beforeEach,test} from 'node:test'
import ts from 'typescript'
import * as pin from 'remix/file-storage/s3'
import * as local from '../src/file-storage-s3.js'

const partSize = 5 * 1024 * 1024
const options = {
  bucket:'catalogue',region:'ap-southeast-2',accessKeyId:'example',secretAccessKey:'fixture-only',
  endpoint:'https://fixture.invalid:9400/base///',sessionToken:'sample +/= token',partSize
}
const digest = bytes => createHash('sha256').update(bytes).digest('hex')

beforeEach(t => {
  t.mock.timers.enable({apis:['Date'],now:Date.UTC(2025,4,17,23,59,59)})
  t.mock.method(globalThis,'fetch',() => assert.fail('Unexpected network request'))
})

async function trace(api,config,operation,reply) {
  const requests = []
  const store = api.createS3FileStorage({...options,...config,async fetch(request) {
    assert.ok(request instanceof Request)
    if (api === local) assert.equal(request.redirect,'manual')
    const bytes = await request.bytes()
    requests.push({method:request.method,url:request.url,headers:Object.fromEntries(request.headers),
      length:bytes.length,hash:digest(bytes),xml:request.method === 'POST' ? new TextDecoder().decode(bytes) : undefined})
    return reply(request,new URL(request.url))
  }})
  let value, error
  try { value = await operation(store) }
  catch (e) {
    if (e.code === 'ERR_ASSERTION') throw e
    error = [e.name,e.message]
  }
  // Independent HEADs and part signatures can resolve in either order.
  requests.sort((a,b) => (a.url + a.method).localeCompare(b.url + b.method))
  return {requests,value,error}
}

async function pair(config,operation,reply) {
  const expected = await trace(pin,config,operation,reply)
  const actual = await trace(local,config,operation,reply)
  assert.deepEqual(actual,expected)
  return actual
}

async function snapshot(file) {
  assert.ok(file instanceof File)
  const {name,type,size,lastModified} = file
  const hash = digest(await file.bytes())
  assert.equal(digest(await file.bytes()),hash)
  return {name,type,size,lastModified,hash}
}

test('all six operations sign the exact pinned paths, metadata, body and gateway parameters', async t => {
  assert.deepEqual(Object.keys(local),Object.keys(pin))
  const key = "/folder !'()~*/x+%2F//☀ #?/"
  const file = new File(['a small file'],'🦀 & notes.txt',{type:'text/plain',lastModified:12.25})
  const metadata = {'x-amz-meta-file-name':encodeURIComponent(file.name),
    'x-amz-meta-file-last-modified':String(file.lastModified),'content-type':'TEXT/PLAIN'}
  for (const config of [
    {},{endpoint:undefined,sessionToken:undefined},{forcePathStyle:false},
    {endpoint:'https://fixture.invalid/gateway+alt/%7e/%2f/%C3%A9/?tenant=a%20b&flag&mode=~x%2f%26'},
    {endpoint:'https://fixture.invalid/base?max-keys=2&prefix=old&max-keys=9&custom=b&custom=c'}
  ]) {
    const result = await pair(config,async store => {
      assert.equal(await store.set(key,file),undefined)
      const stored = await snapshot(await store.put(key,file))
      assert.deepEqual(await snapshot(await store.get(key)),stored)
      assert.equal(await store.has(key),true)
      assert.deepEqual(await store.list({limit:0}),{files:[]})
      assert.deepEqual(await store.list({prefix:'x+ ☀',cursor:'&+= ~',limit:3}),{cursor:undefined,files:[{key:'x'}]})
      assert.equal(await store.remove(key),undefined)
      return stored
    },(request,url) => {
      if (url.searchParams.has('list-type')) return new Response('<Contents><Key>x</Key></Contents>')
      return new Response(request.method === 'GET' ? file : null,{headers:metadata})
    })
    assert.equal(result.requests.length,6)
    assert.deepEqual(result.value,await snapshot(file))
  }
  // A reused client must rotate its signing key on UTC date rollover.
  const store = local.createS3FileStorage({...options,fetch(request) {
    return new Response(request.headers.get('authorization'))
  }})
  for (let day = 17; day <= 18; day++) {
    const expected = await pin.createS3FileStorage({...options,fetch:request =>
      new Response(request.headers.get('authorization'))}).get(key)
    assert.equal(await (await store.get(key)).text(),await expected.text())
    t.mock.timers.tick(1000)
  }
})

test('listing cursors, fallback headers, missing objects and bounded metadata preserve input order', async () => {
  const page = '<IsTruncated>true</IsTruncated><NextContinuationToken>a&amp;b+==</NextContinuationToken>' +
    '<Contents><Key>folder%2Fgone</Key><Size>0x2A</Size><LastModified>2020-01-02T03:04:05Z</LastModified></Contents>' +
    '<Contents><Key>bad%ZZ</Key><Size>10</Size></Contents><Contents><Size>7</Size></Contents>' +
    '<Contents><Key>prefix%2F</Key></Contents>'
  const result = await pair({},async store => {
    const first = await store.list({includeMetadata:true})
    const next = await store.list({cursor:first.cursor})
    assert.equal(await store.get('gone'),null)
    assert.equal(await store.has('gone'),false)
    await store.remove('gone')
    return [first,next,await snapshot(await store.get('bad%ZZ'))]
  },(request,url) => {
    if (url.searchParams.has('continuation-token')) return new Response('<IsTruncated>false</IsTruncated>')
    if (url.searchParams.has('list-type')) return new Response(page)
    if (url.pathname.endsWith('gone')) return new Response(null,{status:404})
    if (url.pathname.endsWith('prefix')) return new Response()
    return new Response(request.method === 'GET' ? 'body' : null,{headers:{
      'x-amz-meta-file-name':'invalid%ZZ','x-amz-meta-file-last-modified':'0o777',
      'content-type':'Text/Plain;\tcharset=UTF-8','content-length':'1e3'
    }})
  })
  assert.equal(result.value[0].cursor,'a&b+==')
  assert.deepEqual(result.value[0].files.map(f => f.size),[42,1000,0])
  assert.equal(result.value[2].type,'')
  const blocked = Promise.withResolvers(), together = Promise.withResolvers(), seen = []
  let active = 0, peak = 0
  const store = local.createS3FileStorage({...options,metadataConcurrency:2,async fetch(request) {
    if (request.method === 'GET') return new Response(page)
    const path = new URL(request.url).pathname
    seen.push(path)
    peak = Math.max(peak,++active)
    if (active === 2) together.resolve()
    try {
      await together.promise
      if (path.endsWith('/gone')) {
        request.signal.addEventListener('abort',() => blocked.reject(request.signal.reason))
        return await blocked.promise
      }
      return new Response(null,{status:path.endsWith('/prefix') ? 403 : 200})
    } finally { active-- }
  }})
  await assert.rejects(store.list({includeMetadata:true}),/HEAD "prefix\/": 403/)
  assert.equal(peak,2)
  assert.equal(seen.length,3)
  assert.equal(active,0)
})

test('a failed second part interrupts a pending source read and releases the reader before returning', async () => {
  const reading = Promise.withResolvers()
  let pulls = 0, cancelled, aborted = 0
  const input = new ReadableStream({
    pull(controller) {
      if (++pulls <= 2) controller.enqueue(new Uint8Array(partSize))
      else reading.resolve()
    },
    cancel(reason) { cancelled = reason }
  },{highWaterMark:0})
  const store = local.createS3FileStorage({...options,async fetch(request) {
    const url = new URL(request.url)
    if (url.searchParams.get('partNumber') === '2') {
      await reading.promise
      return new Response(null,{status:403,statusText:'Forbidden'})
    }
    if (request.method === 'DELETE') aborted++
    return multipart(request,url)
  }})
  const upload = store.set('interrupt',{name:'input',type:'',lastModified:1,stream:() => input})
  await assert.rejects(upload,error => error === cancelled && /UploadPart 2 "interrupt": 403 Forbidden/.test(error.message))
  assert.equal(aborted,1)
  assert.equal(pulls,3)
  assert.equal(input.locked,false)
})

function onePass(lengths,fail) {
  let opened = false
  return {
    name:'upload-☀',type:'application/octet-stream',lastModified:234.5,
    get size() { assert.fail('The streaming upload has no known size') },
    stream() {
      assert.equal(opened,false)
      opened = true
      let index = 0
      return new ReadableStream({
        pull(controller) {
          if (index < lengths.length) controller.enqueue(new Uint8Array(lengths[index++]).fill(index))
          else if (fail) controller.error(new Error('input disconnected'))
          else controller.close()
        }
      },{highWaterMark:0})
    }
  }
}

function multipart(request,url) {
  if (url.searchParams.has('uploads')) return new Response('<UploadId>id&amp;+/=</UploadId>')
  const part = url.searchParams.get('partNumber')
  if (part) return new Response(null,{headers:{etag:'"part&<>' + part + '"'}})
  return new Response()
}

test('single-pass boundaries and ordered multipart XML match the pinned transport', async () => {
  for (const lengths of [[],[0,5,7],[partSize - 1,1],[partSize,1],[partSize - 1,partSize + 1,13]]) {
    const result = await pair({},async store => snapshot(await store.put('object',onePass(lengths))),multipart)
    assert.equal(result.error,undefined)
    assert.equal(result.value.size,lengths.reduce((sum,n) => sum + n,0))
    const xml = result.requests.find(r => r.xml)?.xml
    if (result.value.size > partSize) assert.match(xml,/&quot;part&amp;&lt;&gt;1&quot;/)
    else assert.equal(result.requests.length,1)
  }
  const blob = new File([new Uint8Array(partSize + 7)],'part.txt')
  const written = await pair({},store => store.set('blob',blob),multipart)
  assert.equal(written.error,undefined)
  assert.equal(written.requests.length,4)
})

test('failed parts, service errors and interrupted streams never report a successful write', async () => {
  const file = new File([new Uint8Array(partSize + 1)],'upload')
  for (const mode of ['id','etag','embedded','transport','service','abort']) {
    const result = await pair({},store => store.set('object',file),(request,url) => {
      const part = url.searchParams.get('partNumber')
      if (mode === 'id' && url.searchParams.has('uploads')) return new Response('<Reply/>')
      if (mode === 'etag' && part === '2') return new Response()
      if ((mode === 'transport' || mode === 'abort') && part === '2') throw new Error('part failed')
      if (mode === 'abort' && request.method === 'DELETE') throw new Error('abort failed')
      if (request.method === 'POST' && url.searchParams.has('uploadId')) {
        if (mode === 'embedded') return new Response('<Error><Message>lost &amp; retry</Message></Error>')
        if (mode === 'service') return new Response('<Message>failed</Message>',{status:503,statusText:'Retry later'})
      }
      return multipart(request,url)
    })
    assert.ok(result.error)
    assert.equal(result.requests.filter(r => r.method === 'DELETE').length,mode === 'id' ? 0 : 1)
  }
  const interrupted = await trace(local,{},store => store.set('one',onePass([partSize,partSize],true)),multipart)
  assert.equal(interrupted.error[1],'input disconnected')
  assert.equal(interrupted.requests.filter(r => r.method === 'DELETE').length,1)
  const namespaced = (request,url) => request.method === 'POST' && url.searchParams.has('uploadId') ?
    new Response('<Error xmlns="urn:example"><Code>Failed</Code></Error>') : multipart(request,url)
  assert.equal((await trace(pin,{},store => store.set('one',file),namespaced)).error,undefined)
  const rejected = await trace(local,{},store => store.set('one',file),namespaced)
  assert.match(rejected.error[1],/CompleteMultipartUpload "one": Failed/)
  assert.equal(rejected.requests.filter(r => r.method === 'DELETE').length,1)
})

test('strict input validation and byte limits protect bucket roots, credentials and streaming sources', async () => {
  for (const api of [pin,local]) {
    for (const partSize of [-1,5 * 1024 * 1024 - 1,5 * 1024 * 1024 + 0.5]) {
      assert.throws(() => api.createS3FileStorage({...options,partSize}),/partSize must be an integer/)
    }
    const store = api.createS3FileStorage({...options,fetch:assert.fail})
    for (const key of ['', '.', '../bad','a/./b','a/../b']) {
      await assert.rejects(store.get(key),/Invalid S3 object key/)
      await assert.rejects(store.remove(key),/Invalid S3 object key/)
    }
  }
  for (const config of [{accessKeyId:'fixture\r\n'},{sessionToken:'fixture\0'},
    {endpoint:'file:///fixture'},{endpoint:'https://user:fixture@host.invalid/'},{endpoint:'https://host.invalid/#'},
    {bucket:'../fixture'},{bucket:'..'},{forcePathStyle:false,bucket:'with space'},
    {region:'a/b'},{metadataConcurrency:0},{maxParts:0},{maxUploadBytes:-1}]) {
    assert.throws(() => local.createS3FileStorage({...options,...config}),
      error => !error.message.includes('fixture') && (error instanceof TypeError || error instanceof RangeError))
  }
  const store = local.createS3FileStorage({...options,maxUploadBytes:3,fetch:assert.fail})
  await assert.rejects(store.set('///',onePass([1])),/a write needs an object path/)
  await assert.rejects(store.remove('/'),/a delete needs an object path/)
  await assert.rejects(store.set('small',new File(['long'],'known')),/exceeds configured limit/)
  await assert.rejects(store.set('small',onePass([2,2])),/exceeds configured limit/)
  const limited = await trace(local,{maxParts:2},
    store => store.put('one',onePass([partSize,partSize,1])),multipart)
  assert.match(limited.error[1],/exceeds configured limit/)
  assert.equal(limited.requests.filter(r => r.method === 'DELETE').length,1)
  for (const mode of ['control','declared','observed']) {
    let cancelled = false
    const limited = local.createS3FileStorage({...options,maxControlBytes:3,maxDownloadBytes:3,fetch:() =>
      new Response(new ReadableStream({
        start(controller) { controller.enqueue(new Uint8Array(4)) },
        cancel() { cancelled = true }
      }),{headers:mode === 'declared' ? {'content-length':'4'} : {}})
    })
    await assert.rejects(mode === 'control' ? limited.list() : limited.get('key'),/limit reached/)
    assert.equal(cancelled,true)
  }
})

test('slash trimming preserves interior runs and one-pass metadata cannot hide line breaks', async () => {
  const run = '/'.repeat(32768)
  const key = run + 'prefix' + run + 'suffix' + run
  const result = await trace(local,{},store => store.has(key),() => new Response())
  assert.equal(result.value,true)
  assert.equal(new URL(result.requests[0].url).pathname,'/base/catalogue/prefix' + run + 'suffix')
  const upload = {name:'a',lastModified:7,type:'text/plain\r\n',stream:assert.fail}
  const store = local.createS3FileStorage({...options,fetch:assert.fail})
  await assert.rejects(store.set('one',upload),/invalid S3 upload header/)
  await assert.rejects(store.put('two',{...upload,type:'',lastModified:'7\n'}),/invalid S3 upload header/)
  const normalised = await trace(pin,{},store => store.set('one',{
    ...upload,stream:() => new Blob(['a']).stream()
  }),() => new Response())
  assert.equal(normalised.requests[0].headers['content-type'],'text/plain')
})

test('the two public declaration roles infer metadata conditionally and require signing credentials', () => {
  const files = new Map()
  for (const pinned of [true,false]) {
    const path = resolve(import.meta.dirname,pinned ? 'pin.mts' : 'local.mts').replaceAll('\\','/')
    const storage = pinned ? 'remix/file-storage/s3' : '../src/file-storage-s3.js'
    files.set(path,[
      "import {createS3FileStorage,type S3FileStorageOptions} from '" + storage + "'",
      'const config:S3FileStorageOptions={accessKeyId:"demo",secretAccessKey:"fixture",region:"a",bucket:"b",',
      ' endpoint:"https://example.test",forcePathStyle:true,sessionToken:"token",fetch,partSize:5242880}',
      'const store=createS3FileStorage(config)',
      'const file:File|null=await store.get("key")',
      'const size:number=(await store.list({includeMetadata:true})).files[0].size',
      'const returned:File=await store.put("key",new File([],"file"))',
      '// @ts-expect-error Key-only listings have no size',
      'const missing=(await store.list({includeMetadata:false})).files[0].size',
      '// @ts-expect-error The secret is required',
      'createS3FileStorage({accessKeyId:"demo",region:"a",bucket:"b"})',
      '// @ts-expect-error A Blob is not a File',
      'store.set("x",new Blob())',
      pinned ? '' : 'createS3FileStorage({...config,maxControlBytes:512,maxDownloadBytes:42,maxUploadBytes:55,maxParts:1,metadataConcurrency:4})'
    ].join('\n'))
  }
  const options = {strict:true,noEmit:true,types:[],target:ts.ScriptTarget.ESNext,
    module:ts.ModuleKind.NodeNext,lib:['lib.esnext.d.ts','lib.dom.d.ts','lib.dom.iterable.d.ts']}
  const host = ts.createCompilerHost(options)
  const {fileExists,readFile} = host
  host.fileExists = path => files.has(path) || fileExists(path)
  host.readFile = path => files.get(path) ?? readFile(path)
  const program = ts.createProgram([...files.keys()],options,host)
  assert.deepEqual(ts.getPreEmitDiagnostics(program).map(d => ts.formatDiagnostic(d,host)),[])
})
