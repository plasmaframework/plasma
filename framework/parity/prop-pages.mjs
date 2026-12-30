import {components} from './prop-components.mjs'
import assert from 'node:assert/strict'

const result={}
for(const local of [false,true]){
  const api=await import(local?'../src/component.js':'remix/component')
  const jsx=await import(local?'../src/jsx-runtime.js':'remix/component/jsx-runtime')
  const server=await import(local?'../src/component-server.js':'remix/component/server')
  const {tree}=components(api,jsx)
  const pages=result[local?'plasma':'reference']={}
  for(const mode of ['initial','updated','invalid']){
    const html=await new Response(server.renderToStream(jsx.jsx('html',{children:[jsx.jsx('head',{}),jsx.jsx('body',{children:tree(mode)})]}))).text()
    assert(html.includes('<!-- rmx:flush document -->'))
    assert(!html.includes('>bad<'))
    pages[mode]=html
  }
}
console.log(JSON.stringify(result))
