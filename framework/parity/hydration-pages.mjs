// Real response bodies from both servers. Random IDs remain in the markup.
import {entries} from './hydration-lifecycle.mjs'
const result={}
for(const local of [false,true]){
  const api=await import(local?'../src/component.js':'remix/component')
  const {jsx:h}=await import(local?'../src/jsx-runtime.js':'remix/component/jsx-runtime')
  const {renderToStream}=await import(local?'../src/component-server.js':'remix/component/server')
  const {Frame}=api
  const {Outer,Child,Upload}=entries(api,h)
  const pages=result[local?'plasma':'reference']={}
  function frame(name,src='/'+name){return h(Frame,{name,src})}
  async function page(node){
    return new Response(renderToStream(node,{resolveFrame(src){
      if(src==='/outer')return page(frame('inner'))
      if(src==='/inner')return page(h(Child,{}))
      return '<b>'+src+'</b>'
    }})).text()
  }
  pages.entry=await page(h(Child,{}))
  pages.upload=await page(h(Upload,{}))
  pages.nested=await page(h(Outer,{children:h(Child,{})}))
  pages.frame=await page(frame('outer'))
  pages.direct=await page(frame('inner'))
  pages.embedded=await page(h(Outer,{children:frame('inner')}))
  pages.container=await page(frame('item'))
  pages.siblings=await page([frame('item'),frame('aside')])
  pages.duplicates=await page([frame('dup','/first'),frame('dup','/second')])
  pages.single=await page(frame('dup','/first'))
}
console.log(JSON.stringify(result))
