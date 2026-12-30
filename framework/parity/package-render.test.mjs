import ts from 'typescript'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {test} from 'node:test'
import {local,pinned,requireAt} from './ui-fixture.mjs'

// Reuse the exact native differential inputs against each installed Fetch
// host. Only the package name changes. Both routers service every URL locally.
function capture(dir,name){
  const pkg=dir===pinned?'remix':'plasma'
  let source=readFileSync(new URL('./'+name+'.mjs',import.meta.url),'utf8')
  if(name==='render')source+='\nconsole.log(JSON.stringify(renderCases))'
  const file=join(dir,name+'.mjs')
  writeFileSync(file,source.replaceAll("'remix/","'"+pkg+"/"))
  return JSON.parse(execFileSync(process.execPath,[file,'--json'],{cwd:dir,encoding:'utf8',timeout:30000}))
}
for(const name of ['render','render-boundaries','render-handoff']){
  test('installed Fetch middleware replays '+name,()=>{
    const expected=capture(pinned,name),actual=capture(local,name)
    assert.deepEqual(Object.keys(actual),Object.keys(expected))
    if(Array.isArray(expected))assert.equal(expected.length,10)
    if(name==='render-boundaries')assert.equal(expected.policies.length,120)
    if(name==='render')assert.ok(expected.pages.length>=52&&expected.frames.length>=86)
    for(const [group,rows] of Object.entries(expected)){
      if(!Array.isArray(rows)){assert.deepEqual(actual[group],rows);continue}
      assert.equal(actual[group].length,rows.length)
      for(const [index,row] of rows.entries())assert.deepEqual(actual[group][index],row,group+' '+index)
    }
  })
}

function library(dir){
  const load=requireAt(dir),pkg=dir===pinned?'remix':'plasma'
  return {...load(pkg+'/router'),...load(pkg+'/middleware/csp'),...load(pkg+'/middleware/render'),
    ...load(pkg+'/component'),jsx:load(pkg+'/component/jsx-runtime').jsx}
}

async function document(dir,mode){
  const {jsx,Frame,clientEntry,csp,render,createRouter,getCspNonce,CspNonce,inheritCspNonce,Renderer}=library(dir)
  const trace=[]
  const card=clientEntry('file:///app.tsx#Card',function Card(){return ()=>'album'})
  const policy=csp({
    async policy({context,nonce}){
      trace.push(['enforce',context.url.pathname,nonce,context.get(CspNonce)])
      return {scriptSrc:["'nonce-"+nonce+"'"],reportTo:'local',upgradeInsecureRequests:true}
    },
    reportOnlyPolicy:({nonce})=>({styleSrc:["'nonce-"+nonce+"'"],imgSrc:[],reportUri:['/policy']}),
    reportingEndpoints:{local:'/report?from="app"'},
  })
  const middleware=render({onError:e=>trace.push(['error',e.message]),
    assets:mode==='missing'?undefined:{async getScriptEntry(id){
      trace.push(['resolve',id])
      if(mode==='reject')throw Error('entry unavailable')
      return {href:'/assets/card.js',preloads:['/vendor.js'],importMap:{imports:{card:'/assets/card.js'}}}
    }}})
  const router=createRouter({
    middleware:mode==='outside'?[policy,middleware]:[middleware,policy],
    defaultHandler(ctx){
      assert.equal(ctx.render,ctx.get(Renderer))
      trace.push(['handler',ctx.url.pathname,getCspNonce(ctx)])
      if(ctx.url.pathname==='/redirect')return new Response('moved',{status:302,headers:{location:'/detail'}})
      if(ctx.url.pathname==='/detail')return ctx.render(jsx(card,{id:1}))
      return ctx.render(jsx('html',{children:[jsx('head',{}),jsx('body',{children:[
        jsx(card,{id:2}),jsx(card,{id:3}),jsx(Frame,{src:'/redirect',name:'album'})
      ]})]}))
    },
  })
  const request=new Request('https://album.test/')
  inheritCspNonce(request,'nonce-value')
  try{
    const response=await router.fetch(request)
    const ids=new Map()
    const body=(await response.text()).replace(/\b[fhe][0-9a-f]{8}\b/g,id=>{
      if(!ids.has(id))ids.set(id,id[0]+ids.size)
      return ids.get(id)
    })
    return {trace,body,headers:Object.fromEntries(response.headers)}
  }catch(error){return {trace,error:error.message}}
}

test('policy factories and client manifests share one nonce through redirects and nested renders',async()=>{
  for(const mode of ['outside','inside','reject','missing']){
    const expected=await document(pinned,mode)
    if(mode==='outside'||mode==='inside'){
      assert.match(expected.body,/<script[^>]+nonce="nonce-value"/)
      assert.equal(expected.trace.filter(([op])=>op==='resolve').length,2)
      assert.equal(expected.trace.filter(([op])=>op==='handler').length,3)
    }else assert.equal(expected.trace.filter(([op])=>op==='error').length,1)
    assert.deepEqual(await document(local,mode),expected,mode)
  }
})

async function policies(dir){
  const {getCspNonce,inheritCspNonce,RequestContext,csp}=library(dir)
  const result=[]
  for(const options of [{},{policy:'a, b'},{policy:'x bad; X good; UPGRADE-insecure-requests'},
    {policy:{scriptSrc:["'self'"],sandbox:[],reportTo:'a',upgradeInsecureRequests:false}},
    {policy:{reportTo:'two words'}},{policy:{reportTo:[]}},{policy:{imgSrc:['a;b']}},
    {policy:{'bad name':['me']}},{policy:'',reportingEndpoints:{Bad:'/bad'}},
    {policy:'',reportingEndpoints:{good:'é'}},{policy:()=>Promise.reject(Error('factory failed'))},
    {reportOnlyPolicy:'connect-src a',filter:()=>true},{policy:'',filter:()=>false}]){
    let next=false
    try{
      const layer=csp(options)
      const ctx=new RequestContext(new Request('https://example.test/'))
      const response=await layer(ctx,()=>{next=true;return new Response('plain')})
      assert.match(getCspNonce(ctx),/^[A-Za-z0-9+/]{22}==$/)
      result.push([next,Object.fromEntries(response.headers)])
    }catch(error){result.push([next,error.name,error.message])}
  }
  const req=new Request('https://example.test/')
  inheritCspNonce(req,'token')
  assert.equal(getCspNonce(new RequestContext(req)),'token')
  assert.equal(getCspNonce(new RequestContext(req.clone())),undefined)
  return result
}
test('policy validation precedes dispatch, honours custom filters and isolates inherited nonces',async()=>{
  const expected=await policies(pinned)
  assert.equal(expected.filter(row=>row[1]==='TypeError').length,8)
  assert.deepEqual(await policies(local),expected)
})

function contracts(dir){
  const pkg=dir===pinned?'remix':'plasma'
  const valid=[
    "import {createRouter,RequestContext} from '"+pkg+"/router'",
    "import {getCspNonce,inheritCspNonce,CspNonce,csp,type CspOptions,type CspPolicy,type CspPolicyContext,type CspPolicyFactory} from '"+pkg+"/middleware/csp'",
    "import {render,Renderer,renderWith,type AnyRenderer,type RenderFunction,type RenderOptions} from '"+pkg+"/middleware/render'",
    'const rules:CspPolicy={defaultSrc:["self"],reportTo:"local",upgradeInsecureRequests:true}',
    'const policy:CspPolicyFactory=async({nonce}:CspPolicyContext)=>({scriptSrc:[nonce]})',
    'const options:CspOptions={policy,reportOnlyPolicy:rules,filter:response=>response.ok}',
    'const layer=csp({policy:({nonce})=>({scriptSrc:[nonce]})})',
    'const enforced=csp({policy:{scriptSrc:["self"]},reportOnlyPolicy:async({nonce})=>({styleSrc:[nonce]})})',
    'const settings:RenderOptions={assets:{async getScriptEntry(href){return {href,preloads:[],importMap:{imports:{}}}}},onError(error){console.log(error)}}',
    'createRouter({middleware:[layer,render(settings)],defaultHandler(ctx){const nonce:string=ctx.get(CspNonce);const read:string|undefined=getCspNonce(ctx);const f:RenderFunction=ctx.get(Renderer);return ctx.render(nonce,{status:201})}})',
    'const custom:Renderer<number,{upper:boolean}>=(n,options)=>new Response(String(n))',
    'const anyRenderer:AnyRenderer=custom',
    'const numberLayer=renderWith(ctx=>custom)',
    'createRouter({middleware:[numberLayer],defaultHandler(ctx){return ctx.render(3,{upper:false})}})',
    'const bare=new RequestContext(new Request("https://example.test"))',
    'inheritCspNonce(bare.request,"test")',
    ...(dir===local?['render({compatibility:"remix-3.5.0"})']:[]),
  ]
  const invalid=[
    'csp({})',
    'csp({policy:{defaultSrc:["ok"],mystery:["no"]}})',
    'csp({reportOnlyPolicy:async()=>({scriptSrc:[],extra:[]})})',
    'csp({policy:{scriptSrc:"unsafe"}})',
    'csp({policy:"sandbox",filter:()=>42})',
    'inheritCspNonce(bare.request,2)',
    'render({assets:{getScriptEntry:async()=>({href:"/unmapped.js"})}})',
    'renderWith(()=>()=>42)',
    'render({compatibility:"latest"})',
    'createRouter({middleware:[numberLayer],defaultHandler(ctx){return ctx.render("invalid")}})',
    'createRouter({middleware:[render()],defaultHandler(ctx){return ctx.render("hello",{status:"ok"})}})',
    'bare.render("invalid")',
  ]
  const file=join(dir,'renderer-consumer.mts')
  writeFileSync(file,[...valid,...invalid].join('\n'))
  const program=ts.createProgram([file],{strict:true,exactOptionalPropertyTypes:true,noEmit:true,
    target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.NodeNext,types:[],skipLibCheck:dir===pinned})
  const rejected=ts.getPreEmitDiagnostics(program).map(error=>{
    const why=ts.flattenDiagnosticMessageText(error.messageText,'\n')
    assert.equal(error.file?.fileName,file,why)
    const line=error.file.getLineAndCharacterOfPosition(error.start).line
    assert.ok(line>=valid.length,valid[line]+' '+why)
    return line-valid.length
  })
  assert.deepEqual([...new Set(rejected)],invalid.map((_,i)=>i))
}
test('strict installed render aliases, policy factories, assets and custom initialisers',()=>{
  contracts(pinned)
  contracts(local)
})

test('response identity, synchronous return and protected cross-origin rewrites',async()=>{
  for(const dir of [pinned,local]){
    const {createRouter,render,RequestContext,Frame,jsx}=library(dir)
    const base='https://inside.test/'
    const middleware=render()
    const response=new Response()
    Object.defineProperty(response,'body',{get(){throw Error('non-rendered body accessed')}})
    assert.equal(middleware(new RequestContext(new Request(base)),()=>response),response)
    let captured
    const app=createRouter({middleware:[middleware],defaultHandler(ctx){
      if(ctx.request.method==='POST'){
        ctx.url=new URL('https://other.test/')
        return ctx.render(jsx(Frame,{src:'https://other.test/child'}))
      }
      captured=Object.fromEntries(ctx.headers)
      return new Response('child',{headers:{'content-type':'text/html'}})
    }})
    const result=await app.fetch(new Request(base,{method:'POST',headers:{cookie:'id=fixture',authorization:'fixture'}}))
    assert.match(await result.text(),/child/)
    const privateKeys=['cookie','authorization','x-remix-top-frame-src']
    assert.deepEqual(privateKeys.map(key=>key in captured),Array(3).fill(dir===pinned))
  }
})

test('a supplied policy object keeps its private directives and produces a validated header',async()=>{
  const {csp,RequestContext}=library(local)
  const {ContentSecurityPolicy}=requireAt(pinned)('@remix-run/headers/content-security-policy')
  const policy=new ContentSecurityPolicy("default-src 'self'; script-src 'none'")
  const layer=csp({policy})
  policy.delete('script-src')
  const ctx=new RequestContext(new Request('https://app.test/'))
  const response=await layer(ctx,()=>new Response('OK',{headers:{'content-type':'text/html'}}))
  assert.equal(response.headers.get('content-security-policy'),"default-src 'self'; script-src 'none'")
})

test('the documented Fetch application issues a new document nonce and renders the local artist',async()=>{
  const source=readFileSync(new URL('./render_example.mjs',import.meta.url),'utf8')
  for(const dir of [local,pinned]){
    const file=join(dir,'album.mjs')
    writeFileSync(file,dir===local?source:source.replaceAll("'plasma/","'remix/"))
    const {router}=requireAt(dir)(file)
    const values=new Set()
    for(let i=0;i<2;i++){
      const response=await router.fetch(new Request('https://albums.test/'))
      const policy=response.headers.get('content-security-policy')
      const [,nonce]=policy.match(/'nonce-([^']+)'/)
      const body=await response.text()
      assert.match(body,/^<!DOCTYPE html><html>/)
      assert.match(body,/<span>Local artist<\/span>/)
      assert.ok(body.includes('nonce="'+nonce+'"'))
      values.add(nonce)
    }
    assert.equal(values.size,2)
    const missing=await router.fetch(new Request('https://albums.test/absent'))
    assert.equal(missing.status,404)
    assert.equal(missing.headers.has('content-security-policy'),false)
  }
})
