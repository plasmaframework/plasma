import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {buildSync} from 'esbuild'
import ts from 'typescript'
import {chromium,firefox,webkit} from 'playwright'
import contracts from './export-contracts.json' with {type:'json'}

import {pathToFileURL} from 'node:url'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createMultiMatcher} from 'remix/route-pattern/match'
import {Route} from 'remix/routes'
import {local,pinned,requireAt} from './ui-fixture.mjs'

const url=path=>'https://site.test'+path
const api=cwd=>requireAt(cwd)((cwd===pinned?'remix':'plasma')+'/router')
async function read(result){
  const r=await result
  return [r.status,r.statusText,Object.fromEntries(r.headers),r.body===null,await r.text()]
}

async function routing(cwd,custom){
  const {createRouter,RequestMethods}=api(cwd)
  const log=[],added=[],lookups=[]
  const matcher=createMultiMatcher({ignoreCase:true})
  const router=createRouter(custom?{matcher:{
    add(pattern,entry){
      added.push([pattern.toJSON(),entry.method,pattern===entry.pattern,entry.middleware?.length])
      matcher.add(pattern,entry)
    },
    matchAll(input){
      lookups.push([input instanceof URL,input.href])
      return matcher.matchAll(input)
    }
  }}:{})
  const handler=label=>ctx=>Response.json({label,method:ctx.method,params:ctx.params,router:ctx.router===router})
  router.get('/news/:id',handler('read'))
  router.get('/news/new',handler('first'))
  router.get('/news/new',handler('second'))
  router.head('/news/:id',handler('head'))
  router.delete('/news/:id',handler('delete'))
  router.options('/news/:id',handler('options'))
  router.patch('/news/:id',handler('patch'))
  router.put('/news/:id',handler('put'))
  router.post('/news/:id',handler('post'))
  router.get('https://:team.site.test/item/:name.json?x&b=2',handler('origin'))
  router.mount('/project(/)',builder=>{
    log.push(Object.keys(builder))
    builder.mount(':team',part=>part.get('item(/:id)',handler('nested')))
  })
  router.map('/public/*name',handler('public'))
  router.get('/catalogue',handler('gate'))
  router.route('ANY','/catalogue',handler('any'))
  const paths=['/news/new','/NEWS/new','/news/%C3%A9','/news/a%2Fb','/news/%FF','/project/x/item',
    '/project/x/item/5','/public/one/two','/catalogue','/missing?x=1']
  for(const path of paths)for(const method of [...RequestMethods,'PROPFIND']){
    log.push([path,method,...await read(router.fetch(url(path),{method}))])
  }
  for(const query of ['?x&b=2','?b=1&x&b=2','?b=2','?b=1&x']){
    log.push(await read(router.fetch(new URL('https://team.site.test/item/a.json'+query))))
  }
  // An unsuccessful search must not freeze an old match table.
  router.get('/missing',handler('now installed'))
  log.push(await read(router.fetch(url('/missing'))))
  return {keys:Object.keys(router),added,lookups,log}
}
for(const custom of [false,true])test('installed Fetch methods, optional mounts, specificity and Allow, custom='+custom,async()=>{
  const expected=await routing(pinned,custom)
  assert.ok(expected.log.some(row=>row[2]===405&&row[4].allow.includes('HEAD')))
  assert.ok(expected.log.some(row=>row[2]===404))
  assert.equal(expected.log.at(-1)[0],200)
  assert.deepEqual(await routing(local,custom),expected)
})

async function controllers(cwd){
  const {createRouter,createContextKey,createMiddleware}=api(cwd),log=[]
  const route=(method,pattern)=>cwd===pinned?new Route(method,pattern):{method,pattern}
  const targets={show:route('GET','/news/:id'),save:route('POST','/news'),sub:{home:route('GET','/')}}
  const tenant=createContextKey('none')
  function layer(name){
    return async(ctx,next)=>{
      log.push([name,'in',ctx.method,ctx.params,ctx.get(tenant),ctx.headers.get('x-host')])
      const r=await next()
      log.push([name,'out',ctx.method,ctx.params,ctx.get(tenant),r.status,r.body===null])
      return r
    }
  }
  const middleware=createMiddleware(async(ctx,next)=>{
    if(ctx.url.pathname==='/alias'){
      ctx.params={id:'old',seed:'yes'}
      ctx.method='GET'
      ctx.url=new URL(url('/team/news/a%2Fb'))
      ctx.set(tenant,'tenant',{property:'owner'})
      ctx.headers.set('x-host','new')
      await Promise.resolve()
    }
    return next()
  },layer('outer'))
  const router=createRouter({middleware,defaultHandler:ctx=>new Response('fallback '+ctx.url.pathname,{status:410})})
  function detail(ctx){
    log.push(['handler',ctx.params,ctx.owner,ctx.headers.get('x-host'),ctx.request.headers.get('x-host'),ctx.request.method])
    return new Response(ctx.params.id)
  }
  const controller={middleware:[layer('controller')],actions:{
    show:{middleware:[layer('action')],handler:detail},save:()=>new Response('created',{status:201})}}
  router.mount('team',builder=>builder.map(targets,controller))
  router.map(targets.sub.home,async ctx=>ctx.router.fetch(url('/team/news/nested')))
  controller.middleware.length=0
  controller.actions.show.middleware.length=0
  middleware.length=0
  for(const [path,method] of [['/alias','POST'],['/','GET'],['/team/news/id','HEAD'],['/team/news','POST'],
    ['/team/news','DELETE'],['/absent','GET']]){
    log.push(await read(router.fetch(new Request(url(path),{method,headers:{'x-host':'original'}}))))
  }
  for(const install of [r=>r.get('/',{}),r=>r.map(targets,null),r=>r.map(targets,{actions:{}}),
    r=>r.map(targets,{actions:{bad(){}}}),r=>r.map(targets,{actions:{sub(){}}}),
    r=>r.map(targets,{actions:{show:[],save(){}}}),r=>r.get('x()',detail)]){
    try{install(createRouter());log.push('no error')}catch(e){log.push([e.name,e.message])}
  }
  return log
}
test('installed controller order, rewrites, parameter merging, nested requests and invalid actions',async()=>{
  const expected=await controllers(pinned)
  assert.equal(expected.filter(row=>row[0]==='TypeError').length,6)
  assert.ok(expected.some(row=>row[0]==='handler'&&row[1].id==='a/b'&&row[1].seed==='yes'))
  assert.deepEqual(await controllers(local),expected)
})

async function middlewareCases(cwd){
  const {createRouter}=api(cwd)
  const results=[]
  for(const kind of ['sync','async','thenable','passthrough','double','skip','empty','caught','throw',
    'rejected','getter','before','during','abandoned','head','explicit-head','after-await','invalid-url']){
    const calls=[],ctrl=new AbortController(),reason={kind},failure=Error('handler failure')
    let original
    function handler(ctx){
      calls.push('handler')
      if(kind==='caught')throw failure
      const stream=new ReadableStream({
        start(c){c.enqueue(new TextEncoder().encode('value'))},
        cancel(e){calls.push(['cancel',e===reason,e===failure])}
      })
      original=new Response(stream,{status:202,statusText:'custom',headers:{'x-foo':'original'}})
      if(kind==='during')ctrl.abort(reason)
      return original
    }
    function hook(ctx,next){
      calls.push('outer')
      if(kind==='skip')return new Response('skip')
      if(kind==='empty')return
      if(kind==='after-await')return Promise.resolve().then(next)
      const result=next()
      if(kind==='passthrough')return
      if(kind==='caught')return result.catch(e=>new Response(String(e===failure)))
      if(kind==='double')return next().catch(e=>{calls.push(e.message);return result})
      if(kind==='throw')throw failure
      if(kind==='abandoned'){ctrl.abort(reason);throw failure}
      if(kind==='rejected')return Promise.reject(failure)
      if(kind==='getter')return {get then(){throw failure}}
      if(kind==='async')return result.then(()=>{})
      if(kind==='thenable')return {then(resolve){resolve(result)}}
      return result
    }
    const router=createRouter({middleware:[hook]})
    router.get('/',handler)
    if(kind==='explicit-head')router.head('/',handler)
    if(kind==='before')ctrl.abort(reason)
    try{
      const pending=router.fetch(kind==='invalid-url'?'/relative':url('/'),
        {method:kind.includes('head')?'HEAD':'GET',signal:ctrl.signal})
      calls.push(['fetch',pending instanceof Promise])
      const response=await pending
      calls.push(['result',response===original,response.body===null,response.status,response.statusText,
        response.headers.get('x-foo'),response===original?null:await response.text()])
      if(response===original)await response.body.cancel()
    }catch(e){
      calls.push(['failed',e===reason,e===failure,e.name,e.message])
    }
    await new Promise(resolve=>setTimeout(resolve,0))
    results.push([kind,calls])
  }
  return results
}
test('middleware recovery, cancelled response bodies, abort identity and single-use continuations',async()=>{
  const expected=await middlewareCases(pinned)
  const actual=await middlewareCases(local)
  for(const [i,row] of expected.entries())assert.deepEqual(actual[i],row,row[0])
  assert.equal(actual.length,expected.length)
})

function types(cwd){
  const name=cwd===pinned?'remix':'plasma'
  const valid=[
    `import * as r from '${name}/router'`,
    'const router=r.createRouter()',
    'const fetcher:Promise<Response>=router.fetch("https://site.test")',
    'router.get("/users/:id",c=>new Response(c.params.id.toUpperCase()))',
    'router.route("OPTIONS","/",async c=>new Response(c.method))',
    'router.map("/files/*path",c=>new Response(c.params.path))',
    'router.post("https://:site.example.test/post/:id.json?a=:search",c=>new Response(c.params.site+c.params.id))',
    'router.put("/app(/:version)",c=>new Response(c.params.version?.toUpperCase()))',
    'router.mount("/users/:user",part=>part.get(":id",c=>new Response(c.params.user+c.params.id)))',
    'router.options("/",c=>c.router.fetch(c.request))',
    'const key=r.createContextKey<number>()',
    'const inject:r.Middleware<{key:typeof key,value:number,property:"account"}>=(ctx,next)=>next()',
    'const scoped=r.createRouter({middleware:[inject],defaultHandler:c=>new Response(c.account.toFixed())})',
    'scoped.head("/",c=>new Response(c.account.toFixed()))',
    'router.patch("/:id",{middleware:[inject],handler:c=>new Response(c.params.id+c.account.toFixed())})',
    'const install:r.RouteInstaller=b=>b.delete("/",c=>new Response(c.method))',
    'router.mount("/docs",install)',
    'declare const context:r.RouterContext<typeof scoped>;context.account.toFixed()',
    'declare const entry:r.MatchData;entry.pattern.toJSON();entry.method.toLowerCase()',
    'const entry2:r.RouteEntry=entry;const fn:r.RequestHandler=entry.handler',
    'const opts:r.RouterOptions={defaultHandler:fn};const host:r.Router=r.createRouter(opts)',
    'const builder:r.RouteBuilder=host;builder.route("ANY","*",fn)'
  ]
  const invalid=[
    'router.get("/:id",c=>new Response(c.params.wrong))',
    'router.route("get","/",()=>new Response())',
    'router.mount("/staff",b=>b.fetch("/"))',
    'router.mount("/:user",b=>b.post("/:photo",c=>new Response(c.params.other)))',
    'router.get("/v(/:id)",c=>new Response(c.params.id.toUpperCase()))',
    'router.get("/doc/:id.json?channel=:channel",c=>new Response(c.params.channel))',
    'router.get({source:"/x",toJSON(){return {protocol:"",hostname:"",port:"",pathname:"x",search:""}}},()=>new Response())',
    'router.post("/",()=>42)','router.options("/",{handler:()=>"wrong"})','router.fetch(42)',
    'router.get("/",ctx=>new Response(ctx.account))',
    'r.createRouter({middleware:[()=>false]})','r.createRouter({matcher:{}})',
    'const method:r.RouteEntry["method"]="FETCH"','router.map("/foo",{actions:{}})'
  ]
  const file=join(cwd,'router-types.mts')
  writeFileSync(file,[...valid,...invalid].join('\n'))
  const p=ts.createProgram([file],{module:ts.ModuleKind.NodeNext,strict:true,noEmit:true,types:[],
    target:ts.ScriptTarget.ESNext,skipLibCheck:cwd===pinned})
  const checker=p.getTypeChecker()
  const mod=checker.getSymbolAtLocation(p.getSourceFile(file).statements[0].moduleSpecifier)
  const symbols=new Map(checker.getExportsOfModule(mod).map(s=>[s.name,s]))
  for(const [key,[role]] of Object.entries(contracts['remix/router'])){
    let member=symbols.get(key)
    assert.ok(member,key)
    if(member.flags&ts.SymbolFlags.Alias)member=checker.getAliasedSymbol(member)
    assert.equal(!!(member.flags&ts.SymbolFlags.Value),role!=='type',key)
    assert.equal(!!(member.flags&ts.SymbolFlags.Type),role!=='value',key)
  }
  const rejected=ts.getPreEmitDiagnostics(p).map(d=>{
    const why=ts.flattenDiagnosticMessageText(d.messageText,' ')
    assert.equal(d.file?.fileName,file,why)
    const line=d.file.getLineAndCharacterOfPosition(d.start).line
    assert.ok(line>=valid.length,valid[line]+': '+why)
    return line-valid.length
  })
  assert.deepEqual([...new Set(rejected)],invalid.map((_,i)=>i))
}
test('route and middleware consumer types, public symbols and invalid programs',()=>{
  types(pinned)
  types(local)
})

async function browserScenario({createRouter,createContextKey},Route){
  const key=createContextKey('base'),log=[]
  const router=createRouter({middleware:[async(ctx,next)=>{
    const path=ctx.url.pathname
    ctx.set(key,path,{property:'original'})
    if(path==='/redirect')ctx.url.pathname='/space/a%2Fb'
    const response=await next()
    log.push([ctx.original,ctx.method,ctx.params,response.status,response.body===null])
    return response
  }]})
  router.mount('space',group=>group.get('/:id',ctx=>new Response(ctx.params.id)))
  router.get('/cancel',ctx=>ctx.router.fetch('https://site.test/redirect'))
  for(const path of ['/redirect','/space/item','/space/%FF','/cancel','/missing']){
    for(const method of ['GET','HEAD','POST']){
      const r=await router.fetch(new Request('https://site.test'+path,{method}))
      log.push([r.status,r.headers.get('Allow'),await r.text()])
    }
  }
  // A legacy route map inherited from an application-defined prototype.
  const legacy=createRouter(Route?{}:{compatibility:'remix-3.5.0'})
  const escaped='/legacy\\/name'
  const routes=Object.create({item:Route?new Route('GET',escaped):{method:'GET',pattern:escaped}})
  let original
  legacy.map(routes,{actions:{item(ctx){
    ctx.request=new Request(ctx.url)
    original.abort(Error('caller'))
    return new Response('data')
  }}})
  for(const path of ['/legacy/name','/legacy%2Fname','/legacy%252Fname']){
    original=new AbortController()
    const r=await legacy.fetch('https://site.test'+path,{signal:original.signal})
    log.push([r.status,original.signal.aborted,await r.text()])
  }
  // An abort after the owner was chosen cannot revoke its response.
  class Traced extends Promise {}
  for(const throws of [true,false]){
    const stop=new AbortController(),body=new Response('details')
    const app=createRouter(throws?{middleware:[(_,next)=>{next();throw body}]}:{})
    app.get('/item',()=>throws?body:Traced.resolve(body))
    const result=app.fetch('https://site.test/item',{signal:stop.signal})
    if(!throws)await Promise.resolve()
    stop.abort(Error('late'))
    const value=await result.then(response=>['returned',response],error=>['thrown',error])
    log.push([value[0],value[1]===body,body.bodyUsed?null:await body.text()])
  }
  const ctrl=new AbortController(),reason=Error('gone')
  ctrl.abort(reason)
  try{await router.fetch('https://site.test/redirect',{signal:ctrl.signal})}
  catch(e){log.push(['aborted',e===reason])}
  return log
}
for(const engine of [chromium,firefox,webkit])test(engine.name()+' installed router in a browser Fetch host',async()=>{
  const browser=await engine.launch()
  try{
    async function run(cwd){
      const name=cwd===pinned?'remix':'plasma'
      const script=buildSync({absWorkingDir:cwd,platform:'browser',bundle:true,write:false,
        stdin:{resolveDir:cwd,contents:`import * as r from '${name}/router';
          ${cwd===pinned?"import {Route} from 'remix/routes'":"const Route=undefined"}
          globalThis.execute=()=> (${browserScenario})(r,Route)`}})
      const page=await browser.newPage()
      await page.addScriptTag({content:script.outputFiles[0].text})
      const result=await page.evaluate(()=>globalThis.execute())
      await page.close()
      return result
    }
    const expected=await run(pinned)
    assert.deepEqual(expected.slice(-6,-4),[[200,true,'data'],[200,true,'data']])
    assert.equal(expected.at(-4)[0],404)
    assert.deepEqual(expected.slice(-3,-1),[['thrown',true,'details'],['returned',true,'details']])
    assert.deepEqual(expected.at(-1),['aborted',true])
    assert.deepEqual(await run(local),expected)
  }finally{await browser.close()}
})

test('documented installed router runs independently with parallel requests',async()=>{
  const file=join(local,'albums.mjs')
  writeFileSync(file,readFileSync(join(import.meta.dirname,'router_example.mjs')))
  const {router}=await import(pathToFileURL(file))
  const jobs=Array.from({length:64},async(_,index)=>{
    const path='/albums/a%2Fb/tracks/'+index
    const region=index%2?'east':'au'
    const response=await router.fetch(url(path),index%2?{headers:{'x-region':region}}:{})
    assert.equal(response.headers.get('x-region'),region)
    assert.deepEqual(await response.json(),{album:'a/b',track:String(index),region})
  })
  await Promise.all(jobs)
  const path=url('/albums/a/tracks/1')
  const head=await router.fetch(path,{method:'HEAD'})
  assert.equal(head.headers.get('x-region'),'au')
  assert.equal(head.body,null)
  const post=await router.fetch(path,{method:'POST'})
  assert.equal(post.status,405)
  assert.equal(post.headers.get('allow'),'GET, HEAD')
  assert.equal((await router.fetch(url('/unknown'))).status,404)
})
