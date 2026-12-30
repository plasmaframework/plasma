// The graph is in-memory. Resolve the same captures with the pinned Fetch
// router and the installed Plasma package. No HTTP listener is involved.
import {createRouter} from 'remix/router'

export async function methodWork(create=createRouter) {
  const result=[]
  const shapes=[
    ['GET','POST'],['POST','GET'],['GET','POST','HEAD'],
    ['GET','POST','ANY'],['ANY','POST','GET'],['GET','POST','PATCH','DELETE'],
  ]
  for(const verbs of shapes){
    for(const groups of [8,128,169,175,192]){
      const routes=verbs.map(method=>[method,method==='POST'?'/'+ '(a)'.repeat(groups)+'*rest':'/*tail'])
      const router=create()
      for(const [method,pattern] of routes){
        router.route(method,pattern,ctx=>{
          const size=(ctx.params.rest??ctx.params.tail).length
          return new Response(method+' '+size,{headers:{'x-method':method}})
        })
      }
      const cases=[]
      for(const [method,length] of [['GET',9000],['HEAD',9000],['POST',9000],['PATCH',9000],
          ['DELETE',9000],['LOCK',9000],['POST',48],['GET',48]]){
        const url='https://scope.invalid/'+'a'.repeat(length)
        try{
          const r=await router.fetch(url,{method})
          cases.push([method,length,[r.status,r.headers.get('allow'),r.headers.get('x-method'),await r.text()]])
        }catch(error){
          if(error.name!=='MatcherResourceError')throw error
          cases.push([method,length,error.details])
        }
      }
      result.push({routes,cases})
    }
  }
  return result
}

// The parent rewrites the context but forwards the original Request. The
// nested fetch starts with its wire method, URL, headers and no parent params.
export async function forwardedMethods(create=createRouter) {
  const base='https://scope.invalid'
  const rows=[]
  for(const [method,path,target,separate=false] of [
    ['GET','/songs/7'],['HEAD','/songs/7'],['POST','/songs/7'],['DELETE','/missing'],
    ['propfind','/open/a%2Fb'],['HEAD','/open/7'],
    ['GET','/other','/songs/9'],['LOCK','/other','/open/9'],['POST','/other','/songs/9'],
    ['HEAD','/other','/songs/12',true],['DELETE','/songs/8',null,true],['REPORT','/open/9',null,true]
  ]){
    const calls=[]
    function record(stage,ctx){
      calls.push([stage,ctx.method,ctx.request.method,ctx.url.pathname,{...ctx.params},ctx.headers.get('x-source')])
    }
    const middleware=[(ctx,next)=>{
      if(!calls.length){
        ctx.method='PATCH'
        ctx.url=new URL('/forward/album',base)
        ctx.params.seed='outer'
        ctx.headers.set('x-source','parent')
      }else record('before',ctx)
      return next()
    }]
    const router=create({middleware})
    const nested=separate?create({middleware}):router
    router.patch('/forward/:album',async ctx=>{
      record('parent',ctx)
      const request=target?new Request(base+target,ctx.request):ctx.request
      const response=await (separate?nested:ctx.router).fetch(request)
      record('after',ctx)
      return response
    })
    function child(ctx){
      record('child',ctx)
      return new Response('moved',{status:307,headers:[
        ['location','/next'],['set-cookie','a=1'],['set-cookie','b=2']
      ]})
    }
    nested.get('/songs/:track',child)
    nested.route('ANY','/open/:track',child)
    const res=await router.fetch(base+path,{method,headers:{'x-source':'wire'}})
    rows.push({method,path,target:target??null,separate,calls,
      response:[res.status,res.headers.get('allow'),res.headers.get('location'),res.headers.getSetCookie(),await res.text()]})
  }
  return rows
}

// Rewriting the routing context must leave the original absolute Fetch
// Request intact. Forward it unchanged or opt into another absolute URL.
export async function forwardedOrigins(create=createRouter) {
  const url='https://west.example.org:8443/tracks/a%2Fb?view=full'
  const rows=[]
  for(const separate of [false,true])for(const method of ['GET','HEAD','POST','PATCH']){
    const replacement=method==='PATCH'?url.replace('west','east'):null
    let entered=false
    const parent=create({middleware:[(ctx,next)=>{
      if(!entered){
        entered=true
        ctx.url=new URL('https://console.example.org/forward')
        ctx.method='PATCH'
      }
      return next()
    }]})
    const secondary=separate?create():parent
    parent.patch('/forward',ctx=>{
      const request=replacement?new Request(replacement,ctx.request):ctx.request
      return (separate?secondary:ctx.router).fetch(request)
    })
    const redirect=ctx=>new Response(ctx.params.id,{
      status:307,headers:{location:new URL('/'+ctx.params.team+'/listen'+ctx.url.search,ctx.url).href}
    })
    const path='https://:team.example.org:8443/tracks/:id?view'
    secondary.get(path,redirect)
    secondary.patch(path,redirect)
    const response=await parent.fetch(url,{method})
    rows.push({url,method,separate,replacement,response:[
      response.status,response.headers.get('allow'),response.headers.get('location'),await response.text()
    ]})
  }
  return rows
}

if(process.argv[2]==='--json'){
  console.log(JSON.stringify(await methodWork()))
}else if(process.argv[2]==='--forwarded'){
  console.log(JSON.stringify(await forwardedMethods()))
}else if(process.argv[2]==='--origin'){
  console.log(JSON.stringify(await forwardedOrigins()))
}
