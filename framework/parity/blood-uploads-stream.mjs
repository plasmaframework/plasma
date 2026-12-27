// Development-only oracles. Use a fresh private directory for each invocation.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import { parseFormData } from 'remix/form-data-parser'
import { parseFormData as streamFormData } from 'remix/form-data-parser/future'
import { createFsFileStorage } from 'remix/file-storage/fs'

for (const [pkg,version] of Object.entries({
  remix:'3.5.0', '@remix-run/form-data-parser':'1.1.3',
  '@remix-run/multipart-parser':'1.1.3', '@remix-run/file-storage':'1.0.3',
})) {
  const manifest = new URL('./node_modules/'+pkg+'/package.json',import.meta.url)
  assert.equal(JSON.parse(readFileSync(manifest)).version,version)
}

const limits = { maxFiles:2, maxParts:5, maxHeaderSize:180, maxFileSize:32, maxTotalSize:50 }
const boundary = 'Parcel-key'
const field = key=>'Content-Disposition: form-data; name="'+key+'"'
const part = (header,value)=>Buffer.concat([Buffer.from(header+'\r\n\r\n'),Buffer.from(value)])
const text = (key,value)=>part(field(key),value)
const file = (name,value,more='')=>part(field('files')+'; filename="'+name+'"'+more,value)
const body = (...parts)=>Buffer.concat([
  ...parts.flatMap(p=>[Buffer.from('--'+boundary+'\r\n'),p,Buffer.from('\r\n')]),
  Buffer.from('--'+boundary+'--\r\n'),
])
const binary = file('../a;é.bin',[0,255,0,128,13,10],'\r\ncontent-type: Application/X-FILE; format=binary')
const cases = [
  ['repeated',body(text('note','🍋 München'),binary,text('note','second'),file('zero',''))],
  ['extended',body(file('fallback','notes',"; filename*=UTF-8''caf%C3%A9%2B.txt"))],
  ['partial markers', body(file('a','x\r\n--Parce\r\n--Parcel-kex\r\n-'))],
  ['bom',body(text('note','\uFEFFไทย'))],
  ['blank',body(file('',''))],
  ['empty batch',body()],
  ['file maximum',body(file('limit','f'.repeat(32)))],
  ['file excess',body(file('excess','f'.repeat(33)))],
  ['aggregate maximum',body(file('file','1'.repeat(32)),text('note','2'.repeat(18)))],
  ['aggregate excess',body(file('file','1'.repeat(32)),text('note','2'.repeat(19)))],
  ['unnamed counts',body(file('file','1'.repeat(31)),part('X-Extra: Y','2'.repeat(20)))],
  ['file count',body(binary,binary,binary)],
  ['part count',body(...Array(6).fill(text('note','')))],
  ['oversized header',body(part(field('note')+'\r\nX-Test: '+'1'.repeat(181),'v'))],
  ['malformed UTF-8',body(text('note',[0xed,0xa0,0x80]))],
  ['missing end',body(binary).subarray(0,-4)],
  ['incomplete delimiter',body(binary).subarray(0,-1)],
  ['damaged suffix',body(file('sample','a\r\n--Parcel-key?'))],
]
const failures = {
  MaxHeaderSizeExceededError:'Part headers too large', MaxFilesExceededError:'Too many files',
  MaxFileSizeExceededError:'Part too large', MaxPartsExceededError:'Too many parts',
  MaxTotalSizeExceededError:'Form too large',
}
async function run(parse,bytes,step) {
  const source = new ReadableStream({
    start(controller) {
      for (let i=0;i<bytes.length;i+=step) controller.enqueue(bytes.subarray(i,i+step))
      controller.close()
    }
  })
  const request = new Request('http://local.invalid/receive', {method:'POST',duplex:'half',body:source,
    headers:{'Content-Type':'multipart/form-data; boundary="'+boundary+'"'}})
  try {
    const values = await parse(request,limits,async upload => {
      const data = []
      for await (const chunk of upload.stream()) data.push(chunk)
      const copy = new File(data,upload.name,{type:upload.type})
      assert.equal(upload.size,copy.size)
      return copy
    })
    const parts = []
    for (const [field,value] of values) {
      if (typeof value === 'string') parts.push({field,kind:'text',name:'',media:'',data:value})
      else parts.push({field,kind:'file',name:value.name,media:value.type,data:Buffer.from(await value.arrayBuffer()).toString('hex')})
    }
    return {status:200, result:{method:'POST',parts}}
  } catch (error) {
    if (failures[error.name]) return {status:413,result:failures[error.name]}
    if (error.name==='FormDataParseError' || error instanceof TypeError) return {status:400,result:'Invalid multipart form'}
    throw error
  }
}
const multipart = []
for (const [label,data] of cases) {
  const expected = await run(parseFormData,data,data.length)
  for (const step of [1,7,29]) {
    assert.deepEqual(await run(streamFormData,data,step),expected,label+' at chunk size '+step)
  }
  multipart.push({label,hex:data.toString('hex'),media:'multipart/form-data; boundary="'+boundary+'"',...expected})
}

const dir = await mkdtemp(join(process.argv[2],'reference-'))
const store = createFsFileStorage(dir)
const key = '../../folder/étude?x=1'
const original = new File([new Uint8Array([0,255,3])],'../blob.bin',{type:'APPLICATION/OCTET-STREAM',lastModified:123456})
const describe = async file => !file ? null : {name:file.name,media:file.type,
  size:file.size,modified:file.lastModified,data:Buffer.from(await file.arrayBuffer()).toString('hex')}
const missing = await store.get(key)
const saved = await describe(await store.put(key,original))
const has = await store.has(key)
await assert.rejects(store.put(key,{...original,async *stream() {
  yield new Uint8Array([3,4,5])
  throw Error('Interrupted')
}}),/Interrupted/)
const retained = await describe(await store.get(key))
assert.deepEqual(retained,saved)
const afterRestart = await describe(await createFsFileStorage(dir).get(key))
await store.set(key,new File(['書'],'a.txt',{type:'text/plain',lastModified:234567}))
const replacement = await describe(await store.get(key))
for (const k of ['set/one','set/two','set/three','other']) await store.set(k,original)
const ids = []
let cursor
do {
  const page = await store.list({prefix:'set/',limit:2,cursor,includeMetadata:true})
  assert.ok(page.files.every(row=>row.size===original.size && row.name===original.name && row.type===original.type))
  ids.push(...page.files.map(row=>row.key))
  cursor = page.cursor
} while (cursor && ids.length < 8)
await store.remove(key)
await store.remove(key)
const removed = !await store.has(key)
const storage = {missing,saved,has,retained,afterRestart,replacement,ids:ids.sort(),removed}
assert.equal(removed,true)
assert.deepEqual(ids,['set/one','set/three','set/two'])
console.log(JSON.stringify({multipart,storage}))
