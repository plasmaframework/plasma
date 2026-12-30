// This oracle can only talk to the disposable loopback bucket from tests/s3.py.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {AwsClient} from 'aws4fetch'
import {createS3FileStorage} from 'remix/file-storage/s3'

const version = name => JSON.parse(readFileSync(new URL('./node_modules/'+name+'/package.json', import.meta.url))).version
assert.equal(version('remix'),'3.5.0')
assert.equal(version('@remix-run/file-storage-s3'),'1.1.3')
const {PLASMA_TEST_S3:endpoint, PLASMA_TEST_ACCESS:accessKeyId, PLASMA_TEST_SECRET:secretAccessKey} = process.env
assert.match(endpoint,/^https?:\/\/127\.0\.0\.1:\d+$/)
if (endpoint.startsWith('https:')) {
  assert.ok(process.env.PLASMA_TEST_CA)
  assert.equal(process.env.NODE_EXTRA_CA_CERTS,process.env.PLASMA_TEST_CA)
}
assert.ok(accessKeyId && secretAccessKey)
const [mode,bucket] = process.argv.slice(2)
assert.match(bucket,/^plasma-(oracle|native)$/)
const partSize = 5*1024*1024, region = 'us-east-1'
const clock = 1712345678901
const wire = []
async function send(request) {
  const url = new URL(request.url)
  assert.equal(url.origin,endpoint)
  assert.ok(url.pathname === '/'+bucket || url.pathname.startsWith('/'+bucket+'/'))
  const body = request.body ? await request.bytes() : undefined
  wire.push([request.method,[...url.searchParams.keys()].sort().join(','),body?.length,url.searchParams.get('partNumber')])
  return fetch(url,{method:request.method,headers:request.headers,body,
    redirect:'error',signal:AbortSignal.timeout(15000)})
}
const config = {accessKeyId,secretAccessKey,region,endpoint,bucket,partSize,fetch:send}
const store = createS3FileStorage(config)
const admin = new AwsClient({accessKeyId,secretAccessKey,region,service:'s3'})
async function request(method,query='') {
  const response = await send(await admin.sign(endpoint+'/'+bucket+query,{method}))
  assert.equal(response.ok,true,method+' status '+response.status)
  return response.text()
}

const key = 'works/A+?%#β.txt'
const spaced = 'odd/space + plus.txt'
const large = 'works/long.bin'
const empty = 'works/zero.txt'
const file = (data,name,type='text/plain') => new File([data],name,{type,lastModified:clock})
const hash = async blob => createHash('sha256').update(await blob.bytes()).digest('hex')
const meta = item => ({key:item.key,name:item.name,media_type:item.type,size:item.size,last_modified:item.lastModified})
async function inspect() {
  const odd = await store.list({prefix:'odd/'})
  assert.deepEqual(odd.files.map(f=>f.key),['odd/space+++plus.txt'])
  assert.equal(await store.has(odd.files[0].key),false)
  assert.equal(await (await store.get(spaced)).text(),'spaces')
  const files = []
  let cursor, pages=0
  do {
    const next = await store.list({prefix:'works/',limit:2,cursor,includeMetadata:true})
    cursor = next.cursor
    pages++
    files.push(...next.files.map(meta))
    assert.ok(pages<=3)
  } while (cursor)
  assert.deepEqual(files.map(f=>f.key),[key,large,empty])
  assert.equal(pages,2)
  const objects = []
  for (const record of files) {
    const body = await store.get(record.key)
    assert.notEqual(body,null)
    assert.equal(body.name,record.name)
    assert.equal(body.type,record.media_type)
    assert.equal(body.lastModified,record.last_modified)
    assert.equal(body.size,record.size)
    objects.push(await hash(body))
  }
  assert.equal((await store.list({limit:0})).files.length,0)
  assert.equal((await store.list({prefix:'works/no matches'})).files.length,0)
  assert.equal(await store.has(large),true)
  assert.equal(await store.has('missing'),false)
  assert.equal(await store.get('missing'),null)
  const unnamed = await store.get('other/untitled')
  assert.equal(unnamed.name,'untitled')
  assert.equal(await unnamed.text(),'untitled')
  return {files,objects,listed:odd.files[0].key,
    unnamed:{name:unnamed.name,type:unnamed.type,hash:await hash(unnamed)}}
}
// An intermediary can stream the GET without a length. The metadata probe
// can race a delete between LIST and HEAD. Pin both results independently.
if (mode === 'compat') {
  let store = createS3FileStorage({...config, fetch(req) {
    let url = new URL(req.url)
    if (req.method === 'HEAD') {
      return new Response(null,{status:url.pathname.endsWith('/gone') ? 404 : 200})
    }
    if (url.searchParams.get('list-type') === '2') {
      return new Response('<ListBucketResult><IsTruncated>false</IsTruncated>' +
        '<Contents><Key>archive%2Flive</Key><Size>6</Size><LastModified>1994-11-06T08:49:37Z</LastModified></Contents>' +
        '<Contents><Key>archive%2Fgone</Key><Size>12</Size><LastModified>1994-11-06T08:49:37Z</LastModified></Contents>' +
        '</ListBucketResult>')
    }
    let data = new ReadableStream({start(controller){
      for (let part of ['leg','acy']) controller.enqueue(new TextEncoder().encode(part))
      controller.close()
    }})
    return new Response(data,{headers:{'Last-Modified':'Sun, 06 Nov 1994 08:49:37 GMT','Content-Type':'Image/JPEG'}})
  }})
  const key = 'archive/live'
  let file = await store.get(key)
  let files = (await store.list({prefix:'archive/', includeMetadata:true})).files.map(meta)
  assert.deepEqual(files.map(item=>item.size),[6,12])
  assert.equal(file.size,6)
  assert.equal(file.type,"image/jpeg")
  console.log(JSON.stringify({has:await store.has(key),files,hash:await hash(file),type:file.type}))
}
if (mode === 'lost') {
  const observed = {}
  for (const key of ['lost-put','lost-final','lost-final-cleanup']) {
    const calls = observed[key] = []
    const failed = createS3FileStorage({...config,async fetch(request) {
      const query = new URL(request.url).searchParams
      calls.push(request.method)
      await request.arrayBuffer()
      if (query.has('uploads')) return new Response('<InitiateMultipartUploadResult><UploadId>x</UploadId></InitiateMultipartUploadResult>')
      if (query.has('partNumber')) return new Response(null,{headers:{etag:'"ok"'}})
      if (request.method === 'DELETE') return new Response(null,{status:key.endsWith('cleanup') ? 500 : 404})
      throw TypeError('lost reply')
    }})
    await assert.rejects(failed.set(key,file(key==='lost-put'?'draft':new Uint8Array(partSize+37),'test')),/lost reply/)
    assert.deepEqual(calls,key==='lost-put'?['PUT']:['POST','PUT','PUT','POST','DELETE'])
  }
  console.log(JSON.stringify(observed))
}
if (mode === 'init' || mode === 'oracle') await request('PUT')
if (mode === 'oracle') {
  for (const invalid of ['', 'folder/../name', './x','a/.']) {
    await assert.rejects(store.has(invalid),TypeError)
  }
  assert.throws(()=>createS3FileStorage({...config,partSize:partSize-1}),RangeError)
  await store.remove('missing')
  const first = await store.put(key,file('draft','early.txt'))
  assert.equal(await first.text(),'draft')
  await store.set(key,file('Ocean ☁\n','Résumé (1).txt'))
  await store.set(empty,file('','blank.txt'))
  await store.set(spaced,file('spaces','odd.txt'))
  const original = await store.put('other/untitled',file('untitled','',''))
  assert.deepEqual([original.name,original.type,await original.text()],['','','untitled'])
  await store.set('other/filtered',file('skip','other.txt'))
  await store.set(large,file(new Uint8Array(partSize+37).fill(97),'samples.bin','application/octet-stream'))
  // Independent HTTP requests may arrive in either order. Validate the
  // number and exact size together, then verify the reassembled digest.
  const parts = wire.filter(([,q])=>q==='partNumber,uploadId').map(([,,len,n])=>[n,len])
  assert.deepEqual(parts.sort(([a],[b])=>Number(a)-Number(b)),[['1',partSize],['2',37]])
  let part=0
  const broken = createS3FileStorage({...config,fetch(req) {
    const parameters = new URL(req.url).searchParams
    if (parameters.has('partNumber') && ++part === 2) return new Response('Interrupted',{status:503})
    return send(req)
  }})
  await assert.rejects(broken.set('works/aborted',file(new Uint8Array(partSize+7),'stop')))
  assert.equal(part,2)
  assert.ok(wire.some(([method,parameters])=>method==='DELETE'&&parameters==='uploadId'))
  await store.set('works/deleted',file('temporary','discard.txt'))
  await store.remove('works/deleted')
  assert.equal(await store.has('works/deleted'),false)
}
if (mode === 'oracle' || mode === 'inspect') {
  assert.doesNotMatch(await request('GET','?uploads='),/<Upload>/)
  console.log(JSON.stringify(await inspect()))
} else if (!['init','compat','lost'].includes(mode)) throw Error('Expected init, oracle, inspect, compat or lost')
