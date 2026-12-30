// Traverse the real Fetch middleware. All child requests stay in the router.
import {createRequire} from 'node:module'

export function api(load=createRequire(import.meta.url),pkg='remix'){
  const from=path=>load(pkg+'/'+path)
  return {...from('router'),...from('middleware/render'),...from('middleware/csp'),
    ...from('component'),...from('component/server'),h:from('component/jsx-runtime').jsx}
}

export async function handoff({createRouter,render,Frame,h},bad,replace){
  const errors=[]
  const app=createRouter({middleware:[render({onError:e=>errors.push(e.message)}),async(ctx,next)=>{
    const response=await next()
    if(ctx.url.pathname!=='/')return response
    const reader=response.body.getReader()
    let seen
    try{
      seen=(await reader.read()).done?'empty':'bytes'
    }catch(error){seen=error.message}
    finally{reader.releaseLock()}
    if(replace)return new Response('replacement',{status:202,headers:{'x-seen':seen}})
    response.headers.set('x-seen',seen)
    return response
  }]})
  app.get('/',ctx=>ctx.render(h(Frame,{src:'/child'})))
  app.get('/child',()=>new Response('child',{headers:{'content-type':bad?'text/plain':'text/html'}}))
  try{
    const response=await app.fetch('https://app.test/')
    return {errors,status:response.status,seen:response.headers.get('x-seen')}
  }catch(error){return {errors,error:error.message}}
}

const fake='<script type="importmap">{"imports":{"card":"/wrong.js"}}</script>'
const manifest={imports:{card:'/card.js'}}
export const heads=[
  {managed:{imports:{}},discovered:{}},
  {managed:{scopes:{'/empty/':{}},integrity:{}},discovered:manifest},
  {managed:{},discovered:{imports:{},scopes:{'/empty/':{}},integrity:{}}},
  {managed:{scopes:{'/a/':{x:'/x'}},imports:{}},discovered:{imports:{card:'/card.js'},integrity:{}}},
  {managed:{imports:{card:'/different.js'}},discovered:manifest},
  {managed:{},discovered:{imports:{card:false}}},
  {discovered:{imports:{},scopes:{'/empty/':{}},integrity:{}}},
  {discovered:manifest},
  {discovered:manifest,authored:true},
  ...['title','style','template','noscript'].map(container=>({container,discovered:manifest})),
]

export async function document({createRouter,render,clientEntry,ImportMap,unsafeHTML,inheritCspNonce,h},input){
  const errors=[],managed=structuredClone(input.managed),sources=[]
  const Card=clientEntry('file:///card.js#Card',function Card(){return ()=>'card'})
  const assets={async getScriptEntry(href){
    sources.push(href)
    await Promise.resolve()
    if(input.change)input.change(managed)
    return {href:'/card.js',preloads:['/a.js','/a.js','/b.js'],importMap:input.discovered}
  }}
  const app=createRouter({middleware:[render({assets,onError:e=>errors.push(e.message)})]})
  app.get('/',ctx=>ctx.render(h('html',{children:[
    h('head',{children:managed?h(ImportMap,{value:managed}):
      input.authored?h('script',{type:'importmap',children:JSON.stringify(manifest)}):
      input.container?h(input.container,{innerHTML:unsafeHTML(fake)}):null}),
    h('body',{children:[h(Card,{}),h(Card,{})]})
  ]})))
  const request=new Request('https://app.test/')
  inheritCspNonce(request,'shared')
  try{
    const response=await app.fetch(request)
    const html=await response.text()
    return {head:html.split('<head>')[1].split('</head>')[0],sources,errors}
  }catch(e){return {error:e.message,sources,errors}}
}

// The frame's request is still alive when a separate operation is cancelled.
// Use the real router for both requests, including the abort reason.
export const abortModes=['deferred','nested','blocking','manifest','parent']
export async function independentAbort({createRouter,render,Frame,clientEntry,h},mode){
  const inner=createRouter()
  const parent=new AbortController()
  const reason=new DOMException('lookup stopped','AbortError')
  const errors=[]
  const abortLookup=()=>inner.fetch(new Request('https://app.test/lookup',{signal:AbortSignal.abort(reason)}))
  const child=(src,pending=true)=>h(Frame,{src,fallback:pending?'Waiting':undefined})
  const children=()=>[child('/cancelled',mode!=='blocking'&&mode!=='parent'),child('/ready')]
  const Card=clientEntry('file:///card.js#Card',function Card(){return ()=>'card'})
  const app=createRouter({middleware:[render({
    assets:{getScriptEntry:abortLookup},
    onError:error=>errors.push([error.message,error===reason]),
  })]})
  app.get('/',ctx=>ctx.render(mode==='manifest'?h(Card,{}):mode==='nested'?child('/branch',false):children()))
  app.get('/branch',ctx=>ctx.render(children()))
  app.get('/cancelled',mode==='parent'?()=>{parent.abort(reason);throw reason}:abortLookup)
  app.get('/ready',ctx=>ctx.render('Ready'))
  const request=new Request('https://app.test/',{signal:parent.signal})
  try{
    const response=await app.fetch(request)
    const text=await response.text()
    const ids=new Map()
    for(const [,id] of text.matchAll(/<!-- rmx:f:(f[0-9a-f]{8}) -->/g))ids.set(id,'FRAME'+ids.size)
    const html=text.replace(/f[0-9a-f]{8}/g,id=>ids.get(id)??id)
    return {html,errors,aborted:request.signal.aborted}
  }catch(error){
    return {failure:[error.message,error===reason],errors,aborted:request.signal.aborted}
  }
}

if(import.meta.main){
  const lib=api(),reads=[],docs=[]
  for(const bad of [false,true])for(const replace of [false,true]){
    reads.push({bad,replace,result:await handoff(lib,bad,replace)})
  }
  for(const input of heads)docs.push({input,result:await document(lib,input)})
  const cancellations={}
  for(const mode of abortModes)cancellations[mode]=await independentAbort(lib,mode)
  console.log(JSON.stringify({reads,docs,fake,cancellations}))
}
