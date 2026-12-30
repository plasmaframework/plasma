import {test} from 'node:test'
import assert from 'node:assert/strict'
import {local,pinned,requireAt} from './ui-fixture.mjs'
import {abortModes,api,document,handoff,heads,independentAbort} from './render-recheck.mjs'

const load=dir=>api(requireAt(dir),dir===pinned?'remix':'plasma')

test('independent lookup cancellation preserves live sibling templates and reports only to the owner',async()=>{
  for(const mode of abortModes){
    const expected=await independentAbort(load(pinned),mode)
    const reason=['lookup stopped',true]
    assert.equal(expected.aborted,mode==='parent')
    assert.deepEqual(expected.errors,mode==='nested'||mode==='parent'?[]:[reason])
    if(mode==='blocking'||mode==='manifest'||mode==='parent')assert.deepEqual(expected.failure,reason)
    else{
      assert.equal(expected.html.match(/<template /g).length,1)
      assert.ok(expected.html.endsWith(`<template id="FRAME${mode==='nested'?2:1}">Ready<!--rmx:template-end--></template>`))
    }
    assert.deepEqual(await independentAbort(load(local),mode),expected,mode)
  }
})

test('a consumed first shell error still gates the original response',async()=>{
  for(const bad of [true,false])for(const replace of [false,true]){
    const expected=await handoff(load(pinned),bad,replace)
    if(bad&&!replace)assert.equal(expected.error,'Frame response must be HTML')
    else assert.equal(expected.status,replace?202:200)
    assert.deepEqual(await handoff(load(local),bad,replace),expected)
  }
})

test('render options merge managed, discovered and inert head content under the document nonce',async()=>{
  for(const input of heads){
    const expected=await document(load(pinned),input)
    assert.deepEqual(expected.sources,['file:///card.js'])
    if(expected.error){
      assert.deepEqual(expected.errors,[expected.error])
    }else{
      assert.equal(expected.head.match(/data-rmx-module-preload/g).length,2)
      assert.match(expected.head,/<meta name="rmx-nonce" content="" nonce="shared">/)
      if(input.container)assert.match(expected.head,/data-rmx-import-map[^>]*>.*"card":"\/card.js"/)
    }
    assert.deepEqual(await document(load(local),input),expected,JSON.stringify(input))
  }
})

test('managed entries finalise after asset resolution, with conflicts reaching the shell check',async()=>{
  for(const field of ['imports','scopes','integrity'])for(const mode of ['add','remove','conflict']){
    const values=url=>field==='scopes'?{'/x/':{card:url}}:{card:url}
    const input={
      managed:{[field]:mode==='remove'?values('/old.js'):{}},
      discovered:{[field]:values('/card.js')},
      change(map){
        if(mode==='remove')delete map[field]
        else if(mode==='add')map[field]={extra:field==='scopes'?{card:'/extra.js'}:'/extra.js'}
        else map[field]=values('/conflict.js')
      },
    }
    const expected=await document(load(pinned),input)
    if(mode==='conflict'){
      assert.match(expected.error,/Conflicting framework import map/)
      assert.deepEqual(expected.errors,[expected.error])
    }else{
      assert.match(expected.head,/\/card.js/)
      if(mode==='add')assert.match(expected.head,/\/extra.js/)
      else assert.doesNotMatch(expected.head,/\/old.js/)
    }
    assert.deepEqual(await document(load(local),input),expected,field+' '+mode)
  }
})

test('a late malformed address cannot bypass managed map validation',async()=>{
  const input={managed:{imports:{}},discovered:{},change(map){map.imports.card=42}}
  // The pin validates before the asset lookup only, so the invalid late
  // address reaches the inline script. Plasma also checks at commit time.
  assert.match((await document(load(pinned),input)).head,/"card":42/)
  const actual=await document(load(local),input)
  assert.equal(actual.error,'ImportMap value must be a valid import map')
  assert.deepEqual(actual.errors,[actual.error])
})
