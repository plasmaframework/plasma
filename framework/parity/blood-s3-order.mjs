import assert from 'node:assert/strict'
import {test} from 'node:test'
import {pinned,local,requireAt} from './ui-fixture.mjs'
import {setImmediate as nextTurn} from 'node:timers/promises'

const size = 5 * 1024 * 1024

async function interleave(root,firstFails) {
  const {createS3FileStorage} = requireAt(root)((root===local?'plasma':'remix')+'/file-storage/s3')
  const first = Promise.withResolvers(), second = Promise.withResolvers(), release = Promise.withResolvers()
  const trace = [], sizes = []
  const store = createS3FileStorage({endpoint:'https://fixture.invalid',region:'test',bucket:'files',
    accessKeyId:'example',secretAccessKey:'fixture-only',partSize:size,async fetch(request){
      const query = new URL(request.url).searchParams
      if (query.has('uploads')) return new Response('<UploadId>batch</UploadId>')
      if (request.method==='DELETE') {
        trace.push('abort')
        return new Response(null,{status:204})
      }
      const part = query.get('partNumber')
      assert(['1','2'].includes(part))
      sizes[Number(part)-1] = (await request.bytes()).length
      if (part === '1') {
        first.resolve()
        await release.promise
        trace.push('first')
        if (firstFails) throw Error('first part interrupted')
        return new Response(null,{headers:{ETag:'"first"'}})
      }
      trace.push('second')
      second.resolve()
      return new Response()
    }})
  const result = store.set('notes',new File([new Uint8Array(size+17)],'two')).then(
    ()=>assert.fail('Expected a failed write'),error=>error.message)
  try {
    await Promise.all([first.promise,second.promise])
    await nextTurn()
    assert.deepEqual(trace,['second'])
  } finally { release.resolve() }
  return {trace,sizes,error:await result}
}

test('multipart errors settle in part order before a single abort',{timeout:10000},async()=>{
  for(const firstFails of [true,false]){
    const expected = await interleave(pinned,firstFails)
    assert.deepEqual(expected.trace,['second','first','abort'])
    assert.deepEqual(expected.sizes,[size,17])
    assert.match(expected.error,firstFails?/first part interrupted/:/missing ETag/)
    assert.deepEqual(await interleave(local,firstFails),expected)
  }
})
