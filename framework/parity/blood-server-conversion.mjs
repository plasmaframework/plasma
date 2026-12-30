import assert from 'node:assert/strict'
import {test} from 'node:test'
import {pinned,local,requireAt} from './ui-fixture.mjs'

async function documents(root,options) {
  const load = name=>requireAt(root)((root===pinned?'remix/':'plasma/')+name)
  const {jsx} = load('component/jsx-runtime')
  const {ImportMap,renderToString,renderToStream} = load('component/server')
  const outputs = []
  const inputs = [jsx('broken tag',{children:'A & B'}),jsx('0tag',{}),
    ...[['a','href'],['img','src'],['form','action'],['button','formAction'],['object','data']].map(
      ([type,name])=>jsx(type,{[name]:'  vbscript:x'})),
    jsx('html',{children:jsx('head',{children:jsx(ImportMap,{value:{imports:{['__proto__']:'/a',bad:null}}})})})]
  for(const input of inputs){
    for(const stream of [false,true]){
      const settings = Object.assign(Object.create(options),{onError(){},onWarning(){}})
      if(options!=null && Object.hasOwn(options,'trustedMarkup')) Object.assign(settings,options)
      try {
        const result = stream ? await new Response(renderToStream(input,settings)).text() :
          await renderToString(input,settings)
        outputs.push(result)
      }catch(error){outputs.push({message:error.message})}
    }
  }
  return outputs
}

test('trusted string and stream conversion is explicit and local to the call',async()=>{
  const options = {trustedMarkup:'remix-3.5.0'}
  const expected = await documents(pinned,null)
  assert.equal(expected.length,16)
  assert(expected.every(row=>typeof row==='string'))
  assert.equal(expected.filter(row=>row.includes('vbscript:')).length,10)
  assert.deepEqual(await documents(local,options),expected)
  const checked = await documents(local,null)
  assert.equal(checked.filter(row=>row.message==='Invalid host element name').length,4)
  assert.equal(checked.filter(row=>row.includes?.('vbscript:')).length,0)
  assert.equal(checked.filter(row=>row.includes?.('__proto__')).length,2)
  assert.deepEqual(await documents(local,Object.create(options)),checked)
  assert.deepEqual(await documents(local,{trustedMarkup:'unknown'}),checked)
})
