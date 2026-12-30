// Real HTTP is loopback-only. Synthetic transports exercise the public
// request and response bridges without sending malformed wire messages.
import assert from 'node:assert/strict'
import {EventEmitter,once} from 'node:events'
import {Agent,createServer,IncomingMessage,request} from 'node:http'
import * as http2 from 'node:http2'
import {Readable} from 'node:stream'
import test from 'node:test'
import {setImmediate} from 'node:timers/promises'
import * as pinned from 'remix/node-fetch-server'
import * as local from '../src/node-fetch-server.mjs'

const hostname='127.0.0.1'
const timeout=12000
async function compare(run){
  const expected=await run(pinned)
  const actual=await run(local)
  assert.deepEqual(actual,expected)
  return actual
}
async function withServer(listener,run,options={}){
  const server=createServer(options,listener)
  server.listen(0,hostname)
  await once(server,'listening')
  const url=new URL('http://'+hostname+':'+server.address().port)
  try{return await run(url)}finally{
    server.closeAllConnections()
    await new Promise(resolve=>server.close(resolve))
  }
}
function exchange(url,{path='/',method='GET',headers={},agent=false,chunks=[]}={}){
  return new Promise((resolve,reject)=>{
    const req=request(url,{method,path,agent,headers:{host:'sample.test',...headers}},res=>{
      const body=[]
      res.on('error',reject)
      res.on('data',chunk=>body.push(chunk))
      res.on('end',()=>{
        const {date,connection,'keep-alive':idle,...fields}=res.headers
        resolve({status:res.statusCode,reason:res.statusMessage,fields,
          payload:Buffer.concat(body).toString('hex'),reused:req.reusedSocket})
      })
    })
    req.on('error',reject)
    req.setTimeout(4000,()=>req.destroy(Error('local HTTP timeout')))
    for(const chunk of chunks)req.write(chunk)
    req.end()
  })
}
function incoming(input={}){
  return Object.assign(new Readable({read(){}}),{
    method:'POST',url:'/items?q=1',httpVersionMajor:1,
    socket:{remoteFamily:'IPv4',remoteAddress:hostname,remotePort:4521},
    headers:{host:'app.test','transfer-encoding':'chunked'},...input,
  })
}
const reason=err=>[err?.name,err?.message]
const bodyBytes=async value=>Buffer.from(await value.bytes()).toString('hex')

test('request method, URL, body presence and one-use semantics',{timeout},async()=>{
  const rows=await compare(async api=>{
    const rows=[]
    for(const method of ['GET','get','HEAD','head','POST','put','PATCH','DELETE','OPTIONS','PROPFIND','M-SEARCH','TRACE','TRACK','CONNECT']){
      for(const version of [1,2])for(const framing of [{},{'content-length':'0'},{'content-length':'3'},{'transfer-encoding':'chunked'}]){
        const req=incoming({method,httpVersionMajor:version,headers:{host:'sample.test:80',...framing}})
        try{
          const value=api.createRequest(req,new EventEmitter())
          const body=value.body!==null
          req.push(Buffer.from([0,128,255]))
          req.push(null)
          const bytes=await bodyBytes(value)
          rows.push([value.method,value.url,body,bytes,value.bodyUsed,
            await value.text().catch(err=>err.name)])
        }catch(error){rows.push(reason(error))}
        finally{req.destroy()}
      }
    }
    return rows
  })
  assert.equal(rows.length,112)
})

test('request clones share a disconnect signal, body failures retain their cause',{timeout},async()=>{
  const rows=await compare(async api=>{
    const output=[]
    for(const cause of ['closed','finished','error','aborted','already-aborted']){
      const req=incoming()
      const res=new EventEmitter()
      if(cause==='already-aborted')req.aborted=true
      const value=api.createRequest(req,res)
      const clone=value.clone()
      const same=value.signal===clone.signal
      const original=value.text().catch(e=>[...reason(e),e===value.signal.reason])
      const copied=clone.text().catch(e=>[...reason(e),e===clone.signal.reason])
      await setImmediate()
      if(cause==='error')req.destroy(Error('fixture interrupted'))
      else if(cause==='aborted'){req.aborted=true;req.emit('aborted');req.destroy()}
      else{
        if(cause==='finished'){res.writableFinished=true;res.emit('finish')}
        res.emit('close')
        req.push('abc');req.push(null)
      }
      output.push([cause,same,await original,await copied,value.signal.aborted,
        clone.signal.aborted,reason(value.signal.reason)])
    }
    return output
  })
  assert.ok(rows.every(row=>row[1]))
})

test('cancelling request consumption leaves the connection available for the response',{timeout},async()=>{
  const values=await compare(async api=>{
    const events=[]
    const agent=new Agent({keepAlive:true,maxSockets:1})
    const listener=api.createRequestListener(async request=>{
      const mode=new URL(request.url).pathname
      if(mode==='/unread')await request.body.cancel('declined')
      if(mode==='/partial'){
        const reader=request.body.getReader()
        const part=await reader.read()
        assert.ok(part.value.length>0)
        await reader.cancel()
      }
      events.push([mode,request.signal.aborted,request.bodyUsed])
      return new api.FastResponse('complete',{status:202})
    })
    try{
      return await withServer(listener,async url=>{
        const rows=[]
        for(const path of ['/unread','/partial','/ignored']){
          rows.push(await exchange(url,{path,method:'POST',agent,chunks:['alpha','beta']}).catch(e=>e.code??e.message))
          rows.push(await exchange(url,{path:'/next',agent}).catch(e=>e.code??e.message))
        }
        return [events,rows]
      })
    }finally{agent.destroy()}
  })
  assert.equal(values[1].filter(v=>v.status===202).length,6)
})

test('HTTP extension methods, standard status text, proxy value trimming and error outcomes',{timeout},async()=>{
  const rows=await compare(async api=>{
    const requests=[],errors=[]
    const config={trustProxy:true,onError(err){errors.push(reason(err))}}
    const listener=api.createRequestListener(async (req,peer)=>{
      requests.push([req.url,req.method,await bodyBytes(req),peer.address,peer.family])
      return new api.FastResponse('accepted',{status:207,statusText:'Très bien',headers:{'X-Name':'café'}})
    },config)
    return withServer(listener,async url=>{
      const results=[]
      const proxy={'x-forwarded-host':'" outside.test:443 ", internal.test',
        'x-forwarded-proto':'" HTTPS "', 'x-forwarded-for':'" 192.0.2.42:81 "'}
      for(const method of ['GET','HEAD','OPTIONS','DELETE','PUT','PATCH','PROPFIND','LOCK','MKCOL','M-SEARCH','PURGE','UNLOCK','TRACE']){
        const data=Buffer.from([0,255,65])
        results.push(await exchange(url,{method,path:'/item?ok=\\',headers:{'content-length':data.length},chunks:[data]}))
      }
      results.push(await exchange(url,{headers:proxy}))
      config.host='changed.invalid'
      config.trustProxy=false
      results.push(await exchange(url,{headers:{forwarded:'for=192.0.2.4;host=public.test;proto=https'}}))
      return {requests,results,errors}
    })
  })
  assert.ok(rows.results.some(v=>v.status===500))
  assert.ok(rows.results.some(v=>v.reason==='Très bien'))
})

test('terminal response locks, status codes and byte framing',{timeout},async()=>{
  await compare(async api=>{
    const states=[]
    return withServer(async (req,res)=>{
      const [flavour,body,code]=req.url.slice(1).split('/')
      const C=flavour==='native'?Response:api.FastResponse
      const status=Number(code)
      const value=body==='null'?null:body==='empty'?'':body==='binary'?Uint8Array.from([255,0,10]):
        new ReadableStream({start(c){c.enqueue(Buffer.from('sample'));c.close()}})
      const output=new C(value,{status,statusText:status===299?'Réponse':'',headers:[['set-cookie','one=1'],['set-cookie','two=2']]})
      await api.sendResponse(res,output)
      states.push([req.url,req.method,output.bodyUsed,output.body?.locked])
    },async url=>{
      const rows=[]
      for(const flavour of ['native','fast'])for(const method of ['GET','HEAD']){
        for(const [body,status] of [['null',204],['null',205],['null',304],['empty',200],['binary',299],['stream',418],['stream',599]]){
          rows.push(await exchange(url,{method,path:'/'+flavour+'/'+body+'/'+status}))
        }
      }
      return [states,rows]
    })
  })
})

test('stop settles after pending exchanges and still reports unrelated handler errors',{timeout},async()=>{
  for(const force of [false,true])await compare(async api=>{
    const all=Promise.withResolvers(),release=Promise.withResolvers()
    const events=[]
    let started=0
    const app=await api.serve({hostname,port:0,onError(error){events.push(['reported',...reason(error)])},
      async fetch(request){
        if(++started===3)all.resolve()
        await Promise.race([release.promise,new Promise(resolve=>request.signal.addEventListener('abort',resolve,{once:true}))])
        if(request.signal.aborted){
          events.push(['abort',new URL(request.url).pathname])
          if(request.url.endsWith('/late'))throw Error('late cleanup error')
          throw request.signal.reason
        }
        return new api.FastResponse('done')
      }})
    const results=['/one','/two','/late'].map(path=>exchange(app.url,{path}).then(r=>r.status,()=>0))
    try{
      await all.promise
      const pending=app.pendingRequests
      const stop=app.stop()
      assert.equal(app.stop(force),stop)
      if(!force)release.resolve()
      await stop
      const after=app.pendingRequests
      const statuses=await Promise.all(results)
      await setImmediate()
      return [pending,after,statuses,events.sort()]
    }finally{release.resolve();await app.stop(true)}
  })
})

test('direct body readers handle split input, charset, disturbance and errors',{timeout},async()=>{
  const outcomes=await compare(async api=>{
    const rows=[]
    for(const method of ['bytes','arrayBuffer','blob','text','json']){
      for(const kind of ['empty','invalid','utf8','latin1','interrupted','locked','tee']){
        const req=incoming()
        req.headers['content-type']='TEXT/Plain; charset=UTF-8'
        if(kind==='latin1')req.setEncoding('latin1')
        const value=api.createRequest(req,new EventEmitter())
        let copy,lock
        if(kind==='tee')copy=value.clone().text()
        if(kind==='locked')lock=value.body.getReader()
        const result=value[method]().then(async output=>{
          if(output instanceof Blob)return [output.type,await bodyBytes(output)]
          if(output instanceof Uint8Array||output instanceof ArrayBuffer)return Buffer.from(output).toString('hex')
          return output
        },reason)
        const state=[value.bodyUsed,value.body.locked]
        lock?.releaseLock()
        if(kind==='interrupted'){
          await setImmediate()
          req.destroy(Error('broken input'))
        }else{
          if(kind==='invalid')req.push(Buffer.from([0xff]))
          else if(kind!=='empty'){
            const bytes=Buffer.from('\uFEFF{"word":"é☃"}')
            for(const byte of bytes)req.push(Buffer.from([byte]))
          }
          req.push(null)
        }
        const body=await result
        rows.push([method,kind,state,body,value.bodyUsed,value.body.locked,
          await value.text().catch(reason),await copy,reason(value.signal.reason)])
        req.destroy()
      }
    }
    return rows
  })
  assert.equal(outcomes.length,35)
})

// A Node middleware may recycle a buffer in an end listener registered
// after the bridge. The completed Web read must already own its result.
test('direct upload values and MIME metadata are captured at end',{timeout},async()=>{
  const input='{"title":"茶"}'
  const rows=await compare(async api=>{
    const seen=[]
    await withServer(async (req,res)=>{
      const upload=api.createRequest(req,res)
      const kind=req.url.slice(1)
      const method=kind==='mime'?'blob':kind==='invalid'?'json':kind
      const pending=upload[method]()
      const chunks=[]
      req.on('data',chunk=>chunks.push(chunk))
      if(kind==='mime')upload.headers.set('content-type','TEXT/Plain; Charset=UTF-8')
      req.once('end',()=>{
        if(kind==='mime')upload.headers.set('content-type','text/after')
        else for(const chunk of chunks)chunk.fill(32)
      })
      try{
        const value=await pending
        seen.push(value instanceof Blob?[value.type,await value.text()]:
          value instanceof Uint8Array||value instanceof ArrayBuffer?Buffer.from(value).toString():value)
      }catch(error){seen.push([error.name,upload.bodyUsed,upload.signal.aborted])}
      res.end('ok')
    },async url=>{
      for(const kind of ['text','arrayBuffer','bytes','json','blob','mime','invalid']){
        const chunks=kind==='invalid'?['{']:[input.slice(0,8),input.slice(8)]
        const result=await exchange(url,{path:'/'+kind,method:'POST',chunks})
        assert.equal(result.status,200)
      }
    })
    return seen
  })
  assert.deepEqual(rows,[input,input,input,JSON.parse(input),['',input],
    ['text/plain;charset=utf-8',input],['SyntaxError',true,false]])
})

test('typed uploads keep their bytes during asynchronous MIME parsing',{timeout},async()=>{
  async function snapshot(api){
    const req=incoming()
    req.headers['content-type']='Application/X-Upload-Snapshot'
    const bytes=Buffer.from('abc')
    const pending=api.createRequest(req,new EventEmitter()).blob()
    req.once('end',()=>bytes.fill(120))
    req.push(bytes)
    req.push(null)
    const result=await pending
    return [result.type,await result.text()]
  }
  // The reference defers copying the first body of a new type while Fetch
  // normalises it. Later reads hit its MIME cache. Plasma must protect both.
  const type='application/x-upload-snapshot'
  assert.deepEqual(await snapshot(pinned),[type,'xxx'])
  assert.deepEqual(await snapshot(pinned),[type,'abc'])
  assert.deepEqual(await snapshot(local),[type,'abc'])
  assert.deepEqual(await snapshot(local),[type,'abc'])
})

test('synchronous replay during upload subscription respects reader demand',{timeout},async()=>{
  // Hold the full request before replaying a prefix to the first data
  // subscriber. This avoids relying on the network's packet boundaries.
  class Replay extends IncomingMessage{
    received=Promise.withResolvers()
    push(chunk,encoding){
      const ready=super.push(chunk,encoding)
      if(chunk===null)this.received.resolve()
      return ready
    }
    on(name,listener){
      super.on(name,listener)
      if(name==='data'&&this.prefix){
        const first=this.prefix
        this.prefix=undefined
        listener.call(this,first)
      }
      return this
    }
  }
  const rows=await compare(async api=>{
    const seen=[]
    const agent=new Agent({keepAlive:true,maxSockets:1})
    try{
      await withServer(async (req,res)=>{
        req.pause()
        await req.received.promise
        req.prefix=req.read(1)
        const upload=api.createRequest(req,res)
        const reader=upload.body.getReader()
        const first=await reader.read()
        await setImmediate()
        const held=[req.isPaused(),req.readableLength,req.readableEnded]
        const chunks=[first.value]
        if(req.url==='/cancel')await reader.cancel()
        else for(;;){
          const next=await reader.read()
          if(next.done)break
          chunks.push(next.value)
        }
        seen.push([held,Buffer.concat(chunks).toString(),upload.signal.aborted])
        res.end('ok')
      },async url=>{
        for(const path of ['/read','/cancel','/again']){
          const result=await exchange(url,{path,method:'POST',agent,chunks:['hello']})
          assert.equal(result.status,200)
          assert.equal(result.reused,path!=='/read')
        }
      },{IncomingMessage:Replay})
    }finally{agent.destroy()}
    return seen
  })
  assert.deepEqual(rows,['hello','h','hello'].map(text=>[[true,4,false],text,false]))
})

// A tiny writable with explicit drain and close events makes flow control
// deterministic. These same bridges are used on live sockets above.
function outgoing(overrides={}){
  const events=[]
  const headers=new Map()
  const res=Object.assign(new EventEmitter(),{
    req:{httpVersionMajor:1,method:'GET'},socket:{writableLength:0},writableHighWaterMark:4,
    getHeader(name){return headers.get(name)},hasHeader(name){return headers.has(name)},
    removeHeader(name){headers.delete(name)},
    writeHead(status,...args){
      events.push(['head',status])
      for(const [name,value] of Object.entries(args.at(-1)))headers.set(name.toLowerCase(),value)
      this.headersSent=true
    },
    write(chunk){events.push(['write',Buffer.from(chunk).toString('hex')]);return false},
    end(chunk){events.push(['end',chunk===undefined?null:Buffer.from(chunk).toString('hex')])},
    destroy(){this.destroyed=true;this.emit('close')},
    ...overrides
  })
  return {res,events,headers}
}
test('response hooks see the original call shape, cookie multiplicity and UTF-8 byte limits',{timeout},async()=>{
  const rows=await compare(async api=>{
    const results=[]
    for(const protocol of [1,2])for(const queued of [false,true]){
      for(const [body,init] of [
        [null,{}],['éè',{}],['éèa',{}],['é',{statusText:'café'}],
        ['é',{headers:{'X-Name':'café'}}],
        ['é',{headers:new Headers({'X-Title':'café'})}],
        ['é',{headers:[['Set-Cookie','id=3']]}],
        ['é',{headers:[['Set-Cookie','id=4'],['Set-Cookie','lang=fr']]}],
        ['é',{headers:[['Set-Cookie','id=4'],['Set-Cookie','town=café']]}],
        [new Uint8Array([1,2,3]),{}]
      ]){
        const calls=[]
        function chunk(value){
          if(value===undefined)return null
          return [value.constructor.name,Buffer.from(value).toString('hex')]
        }
        const {res}=outgoing({
          req:{httpVersionMajor:protocol,method:'GET'},socket:{writableLength:+queued},
          writeHead(...args){calls.push(['head',...args])},
          write(value){calls.push(['write',chunk(value)]);return true},
          end(value){calls.push(['end',chunk(value)])}
        })
        await api.sendResponse(res,new api.FastResponse(body,init))
        results.push(calls)
      }
    }
    return results
  })
  assert.equal(rows.length,40)
  assert.deepEqual(rows[0],[['head',200,''],['end',null]])
  assert.deepEqual(rows[1][1],['end',['String','c3a9c3a8']])
  assert.deepEqual(rows[2][1],['write',['String','c3a9c3a861']])
  assert.deepEqual(rows[4][1],['end',['Buffer','c3a9']])
  assert.equal(rows[6][0].at(-1)['set-cookie'],'id=3')
  assert.deepEqual(rows[7][0].at(-1)['set-cookie'],['id=4','lang=fr'])
})

test('a Latin-1 middleware field survives a buffered UTF-8 write',{timeout},async()=>{
  for(const api of [pinned,local]){
    const reply=await withServer(async(req,res)=>{
      res.setHeader('X-Location','café')
      await api.sendResponse(res,new api.FastResponse('☕️'))
    },url=>exchange(url))
    assert.equal(reply.status,200)
    assert.equal(reply.payload,Buffer.from('☕️').toString('hex'))
    // The pinned writer considers only fields supplied to the response.
    // Node combines the middleware field with the string as UTF-8.
    const expected=api===pinned?Buffer.from('café').toString('latin1'):'café'
    assert.equal(reply.fields['x-location'],expected)
  }
})

test('low-level writes wait for drain or disconnect and remove listeners',{timeout},async()=>{
  const outcomes=await compare(async api=>{
    const result=[]
    for(const kind of ['text','bytes','single','multi','blob','queued']){
      for(const close of [true,false]){
        const {res,events}=outgoing()
        if(kind==='queued')res.socket.writableLength=3
        const payload=Buffer.from(kind==='queued'?'abc':'éclair')
        const stream=()=>new ReadableStream({
          start(c){
            c.enqueue(payload)
            if(kind==='multi')c.enqueue(Buffer.from('!'))
            c.close()
          }
        })
        const body=kind==='single'||kind==='multi'?stream():kind==='text'?payload.toString():
          kind==='blob'?new Blob([payload]):payload
        const value=new api.FastResponse(body,kind==='single'?{headers:{'content-length':String(payload.length)}}:{})
        let done=false
        const write=api.sendResponse(res,value).then(()=>{done=true})
        for(let i=0;i<5&&!done;i++){
          await setImmediate()
          if(done)break
          events.push([close?'close':'drain',res.listenerCount('drain')])
          if(close)res.destroy()
          else res.emit('drain')
        }
        await write
        result.push([kind,close,events,res.listenerCount('close'),res.listenerCount('drain')])
      }
    }
    return result
  })
  assert.ok(outcomes.every(([,close,events,a,b])=>!a&&!b&&events.some(([label])=>label==='end')!==close))
})
test('a transport closed before its close event aborts pending reads and drains',{timeout},async()=>{
  const rows=await compare(async api=>{
    const rows=[]
    for(const protocol of [1,2])for(const mode of ['read','error','drain','buffer']){
      const req=incoming({method:'GET',httpVersionMajor:protocol,headers:{host:'app.test'}})
      const {res,events}=outgoing({req,stream:protocol===2?{}:undefined})
      let controller,signal
      const dispatch=api.createRequestListener(request=>{
        signal=request.signal
        signal.addEventListener('abort',()=>events.push(['abort',signal.reason.name]))
        if(mode==='buffer')return new api.FastResponse('large enough to drain')
        return new Response(new ReadableStream({
          start(source){controller=source},
          cancel(){events.push(['cancel',signal.aborted])},
        }))
      },{onError(err){events.push(['report',err.message])}})
      const pending=dispatch(req,res)
      if(mode==='drain')controller.enqueue(Buffer.from('held'))
      await setImmediate()
      if(protocol===1)res.destroyed=true
      else res.stream.closed=true
      if(mode==='read')controller.enqueue(Buffer.from('late'))
      else if(mode==='error')controller.error(Error('lost transport'))
      else res.emit('drain')
      await pending
      events.push(['settled',signal.aborted])
      res.emit('close')
      req.destroy()
      rows.push([protocol,mode,events])
    }
    return rows
  })
  for(const [,mode,events] of rows){
    assert.deepEqual(events.filter(([event])=>!['write','head'].includes(event)),[
      ['abort','AbortError'],
      ...(['read','drain'].includes(mode)?[['cancel',true]]:[]),
      ['settled',true],
    ])
  }
})
test('preclosed transports and writeHead failures cancel pending streams',{timeout},async()=>{
  const results=await compare(async api=>{
    const rows=[]
    for(const flavour of [Response,api.FastResponse]){
      for(const cause of ['closed','destroyed','h2Closed','h2Destroyed','head']){
        const {res,events}=outgoing(cause==='head'?{writeHead(){throw Error('invalid head')}}:
          cause==='h2Closed'?{stream:{closed:true}}:cause==='h2Destroyed'?{stream:{destroyed:true}}:{[cause]:true})
        const body=new ReadableStream({cancel(){events.push('cancelled')}})
        const output=new flavour(body)
        const failure=await api.sendResponse(res,output).catch(reason)
        const req=incoming({method:'GET'})
        const aborted=api.createRequest(req,res).signal.aborted
        rows.push([cause,failure,events,output.bodyUsed,aborted])
        req.destroy()
      }
    }
    return rows
  })
  assert.ok(results.every(([,error,events,used,aborted])=>(error||aborted)&&used&&events.includes('cancelled')))
})

test('HTTP/2 merges middleware headers without connection-specific fields',{timeout},async()=>{
  const fields=await compare(async api=>{
    const rows=[]
    for(const flavour of [Response,api.FastResponse]){
      const {res,headers}=outgoing({req:{httpVersionMajor:2,method:'HEAD'}})
      headers.set('connection','X-Previous, KEEP-ALIVE')
      headers.set('x-previous','remove')
      headers.set('keep-alive','timeout=3')
      headers.set('x-before','keep')
      await api.sendResponse(res,new flavour(null,{statusText:'Custom',headers:{
        'connection':'X-Next, UPGRADE','x-next':'remove','proxy-connection':'close','upgrade':'websocket','x-after':'keep'
      }}))
      rows.push([...headers.entries()].sort())
    }
    return rows
  })
  assert.deepEqual(fields[0],[['x-after','keep'],['x-before','keep']])
})

test('raw authority validation before proxy overrides and HTTP/2 canonicalisation',{timeout},async()=>{
  const results=await compare(async api=>{
    const rows=[]
    for(const options of [{},{host:'override.test',protocol:'https:'},{trustProxy:true}]){
      for(const fields of [
        {host:' bad.test '},{host:'bad\t.test'},{host:['one.test','two.test']},{host:'sample.test.'},
        {host:'[::1]:443'},{host:'::1'},{host:'sample.test:65536'},{host:'localhost@sample.test'},
        {host:'one.test:443',':authority':'ONE.TEST',':scheme':'https'},
        {host:'one.test',':authority':'another.test',':scheme':'https'},
        {host:'one.test:80',':authority':['ONE.TEST','ignored.test'],':scheme':['http']},
        {':authority':'[2001:db8::1]:80','x-forwarded-host':'public.test'},
        {host:'sample.test',forwarded:'for="[2001:db8::1]:80";host=public.test;proto=https'},
        {host:'sample.test',forwarded:'host="/invalid";proto="https"'},
      ]){
        const req=incoming({method:'GET',headers:fields,httpVersionMajor:fields[':authority']?2:1})
        try{
          const value=api.createRequest(req,new EventEmitter(),options)
          rows.push([value.url,[...value.headers]])
        }catch(error){rows.push(reason(error))}
        finally{req.destroy()}
      }
    }
    return rows
  })
  assert.ok(results.some(([name,message])=>name==='Error'&&message.includes('does not match')))
})
test('error handlers report failures once and select a safe fallback',{timeout},async t=>{
  const logged=[]
  t.mock.method(console,'error',(...args)=>logged.push(args.map(String)))
  const rows=await compare(async api=>{
    const rows=[]
    for(const mode of ['default','replace','rejected','bad-fallback']){
      const listener=api.createRequestListener(()=>{throw Error('handler failed')},{
        async onError(error){
          rows.push(['reported',error.message])
          if(mode==='replace')return new Response('replaced',{status:422})
          if(mode==='rejected')throw Error('hook failed')
          if(mode==='bad-fallback')return new api.FastResponse('fallback')
        }
      })
      for(const url of ['/path','/bad\\path']){
        const {res,events}=outgoing({writableHighWaterMark:1024})
        if(mode==='bad-fallback')res.writeHead=()=>{throw Error('transport failed')}
        res.write=chunk=>{events.push(['body',Buffer.from(chunk).toString()]);return true}
        const req=incoming({method:'GET',url})
        await listener(req,res)
        rows.push([mode,url,events,logged.splice(0),!!res.destroyed])
        req.destroy()
      }
    }
    return rows
  })
  assert.equal(rows.filter(([name])=>name==='reported').length,8)
})
test('origin-form exceptions preserve the effective authority in Plasma',{timeout},async()=>{
  // The reference appends asterisk-form directly to the host. Keep the
  // authority intact when expressing server-wide OPTIONS as a Web Request.
  for(const host of ['app.test','app.test:8080']){
    const req=incoming({method:'OPTIONS',url:'*',headers:{host}})
    let reference
    try{reference=pinned.createRequest(req,new EventEmitter()).url}catch(e){reference=e.name}
    const localUrl=local.createRequest(req,new EventEmitter()).url
    assert.equal(localUrl,'http://'+host+'/*')
    assert.notEqual(reference,localUrl)
    req.destroy()
  }
  const seen=[]
  const listener=local.createRequestListener(req=>{seen.push(req.url);return new Response(null,{status:204})},
    {onError(error){seen.push(error.message)}})
  await withServer(listener,async url=>{
    assert.equal((await exchange(url,{method:'OPTIONS',path:'*'})).status,204)
    assert.equal((await exchange(url,{path:'http://another.test/path'})).status,400)
  })
  assert.deepEqual(seen,['http://sample.test/*','Expected an origin-form request target'])
})
test('forwarded client addresses preserve the socket port for valid unnumbered IPv6',{timeout},async()=>{
  const rows=await compare(async api=>{
    const peers=[]
    const listener=api.createRequestListener((request,peer)=>{
      peers.push(peer)
      return new Response(null,{status:204})
    },{trustProxy:true})
    for(const address of ['[2001:db8::5]:65535','[2001:db8::5]:0','[2001:db8::5]:_hidden','[::1]',
      '192.0.2.1:8080','192.0.2.1:65536','192.0.2.1:0','unknown','_local','127.0.0.1']){
      const req=incoming({method:'GET',headers:{host:'sample.test',forwarded:'for="'+address+'"',
        'x-forwarded-for':'192.0.2.9:4321'}})
      await listener(req,outgoing().res)
      req.destroy()
    }
    return peers
  })
  assert.equal(rows[0].port,65535)
  assert.equal(rows[1].port,4521)
  assert.equal(rows[5].port,4321)
})

test('invalid response header names reach onError before committing headers',{timeout},async()=>{
  const rows=await compare(async api=>{
    const errors=[]
    const listener=api.createRequestListener(()=>new api.FastResponse('bad',{headers:{'bad name':'value'}}),
      {onError(error){errors.push(error.name);return new Response('recovered',{status:502})}})
    return withServer(listener,async url=>[await exchange(url),errors])
  })
  assert.equal(rows[0].status,502)
  assert.deepEqual(rows[1],['TypeError'])
})

test('invalid framing is rejected on disposable transports before emitting an incorrect body',{timeout},async()=>{
  // Keep invalid framing off the wire, even on the disposable server.
  for(const [body,headers,message] of [
    ['é',{'content-length':'1'},/does not match/],
    [new Blob(['short']),{'content-length':'9'},/does not match/],
    [Buffer.from('abc'),{'content-length':'-1'},/Invalid/],
    ['x',{'content-length':'1','transfer-encoding':'chunked'},/Cannot combine/],
  ]){
    const {res,events}=outgoing()
    await assert.rejects(local.sendResponse(res,new local.FastResponse(body,{headers})),message)
    assert.deepEqual(events,[])
  }
  for(const [length,message] of [[2,/exceeds/],[4,/shorter/]]){
    const {res,events}=outgoing()
    res.write=chunk=>{events.push(['write',chunk.length]);return true}
    await assert.rejects(local.sendResponse(res,new Response('abc',{headers:{'content-length':length}})),message)
    assert.equal(events.some(([name])=>name==='end'),false)
  }
})

test('large loopback uploads survive slow streaming readers, direct reads and reuse',{timeout},async()=>{
  const chunks=Array.from({length:32},(_,i)=>Buffer.alloc(8193,i))
  const bytes=Buffer.concat(chunks)
  const statuses=await compare(async api=>{
    const agent=new Agent({keepAlive:true,maxSockets:1})
    const listener=api.createRequestListener(async req=>{
      const direct=new URL(req.url).pathname==='/direct'
      const data=[]
      if(direct)data.push(await req.bytes())
      else{
        for await(const chunk of req.body){
          data.push(chunk)
          await setImmediate()
        }
      }
      if(!Buffer.concat(data).equals(bytes))throw Error('incomplete upload')
      return new api.FastResponse(bytes)
    })
    try{
      return await withServer(listener,async url=>{
        const result=[]
        for(const path of ['/stream','/direct','/stream']){
          const {payload,...outcome}=await exchange(url,{path,agent,method:'PUT',chunks})
          assert.ok(Buffer.from(payload,'hex').equals(bytes))
          result.push(outcome)
        }
        return result
      })
    }finally{agent.destroy()}
  })
  assert.deepEqual(statuses.map(v=>[v.status,v.reused]),[[200,false],[200,true],[200,true]])
})

test('streamed uploads expose only the bytes of the current chunk',{timeout},async()=>{
  const req=incoming()
  const slab=Buffer.alloc(256,42)
  const input=slab.subarray(47,51)
  input.set([1,2,3,4])
  const reader=local.createRequest(req,new EventEmitter()).body.getReader()
  req.push(input)
  req.push(null)
  const {value}=await reader.read()
  assert.deepEqual([...value],[1,2,3,4])
  assert.equal(value.buffer.byteLength,4)
  value[0]=11
  assert.equal(slab[47],1)
  assert.equal((await reader.read()).done,true)
})

async function targets(api,rows,options={}){
  const events=[]
  const listener=api.createRequestListener(async req=>{
    events.push([req.method,req.url,req.headers.get('host'),await req.text()])
    return new Response(null,{status:204})
  },{...options,onError(error){events.push([error.name])}})
  return withServer(listener,async url=>{
    const values=[]
    const agent=new Agent({keepAlive:true,maxSockets:1})
    try{
      for(const [method,path,host='sample.test',text='',headers={}] of rows){
        const {status,reused}=await exchange(url,{method,path,agent,headers:{host,...headers},chunks:text?[text]:[]})
        assert.equal(events.length,1,path)
        values.push([status,events.pop(),reused])
      }
      return values
    }finally{agent.destroy()}
  })
}

test('HTTP/1 absolute-form on the selected origin has the same path, query, body and host as origin-form',{timeout},async()=>{
  const rows=[
    ['GET','http://sample.test'],
    ['GET','http://sample.test?x=1&x=2'],
    ['POST','http://SAMPLE.TEST:80/album?x=1','sample.test','body'],
    ['GET','http://sample.test:9000/prefix/../path','sample.test:9000'],
    ['OPTIONS','http://[2001:db8::1]:80/ok','[2001:db8::1]'],
    ['GET','http://sample.test//other.test/item%5Cok?value=a\\b'],
  ]
  const ordinary=rows.map(([method,path,...rest])=>{
    const {pathname,search}=new URL(path)
    return [method,pathname+search,...rest]
  })
  const baseline=await targets(pinned,ordinary)
  assert.ok(baseline.every(([status])=>status===204))
  assert.deepEqual(await targets(local,ordinary),baseline)
  // The pin appends the absolute target to the authority. Do not let
  // the incoming request select a new hostname in Plasma.
  const original=await targets(pinned,rows)
  assert.equal(original[0][1][1],'http://sample.testhttp//sample.test')
  assert.deepEqual(original.map(row=>row[0]),[204,204,204,500,500,204])
  assert.deepEqual(await targets(local,rows),baseline)
})

test('absolute targets respect configured and trusted proxy origins, with no cross-origin fallback',{timeout},async()=>{
  const proxy={forwarded:'host=public.test;proto=https'}
  for(const options of [{trustProxy:true},{protocol:'https:',host:'public.test'}]){
    const rows=[
      ['GET','https://PUBLIC.test:443/albums','sample.test','',proxy],
      ['GET','http://sample.test/albums','sample.test','',proxy],
      ['GET','http://public.test/albums','sample.test','',proxy],
      ['GET','https://public.test:444/albums','sample.test','',proxy],
      ['GET','/ok','sample.test','',proxy],
    ]
    const result=await targets(local,rows,options)
    assert.deepEqual(result.map(row=>row[0]),[204,400,400,400,204])
    assert.deepEqual(result[0][1],['GET','https://public.test/albums','sample.test',''])
    assert.deepEqual(result.at(-1),[204,['GET','https://public.test/ok','sample.test',''],true])
  }
  const [denied]=await targets(local,[['GET','https://public.test/albums','sample.test','',proxy]])
  assert.equal(denied[0],400)
})

test('asterisk-form requires OPTIONS and preserves the selected HTTP/1 authority',{timeout},async()=>{
  const rows=[['OPTIONS','*'],['OPTIONS','*','sample.test:9000'],['OPTIONS','*','[2001:db8::1]'],
    ['GET','*'],['POST','*','sample.test','ignored'],['OPTIONS','/*'],['GET','/*']]
  const original=await targets(pinned,rows)
  assert.deepEqual(original[0][1],['OPTIONS','http://sample.test*/','sample.test',''])
  assert.deepEqual(original.map(row=>row[0]),[204,500,500,204,204,204,204])
  const actual=await targets(local,rows)
  assert.deepEqual(actual.map(row=>row[0]),[204,204,204,400,400,204,204])
  for(const row of actual.slice(0,3)){
    const [, [method,url,host]]=row
    assert.equal(method,'OPTIONS')
    assert.equal(url,'http://'+host+'/*')
  }
  assert.deepEqual(actual.slice(-2),original.slice(-2))
  const req=incoming({method:'GET',url:'*'})
  try{assert.throws(()=>local.createRequest(req,new EventEmitter()),/requires OPTIONS/)}
  finally{req.destroy()}
})

test('non-origin HTTP/1 targets cannot supply credentials, fragments, invalid paths or a different host',{timeout},async()=>{
  const rejected=['http://other.test/items','https://sample.test/items','http://sample.test:81/items',
    'http://user@sample.test/items','http://@sample.test/items','http://sample.test:/items',
    'http://sample.test/items#part','http://sample.test/items\\other','ftp://sample.test/items']
  const rows=await targets(local,[...rejected.map(path=>['GET',path]),['GET','/healthy']])
  for(const [status,event] of rows.slice(0,-1))assert.deepEqual([status,event],[400,['Error']])
  assert.deepEqual(rows.at(-1),[204,['GET','http://sample.test/healthy','sample.test',''],true])
  for(const [url,httpVersionMajor,headers={host:'sample.test'}] of [['sample.test:443',1],['relative',1],['*?q=1',1],
    ['http:sample.test',1],['http:///sample.test',1],['http://sample.test/',2],['http://localhost/',1,{}]]){
    const req=incoming({method:'GET',url,httpVersionMajor,headers})
    try{assert.throws(()=>local.createRequest(req,new EventEmitter()),/request target/)}
    finally{req.destroy()}
  }
})

test('HTTP/2 asterisk targets use the validated authority and leave the session reusable',{timeout},async()=>{
  async function replay(api){
    const events=[],rows=[]
    const server=http2.createServer(api.createRequestListener(req=>{
      events.push([req.method,req.url])
      return new Response(null,{status:204})
    },{onError(error){events.push([error.name])}}))
    server.listen(0,hostname)
    await once(server,'listening')
    const session=http2.connect('http://'+hostname+':'+server.address().port)
    try{
      for(const [method,path,host='sample.test'] of [
        ['OPTIONS','*'],['OPTIONS','*','sample.test:9000'],['OPTIONS','*','[2001:db8::1]'],
        ['GET','*'],['OPTIONS','/*'],['GET','//other.test/healthy'],
      ]){
        const stream=session.request({':method':method,':path':path,':authority':host})
        stream.setTimeout(2500,()=>stream.destroy(Error('HTTP/2 target timed out')))
        stream.resume()
        stream.end()
        const status=await once(stream,'response').then(([headers])=>headers[':status'],error=>error.code)
        rows.push([status,events.splice(0)])
      }
      return rows
    }finally{
      session.destroy()
      await new Promise(resolve=>server.close(resolve))
    }
  }
  const expected=await replay(pinned)
  const actual=await replay(local)
  assert.deepEqual(expected.slice(0,3),[
    [204,[['OPTIONS','http://sample.test*/']]],
    [500,[['TypeError']]],[500,[['TypeError']]],
  ])
  assert.deepEqual(actual.slice(0,3),['sample.test','sample.test:9000','[2001:db8::1]'].map(host=>
    [204,[['OPTIONS','http://'+host+'/*']]]))
  // Node itself refuses GET * before it reaches an HTTP/2 listener.
  assert.deepEqual(actual.slice(3),expected.slice(3))
  assert.deepEqual(actual[3],['ERR_HTTP2_STREAM_ERROR',[]])
  assert.deepEqual(actual.at(-1),[204,[['GET','http://sample.test//other.test/healthy']]])
})

test('request headers snapshot arrays and use Node framing before Web header normalisation',async()=>{
  const rows=await compare(async api=>{
    const rows=[]
    for(const version of [1,2])for(const extra of [
      {},{'content-length':'0'},{'content-length':'00'},{'content-length':' 0 '},
      {'content-length':['0']},{'content-length':undefined},{'transfer-encoding':'chunked'},
      {'set-cookie':['a=1','b=2'],cookie:['a','b']},{'x-empty':undefined,'x-id':['1','2']},
      {':authority':'app.test',':scheme':'http','x-flag':'ok'},
      {'x-bad':'bad\nvalue'},{'bad field':'data'},
    ]){
      const headers={host:'app.test','x-example':'one',...extra}
      const req=incoming({headers,httpVersionMajor:version})
      try{
        const initial=api.createHeaders(req)
        const value=api.createRequest(req,new EventEmitter())
        headers['x-example']='two'
        headers['x-id']?.push('3')
        rows.push([value.body!==null,[...initial],[...value.headers]])
        await value.body?.cancel()
      }catch(error){rows.push(reason(error))}
      finally{req.destroy()}
    }
    return rows
  })
  assert.equal(rows.length,24)
  assert.equal(rows[1][0],false)
  assert.equal(rows[3][0],true)
  assert.equal(rows[4][0],true)
  assert.equal(rows[10][0],'TypeError')
  assert.equal(rows[11][0],'TypeError')
})

test('derived requests follow the transport disconnect and unusual field names remain visible',async()=>{
  const headers={__proto__:{'x-inherited':'ignore'},host:'app.test',
    ['__proto__']:'field',constructor:'ctor',hasOwnProperty:'own'}
  const req=incoming({headers,method:'GET'})
  const res=new EventEmitter()
  const request=local.createRequest(req,res)
  for(const fields of [local.createHeaders(req),request.headers]){
    assert.equal(fields.get('__proto__'),'field')
    assert.equal(fields.get('constructor'),'ctor')
    assert.equal(fields.get('hasOwnProperty'),'own')
    assert.equal(fields.has('x-inherited'),false)
  }
  const clone=request.clone(),derived=new Request(clone)
  res.emit('close')
  assert.equal(clone.signal,request.signal)
  assert.equal(derived.signal.aborted,true)
  assert.equal(derived.signal.reason,request.signal.reason)
  req.destroy()
})
