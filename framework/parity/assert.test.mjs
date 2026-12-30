import {test} from 'node:test'
import {runInNewContext} from 'node:vm'
import {deepStrictEqual,strictEqual} from 'node:assert'
import * as remix from 'remix/assert'
import * as plasma from '../src/assert.js'
import {outcomes} from './assertions.mjs'

test('public assertion and matcher surfaces',()=>{
  const keys=x=>Object.keys(x).sort()
  deepStrictEqual(keys(plasma),keys(remix))
  deepStrictEqual(keys(plasma.default),keys(remix.default))
  strictEqual(plasma.default,plasma.ok)
  strictEqual(plasma.assert,plasma.ok)
  for(const key of [null,'not','resolves','rejects']){
    const get=a=>keys(key?a.expect(0)[key]:a.expect(0))
    deepStrictEqual(get(plasma),get(remix))
  }
})
test('differential assertion outcomes and diagnostics',async()=>{
  const ref=await outcomes(remix,runInNewContext('globalThis'))
  const actual=await outcomes(plasma,runInNewContext('globalThis'))
  strictEqual(ref.length,903)
  console.log(ref.length,'assertions compared')
  const diff=ref.flatMap((r,i)=>JSON.stringify(r)===JSON.stringify(actual[i])?[]:[[i,r,actual[i]]])
  if(diff.length) console.log(diff.length,'differences',JSON.stringify(diff.slice(0,5)))
  deepStrictEqual(diff.slice(0,1),[])
  strictEqual(actual.length,ref.length)
})
