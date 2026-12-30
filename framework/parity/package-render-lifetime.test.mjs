import ts from 'typescript'
import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {test} from 'node:test'
import {local,pinned,requireAt} from './ui-fixture.mjs'

function api(dir){
  const from=requireAt(dir),name=dir===pinned?'remix':'plasma'
  return {...from(name+'/router'),...from(name+'/middleware/csp'),...from(name+'/middleware/render'),
    ...from(name+'/component'),...from(name+'/component/server'),jsx:from(name+'/component/jsx-runtime').jsx}
}
const turn=()=>new Promise(done=>setImmediate(done))

async function cancelled(dir,order,same,when){
  const {jsx,Frame,renderToStream}=api(dir)
  // b slots block the shell. A d slot waits behind its fallback.
  const gates=Array.from(order,()=>Promise.withResolvers()),errors=[]
  const reason=Error('superseded')
  const nodes=Array.from(order,(letter,i)=>jsx(Frame,{src:String(i),fallback:letter==='d'?'waiting':undefined}))
  const reader=renderToStream(nodes,{
    resolveFrame(src){return gates[Number(src)].promise},
    onError:error=>errors.push(error?.message??error)
  }).getReader()
  const first=reader.read()
  if(!order.includes('b'))await first
  const reject=i=>gates[i].reject(same?reason:Error('child '+i))
  if(when==='before')reject(gates.length-1)
  if(when==='tick'){
    reject(gates.length-1)
    await Promise.resolve()
  }
  await reader.cancel(reason)
  if(when==='resolve')gates[0].resolve('html')
  for(let i=gates.length-1;i>=0;i--)reject(i)
  await first
  await turn()
  assert.equal((await reader.read()).done,true)
  return errors
}

test('reader replacement silences its own reason and observes only the active frame group',async()=>{
  for(const order of ['b','d','db','bd','bb','dd','bbb']){
    for(const same of [true,false]){
      for(const when of ['after','before','tick','resolve']){
        const expected=await cancelled(pinned,order,same,when)
        assert.deepEqual(await cancelled(local,order,same,when),expected,[order,same,when].join('/'))
        if(same)assert.deepEqual(expected,[])
        if(!same&&when==='after'){
          assert.deepEqual(expected,order.includes('b')
            ?['child '+order.indexOf('b')]:Array.from(order,(_,i)=>'child '+(order.length-1-i)))
        }
      }
    }
  }
})

test('a cancelled frame compares the reason by identity, including default and null reasons',async()=>{
  for(const deferred of [false,true]){
    for(const reason of [undefined,null,'closed',Error('same message')]){
      for(const dir of [pinned,local]){
        const {renderToStream,jsx,Frame}=api(dir)
        const result=Promise.withResolvers(),seen=[]
        const reader=renderToStream(jsx(Frame,{src:'/child',fallback:deferred?'loading':undefined}),{
          resolveFrame:()=>result.promise,onError:failure=>seen.push(failure)
        }).getReader()
        if(deferred)await reader.read()
        await reader.cancel(reason)
        const failure=reason instanceof Error?Error(reason.message):reason
        result.reject(failure)
        await turn()
        // An omitted reason creates an AbortError. A rejected undefined is
        // independent of it, as are two distinct Errors with the same text.
        if(reason===undefined||reason instanceof Error){
          assert.equal(seen.length,1)
          assert.equal(seen[0],failure)
        }else assert.deepEqual(seen,[])
      }
    }
  }
})

async function policyEvents(dir,enforce,report,inherited){
  const {RequestContext,csp,inheritCspNonce,CspNonce,getCspNonce,render,jsx}=api(dir)
  const trace=[],ctx=new RequestContext(new Request('https://example.invalid/'))
  ctx.set(CspNonce,'initial')
  if(inherited)inheritCspNonce(ctx.request,'fixed')
  const policy=(kind,key)=>{
    function create({nonce,context}){
      trace.push([key,nonce,getCspNonce(context)])
      if(kind==='throw')throw Error('policy failed')
      if(kind==='reject')return Promise.reject(Error('policy failed'))
      return {scriptSrc:["'nonce-"+nonce+"'"]}
    }
    if(kind==='static')return "img-src 'none'"
    if(kind==='fn'||kind==='throw'||kind==='reject')return create
    if(kind==='async')return async options=>create(options)
  }
  const layer=csp({policy:policy(enforce,'p'),reportOnlyPolicy:policy(report,'r')})
  const run=render()
  const response=layer(ctx,()=>{
    trace.push(['next',getCspNonce(ctx)])
    return Promise.resolve(run(ctx,()=>ctx.render(jsx('html',{children:jsx('head',{})}))))
  })
  // The policy owns its captured nonce. Each render can observe the latest
  // context value unless the document already provided an inherited nonce.
  trace.push('after')
  ctx.set(CspNonce,'next')
  let turns=Promise.resolve()
  for(let i=1;i<=6;i++){
    turns=turns.then(()=>{trace.push(i);ctx.set(CspNonce,'turn-'+i)})
  }
  try{
    const value=await response
    trace.push([Object.fromEntries(value.headers),await value.text()])
  }catch(error){trace.push(['failed',error.message])}
  await turns
  return trace
}

test('policy evaluation and renderer capture preserve the document nonce across async turns',async()=>{
  const modes=[['static','none'],['none','static'],['static','static'],['fn','fn'],['async','async'],
    ['async','static'],['none','async'],['static','throw'],['throw','static'],['fn','reject'],['reject','none']]
  for(const inherited of [true,false]){
    for(const [enforce,report] of modes){
      const expected=await policyEvents(pinned,enforce,report,inherited)
      assert.deepEqual(await policyEvents(local,enforce,report,inherited),expected,
        [enforce,report,inherited].join('/'))
      const dispatched=expected.find(row=>row[0]==='next')
      if(expected.some(row=>row[0]==='failed')){
        assert.equal(dispatched,undefined)
        assert.ok([enforce,report].some(mode=>mode==='throw'||mode==='reject'))
      }else{
        const nonce=dispatched[1]
        if(inherited)assert.equal(nonce,'fixed')
        else if(enforce==='fn'&&report==='fn')assert.equal(nonce,'turn-3')
        else if(enforce==='static'&&report==='none')assert.equal(nonce,'turn-1')
        assert.ok(expected.at(-1)[1].includes('nonce="'+nonce+'"'))
      }
    }
  }
})

async function redirects(dir,kind){
  const {createRouter,render,Frame,jsx,inheritCspNonce,getCspNonce,CspNonce}=api(dir)
  let parent
  const events=[]
  const host=createRouter({middleware:[render({onError:error=>events.push(['reported',error.message])})],
    defaultHandler(ctx){
      if(ctx.url.pathname==='/'){
        parent=ctx
        return ctx.render(jsx(Frame,{src:'/child'}))
      }
      parent.set(CspNonce,'late')
      const index=Number(ctx.url.search.slice(1))
      events.push(['frame',index,getCspNonce(ctx),ctx.get(CspNonce),ctx.headers.get('x-remix-top-frame-src')])
      const limit=kind==='normal'||kind==='early'?2:21
      if(index===limit)return ctx.render('done')
      return new Response(new ReadableStream({
        cancel(){
          events.push(['cancel',index])
          if(kind==='early'||index===20&&kind==='reject')throw Error('cleanup failed')
          if(index===20&&kind==='stall')return new Promise(()=>{})
        }
      }),{status:302,headers:{location:'?'+(index+1)}})
    }})
  const request=new Request('https://origin.invalid/')
  inheritCspNonce(request,'page-nonce')
  const promise=host.fetch(request).then(async response=>events.push(['ok',(await response.text()).includes('done')]),
    error=>events.push(['failed',error.message]))
  let timer
  try{
    await Promise.race([promise,new Promise(done=>{timer=setTimeout(()=>{events.push(['timeout']);done()},2000)})])
  }finally{clearTimeout(timer)}
  return events
}

test('redirect exhaustion wins over a rejecting or stalled final cleanup',async()=>{
  for(const mode of ['normal','early','loop','reject','stall']){
    const expected=await redirects(pinned,mode),actual=await redirects(local,mode)
    if(mode==='normal'||mode==='early'){
      assert.deepEqual(actual,expected,mode)
      assert.deepEqual(expected.at(-1),mode==='normal'?['ok',true]:['failed','cleanup failed'])
      continue
    }
    const failure='Too many frame redirects while resolving https://origin.invalid/child'
    assert.deepEqual(expected.slice(-2),[['reported',failure],['failed',failure]])
    assert.equal(expected.filter(row=>row[0]==='frame').length,21)
    // Also release the discarded body on the terminal hop. The reference
    // leaves this one body untouched. All other events must match in order.
    assert.deepEqual(actual,[...expected.slice(0,-2),['cancel',20],...expected.slice(-2)],mode)
  }
})

async function mutation(dir,when,readEarly,redirect,options){
  const {createRouter,render,Frame,jsx}=api(dir)
  const events=[]
  const mutate=ctx=>{
    const host=when==='same'?'original':'other'
    ctx.request=new Request('https://'+host+'.invalid/',{
      headers:{cookie:'private='+host,authorization:'test-'+host}
    })
  }
  const app=createRouter({middleware:[(ctx,next)=>{
    if(ctx.url.pathname==='/'){
      if(readEarly)void ctx.headers
      if(when==='before')mutate(ctx)
    }
    return next()
  },render(options)],defaultHandler(ctx){
    if(ctx.url.pathname==='/'){
      if(when==='after'||when==='same')mutate(ctx)
      return ctx.render(jsx(Frame,{src:'https://original.invalid/child',name:'detail'}))
    }
    const read=name=>ctx.headers.get(name)
    events.push([ctx.url.href,read('x-remix-target'),read('cookie'),read('authorization'),read('x-remix-top-frame-src')])
    if(redirect&&ctx.url.pathname==='/child')return Response.redirect('https://away.invalid/out')
    if(ctx.url.pathname==='/out')return Response.redirect('https://original.invalid/back')
    return new Response('ok',{headers:{'content-type':'text/html'}})
  }})
  await (await app.fetch(new Request('https://original.invalid/',{
    headers:{cookie:'private=original',authorization:'test-original'}
  }))).text()
  return events
}

test('a changed request origin cannot restore private frame headers, even after renderer installation',async()=>{
  for(const when of ['before','after','never','same']){
    for(const readEarly of [true,false]){
      for(const redirect of [false,true]){
        const expected=await mutation(pinned,when,readEarly,redirect)
        const actual=await mutation(local,when,readEarly,redirect)
        assert.deepEqual(await mutation(local,when,readEarly,redirect,trusted),actual)
        const changed=when==='before'||when==='after'
        const owner=changed&&!readEarly?'other':'original'
        assert.deepEqual(expected[0].slice(2,4),['private='+owner,'test-'+owner])
        const target=['https://original.invalid/child','detail']
        if(changed)assert.deepEqual(actual[0],[...target,null,null,null])
        else assert.deepEqual(actual[0],expected[0])
        assert.deepEqual(actual.slice(1),expected.slice(1))
        assert.deepEqual(actual.slice(1),redirect?[
          ['https://away.invalid/out','detail',null,null,null],
          ['https://original.invalid/back','detail',null,null,null],
        ]:[])
      }
    }
  }
})

function declarations(dir,exact){
  const name=dir===pinned?'remix':'plasma'
  const lines=[
    "import {csp,type CspOptions,type CspPolicy,type CspPolicyFactory} from '"+name+"/middleware/csp'",
    "import {render,renderWith,type RenderOptions} from '"+name+"/middleware/render'",
    "import {RequestContext,createRouter} from '"+name+"/router'",
    "declare const options:CspOptions",
    "declare const input:CspPolicy",
    "declare const undecided:CspPolicy|undefined",
    "csp(options)",
    "csp({policy:input})",
    "csp({policy:()=>input})",
    "csp({policy:'sandbox',reportOnlyPolicy:undefined})",
    "csp({policy:undefined,reportOnlyPolicy:'sandbox'})",
    "csp({policy:undecided,reportOnlyPolicy:'sandbox'})",
    "csp({policy:undecided})",
    "csp({policy:'sandbox',unexpected:1})",
    "csp({policy:'sandbox',reportingEnpoints:{reports:'/report'}})",
    "csp({policy:'sandbox',filter:response=>response.ok,extra:true})",
    "csp({policy:()=>({scriptSrc:[],extra:[]})})",
    "csp({policy:()=>Math.random()>0.5?{scriptSrc:[]}:{imgSrc:[]}})",
    "csp({policy:()=>Math.random()>0.5?{scriptSrc:[]}:{imgSrc:[],bad:true}})",
    "csp({policy:({nonce})=>({scriptSrc:[nonce]}),reportOnlyPolicy:({nonce})=>({scriptSrc:[nonce]})})",
    "csp({policy:{get(){return []},set(){},delete(){}}})",
    "csp({policy:{sandbox:[],reportTo:'local'},reportingEndpoints:{local:'/report'}})",
    "csp({policy:{scriptSrc:[true]}})",
    "csp({policy:async({nonce})=>({reportTo:nonce})})",
    "csp({policy:async({nonce})=>({reportTo:nonce,extra:1})})",
    "csp({policy:undefined})",
    "csp({policy:null})",
    "csp({policy:()=>undefined})",
    "csp({policy:async()=>undefined})",
    "renderWith(ctx=>(input:string,init?:number)=>new Response(input))",
    "render({assets:{async getScriptEntry(source){return {href:source,preloads:[],importMap:{imports:{},scopes:undefined}}}}})",
    "createRouter({middleware:[csp({policy:'sandbox'}),render()],defaultHandler(ctx){return ctx.render(2)}})",
  ]
  const file=join(dir,'policy-consumer.mts')
  writeFileSync(file,lines.join('\n'))
  const program=ts.createProgram([file],{strict:true,exactOptionalPropertyTypes:exact,noEmit:true,
    target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.NodeNext,types:[],skipLibCheck:dir===pinned})
  const rejected=new Set()
  for(const diagnostic of ts.getPreEmitDiagnostics(program)){
    assert.equal(diagnostic.file?.fileName,file,ts.flattenDiagnosticMessageText(diagnostic.messageText,'\n'))
    const line=diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start).line
    rejected.add(line)
  }
  return lines.filter((_,i)=>rejected.has(i))
}

test('strict CSP options reject misspelt settings and keep optional policy inference',()=>{
  for(const exact of [false,true]){
    const expected=declarations(pinned,exact)
    assert.deepEqual(declarations(local,exact),expected)
    assert.ok(expected.some(line=>line.includes('reportingEnpoints')))
    assert.ok(expected.includes('csp({policy:async()=>undefined})'))
    assert.ok(!expected.includes("csp({policy:'sandbox',reportOnlyPolicy:undefined})"))
    assert.ok(!expected.includes('csp(options)'))
  }
})

async function disconnect(dir,deferred){
  const {createRouter,render,Frame,jsx}=api(dir)
  const ready=Promise.withResolvers(),stop=new AbortController(),trace=[]
  const reason=Error('disconnected')
  const app=createRouter({
    middleware:[render({onError:error=>trace.push(['reported',error.message])})],
    defaultHandler(ctx){
      if(ctx.url.pathname==='/')return ctx.render(jsx(Frame,{src:'./first',fallback:deferred?'waiting':undefined}))
      if(ctx.url.pathname==='/first')return Response.redirect('https://test.invalid/final')
      const {signal}=ctx.request
      return new Promise((resolve,reject)=>{
        signal.addEventListener('abort',()=>{
          trace.push(['child',signal.reason===reason])
          reject(signal.reason)
        },{once:true})
        ready.resolve()
      })
    }
  })
  const response=app.fetch(new Request('https://test.invalid/',{signal:stop.signal}))
  await ready.promise
  const reader=deferred?(await response).body.getReader():undefined
  if(reader)assert.equal((await reader.read()).done,false)
  stop.abort(reason)
  if(reader)trace.push(['closed',(await reader.read()).done])
  else trace.push(['failed',await response.then(()=>false,error=>error===reason)])
  await turn()
  return trace
}
test('request abort reaches redirected children without reporting the abort reason', {timeout:2500},async()=>{
  for(const deferred of [false,true]){
    const expected=await disconnect(pinned,deferred)
    assert.deepEqual(await disconnect(local,deferred),expected)
    assert.deepEqual(expected,[['child',true],[deferred?'closed':'failed',true]])
  }
})

const trusted={compatibility:'remix-3.5.0'}

async function frameDemand(dir,options){
  const {createRouter,render,Frame,jsx}=api(dir)
  let pulls=0
  const encoder=new TextEncoder(),middleware=render(options)
  // A shared options object cannot enable or disable eager reads later.
  if(options)options.compatibility=Object.hasOwn(options,'compatibility')?undefined:trusted.compatibility
  const app=createRouter({
    middleware:[middleware],
    defaultHandler(ctx){
      if(ctx.url.pathname==='/')return ctx.render(jsx(Frame,{src:'/updates'}))
      return new Response(new ReadableStream({
        pull(controller){
          controller.enqueue(encoder.encode('item'+(++pulls)+';'))
          if(pulls===80)controller.close()
        }
      }),{headers:{'content-type':'text/html'}})
    }
  })
  const response=await app.fetch(new Request('https://test.invalid/'))
  await turn()
  const unread=pulls
  const text=(await response.text()).replace(/\bf[0-9a-f]{8}\b/g,'ID')
  return {unread,text}
}

test('only explicit trusted render middleware drains finite tails before demand',async()=>{
  const expected=await frameDemand(pinned)
  assert.equal(expected.unread,80)
  assert.match(expected.text,/item79;item80;$/)
  assert.deepEqual(await frameDemand(local,{...trusted}),expected)
  for(const options of [undefined,{},Object.create(trusted)]){
    const actual=await frameDemand(local,options)
    assert.ok(actual.unread>0&&actual.unread<80)
    assert.equal(actual.text,expected.text)
  }
  assert.throws(()=>api(local).render({compatibility:'latest'}),/Unsupported renderer compatibility/)
})

async function delayedRedirect(dir,options,action,fail){
  const {createRouter,render,Frame,jsx}=api(dir)
  const started=Promise.withResolvers(),release=Promise.withResolvers()
  const trace=[],stop=new AbortController(),reason=Error('superseded')
  const app=createRouter({
    middleware:[render({...options,onError:error=>trace.push(error.message)})],
    async defaultHandler(ctx){
      if(ctx.url.pathname==='/'){
        const response=ctx.render(jsx(Frame,{src:'/first'}))
        if(action!=='replace')return response
        await started.promise
        await response.body.cancel(reason)
        const replacement=ctx.render(jsx(Frame,{src:'/second'}))
        return new Response(replacement.body,{status:202})
      }
      if(ctx.url.pathname==='/first'||ctx.url.pathname==='/second'){
        const first=ctx.url.pathname==='/first'
        return new Response(new ReadableStream({
          cancel(){
            if(!first)return
            trace.push('cleaning')
            started.resolve()
            return release.promise
          }
        }),{status:307,headers:{location:first?'/target':'/fresh'}})
      }
      trace.push(ctx.url.pathname)
      return ctx.render('ok')
    }
  })
  const result=app.fetch(new Request('https://test.invalid/',{signal:stop.signal})).then(
    async response=>{
      assert.match(await response.text(),/ok/)
      trace.push(response.status)
    },
    error=>trace.push(error===reason?'aborted':'failed: '+error.message))
  await started.promise
  if(action==='abort')stop.abort(reason)
  await turn()
  const waiting=trace.slice()
  if(fail)release.reject(Error('cleanup failed'))
  else release.resolve()
  await result
  await turn()
  return {waiting,trace}
}

test('intermediate redirect cleanup belongs only to its rendered response',{timeout:2500},async()=>{
  for(const action of ['keep','replace','abort']){
    for(const fail of [false,true]){
      const expected=await delayedRedirect(pinned,{},action,fail)
      assert.deepEqual(await delayedRedirect(local,trusted,action,fail),expected,action+' '+fail)
      const actual=await delayedRedirect(local,{},action,fail)
      if(action==='keep'){
        assert.deepEqual(actual,expected)
        assert.deepEqual(actual.waiting,['cleaning'])
        assert.deepEqual(actual.trace,fail?['cleaning','cleanup failed','failed: cleanup failed']:['cleaning','/target',200])
      }else{
        // The default relinquishes stalled cleanup on disconnect or explicit
        // replacement. Even late success cannot dispatch an abandoned target.
        const done=action==='abort'?['cleaning','aborted']:['cleaning','/fresh',202]
        assert.deepEqual(actual,{waiting:done,trace:done})
      }
    }
  }
})

test('a late redirect after invalid response initialisation cannot resume a discarded render',async()=>{
  const {createRouter,render,Frame,jsx}=api(local)
  const release=Promise.withResolvers(),trace=[]
  const app=createRouter({
    middleware:[render({onError:error=>trace.push(error.message)})],
    async defaultHandler(ctx){
      if(ctx.url.pathname==='/'){
        assert.throws(()=>ctx.render(jsx(Frame,{src:'/first'}),{status:204}),TypeError)
        release.resolve()
        return ctx.render('recovered')
      }
      if(ctx.url.pathname==='/first'){
        await release.promise
        return new Response(new ReadableStream({
          cancel(){trace.push('cancelled');throw Error('late cleanup')}
        }),{status:302,headers:{location:'/later'}})
      }
      trace.push('unexpected target')
      return ctx.render('unexpected')
    }
  })
  const response=await app.fetch(new Request('https://test.invalid/'))
  assert.match(await response.text(),/recovered/)
  await turn()
  assert.deepEqual(trace,['cancelled'])
})

// URL and shell construction retain the installation request. A child
// dispatch (including each redirect) takes its signal from the live context.
async function replacement(dir,options,phase,fail){
  const {createRouter,render,Frame,jsx}=api(dir),trace=[]
  const started=Promise.withResolvers(),release=Promise.withResolvers()
  const change=new AbortController(),failure=Error('replacement cancelled')
  let parent
  const moved=new Request('https://test.invalid/moved/',{signal:change.signal})
  function replace(){parent.request=moved}
  const router=createRouter({
    middleware:[render({...options,onError:e=>trace.push(['error',e.message])})],
    async defaultHandler(ctx){
      if(ctx.url.pathname==='/moved/')return ctx.render('previous render')
      if(ctx.url.pathname==='/base/'){
        parent=ctx
        if(phase==='before'||phase==='reused')replace()
        const result=ctx.render(jsx(Frame,{src:'first'}))
        if(phase==='after')replace()
        return result
      }
      if(ctx.url.pathname==='/base/first'){
        if(phase==='redirect')replace()
        return Response.redirect('https://test.invalid/base/second')
      }
      const {signal}=ctx.request
      started.resolve()
      await release.promise
      trace.push([ctx.url.pathname,signal.aborted,signal.reason===failure])
      return new Response('result',{headers:{'content-type':fail?'application/json':'text/html'}})
    }
  })
  if(phase==='reused')await (await router.fetch(moved)).text()
  let shell
  const request=router.fetch(new Request('https://test.invalid/base/')).then(
    response=>{shell=response.status;return response.text().then(
      text=>['html',text.includes('result')],e=>['body',e.message])},
    e=>{shell='failed';return ['fetch',e.message]})
  await started.promise
  await turn()
  trace.push(['ready',shell??'pending'])
  if(!fail)change.abort(failure)
  release.resolve()
  trace.push(await request)
  return trace
}

test('replacement requests control frame hops and trusted shell tracking',{timeout:4000},async()=>{
  const results=[]
  for(const phase of ['before','after','redirect','reused'])for(const fail of [false,true]){
    const expected=await replacement(pinned,{},phase,fail)
    const actual=await replacement(local,trusted,phase,fail)
    const regular=await replacement(local,{},phase,fail)
    results.push({phase,fail,expected,actual,regular})
  }
  for(const {phase,fail,expected,actual,regular} of results){
    const message=fail?'Frame response must be HTML':'replacement cancelled'
    const reused=phase==='reused'
    assert.deepEqual(expected,[['ready',reused?'pending':200],['/base/second',!fail,!fail],['error',message],[reused?'fetch':'body',message]])
    assert.deepEqual(actual,expected,phase)
    assert.deepEqual(regular,[['ready','pending'],...expected.slice(1,3),['fetch',message]],phase)
  }
})
