import {render,renderWith,Renderer} from 'remix/middleware/render'
import {Frame} from 'remix/component'
import {jsx} from 'remix/component/jsx-runtime'
import {createRouter} from 'remix/router'
import {inheritCspNonce,getCspNonce} from 'remix/middleware/csp'

const url='https://request.test/albums/42'
const pages=[],frames=[]
async function execute(input,frame=false){
  const calls=[],errors=[]
  let installed=0
  const middleware=input.custom?renderWith(ctx=>{
    installed++
    return (value,init)=>new Response('custom '+ctx.url.pathname+' '+value,init)
  }):render({onError:e=>errors.push(e.message)})
  const router=createRouter({middleware:[middleware], defaultHandler(ctx){
    if(ctx.render!==ctx.get(Renderer)) throw Error('renderer missing')
    if(ctx.request.method==='POST'){
      const value=frame?jsx(Frame,{src:input.src,name:input.name}):
        input.tag?jsx(input.tag,{children:input.value}):input.value
      return ctx.render(value,input.init)
    }
    calls.push([ctx.request.method,ctx.url.href,Object.fromEntries(ctx.headers),getCspNonce(ctx)??null])
    if(input.loop || calls.length <= input.locations.length){
      return new Response('redirect',{status:input.redirect,headers:{location:input.loop?'./again':input.locations[calls.length-1]}})
    }
    return new Response(input.body,{status:input.status,headers:{'content-type':input.type}})
  }})
  const req=new Request(url,{method:'POST',headers:input.headers})
  if(input.nonce)inheritCspNonce(req,input.nonce)
  const row={input,calls,errors}
  try{
    const result=await router.fetch(req)
    let text
    if (frame || input.custom) text=await result.text()
    else {
      // Compare the Fetch reader boundary as well as the captured text.
      const reader=result.body.getReader()
      const first=await reader.read()
      if (first.done || !(await reader.read()).done) throw Error('Expected one complete page chunk')
      text=new TextDecoder().decode(first.value)
    }
    const id=text.match(/<!-- rmx:f:(f[0-9a-f]+) -->/)?.[1]
    row.result=[result.status,result.statusText,Object.fromEntries(result.headers),id?text.replaceAll(id,'f_ID'):text]
  }catch(e){
    if(!frame && input.init.status!==204)throw e
    row.error=e.message
  }
  row.installed=installed
  return row
}
for(const init of [{},{status:201,statusText:'Ready',headers:{'x-extra':'a'}},{status:404,headers:{'Content-Type':'text/custom'}},{status:204}]){
  for(const value of [null,'','Hello','<raw> & "quotes"','🍵',42,true,false]) pages.push(await execute({value,init}))
  for(const tag of ['html','main','p','div'])pages.push(await execute({tag,value:'Hi & <x>',init}))
  pages.push(await execute({custom:true,value:'ok',init}))
}
const headers=Object.fromEntries(['Connection','Content-Encoding','Content-Language','Content-Length','Content-Location','Content-Type','Expect','Host','If-Match','If-Modified-Since','If-None-Match','If-Range','If-Unmodified-Since','Keep-Alive','Range','TE','Trailer','Transfer-Encoding','Upgrade','Sec-Fetch-Site','sec-fetch-extra','X-Remix-Target','X-Remix-Top-Frame-Src','X-Extra','Cookie','Authorization','Accept','Accept-Encoding'].map(k=>[k,'discard-or-copy']))
async function capture(extra){
  frames.push(await execute({src:'./partial',locations:[],redirect:302,status:200,headers,type:'text/html',body:'<b>ok</b>',...extra},true))
}
for(const src of ['./partial','/a?a=1&b=2','https://other.test/foreign','../folder?q=<tag>']){
  for(const name of [undefined,'main','a>b']){
    await capture({src,name})
    await capture({src,name,headers:{...headers,'X-Remix-Frame':'true','X-Remix-Top-Frame-Src':'https://top.test/'},nonce:'abc123'})
  }
}
for(const redirect of [301,302,303,307,308]){
  for(const locations of [['../other'],['https://other.test/a','https://request.test/back'],['?a=1','?b=2','/final']]){
    await capture({locations,redirect,name:'detail',nonce:'test-nonce'})
  }
}
for(const status of [200,404,500,204,304]){
  for(const type of ['text/plain','TeXt/HtmL ;charset=utf-8','text/html','application/json']) {
    await capture({status,type,body:status===204||status===304?null:'<p>status</p>'})
  }
}
for(const status of [200,201,302,400,404,422,500,503]){
  for(const body of [null,'','<b>detail</b>'])await capture({status,body})
}
await capture({loop:true})
await capture({locations:Array(20).fill('./hop')})
await capture({body:'<!DOCTYPE html><b>hi</b><!-- rmx:flush fragment -->'})
export const renderCases={pages,frames}
