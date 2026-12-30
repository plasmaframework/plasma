// Compare the actual public entry points as well as the bundled browser fixtures.
// The Blood consumer supplies its catalogue under ./src in a private directory.
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
import * as maps from 'remix/multiple-import-maps-polyfill'
import * as spa from 'remix/spa'
import * as component from 'remix/component'
import * as refresh from 'remix/component/dev/refresh'
import * as browser from 'remix/component-hmr/runtime/browser'
import * as server from 'remix/component-hmr/runtime/server'
import * as assertions from 'remix/assert'

const load=name=>import(pathToFileURL(resolve('src',name+'.js')))
for(const [name,reference] of Object.entries({
  'import-maps':maps,spa,component,refresh,'hot-browser':browser,'hot-server':server,assert:assertions
})){
  const actual=await load(name)
  for(const key of Object.keys(reference)){
    assert(key in actual,name+' has no '+key)
    assert.equal(typeof actual[key],typeof reference[key],name+'.'+key)
    if(key.startsWith('__componentHmr')){
      assert.deepEqual(Object.keys(actual[key]).sort(),Object.keys(reference[key]).sort())
    }
  }
}
const actual=await load('assert')
for(const [from,to] of [[assertions,actual],[actual,assertions]]){
  const matcher=from.expect.objectContaining({artist:{name:'Brian'}})
  to.expect({artist:{name:'Brian',role:'producer'}}).toEqual(matcher)
  assert.throws(()=>to.expect({artist:{name:'Tulsi'}}).toEqual(matcher))
}
const exercise=(lib)=>{
  const record=[],bindings=new Map()
  const ctx={request:new Request('https://solar.invalid/'),set(key,val,options){
    bindings.set(key,val)
    this[options.property]=val
  }}
  const next=()=>{record.push('next');return 123}
  assert.equal(lib.render((node,ctx)=>{record.push([ctx.request.method,node]);return node})(ctx,next),123)
  assert.equal(Array.from(bindings.values())[0],ctx.render)
  assert.throws(()=>ctx.render('Album'), /can only be used in a browser/)
  return record
}
assert.deepEqual(exercise(await load('spa')),exercise(spa))
console.log('Public application modules, shared matcher keys and browser-only rendering checked')
