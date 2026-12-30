import {test} from 'node:test'
import assert from 'node:assert/strict'
import * as pinned from 'remix/component'
import {jsx} from 'remix/component/jsx-runtime'
import {renderToString} from 'remix/component/server'
import * as local from '../src/component.js'
import {jsx as h} from '../src/jsx-runtime.js'
import {renderToString as render} from '../src/component-server.js'

function contracts({on,ref,attrs,css,link,createMixin}){
  const fn=()=>{}, data={title:'hello'}
  const plain=()=>fn, frozen=Object.freeze(()=>fn)
  const wrapped=createMixin(plain,{ssr:false}), reusable=createMixin(plain)
  const out={}
  for(const [name,factory,args] of [
    ['on',on,['click',fn]],['capture',on,['change',fn,true]],['ref',ref,[fn]],
    ['defaults',attrs,[data]],['style',css,[data]],['link',link,['/albums']],
    ['link-options',link,['/next',data]],['custom',reusable,[data,fn]],
    ['client',wrapped,[]],['frozen',createMixin(frozen),[data]]
  ]){
    const desc=factory(...args)
    out[name]=[Object.keys(desc),typeof desc.type,desc.type===factory(...args).type,
      desc.type===plain,desc.type===frozen,desc.type?.__rmxMixinSsr,
      desc.args?.map(value=>value===undefined?'undefined':args.indexOf(value))]
  }
  return out
}
test('public descriptors preserve argument references, type identity and server opt-outs',()=>{
  const expected=contracts(pinned)
  assert.equal(expected.custom[3],true)
  assert.equal(expected.client[5],false)
  assert.deepEqual(contracts(local),expected)
})

async function server(api,h,render){
  const log=[]
  const apply=api.createMixin((handle,tag)=>{
    log.push([tag,typeof handle.element,handle.element.__rmxMixinElementType])
    return label=>h(handle.element,{'data-name':label})
  })
  const skip=api.createMixin(()=>{throw Error('client setup executed')},{ssr:false})
  const data={role:'note'}
  const custom=apply('a')
  const props={mix:[{...api.attrs(data)},{...custom,args:['b']},{...api.css({color:'blue'})},
    {...skip()},{type:(handle)=>title=>h(handle.element,{title}),args:['done']}],children:'body'}
  const html=await render(h('div',props),{onError:error=>log.push(error.message)})
  return {html,log}
}
test('spread descriptors, callable host elements and hand-built descriptors compose on the server',async()=>{
  const expected=await server(pinned,jsx,renderToString)
  assert.match(expected.html,/data-name="b"/)
  assert.match(expected.html,/title="done"/)
  assert.deepEqual(await server(local,h,render),expected)
})
