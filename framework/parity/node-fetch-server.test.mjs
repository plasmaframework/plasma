import assert from 'node:assert/strict'
import test from 'node:test'
import {EventEmitter,once} from 'node:events'
import {createServer,request} from 'node:http'
import * as https from 'node:https'
import * as http2 from 'node:http2'
import {connect} from 'node:net'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {setImmediate} from 'node:timers/promises'
import * as reference from 'remix/node-fetch-server'
import * as plasma from '../src/node-fetch-server.mjs'

const hostname='127.0.0.1'
async function compare(operation){
  const expected=await operation(reference)
  const actual=await operation(plasma)
  assert.deepEqual(actual,expected)
  return actual
}
function capture(url,{method='GET',path='/',headers={},body,ca}={}){
  return new Promise((resolve,reject)=>{
    const req=(ca?https.request:request)(url,{ca,method,path,headers,agent:false},res=>{
      const chunks=[]
      res.on('data',data=>chunks.push(data))
      res.on('error',reject)
      res.on('end',()=>{
        const {'date':date,connection,'keep-alive':keep,...fields}=res.headers
        resolve([res.statusCode,res.statusMessage,fields,Buffer.concat(chunks).toString('hex')])
      })
    })
    req.on('error',reject)
    req.end(body)
  })
}
async function listener(api,handler,opts,run){
  const server=createServer(api.createRequestListener(handler,opts))
  server.listen(0,hostname)
  await once(server,'listening')
  try{return await run('http://'+hostname+':'+server.address().port)}
  finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
}

test('trusted proxies, authority overrides, peer addresses and raw body framing',{timeout:15000},async()=>{
  const traces=await compare(async api=>{
    const observed=[]
    for(const options of [{},{trustProxy:true},{trustProxy:true,host:'fixed.test:9301',protocol:'https:'}]){
      const log=[]
      await listener(api,async (req,peer)=>{
        const clone=req.clone()
        const body=await req.text()
        assert.equal(await clone.text(),body)
        observed.push([req.method,req.url,req.headers.get('host'),peer.address,peer.family,
          peer.port===4321?peer.port:peer.port>0,req.body===null,body,req.bodyUsed])
        return new Response(null,{status:204})
      },{...options,onError:e=>{log.push(e.message)}},async url=>{
        for(const forwarded of [
          {},{forwarded:'for=192.0.2.2:4321;host=other.test;proto=https'},
          {forwarded:'for="[2001:db8::2]:4321";host="app.test:8080";proto="HTTP:"'},
          {forwarded:'u="a,b;c"; proto=HTTPS, for=192.0.2.1;HOST=next.test'},
          {'x-forwarded-proto':'https, http','x-forwarded-host':'a.test, b.test','x-forwarded-for':'192.0.2.9:4321, 10.0.0.1'},
          {forwarded:'for=unknown;proto=ftp','x-forwarded-for':'::1','x-forwarded-proto':'https'},
          {forwarded:'for=_foo;host=bad@name'}, {forwarded:'host="/bad"'},
          {'x-forwarded-host':'a.test:65536'},{'x-forwarded-host':'valid.test?ignored'},
        ]){
          const [status]=await capture(url,{headers:{host:'test.example:80',...forwarded},path:'/a?x=2&x=3'})
          observed.push([status,log.splice(0)])
        }
        for(const method of ['GET','HEAD','POST','DELETE','PUT','PATCH','OPTIONS']){
          for(const body of method==='GET'||method==='HEAD'?[undefined]:[undefined,'','茶 & +']){
            const [status]=await capture(url,{method,headers:{host:'app.example',...(body===undefined?{}:{'content-length':Buffer.byteLength(body)})},path:'//other.test/path',body})
            assert.equal(status,204,JSON.stringify([method,body,log]))
          }
        }
        for(const path of ['/x\\bad','/x?ok=\\value','/x/../test','/path%2Fvalue']){
          const [status]=await capture(url,{headers:{host:'test.example'},path})
          observed.push([status,log.splice(0)])
        }
      })
    }
    return observed
  })
  assert.ok(traces.some(t=>t[0]===400))
  assert.ok(traces.some(t=>t[3]==='2001:db8::2'))
})

test('protocol overrides have explicit HTTP(S) defaults and validation',{timeout:12000},async()=>{
  const fields={host:'private.test:80',forwarded:'proto=https;host=public.test:443'}
  const path='/items?key=1'
  const options=protocol=>({protocol,trustProxy:true,onError:error=>new Response(error.name,{status:500})})
  const handle=request=>new Response(request.url)
  function direct(api,protocol){
    const req={method:'GET',url:path,httpVersionMajor:1,socket:{},headers:fields}
    return api.createRequest(req,new EventEmitter(),options(protocol)).url
  }
  async function probe(url){
    const [status,,,body]=await capture(url,{headers:fields,path})
    return [status,Buffer.from(body,'hex').toString()]
  }
  async function running(api,protocol){
    const app=await api.serve({hostname,port:0,fetch:handle,...options(protocol)})
    try{
      // Reconstructing an external URL never changes the local listener.
      assert.equal(app.protocol,'http')
      assert.equal(app.url.protocol,'http:')
      return await probe(app.url)
    }finally{await app.stop(true)}
  }
  const plain='http://public.test:443'+path, secure='https://public.test'+path
  for(const [protocol,url] of [[undefined,secure],['',secure],['http',plain],['HTTPS',secure],
    ['http:',plain],['https:',secure],['HtTp:',plain]]){
    const result=[200,url]
    assert.deepEqual(await compare(api=>running(api,protocol)),result)
    assert.equal(direct(plasma,protocol),url)
    assert.deepEqual(await listener(plasma,handle,options(protocol),probe),result)
    const literal=protocol===undefined||protocol.endsWith(':')
    if(literal)assert.equal(direct(reference,protocol),url)
    else assert.throws(()=>direct(reference,protocol),TypeError)
    assert.deepEqual(await listener(reference,handle,options(protocol),probe),literal?result:[500,'TypeError'])
  }
  // Node Request can represent a non-HTTP scheme. This adapter only serves
  // HTTP(S), so unrelated schemes cannot silently fall through to the proxy.
  assert.equal(direct(reference,'ws:'),'ws://public.test:443'+path)
  assert.deepEqual(await running(reference,'ws:'),[200,'ws://public.test:443'+path])
  for(const protocol of ['ws:','ftp','https://',' https:','bad\nheader','http::',null,42,{}]){
    const failure={name:'TypeError',message:/request protocol/}
    assert.throws(()=>direct(plasma,protocol),failure)
    assert.throws(()=>plasma.createRequestListener(handle,options(protocol)),failure)
    await assert.rejects(running(plasma,protocol),failure)
  }
})

test('native response operations, clone, header snapshots and invalid inputs',async()=>{
  await compare(async ({FastResponse:R})=>{
    const out=[]
    for(const make of [()=>null,()=>'',()=>new Uint8Array([1,2,255]),()=>new Blob(['body'],{type:'text/ok'}),
      ()=>new URLSearchParams('a=b%20c'),()=>new DataView(Uint8Array.of(1,2,3).buffer)]){
      const headers=new Headers({'x-first':'one'})
      const data=make()
      const r=new R(data,{headers,status:202,statusText:'Créé'})
      if(data instanceof Uint8Array)data.fill(0)
      headers.set('x-first','later')
      r.headers.append('x-first','two')
      const clone=r.clone()
      out.push([r instanceof Response,r.status,r.statusText,r.type,r.ok,r.url,r.redirected,r.headers===r.headers,
        Object.fromEntries(r.headers),clone.constructor.name,r.bodyUsed,[...await r.bytes()],r.bodyUsed,[...await clone.bytes()]])
    }
    for(const run of [()=>R.json({note:'雨'}),()=>R.json(null,{headers:{'Content-Type':'text/test'}}),
      ()=>R.redirect('https://example.test/é',307),()=>R.error(),()=>new R('ok',{status:204}),
      ()=>new R(null,{status:199}),()=>new R('a',{status:'201'}),()=>new R('a',{statusText:'a\nb'}),
      ()=>R.json(undefined),()=>R.redirect('/bad',301),()=>R.redirect('https://app.test',300)]){
      try{
        const r=run()
        out.push([r.constructor.name===R.name,r.status,r.type,r.ok,[...r.headers],await r.text()])
      }catch(e){out.push([e.name,e.message])}
    }
    return out
  })
})

test('fast response redirects snapshot URL.href and check string URLs before status',async()=>{
  const href='https://example.test/a%20b?lang=en#summary'
  const rows=await compare(({FastResponse:R})=>{
    class AppURL extends URL {
      toString(){return this.pathname}
    }
    const result=[]
    for(const status of [undefined,301,303,307,308,300,304]){
      const url=new AppURL(href)
      result.push(outcome(()=>{
        const response=R.redirect(url,status)
        url.pathname='/changed'
        return [response.status,response.headers.get('location'),response.clone().headers.get('location')]
      }))
    }
    for(const status of [301,300])result.push(outcome(()=>R.redirect('/relative',status)))
    return result
  })
  assert.deepEqual(rows.slice(0,5),[302,301,303,307,308].map(status=>[status,href,href]))
  for(const error of rows.slice(5,7))assert.match(error,/^RangeError: Invalid redirect status code/)
  for(const error of rows.slice(7))assert.match(error,/^TypeError: Invalid URL/)
})

test('fast JSON responses snapshot headers in status and statusText evaluation order',async()=>{
  const rows=await compare(({FastResponse:R})=>{
    function read(kind,status=201,...fail){
      const events=[]
      let value='initial'
      function get(name){
        events.push(name)
        if(fail.includes(name))throw Error(name)
      }
      const field=()=>{get('field');return value}
      let headers
      if(kind==='iterable')headers={*[Symbol.iterator](){yield ['x-value',field()]}}
      else if(kind!=='missing'){
        headers={get 'x-value'(){return field()}}
        if(kind==='typed')headers['Content-Type']='text/test'
      }
      const result=outcome(()=>{
        const response=R.json({ok:true},{
          get headers(){get('headers');return headers},
          get status(){get('status');value='status';return status},
          get statusText(){get('statusText');value='updated';return 'Ready'},
        })
        value='late'
        return [response.status,response.statusText,response.headers.get('x-value'),response.headers.get('content-type')]
      })
      return [events,result]
    }
    return [
      read('missing'),read('plain'),read('typed'),read('iterable'),
      read('plain',201,'status','field'),read('plain',201,'statusText'),
      read('plain',99,'field'),read('typed',99,'field'),read('missing',99),
      read('iterable',99,'field'),
    ]
  })
  const init=['headers','status','statusText']
  const json='application/json'
  assert.deepEqual(rows.slice(0,7),[
    [init,[201,'Ready',null,json]],
    [[...init,'field'],[201,'Ready','updated',json]],
    [[...init,'field'],[201,'Ready','updated','text/test']],
    [['headers','field','status','statusText'],[201,'Ready','initial',json]],
    [['headers','status'],'Error: status'],
    [init,'Error: statusText'],
    [[...init,'field'],'Error: field'],
  ])
  for(const [events,error] of rows.slice(7,9)){
    assert.deepEqual(events,init)
    assert.match(error,/^RangeError: The status provided \(99\)/)
  }
  assert.deepEqual(rows[9],[['headers','field'],'Error: field'])
})

test('JSON header type detection stops before unrelated field descriptors',async()=>{
  const rows=await compare(({FastResponse:R})=>{
    return [99,200].map(status=>{
      const headers=new Proxy({'content-TYPE':'text/test','x-field':'late'},{
        getOwnPropertyDescriptor(target,key){
          if(key==='x-field')throw Error('late field')
          return Reflect.getOwnPropertyDescriptor(target,key)
        },
      })
      return outcome(()=>R.json({}, {status,headers}))
    })
  })
  assert.match(rows[0],/^RangeError: The status provided \(99\)/)
  assert.equal(rows[1],'Error: late field')
})

test('fast response buffers and locked streams are checked before reading header getters',async()=>{
  await compare(async ({FastResponse:R})=>{
    const rows=[]
    for(const make of [bytes=>bytes.buffer,bytes=>bytes.subarray(1,3),bytes=>new DataView(bytes.buffer,1,2)]){
      const bytes=Uint8Array.of(1,2,3,4)
      let reads=0
      const response=new R(make(bytes),{get headers(){
        bytes.fill(0)
        return {'x-reads':String(++reads)}
      }})
      rows.push([[...await response.bytes()],response.headers.get('x-reads'),reads])
    }
    const stream=new ReadableStream()
    const reader=stream.getReader()
    try{
      rows.push(outcome(()=>new R(stream,{get headers(){throw Error('unexpected headers')}})))
    }finally{reader.releaseLock()}
    return rows
  })
})

test('wire bytes, cookies, HEAD cancellation, fallback errors and streaming',{timeout:12000},async()=>{
  await compare(async api=>{
    const events=[],observed=[]
    for(const R of [Response,api.FastResponse]){
      await listener(api,req=>{
        const path=new URL(req.url).pathname
        if(path==='/throw')throw Error('sync')
        if(path==='/reject')return Promise.reject(Error('async'))
        const headers=new Headers([['set-cookie','one=1'],['set-cookie','two=2'],['x-latin','é']])
        const body=path==='/text'?'茶!':path==='/blob'?new Blob(['text']):path==='/empty'?null:
          path==='/binary'?Uint8Array.of(0,255,128):
          new ReadableStream({
            pull(c){c.enqueue(Uint8Array.of(255));c.enqueue(Uint8Array.of(0));c.close()},
            cancel(){events.push('cancel')}
          },{highWaterMark:0})
        return new R(body,{headers,status:201,statusText:'Créé'})
      },{onError:async e=>{
        events.push(e.message)
        if(e.message==='sync')return new Response('custom',{status:503})
      }},async url=>{
        for(const path of ['/text','/blob','/empty','/binary','/stream','/throw','/reject']){
          for(const method of ['GET','HEAD'])observed.push(await capture(url,{path,method}))
        }
      })
    }
    return {events,observed}
  })
})

test('temporary certificate, HTTPS and HTTP/2 authority and connection fields',{timeout:15000},async t=>{
  const root=mkdtempSync(join(tmpdir(),'plasma-tls-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  writeFileSync(join(root,'openssl.cnf'),'[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=extensions\n[dn]\nCN=localhost\n[extensions]\nsubjectAltName=IP:127.0.0.1\n')
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-config','openssl.cnf','-keyout','key.pem','-out','cert.pem'],{cwd:root,stdio:'pipe'})
  const tls={cert:readFileSync(join(root,'cert.pem')),key:readFileSync(join(root,'key.pem'))}
  await compare(async api=>{
    const errors=[]
    function fetch(req){
      return new api.FastResponse(JSON.stringify([req.url.replace(/:\d+\//,'/'),req.method,
        [...req.headers.keys()].includes(':authority'),req.headers.get('host')]),{headers:{
          connection:'x-remove','x-remove':'private','x-stay':'public'
        }})
    }
    const server=await api.serve({fetch,tls,hostname,port:0})
    let first
    try{first=await capture(server.url,{ca:tls.cert,headers:{host:'localhost'}})}
    finally{await server.stop(true)}
    const h2=http2.createSecureServer(tls,api.createRequestListener(fetch,{onError:e=>{errors.push(e.message)}}))
    h2.listen(0,hostname)
    await once(h2,'listening')
    const session=http2.connect('https://'+hostname+':'+h2.address().port,{ca:tls.cert})
    const replies=[]
    try{
      for(const host of [undefined,'app.test:443','wrong.test']){
        const req=session.request({':path':'/two',':authority':'app.test',host})
        const [headers]=await once(req,'response')
        const chunks=[]
        for await(const part of req)chunks.push(part)
        replies.push([headers[':status'],headers['x-remove'],headers['x-stay'],Buffer.concat(chunks).toString()])
      }
    }finally{
      session.destroy()
      await new Promise(resolve=>h2.close(resolve))
    }
    assert.deepEqual(replies.map(r=>r[0]),[200,200,400])
    return [first,replies,errors]
  })
})

test('serve tracks pending bodies, drains on request and aborts on forced stop',{timeout:10000},async()=>{
  for(const force of [false,true])await compare(async api=>{
    const begin=Promise.withResolvers(),gate=Promise.withResolvers(),events=[]
    const server=await api.serve({hostname,port:0,fetch:async request=>{
      request.signal.addEventListener('abort',()=>{events.push('abort');gate.resolve()})
      begin.resolve()
      await gate.promise
      return new Response('ok')
    }})
    const idle=connect(server.port,hostname)
    await once(idle,'connect')
    const closed=once(idle,'close')
    const result=capture(server.url).then(row=>row[0],()=>0)
    try{
      await begin.promise
      const counts=[server.pendingRequests]
      const stop=server.stop()
      assert.equal(server.stop(force),stop)
      await closed
      if(!force)gate.resolve()
      await stop
      await setImmediate()
      counts.push(server.pendingRequests)
      return [counts,server.hostname,server.protocol,server.url.hostname,await result,events]
    }finally{
      gate.resolve()
      idle.destroy()
      await server.stop(true)
    }
  })
})

test('low-level header, request and response bridges preserve bytes and duplicates',{timeout:10000},async()=>{
  const rows=await compare(async api=>{
    const rows=[]
    const server=createServer(async (req,res)=>{
      const wire=api.createHeaders(req)
      const request=api.createRequest(req,res,{host:'service.test',protocol:'https:'})
      const body=new Uint8Array(await request.arrayBuffer())
      rows.push([request.url,request.method,[...body],request.bodyUsed,wire.get('x-id'),request.headers.get('x-id')])
      await api.sendResponse(res,new Response(body,{headers:{'content-length':String(body.byteLength)}}))
    })
    server.listen(0,hostname)
    await once(server,'listening')
    try{
      const url='http://'+hostname+':'+server.address().port
      for(const body of [Buffer.from([0,255,42]),Buffer.alloc(128*1024,62)]){
        const result=await capture(url,{method:'POST',path:'/raw',body,headers:{'x-id':['a','b']}})
        assert.equal(result[3],body.toString('hex'))
      }
    }finally{await new Promise(resolve=>server.close(resolve))}
    return rows
  })
  assert.deepEqual(rows[0],['https://service.test/raw','POST',[0,255,42],true,'a, b','a, b'])
})

test('body cancellation on disconnect and explicit length completion',{timeout:10000},async()=>{
  await compare(async api=>{
    const events=[]
    for(const fixed of [true,false]){
      const ended=Promise.withResolvers()
      await listener(api,request=>{
        request.signal.addEventListener('abort',()=>events.push('aborted'))
        return new Response(new ReadableStream({
          start(c){c.enqueue(new TextEncoder().encode('data'))},
          cancel(){events.push('cancelled');ended.resolve()}
        }),{headers:fixed?{'content-length':'4'}:{}})
      },{},async url=>{
        if(fixed)assert.equal((await capture(url))[3],'64617461')
        else await new Promise((resolve,reject)=>{
          const r=request(url,res=>res.once('data',()=>{res.destroy();resolve()}))
          r.once('error',reject)
          r.end()
        })
        await ended.promise
      })
    }
    return events
  })
})

test('test server adapter rejects collisions and closes pending work',{timeout:10000},async()=>{
  const {createTestServer:upstream}=await import('remix/node-fetch-server/test')
  const {createTestServer:local}=await import('../src/node-fetch-test.mjs')
  const replay=async create=>{
    const start=Promise.withResolvers(),gate=Promise.withResolvers()
    const server=await create(req=>{
      if(req.url.endsWith('/slow')){start.resolve();return gate.promise}
      return new Response('ready')
    })
    try{
      assert.match(server.baseUrl,/^http:\/\/127\.0\.0\.1:\d+$/)
      await assert.rejects(plasma.serve({hostname,port:Number(new URL(server.baseUrl).port),fetch:()=>new Response()}),{code:'EADDRINUSE'})
      const first=await capture(server.baseUrl)
      const slow=capture(server.baseUrl,{path:'/slow'}).then(()=>true,()=>false)
      await start.promise
      await server.close()
      gate.resolve(new Response('late'))
      await server.close()
      await assert.rejects(capture(server.baseUrl))
      return [first,await slow]
    } finally {gate.resolve(new Response());await server.close()}
  }
  assert.deepEqual(await replay(local),await replay(upstream))
})

test('typed callers use the actual installed Node interfaces and cannot mix request and response types',async()=>{
  const {default:ts}=await import('typescript')
  const dir=import.meta.dirname
  const file=join(dir,'transport-consumer.mts')
  function diagnostics(source){
    const input=`
      import * as http from 'node:http'
      import * as https from 'node:https'
      import * as h2 from 'node:http2'
      import {createRequestListener,createRequest,createHeaders,sendResponse,serve,FastResponse,
        type ClientAddress,type FetchHandler,type ErrorHandler,type RequestOptions,
        type RequestListenerOptions,type FetchServer,type ServeOptions} from '${source}'
      const errors:ErrorHandler=err=>new Response(String(err),{status:500})
      const opts:RequestListenerOptions={onError:errors,trustProxy:false}
      const config:RequestOptions=opts
      const handle:FetchHandler=(req:Request,client:ClientAddress)=>FastResponse.json([req.url,client.port])
      declare const protocol:string
      const listener=createRequestListener(handle,opts)
      createRequestListener(handle,{...opts,protocol})
      const requestOptions:RequestOptions={protocol}
      const serverOptions:ServeOptions={fetch:handle,protocol}
      // @ts-expect-error protocol options are strings
      createRequestListener(handle,{protocol:42})
      // @ts-expect-error URL objects cannot replace a protocol
      serve({fetch:handle,protocol:new URL('https://app.test')})
      // @ts-expect-error proxy trust cannot stand in for the protocol
      const notAProtocol:RequestOptions={protocol:false}
      http.createServer(listener)
      https.createServer(listener)
      h2.createServer(listener)
      http.createServer(async (req,res)=>{
        const wire:Headers=createHeaders(req)
        await sendResponse(res,await handle(createRequest(req,res,config),{address:'::1',family:'IPv6',port:1}))
      })
      const settings:ServeOptions={fetch:handle,hostname:'127.0.0.1',port:0}
      const clear:FetchServer<http.Server>=await serve({fetch:handle})
      const secure:FetchServer<https.Server>=await serve({fetch:handle,tls:{}})
      await clear.stop(true)
      await secure[Symbol.asyncDispose]()

      // A one-argument handler may accept an optional, unrelated second
      // argument. The runtime determines dispatch arity from Function.length.
      const requestOnly=(req:Request,context: {label?:string}={})=>
        new Response(context.label??req.url)
      const inline:ServeOptions={fetch(req){return new Response(req.url)}}
      const contextual:ServeOptions={fetch:requestOnly,hostname:'127.0.0.1',port:0}
      const plain:FetchServer<http.Server>=await serve({fetch:requestOnly})
      const tls:FetchServer<https.Server>=await serve({fetch:requestOnly,tls:{}})
      const either:FetchServer=await serve(contextual)
      const nativeFetch:FetchServer<http.Server>=await serve({fetch})
      http.createServer(createRequestListener(requestOnly))
      http.createServer(createRequestListener(fetch))
      http.createServer(createRequestListener((request,peer)=>FastResponse.json([request.url,peer.port])))
      serve({fetch(request){return new Response(request.url)}})
      serve({fetch(request,peer){
        const url:string=request.url
        const family:'IPv4'|'IPv6'=peer.family
        return FastResponse.json([url,family])
      }})
      const incompatible=(req:Request,context:{label:string})=>new Response(context.label)
      // @ts-expect-error a required second argument must accept the peer address
      serve({fetch:incompatible})
      // @ts-expect-error a required second argument must accept the peer address
      createRequestListener(incompatible)
      // @ts-expect-error one-argument handlers must still return a Response
      createRequestListener((request:Request)=>request.url)
      // @ts-expect-error a node socket cannot stand in for a Web response
      http.createServer((req,res)=>sendResponse(res,req))
      // @ts-expect-error handlers must return a Response
      serve({fetch:()=>new Date()})
      // @ts-expect-error proxy trust must be explicit
      createRequestListener(handle,{trustProxy:'yes'})
    `
    const options={strict:true,module:ts.ModuleKind.NodeNext,target:ts.ScriptTarget.ESNext,
      noEmit:true,types:['node'],typeRoots:[join(dir,'node_modules/@types')]}
    const host=ts.createCompilerHost(options)
    const read=host.readFile
    host.readFile=(name)=>name===file?input:read(name)
    const program=ts.createProgram([file],options,host)
    return ts.getPreEmitDiagnostics(program).map(d=>{
      const line=d.file?.getLineAndCharacterOfPosition(d.start).line
      return [d.file?.fileName,d.code,d.file?.text.split('\n')[line].trim()]
    })
  }
  // The pinned types omit HTTP/2 compatibility and lose contextual typing
  // for an annotated options object and a two-argument inline listener.
  // Both work at runtime. Keep the existing stricter local inference.
  const inline='http.createServer(createRequestListener((request,peer)=>FastResponse.json([request.url,peer.port])))'
  assert.deepEqual(diagnostics('remix/node-fetch-server'),[
    [file,2769,'h2.createServer(listener)'],
    [file,7006,'const inline:ServeOptions={fetch(req){return new Response(req.url)}}'],
    [file,7006,inline],[file,7006,inline]
  ])
  assert.deepEqual(diagnostics('../src/node-fetch-server.mjs'),[])
})

test('client address arity, error fallback after sending, invalid headers and configured proxy scope',{timeout:10000},async()=>{
  await compare(async api=>{
    const calls=[]
    function route(request){
      calls.push(['arity',arguments.length])
      const path=new URL(request.url).pathname
      if(path==='/closed')return new Response(new ReadableStream({
        pull(c){
          if(this.started)c.error(Error('late body'))
          else{c.enqueue(Uint8Array.of(1,2));this.started=true}
        }
      }))
      if(path==='/invalid')throw Error('bad input')
      return api.FastResponse.json({url:request.url})
    }
    await listener(api,route,{onError(error){
      calls.push(['reported',error.message])
      if(error.message==='late body')return new Response(new ReadableStream({cancel(){calls.push(['cancelled'])}}))
    }},async url=>{
      const headers={host:'app.test','x-forwarded-host':'untrusted.test'}
      const result=await capture(url,{headers})
      assert.equal(JSON.parse(Buffer.from(result[3],'hex')).url,'http://app.test/')
      calls.push((await capture(url,{path:'/invalid',headers}))[0])
      await assert.rejects(capture(url,{path:'/closed',headers}))
      await setImmediate()
      await setImmediate()
    })
    assert.ok(calls.some(row=>row[0]==='cancelled'))
    return calls
  })
})

test('non-origin request targets cannot override or extend an authority',()=>{
  for(const url of ['@untrusted.invalid/','https://untrusted.invalid/','\\untrusted.test','missing-slash']){
    assert.throws(()=>plasma.createRequest({headers:{host:'app.test'},url,socket:{}},{}),/request target/)
  }
})

function outcome(run){
  try{return run()}catch(error){return error.name+': '+error.message}
}
test('fast responses validate record headers on first use and iterable headers on creation',async()=>{
  const rows=await compare(async ({FastResponse:R})=>{
    const results=[]
    for(const headers of [{'bad field':'x'},[['bad field','x']],{'x':'a\nb'},null,42]){
      for(const make of [
        ()=>new R('s',{headers}),()=>new R(null,{headers}),()=>R.json(null,{headers}),
        ()=>new R(new URLSearchParams('k=v'),{headers}),()=>new R(new Blob(['x']),{headers}),
      ]){
        const r=outcome(make)
        if(typeof r==='string'){results.push(['init',r]);continue}
        const result=[r.status,r.type,r.bodyUsed,outcome(()=>[...r.headers]),
          outcome(()=>r.body===null),outcome(()=>r.clone().status)]
        try{const read=r.text();result.push(await read.catch(e=>'rejected '+e.message))}
        catch(e){result.push('threw '+e.message)}
        results.push(result)
      }
    }
    return results
  })
  assert.equal(rows.length,25)
})

test('snapshots, inferred content types, header deletion and disturbed streams',async()=>{
  await compare(async ({FastResponse:R})=>{
    const results=[]
    for(const make of [
      ()=> 'hello',()=>new Blob(['hello'],{type:'text/plain'}),
      ()=>new Uint16Array([0,1025]),()=>new URLSearchParams('a=test'),
      ()=>new DataView(new Uint8Array([99,2,3,99]).buffer,1,2)
    ]){
      for(const headers of [{'x':'value'},new Map([['x','value']]),new Headers({'x':'value'})]){
        const data=make(),r=new R(data,{headers})
        if(headers.set)headers.set('x','changed')
        else headers.x='changed'
        if(ArrayBuffer.isView(data))structuredClone(data.buffer,{transfer:[data.buffer]})
        const before=r.headers
        const media=before.get('content-type')
        before.delete('content-type')
        const stream=r.body
        before.append('set-cookie','a=one')
        before.append('set-cookie','b=two')
        const clone=r.clone()
        const blob=await r.blob()
        results.push([before===r.headers,media,stream===r.body,[...clone.headers],blob.type,
          [...await blob.bytes()],[...await clone.bytes()],r.bodyUsed])
      }
    }
    const stream=new ReadableStream({start(c){c.close()}})
    const reader=stream.getReader()
    results.push(outcome(()=>new R(stream).status))
    await reader.read()
    reader.releaseLock()
    const r=outcome(()=>new R(stream))
    results.push(typeof r==='string'?['init',r]:[r.status,r.bodyUsed,outcome(()=>r.body)])
    return results
  })
})

test('fast send tracks body consumption and HEAD without materialising unused data',{timeout:10000},async()=>{
  const rows=await compare(async api=>{
    const results=[]
    const server=createServer(async (req,res)=>{
      const [kind,read]=req.url.slice(1).split('/')
      let cancelled=0
      const body={string:'text',bytes:Buffer.from('text'),blob:new Blob(['text']),empty:null,
        stream:new ReadableStream({start(c){c.enqueue(Buffer.from('text'));c.close()},cancel(){cancelled++}})}[kind]
      const r=new api.FastResponse(body)
      if(read==='headers')r.headers.delete('content-type')
      if(read==='body')void r.body
      await api.sendResponse(res,r)
      const info=[r.bodyUsed,cancelled,outcome(()=>r.clone().status)]
      try{info.push(await r.text())}catch(e){info.push(e.message)}
      results.push(info)
    })
    server.listen(0,hostname)
    await once(server,'listening')
    try{
      const url='http://'+hostname+':'+server.address().port
      for(const method of ['GET','HEAD'])for(const kind of ['string','bytes','blob','stream','empty']){
        for(const read of ['untouched','headers','body']){
          const trace=await capture(url,{method,path:'/'+kind+'/'+read})
          results.push([method,kind,read,trace])
        }
      }
    }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
    return results
  })
  assert.equal(rows.length,60)
})

test('native multipart boundaries, duplicate cookies, clones and redirects stay coherent',async()=>{
  await compare(async ({FastResponse:R})=>{
    const results=[]
    for(const body of ['a=1&a=2',new URLSearchParams('a=1&a=2'),new FormData()]){
      if(body instanceof FormData){body.append('a','1');body.append('a','2')}
      const response=new R(body)
      const headers=response.headers
      if(typeof body==='string')headers.set('content-type','application/x-www-form-urlencoded')
      const first=response.body
      headers.append('set-cookie','a=a')
      headers.append('set-cookie','b=b')
      const copy=response.clone()
      results.push([String(response),response instanceof R,response instanceof Response,
        headers===response.headers,first===response.body,copy.headers.getSetCookie(),
        (await response.formData()).getAll('a'),(await copy.formData()).getAll('a')])
    }
    const redirect=R.redirect(new URL('https://example.test/foo'),308)
    results.push([redirect.status,redirect.body,redirect.type,redirect.headers.get('location'),
      outcome(()=>redirect.headers.set('x','1')),outcome(()=>redirect.clone().headers.set('x','1'))])
    const blank=R.error()
    results.push([blank.type,blank.status,blank instanceof R,blank instanceof Response])
    return results
  })
})
