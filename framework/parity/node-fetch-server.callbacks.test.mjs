import assert from 'node:assert/strict'
import {once} from 'node:events'
import {METHODS, createServer, request} from 'node:http'
import {join} from 'node:path'
import test from 'node:test'
import {local,pinned,requireAt} from './ui-fixture.mjs'

const moduleName = dir => (dir===pinned ? 'remix' : 'plasma') + '/node-fetch-server'

test('listener wrappers infer native HTTP/1 arguments and check Fetch callbacks', async () => {
  const {default: ts} = await import('typescript')
  const settings = {
    strict: true, noEmit: true, module: ts.ModuleKind.NodeNext, target: ts.ScriptTarget.ESNext,
    types: ['node'], typeRoots: [join(import.meta.dirname, 'node_modules/@types')],
  }
  function diagnostics(dir) {
    const source = moduleName(dir)
    const file = join(dir,'listener-callbacks.mts')
    const input = `
      import * as http from "node:http"
      import * as h2 from "node:http2"
      import {createRequestListener, serve, type FetchHandler, type ErrorHandler,
        type ClientAddress, type RequestListenerOptions, type ServeOptions} from "${source}"

      const handle: FetchHandler = async (request, client) => {
        const method: string = request.method
        const address: string = client.address
        const port: number = client.port
        const family: "IPv4" | "IPv6" = client.family
        // @ts-expect-error a Fetch request has no underlying Node socket
        request.socket.remoteAddress
        // @ts-expect-error ports are numbers
        const wrong: string = client.port
        return Response.json({method,address,port,family})
      }
      const onError: ErrorHandler = error => {
        // @ts-expect-error narrow unknown before reading its fields
        error.message
        if(error instanceof Error) return new Response(error.message, {status:500})
      }
      const dispatch = createRequestListener(handle, {onError})
      interface ApplicationOptions extends RequestListenerOptions { label: string }
      interface ApplicationServer extends ServeOptions { label: string }
      const wrapListener = (options: RequestListenerOptions) => createRequestListener(handle, options)
      const forwardListener = (options: ApplicationOptions) => createRequestListener(handle, {...options})
      const forwardServer = (options: ApplicationServer) => serve(options)
      wrapListener({onError})
      forwardListener({onError, label: "local"})
      forwardServer({fetch: handle, label: "local"})
      const invoke: http.RequestListener = (req,res) => dispatch.call(undefined,req,res)
      const forward: http.RequestListener = (...args) => dispatch.apply(undefined,args)
      const deferred: http.RequestListener = (req,res) => dispatch.bind(undefined,req)(res)
      const unbound = dispatch.bind(undefined)
      http.createServer(unbound)
      createRequestListener((...args: [request: Request]) => new Response(args[0].method))
      createRequestListener((request, settings = {label: 'local'}) => {
        const label: string = settings.label
        // @ts-expect-error the default settings have no peer address
        settings.address
        return new Response(label + request.method)
      })
      createRequestListener(async (request, {label} = {label: 'local'}) =>
        new Response(label + request.method))
      createRequestListener((...args) => {
        const only: [Request] = args
        // @ts-expect-error a rest-only handler has length zero
        args[1]
        return new Response(only[0].url)
      })
      createRequestListener((request,...tail) => {
        const none: [] = tail
        // @ts-expect-error a named request and a rest parameter have length one
        tail[0]
        return new Response(request.url)
      })
      // @ts-expect-error a required application config cannot replace a ClientAddress
      createRequestListener((request:Request, {label}: {label:string}) => new Response(label))
      const relay: http.RequestListener = (...args: Parameters<typeof dispatch>) => dispatch(...args)
      const attach = (fn: (...args: Parameters<typeof dispatch>) => void) => http.createServer(fn)
      attach(dispatch)
      // @ts-expect-error argument ordering matters even through a wrapper
      const reversed: http.RequestListener = (req,res) => dispatch.call(undefined,res,req)
      // @ts-expect-error the listener expects Node's request and response pair
      dispatch(new Request("http://example.test"),new Response())
      // @ts-expect-error incompatible required context
      createRequestListener((req: Request, user: {uid: number}) => Response.json(user.uid))
      // @ts-expect-error required third arguments cannot be supplied
      createRequestListener((req: Request, peer: ClientAddress, id: string) => new Response(id))
      // @ts-expect-error unexpected asynchronous result
      serve({async fetch(req: Request){ return req.method }})
      // @ts-expect-error onError must handle any thrown value, including non-Errors
      createRequestListener(handle,{onError: (error: Error) => new Response(error.message)})
      const requestOnly = (req: Request, config: {label?: string} = {}) =>
        new Response(config.label ?? req.method)
      http.createServer(createRequestListener(requestOnly))
      const clear: "http" = (await serve({fetch: requestOnly})).protocol
      const secure: "https" = (await serve({tls:{}, fetch(req,peer){
        // @ts-expect-error an inferred peer is a ClientAddress
        peer.unknown
        return Response.json([req.method,peer.port])
      }})).protocol
      const fallback: ClientAddress = {address:'127.0.0.1', family:'IPv4', port:0}
      serve({fetch(req, peer = fallback) {
        const family: 'IPv4'|'IPv6' = peer.family
        return Response.json([req.url,family])
      }})
      // @ts-expect-error TLS narrows the server protocol
      const notClear: "http" = (await serve({tls:{},fetch:handle})).protocol

      // Both adapters handle HTTP/2 and explicitly declared peer arguments.
      // The pinned declarations lack some of that context.
      h2.createServer(dispatch)
      h2.createServer((req,res) => dispatch.bind(undefined,req)(res))
      h2.createServer((req,res) => dispatch.call(undefined,req,res))
      h2.createServer((req,res) => dispatch.apply(undefined,[req,res]))
      h2.createServer((req,res) => {
        // @ts-expect-error forwarding a mixed HTTP/2 request and HTTP/1 response is invalid
        dispatch.call(undefined,req,{} as http.ServerResponse)
      })
      const callFetch = (handler: ServeOptions['fetch'], req: Request, peer: ClientAddress) =>
        handler.apply(undefined,[req,peer])
      const wrongFetch = (handler: ServeOptions['fetch'], req: Request) =>
        // @ts-expect-error a numeric port is insufficient in place of the client
        handler.apply(undefined,[req,123])
      serve({fetch(request, settings = {}) {return new Response(request.url)}})
      serve({fetch(...args) {
        const requests: [Request] = args
        return new Response(requests[0].url)
      }})
      serve({fetch(request,...tail) {
        const noPeers: [] = tail
        return new Response(request.url)
      }})
      const annotated: ServeOptions = {fetch(req){return new Response(req.method)}}
      createRequestListener((req,peer) => Response.json([req.method,peer.port]))
      ${dir===local ? `
        const withPeer = (...args: [Request, ClientAddress]) => Response.json(args[1].address)
        const optional = (req: Request, config?: {label: string}) => new Response(config?.label ?? req.url)
        createRequestListener(withPeer, {handlerArity: 2})
        createRequestListener(optional, {handlerArity: 1})
        const requestOptions: ServeOptions<1> = {handlerArity: 1, fetch: optional}
        const peerOptions: ServeOptions<2> = {handlerArity: 2, fetch: withPeer}
        serve(requestOptions)
        serve(peerOptions)
        const single: RequestListenerOptions<1> = {handlerArity: 1}
        createRequestListener(optional, single)
        // @ts-expect-error an annotated listener cannot omit a required peer
        createRequestListener(handle, single)
        createRequestListener((...args) => {
          const pair: [Request, ClientAddress] = args
          return Response.json(pair[1].port)
        }, {handlerArity: 2})
        const tlsServer: 'https' = (await serve({tls:{}, handlerArity: 2, fetch(req, ...tail) {
          const address: ClientAddress = tail[0]
          return Response.json([req.method,address])
        }})).protocol
        serve({handlerArity: 1, fetch(...args) {
          const only: [Request] = args
          return new Response(only[0].url)
        }})
        // @ts-expect-error do not call a peer-dependent handler with only the request
        createRequestListener(withPeer, {handlerArity: 1})
        // @ts-expect-error an address is incompatible with the optional config
        createRequestListener(optional, {handlerArity: 2})
        // @ts-expect-error a listener cannot supply a third argument
        createRequestListener(handle, {handlerArity: 3})
        // @ts-expect-error the same peer constraint applies to serve
        serve({fetch: handle, handlerArity: 1})
        // @ts-expect-error the same config constraint applies to serve
        serve({fetch: optional, handlerArity: 2})
        // @ts-expect-error an annotated object must retain the same arity checks
        const unsafeOptions: ServeOptions<1> = {fetch: handle, handlerArity: 1}
        declare const arity: 1 | 2
        const flexible = (request: Request, peer?: ClientAddress) => Response.json([request.url,peer])
        createRequestListener(flexible, {handlerArity: arity})
        serve({fetch: flexible, handlerArity: arity})
        // @ts-expect-error a dynamic arity may omit the required peer
        createRequestListener(handle, {handlerArity: arity})
        // @ts-expect-error a dynamic arity may pass a peer instead of settings
        serve({fetch: optional, handlerArity: arity})
      ` : ''}
    `
    const host = ts.createCompilerHost(settings)
    const read = host.readFile
    host.readFile = path => path === file ? input : read(path)
    const program = ts.createProgram([file],settings,host)
    return ts.getPreEmitDiagnostics(program).map(d => {
      assert.equal(d.file?.fileName,file,ts.flattenDiagnosticMessageText(d.messageText,'\n'))
      const {line} = d.file.getLineAndCharacterOfPosition(d.start)
      return [d.code,input.split('\n')[line].trim()]
    })
  }
  const inline = 'createRequestListener((req,peer) => Response.json([req.method,peer.port]))'
  assert.deepEqual(diagnostics(pinned),[
    [2769,'h2.createServer(dispatch)'],
    [2345,'h2.createServer((req,res) => dispatch.bind(undefined,req)(res))'],
    [2345,'h2.createServer((req,res) => dispatch.bind(undefined,req)(res))'],
    [2345,'h2.createServer((req,res) => dispatch.call(undefined,req,res))'],
    [2739,'h2.createServer((req,res) => dispatch.apply(undefined,[req,res]))'],
    [2322,'h2.createServer((req,res) => dispatch.apply(undefined,[req,res]))'],
    [2739,'serve({fetch(request, settings = {}) {return new Response(request.url)}})'],
    [2322,'const requests: [Request] = args'],
    [2322,'const noPeers: [] = tail'],
    [7006,'const annotated: ServeOptions = {fetch(req){return new Response(req.method)}}'],
    [7006,inline],[7006,inline],
  ])
  assert.deepEqual(diagnostics(local),[])
})

const hostname = '127.0.0.1'
const methods = METHODS.filter(method => method !== 'CONNECT')

test('explicit handler arity matches a named wrapper for erased optional and rest arguments',
  {timeout:12000}, async () => {
    async function run(dir) {
      const api = requireAt(dir)(moduleName(dir))
      const rows = []
      for(const kind of ['listener','serve'])for(const handlerArity of [1,2]){
        // JavaScript left after compilation of an optional parameter or rest tuple.
        const target = handlerArity===1 ? function(req,settings) {
          return Response.json([arguments.length,req.url,settings?.address ?? null])
        } : async (...args) => {
          const [req,peer] = args
          return Response.json([args.length,req.url,peer.address,peer.family,peer.port>0,await req.text()])
        }
        const fetch = dir===local ? target :
          handlerArity===1 ? req => target(req) : (req,peer) => target(req,peer)
        const config = dir===local ? {handlerArity} : {}
        let server, app
        if(kind==='listener'){
          server = createServer(api.createRequestListener(fetch,config))
          server.listen(0,hostname)
          await once(server,'listening')
        }else{
          Object.assign(config,{fetch,hostname,port:0})
          app = await api.serve(config)
        }
        try{
          config.handlerArity = 3-handlerArity
          const [status,body] = await exchange(app?.port??server.address().port,'POST','/data/%2F?x=%5C')
          rows.push([kind,status,JSON.parse(body)])
        }finally{
          if(app)await app.stop(true)
          else await new Promise(resolve=>server.close(resolve))
        }
      }
      return rows
    }
    const rows = await run(local)
    assert.deepEqual(rows,await run(pinned))
    const url = 'http://app.test/data/%2F?x=%5C'
    assert.deepEqual(rows,['listener','serve'].flatMap(kind=>[
      [kind,200,[1,url,null]],[kind,200,[2,url,hostname,'IPv4',true,'test']],
    ]))
  })

test('invalid handler arity rejects before binding a transport',async () => {
  const api = requireAt(local)(moduleName(local))
  const fetch = () => new Response()
  for(const handlerArity of [null,0,3,'2',false]){
    assert.throws(()=>api.createRequestListener(fetch,{handlerArity}),/handlerArity/)
    await assert.rejects(api.serve({fetch,hostname,port:0,handlerArity}).then(app=>app.stop(true)),/handlerArity/)
  }
})

function exchange(port,method,path) {
  return new Promise((resolve,reject) => {
    const client = request({
      hostname, port, path, method, agent: false,
      headers: {host:'app.test','content-length':'4'},
    }, response => {
      const chunks = []
      response.on('error',reject)
      response.on('data',chunk => chunks.push(chunk))
      response.on('end',() => resolve([response.statusCode,Buffer.concat(chunks).toString()]))
    })
    client.on('error',reject)
    client.end('test')
  })
}

async function replay(dir) {
  const api = requireAt(dir)(moduleName(dir))
  const results = []
  let latest
  function capture(args,config) {
    const [req,peer] = args
    const row = latest = {
      argc:args.length,method:req.method,url:req.url,hasBody:req.body !== null,
      peer:peer ? [peer.address,peer.family,peer.port > 0] : null,config,
    }
    if(req.url.endsWith('/throw'))throw new RangeError('rejected')
    if(req.url.endsWith('/reject'))return Promise.reject('application failure')
    return req.text().then(body => {
      row.body = body
      row.used = req.bodyUsed
      return new api.FastResponse('done')
    })
  }
  function onError(error) {
    const rejected = error instanceof TypeError
    latest = {failure:error instanceof Error ? [error.name,error.message] : error}
    return new Response('fallback',{status:rejected ? 422 : 503})
  }
  const callbacks = {
    pair(request,peer) {return capture(arguments)},
    single(request) {return capture(arguments)},
    defaults(request,config={label:'local'}) {return capture(arguments,config.label)},
    rest(...args) {return capture(args)},
    tail(request,...extra) {return capture([request,...extra])},
    bound:function(marker,request,peer){return capture([request,peer],marker)}.bind(null,'bound'),
  }
  for(const [kind,fetch] of Object.entries(callbacks)) {
    const listen = api.createRequestListener(fetch,{onError})
    const server = createServer((req,res) => {
      if(kind==='pair')return listen.apply(undefined,[req,res])
      if(kind==='bound')return listen.bind(undefined,req)(res)
      return listen.call(undefined,req,res)
    })
    server.listen(0,hostname)
    await once(server,'listening')
    try {
      // CONNECT has its own Node event. TRACE reaches the request event
      // but Web Request construction rejects it before application dispatch.
      const cases = kind==='pair' ? methods : ['GET','POST']
      for(const method of cases) {
        latest = undefined
        const reply = await exchange(server.address().port,method,'/read?item=%2F')
        assert(latest,method)
        results.push({kind,method,latest,reply})
      }
    } finally {
      await new Promise((resolve,reject) => server.close(e => e ? reject(e) : resolve()))
    }
  }
  for(const kind of ['defaults','rest','tail']) {
    const app = await api.serve({hostname,port:0,fetch:callbacks[kind],onError})
    try {
      latest = undefined
      const reply = await exchange(app.port,'POST','/read?item=%2F')
      assert(latest,kind)
      results.push({kind,method:'POST',latest,reply})
    } finally {await app.stop(true)}
  }
  const app = await api.serve({hostname,port:0,fetch:callbacks.pair,onError})
  try {
    for(const path of ['/throw','/reject','/recovered']) {
      latest = undefined
      const reply = await exchange(app.port,'POST',path)
      results.push({kind:'serve',path,latest,reply})
    }
  } finally {await app.stop(true)}
  return results
}

test('parser-dispatched methods, callback arity and rejected handlers over loopback',
  {timeout:30000}, async () => {
    const reference = await replay(pinned)
    const actual = await replay(local)
    assert.deepEqual(actual,reference)
    assert.equal(actual.length,methods.length+16)
    for(const {kind,method,latest,reply} of actual) {
      if(kind==='serve')continue
      if(method==='TRACE') {
        assert.equal(latest.failure[0],'TypeError')
        assert.deepEqual(reply,[422,'fallback'])
        continue
      }
      assert.equal(latest.method,method)
      assert.equal(latest.url,'http://app.test/read?item=%2F')
      const payload = method!=='GET' && method!=='HEAD'
      assert.equal(latest.hasBody,payload)
      assert.equal(latest.used,payload)
      assert.equal(latest.body,payload ? 'test' : '')
      const hasPeer = kind==='pair' || kind==='bound'
      assert.equal(latest.argc,hasPeer ? 2 : 1)
      assert.deepEqual(latest.peer,hasPeer ? [hostname,'IPv4',true] : null)
      if(kind==='defaults')assert.equal(latest.config,'local')
      assert.deepEqual(reply,[200,method==='HEAD' ? '' : 'done'])
    }
    const [thrown,rejected,recovered] = actual.slice(-3)
    assert.deepEqual(thrown.latest.failure,['RangeError','rejected'])
    assert.equal(rejected.latest.failure,'application failure')
    assert.deepEqual([thrown.reply,rejected.reply,recovered.reply],[
      [503,'fallback'],[503,'fallback'],[200,'done'],
    ])
  })
