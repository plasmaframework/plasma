import test from 'node:test'
import assert from 'node:assert/strict'
import * as component from '../src/component.js'
import {jsx,Fragment} from '../src/jsx-runtime.js'
import {renderToString} from '../src/component-server.js'
import {cases} from './server-components.mjs'
import expected from './server-components.json' with {type:'json'}
import styles from './styles.json' with {type:'json'}

test('the local renderer matches every captured CSS response',async()=>{
  assert.equal(styles.length,92)
  for(const {mixins,nonce,html} of styles){
    const node=jsx('div',{className:'card',mix:mixins.map(component.css),children:'ok'})
    assert.equal(await renderToString(node,{nonce}),html)
  }
})

test('invalid host names and attribute delimiters cannot introduce markup',async()=>{
  await assert.rejects(renderToString(jsx('div id="bad"',{})),/Invalid host/)
  assert.equal(await renderToString(jsx('div',{'a b':'bad','"':'bad',onload:'bad',title:'ok'})), '<div title="ok"></div>')
})

test('server components execute with pinned provider, error and host behaviour',async()=>{
  const trace=[]
  const output=[]
  for(const [name,node,options={}] of cases({...component,Fragment},jsx,trace)){
    const warnings=[]
    try{
      output.push({name,html:await renderToString(node,{...options,onWarning:value=>warnings.push(value)}),error:null,warnings})
    }catch(error){
      output.push({name,html:null,error:error.message,warnings})
    }
  }
  assert.deepEqual(JSON.parse(JSON.stringify({output,trace})),expected)
})
