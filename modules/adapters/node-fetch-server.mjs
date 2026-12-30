// Node transport for Web handlers. All dispatch and application policy lives
// in the handler. The Rust server can also run directly without Node.
import * as http from 'node:http'
import * as https from 'node:https'
import {isIP} from 'node:net'
import {once} from 'node:events'
import {isPromise} from 'node:util/types'

class InvalidTarget extends Error {}

// Fetch snapshots an ordinary Node header record itself. Switch to pairs
// for pseudo-fields, repeated values and keys that collide with JS setters.
function requestFields(headers){
  for(const name in headers){
    if(!Object.hasOwn(headers,name))continue
    if(typeof headers[name]==='string'&&!name.startsWith(':')&&name!=='__proto__')continue
    const pairs=[]
    for(const key in headers){
      if(!Object.hasOwn(headers,key)||key.startsWith(':'))continue
      const value=headers[key]
      if(value!=null)pairs.push([key,Array.isArray(value)?value.join(', '):value])
    }
    return pairs
  }
  return headers
}

export function createHeaders(req){
  return new Headers(requestFields(req.headers))
}

// Preserve delimiters and escaped quotes inside quoted Forwarded values.
function *tokens(input,delimiters){
  let start=0,quoted=false
  for(let i=0;i<input.length;i++){
    if(quoted&&input[i]==='\\'){i++;continue}
    if(input[i]==='"')quoted=!quoted
    if(!quoted&&delimiters.includes(input[i])){
      yield input.slice(start,i).trim()
      start=i+1
    }
  }
  yield input.slice(start).trim()
}
function unquote(value){
  return value.startsWith('"')&&value.endsWith('"')?value.slice(1,-1).replace(/\\(.)/g,'$1'):value
}
function clientIP(value){
  if(!value)return
  const bracket=/^\[([^\]]+)](?::([^:]*))?$/.exec(value)
  const parts=bracket??/^([^:]+):([^:]*)$/.exec(value)
  const address=parts?.[1]??value
  const version=isIP(address)
  if(!version)return
  const token=Number(parts?.[2])
  const port=Number.isInteger(token)&&token>0&&token<=65535?token:undefined
  if(parts&&!bracket&&!port)return
  return {address,family:'IPv'+version,port}
}
function scheme(value){
  const token=value?.toLowerCase().replace(/:$/,'')
  if(token==='https'||token==='http')return token+':'
}
// Unlike unrecognised proxy input, invalid deployment settings must not
// silently change the public URL. Validate them once per listener.
function requestOptions({host,protocol,trustProxy}){
  let configured
  if(protocol!==undefined&&protocol!==''){
    configured=typeof protocol==='string'&&scheme(protocol)
    if(!configured)throw TypeError('Invalid request protocol (expected HTTP or HTTPS)')
  }
  return {host,protocol:configured,trustProxy}
}
function forwarded(headers){
  const values=new Map()
  for(const pair of tokens(headers.get('forwarded')??'',',;')){
    const equals=pair.indexOf('=')
    if(equals<1)continue
    const key=pair.slice(0,equals).trim().toLowerCase()
    if(!values.has(key))values.set(key,unquote(pair.slice(equals+1).trim()).trim())
  }
  const legacy=name=>unquote(tokens(headers.get('x-forwarded-'+name)??'',',').next().value).trim()
  return {
    protocol:scheme(values.get('proto'))??scheme(legacy('proto')),
    host:values.get('host')||legacy('host')||undefined,
    client:clientIP(values.get('for'))??clientIP(legacy('for'))
  }
}
function authority(input,protocol){
  if(!input||/[/\\?#@\s\p{Cc}]/u.test(input))throw new InvalidTarget('Invalid request authority')
  const parsed=URL.parse(protocol+'//'+input)
  if(!parsed?.hostname)throw new InvalidTarget('Invalid request authority')
  return parsed.host
}
function requestPath(target,method,protocol,domain,allowAbsolute){
  if(target.split('?',1)[0].includes('\\'))throw new InvalidTarget('Invalid request target: backslash in path')
  if(target.startsWith('/'))return target
  if(target==='*'){
    if(/^OPTIONS$/i.test(method))return '/*'
    throw new InvalidTarget('The asterisk-form request target requires OPTIONS')
  }
  // An HTTP/1 client may send an absolute URI. Check its raw authority
  // before URL normalisation and keep only the path and query. In
  // particular a leading // in the path cannot select a different host.
  if(allowAbsolute&&!/[#\x00-\x20\x7f]/.test(target)){
    const prefix=/^(https?:)\/\/([^/?#]+)/i.exec(target)
    if(prefix&&prefix[1].toLowerCase()===protocol&&!prefix[2].endsWith(':')&&authority(prefix[2],protocol)===domain)
      return target.slice(prefix[0].length)
  }
  throw new InvalidTarget('Expected an origin-form request target')
}
function disconnected(res){
  return res.destroyed||res.closed||res.stream?.closed||res.stream?.destroyed
}
const ignore=()=>{}
const directReaders=new WeakMap()
const utf8=new TextDecoder()
const directMethods=Object.fromEntries(['bytes','arrayBuffer','text','json','blob'].map(method=>[
  method,async function(){
    const read=directReaders.get(this.body)
    // Cloning tees the stream. After that, only Fetch can read each branch.
    if(!read||this.body.locked||this.bodyUsed)return Request.prototype[method].call(this)
    return read(method,this)
  }
]))

// Convert in the end listener. Later Node listeners may recycle the input
// buffers or change headers before a promise continuation runs.
function directValue({method,request,chunks}){
  if(method==='blob'){
    const body=new Blob(chunks)
    const field=request.headers.get('content-type')
    if(!field)return body
    // Fetch parses MIME parameters. The immutable Blob snapshot can safely
    // outlive the Node chunks while that asynchronous conversion completes.
    return new FetchResponse(null,{headers:{'content-type':field}}).blob()
      .then(({type})=>body.slice(0,body.size,type))
  }
  if(method==='text'||method==='json'){
    const text=utf8.decode(chunks.length===1?chunks[0]:Buffer.concat(chunks))
    return method==='json'?JSON.parse(text):text
  }
  // Return an exact, caller-owned buffer without exposing the Node slab.
  const data=new Uint8Array(chunks.reduce((size,chunk)=>size+chunk.byteLength,0))
  let offset=0
  for(const chunk of chunks){data.set(chunk,offset);offset+=chunk.byteLength}
  return method==='bytes'?data:data.buffer
}

// IncomingMessage owns the socket. Cancelling a Fetch reader should stop
// consuming the upload without destroying that socket or aborting the reply.
function requestBody(req,abort,signal){
  let stream,direct,failure,reading=false,settled=false,pausedOnSubscribe=false
  function detach(){
    settled=true
    req.off('data',data)
    req.off('end',end)
    req.off('error',fail)
    req.off('aborted',interrupted)
    req.off('close',interrupted)
  }
  function data(chunk){
    const bytes=typeof chunk==='string'?Buffer.from(chunk,req.readableEncoding??'utf8'):chunk
    if(direct){direct.chunks.push(bytes);return}
    // A pooled Buffer may share its backing store with unrelated input.
    // Hand the Fetch reader only the current chunk.
    stream.enqueue(new Uint8Array(bytes))
    if(stream.desiredSize<=0){
      if(!reading)pausedOnSubscribe=true
      req.pause()
    }
  }
  function end(){
    if(settled)return
    detach()
    if(direct){
      try{direct.resolve(directValue(direct))}
      catch(error){direct.reject(error)}
    }else stream.close()
  }
  function fail(error){
    if(settled)return
    detach()
    req.on('error',ignore)
    abort(error)
    if(direct)direct.reject(error)
    else{failure=error;stream.error(error)}
  }
  function interrupted(){
    fail(new DOMException('The request was aborted.','AbortError'))
  }
  function aborted(){
    return req.aborted||req.readableAborted||req.destroyed&&!req.complete&&!req.readableEnded
  }
  function read(){
    if(settled)return
    if(direct&&signal.aborted&&aborted()){fail(signal.reason);return}
    if(req.readableEnded){end();return}
    if(aborted()){interrupted();return}
    if(!reading){
      req.on('error',fail)
      req.once('end',end)
      req.once('aborted',interrupted)
      req.once('close',interrupted)
      req.on('data',data)
      reading=true
      // A synchronous first chunk may have already satisfied this pull.
      if(settled||pausedOnSubscribe)return
    }
    req.resume()
  }
  const body=new ReadableStream({
    start(controller){
      stream=controller
      if(aborted())interrupted()
    },
    pull:read,
    cancel(){
      if(settled||direct)return
      detach()
      req.on('error',ignore)
      if(reading)req.pause()
    }
  },{highWaterMark:0})
  directReaders.set(body,(method,request)=>{
    directReaders.delete(body)
    // Disturb the public stream synchronously without acquiring a reader.
    direct={method,request,chunks:[],...Promise.withResolvers()}
    void body.cancel().catch(ignore)
    if(failure)direct.reject(failure)
    else read()
    return direct.promise
  })
  return body
}

function cloneRequest(){
  const clone=Request.prototype.clone.call(this)
  Object.defineProperty(clone,'signal',{configurable:true,value:this.signal})
  clone.clone=cloneRequest
  return clone
}
function unpack(req,options,exchange,expectsPeer=false){
  const {socket}=req
  // Read the original fields before Headers trims leading or trailing spaces.
  const host=Array.isArray(req.headers.host)?req.headers.host.join(', '):req.headers.host
  const pseudo=name=>Array.isArray(req.headers[name])?req.headers[name][0]:req.headers[name]
  const declared=pseudo(':authority')
  const transport=socket.encrypted?'https:':'http:'
  if(declared!=null&&host!=null){
    const protocol=scheme(pseudo(':scheme'))??transport
    if(authority(host,protocol)!==authority(declared,protocol))throw new InvalidTarget('Host header does not match :authority')
  }
  const trust=options.trustProxy===true
  const headers=trust?createHeaders(req):requestFields(req.headers)
  const proxy=trust?forwarded(headers):{}
  const protocol=options.protocol??proxy.protocol??transport
  const selected=options.host??proxy.host??declared??host
  const domain=authority(selected??'localhost',protocol)
  const method=req.method??'GET'
  const path=requestPath(req.url??'/',method,protocol,domain,req.httpVersionMajor===1&&selected!=null)
  const url=protocol+'//'+domain+path
  // IncomingMessage has already parsed the HTTP framing. A Headers
  // conversion may trim whitespace or join repeated values into "0".
  const length=req.headers['content-length']
  const receivesBody=!/^(?:GET|HEAD)$/i.test(method)&&(req.httpVersionMajor!==1||
    req.headers['transfer-encoding']!==undefined||length!==undefined&&length!=='0')
  const controller=new AbortController()
  const abort=error=>{
    // The response can close before the upload reports its own interruption.
    // Keep the original signal reason and recognise the later read failure too.
    if(error!==undefined&&controller.signal.aborted)exchange.inputError=error
    if(!exchange.finished)controller.abort(error)
  }
  const init={headers,method,signal:controller.signal}
  if(receivesBody){
    init.duplex='half'
    init.body=requestBody(req,abort,controller.signal)
  }
  const request=new Request(url,init)
  if(receivesBody)Object.assign(request,directMethods)
  request.clone=cloneRequest
  exchange.abort=abort
  if(expectsPeer)exchange.client={
    address:proxy.client?.address??socket.remoteAddress??'',
    family:proxy.client?.family??socket.remoteFamily,port:proxy.client?.port??socket.remotePort
  }
  return request
}

// The reader and handler still own the exchange during their cancellation
// callbacks. Notify serve only after those callbacks or after the final flush.
function observe(res,exchange){
  res.once('finish',()=>{exchange.finished=true})
  res.once('close',()=>{
    exchange.abort?.()
    exchange.cancel?.()
    complete(res,exchange,true)
  })
  if(disconnected(res))exchange.abort?.()
}
function complete(res,exchange,closed=false){
  exchange.finished=true
  const done=exchange.done
  if(!done)return
  exchange.done=undefined
  if(closed||disconnected(res)||res.writableFinished)done()
  else res.once('close',done)
}
export function createRequest(req,res,options){
  const exchange={}
  const request=unpack(req,requestOptions(options??{}),exchange)
  observe(res,exchange)
  return request
}

// Keep the transport payload separate from the Fetch stream. Only one
// path can consume it. Accessing .body or cloning hands ownership to Fetch.
const FetchResponse=globalThis.Response
const payloads=new WeakMap()
const consumed=()=>new TypeError('Body is unusable: Body has already been read')
const record=h=>h!=null&&typeof h==='object'&&!(h instanceof Headers)&&typeof h[Symbol.iterator]!=='function'
function hasContentType(fields){
  for(const name in fields){
    if(Object.hasOwn(fields,name)&&name.toLowerCase()==='content-type')return true
  }
  return false
}
const mediaType=data=>typeof data==='string'?'text/plain;charset=UTF-8':
  data instanceof Blob?data.type:undefined
function responseHeaders(state){
  if(!state.headers){
    if(state.location)return native(state).headers
    const headers=new Headers(state.fields)
    const type=mediaType(state.data)
    if(type&&!headers.has('content-type'))headers.set('content-type',type)
    state.headers=headers
    state.fields=undefined
  }
  return state.headers
}
function native(state,sync=false){
  if(!state.native){
    const {data,status,statusText}=state
    if(state.location){
      state.native=FetchResponse.redirect(state.location,status)
      state.headers=state.native.headers
      state.fields=undefined
      return state.native
    }
    const headers=responseHeaders(state)
    const response=new FetchResponse(data,{status,statusText,headers})
    if(!headers.has('content-type'))response.headers.delete('content-type')
    state.data=null
    state.native=response
  }else if(sync&&state.headers!==state.native.headers){
    // A caller may keep mutating the original Headers after reading .body.
    const target=state.native.headers
    for(const key of [...target.keys()])target.delete(key)
    for(const [key,value] of state.headers)target.append(key,value)
  }
  return state.native
}
function read(response,method){
  const state=payloads.get(response)
  if(state.sent)return Promise.reject(consumed())
  return native(state,method==='blob'||method==='formData')[method]()
}
export class FastResponse{
  constructor(body,init){
    if(init!==undefined&&(init===null||typeof init!=='object')){
      throw TypeError("Failed to construct 'Response': The provided value is not of type 'ResponseInit'.")
    }
    const status=init?.status===undefined?200:init.status
    if(!Number.isInteger(status)||status<200||status>599)throw RangeError('The status provided ('+String(status)+') is outside the range [200, 599].')
    const text=init?.statusText===undefined?'':String(init.statusText)
    if(/[^\t\x20-\x7e\x80-\xff]/.test(text))throw TypeError('Invalid statusText: "'+text+'"')
    if(body!=null&&[204,205,304].includes(status))throw TypeError('Response with null body status cannot have body')
    const state={status,statusText:text,data:body??null,fields:undefined}
    // A headers getter can reuse the supplied bytes or throw. Snapshot or
    // reject fast-path bodies before invoking it.
    if(body instanceof ReadableStream&&body.locked)throw TypeError('Response body object should not be disturbed or locked')
    if(body instanceof ArrayBuffer)state.data=new Uint8Array(body).slice()
    else if(ArrayBuffer.isView(body)&&!(body.buffer instanceof SharedArrayBuffer)){
      state.data=new Uint8Array(body.buffer,body.byteOffset,body.byteLength).slice()
    }else if(body!=null&&typeof body!=='string'&&!(body instanceof Blob||body instanceof ReadableStream)){
      // In particular, let Fetch generate a multipart boundary once.
      state.native=new FetchResponse(body,{status,statusText:text,headers:init?.headers})
      state.headers=state.native.headers
      state.data=null
    }
    if(!state.native)state.fields=init?.headers
    if(record(state.fields))state.fields={...state.fields}
    else if(state.fields!==undefined)responseHeaders(state)
    payloads.set(this,state)
  }
  get status(){return payloads.get(this).status}
  get statusText(){return payloads.get(this).statusText}
  get ok(){return this.status<300}
  get type(){return 'default'}
  get url(){return ''}
  get redirected(){return false}
  get headers(){return responseHeaders(payloads.get(this))}
  get bodyUsed(){
    const state=payloads.get(this)
    return !!(state.sent||state.native?.bodyUsed)
  }
  get body(){
    const state=payloads.get(this)
    if(!state.native&&(state.data===null||state.sent&&state.data instanceof ReadableStream))return state.data
    return native(state).body
  }
  arrayBuffer(){return read(this,'arrayBuffer')}
  bytes(){return read(this,'bytes')}
  blob(){return read(this,'blob')}
  text(){return read(this,'text')}
  json(){return read(this,'json')}
  formData(){return read(this,'formData')}
  clone(){
    const state=payloads.get(this)
    if(state.sent)throw consumed()
    return native(state,true).clone()
  }
  static json(data,init){
    const body=JSON.stringify(data)
    if(body===undefined)throw TypeError('The data is not JSON serializable')
    if(init===undefined)return new FastResponse(body,{headers:{'Content-Type':'application/json'}})
    const headers=init.headers
    if(headers===undefined||record(headers)){
      const typed=headers!==undefined&&hasContentType(headers)
      // Read both options before merging a record. An existing type leaves
      // the snapshot to the constructor after status validation.
      return new FastResponse(body,{
        status:init.status,statusText:init.statusText,
        headers:typed?headers:{...headers,'Content-Type':'application/json'},
      })
    }
    const merged=new Headers(headers)
    if(!merged.has('content-type'))merged.set('content-type','application/json')
    const response=new FastResponse(body,{status:init.status,statusText:init.statusText})
    payloads.get(response).headers=merged
    return response
  }
  static redirect(url,status=302){
    const location=url instanceof URL?url.href:new URL(url).href
    if(![301,302,303,307,308].includes(status))throw RangeError('Invalid redirect status code: '+String(status))
    const result=new FastResponse(null,{status,headers:{Location:location}})
    payloads.get(result).location=location
    return result
  }
  static error(){return FetchResponse.error()}
}
// Preserve Response identity for existing handlers without constructing
// an unused native body or initialising a second pair of headers.
Object.setPrototypeOf(FastResponse.prototype,FetchResponse.prototype)
Object.setPrototypeOf(FastResponse,FetchResponse)

// Untouched HTTP/1 header records preserve spelling and insertion order.
// Delegate coercion, trimming and duplicate handling to Web Headers.
function plainNames(fields){
  const names=Object.create(null)
  if(fields===undefined)return names
  for(const key of Object.keys(fields)){
    const value=fields[key],name=key.toLowerCase()
    if(typeof value!=='string'||value.charCodeAt(0)<=32||value.charCodeAt(value.length-1)<=32||
      Object.hasOwn(names,name))return
    http.validateHeaderName(key)
    http.validateHeaderValue(key,value)
    names[name]=value
  }
  return names
}
// Node can combine an HTTP/1 head and a final string into one UTF-8
// write. Keep any Latin-1 fields separate, including middleware fields.
const nonAscii=/[^\x00-\x7f]/
function latin1(fields){
  for(const key in fields)if(Object.hasOwn(fields,key)&&nonAscii.test(fields[key]))return true
  return false
}
function fields(res,response,length,state){
  const untouched=state&&!state.headers
  const plain=untouched&&res.req.httpVersionMajor===1&&plainNames(state.fields)
  const source=plain?undefined:untouched?new Headers(state.fields):response.headers
  const headers=plain?{...state.fields}:Object.fromEntries(source)
  const names=plain||headers
  if(source?.has('set-cookie')){
    const cookies=source.getSetCookie()
    if(cookies.length>1)headers['set-cookie']=cookies
  }
  if(untouched){
    const type=mediaType(state.data)
    if(type&&!Object.hasOwn(names,'content-type'))headers[plain?'Content-Type':'content-type']=type
  }
  if(length!==undefined&&['content-length','transfer-encoding','trailer'].every(k=>!Object.hasOwn(names,k)&&!res.hasHeader(k))){
    headers[plain?'Content-Length':'content-length']=String(length)
    if(plain)names['content-length']=String(length)
  }
  if(res.req.httpVersionMajor===2){
    // writeHead merges these with any fields set by earlier Node middleware.
    const connectionOnly=['connection','http2-settings','keep-alive','proxy-connection','te','transfer-encoding','upgrade']
    const named=value=>String(value??'').toLowerCase().split(',').map(k=>k.trim()).filter(Boolean)
    for(const name of [...connectionOnly,...named(headers.connection)])delete headers[name]
    for(const name of [...connectionOnly,...named(res.getHeader('connection'))])res.removeHeader(name)
  }
  // A 304 may report the size of the selected representation. HEAD is
  // handled by contentLength irrespective of the response body.
  const known=response.status!==304&&(state?state.data:response.body)===null?0:length
  const separate=typeof state?.data==='string'&&res.req.httpVersionMajor===1&&
    (nonAscii.test(response.statusText)||latin1(headers)||latin1(res.getHeaders?.()))
  return {headers,declared:contentLength(res,names,known),separate}
}

function cancel(response){
  const state=payloads.get(response)
  const stream=state&&!state.native?state.data:response?.body
  if(stream instanceof ReadableStream&&!stream.locked){
    if(state&&!state.native)state.sent=true
    void stream.cancel().catch(()=>{})
  }
}
function fits(res,size){
  return size<=(res.writableHighWaterMark||16384)&&!res.socket?.writableLength
}
function contentLength(res,headers,known){
  const input=headers['content-length']??res.getHeader('content-length')
  if(input===undefined)return
  if(Object.hasOwn(headers,'transfer-encoding')||res.hasHeader('transfer-encoding')){
    throw Error('Cannot combine Content-Length and Transfer-Encoding')
  }
  const length=Number(input)
  if(!/^\d+$/.test(input)||!Number.isSafeInteger(length))throw Error('Invalid response content-length')
  if(known!==undefined&&res.req.method!=='HEAD'&&known!==length){
    throw Error('Response body does not match content-length')
  }
  return length
}
function drain(res){
  if(disconnected(res))return
  return new Promise((resolve,reject)=>{
    function cleanup(){
      res.off('drain',done)
      res.off('close',done)
      res.off('error',fail)
    }
    function done(){cleanup();resolve()}
    function fail(error){cleanup();reject(error)}
    res.once('drain',done)
    res.once('close',done)
    res.once('error',fail)
  })
}
export async function sendResponse(res,response){
  return startResponse(res,response)
}

// Keep validation, headers and an uncontended buffered write in the
// listener's calling stack. The public bridge always returns a promise.
function startResponse(res,response,exchange){
  if(disconnected(res)){cancel(response);return}
  const state=payloads.get(response)
  if(state?.sent)throw consumed()
  const fast=state&&!state.native
  const data=fast?state.data:undefined
  const length=typeof data==='string'?Buffer.byteLength(data):data instanceof Blob?data.size:data?.byteLength
  let declared,separate
  try{
    const head=fields(res,response,length,fast?state:undefined)
    const headers=head.headers
    declared=head.declared
    separate=head.separate
    if(res.req.httpVersionMajor===2)res.writeHead(response.status,headers)
    else if(fast&&!state.headers&&!state.fields&&length===undefined)
      res.writeHead(response.status,response.statusText)
    else res.writeHead(response.status,response.statusText,headers)
  }catch(error){
    cancel(response)
    throw error
  }
  if(res.req.method==='HEAD'){
    cancel(response)
    res.end()
    return
  }
  const body=fast?data:response.body
  if(body===null){res.end();return}
  if(fast){
    state.sent=true
    if(typeof body==='string'||body instanceof Uint8Array){
      const chunk=separate?Buffer.from(body):body
      if(fits(res,length))res.end(chunk)
      else if(res.write(chunk)===false)return endAfterDrain(res,exchange)
      else if(!disconnected(res))res.end()
      return
    }
  }
  return writeStream(res,body,declared,exchange)
}
async function endAfterDrain(res,exchange){
  await drain(res)
  if(disconnected(res))exchange?.abort?.()
  else if(!exchange?.finished)res.end()
}
async function writeStream(res,body,declared,exchange){
  const reader=(body instanceof Blob?body.stream():body).getReader()
  let cancelled=false
  const closed=()=>{
    cancelled=true
    void reader.cancel().catch(()=>{})
  }
  if(exchange)exchange.cancel=closed
  else res.once('close',closed)
  let sent=0,complete=false
  try{
    while(!cancelled&&!disconnected(res)){
      const {done,value}=await reader.read()
      if(cancelled||disconnected(res))return
      if(done){
        if(declared!==undefined&&sent!==declared)throw Error('Response shorter than content-length')
        complete=true
        res.end()
        return
      }
      sent+=value.byteLength
      if(declared!==undefined){
        if(sent>declared)throw Error('Response exceeds content-length')
        if(sent===declared&&sent===value.byteLength&&fits(res,sent)){res.end(value);return}
      }
      if(res.write(value)===false)await drain(res)
    }
  }finally{
    if(exchange){
      exchange.cancel=undefined
      // Node may set destroyed or stream.closed before emitting close.
      // Notify the handler before cancelling the producer or completing.
      if(disconnected(res))exchange.abort?.()
    }else res.off('close',closed)
    // The terminal consumer retains ownership of the disturbed stream.
    if(!complete&&!cancelled)closed()
  }
}

export function createRequestListener(handler,options){
  return listener(handler,options??{})
}
function handlerResponse(value){
  if(value instanceof FetchResponse)return value
  // A separately installed Fetch implementation has its own prototypes.
  // Validate its metadata through native Fetch and share the original
  // Web stream so HEAD, disconnects and failed writes cancel its producer.
  if(value?.[Symbol.toStringTag]==='Response'&&typeof value.clone==='function'){
    const {status,statusText,headers,body}=value
    if(Number.isInteger(status)&&status>=200&&status<=599&&typeof statusText==='string'&&
      headers?.[Symbol.toStringTag]==='Headers'&&typeof headers[Symbol.iterator]==='function'&&
      (body===null||body instanceof ReadableStream))
      return new FetchResponse(body,{status,statusText,headers})
  }
  throw TypeError('Handler must return a Response')
}
function listener(handler,options,finishRequest){
  const report=options.onError??(error=>console.error(error))
  const config=requestOptions(options)
  const arity=Object.hasOwn(options,'handlerArity')?options.handlerArity:undefined
  if(arity!==undefined&&arity!==1&&arity!==2)throw TypeError('handlerArity must be 1 or 2')
  const expectsPeer=arity===undefined?handler.length>=2:arity===2
  const failedReport=error=>console.error('There was an error in the error handler: '+error)
  return function listen(req,res){
    const exchange={done:finishRequest}
    let request,sending=false
    const finish=()=>complete(res,exchange)
    function respond(value){
      try{
        if(request.signal.aborted||disconnected(res)){cancel(value);finish();return}
        const response=handlerResponse(value)
        sending=true
        const pending=startResponse(res,response,exchange)
        if(pending)return pending.then(finish,fail)
        finish()
      }catch(error){return fail(error)}
    }
    async function fail(error){
      try{
        // startResponse owns cancellation once a response has been accepted.
        if(request?.signal.aborted&&(error===request.signal.reason||error!==undefined&&error===exchange.inputError))return
        if(sending&&disconnected(res))return
        if(sending&&res.headersSent){
          // Closing a broken response is a local failure, not a peer abort.
          // Preserve the cause for Node's normal transport diagnostics.
          exchange.finished=true
          res.destroy(error instanceof Error?error:undefined)
          void Promise.resolve().then(()=>report(error)).then(cancel).catch(failedReport)
          return
        }
        let fallback,badRequest=error instanceof InvalidTarget
        try{fallback=await report(error)}
        catch(failed){failedReport(failed);badRequest=false}
        if(disconnected(res)||request?.signal.aborted||res.headersSent){cancel(fallback);return}
        fallback??=badRequest?new Response('Bad Request',{status:400}):
          new Response('Internal Server Error',{status:500,headers:{'content-type':'text/plain'}})
        try{await startResponse(res,fallback,exchange)}
        catch(failed){
          if(disconnected(res))return
          exchange.finished=true
          cancel(fallback)
          res.destroy()
          console.error('Failed to write the error response',failed)
        }
      }finally{finish()}
    }
    try{request=unpack(req,config,exchange,expectsPeer)}
    catch(error){observe(res,exchange);return fail(error)}
    observe(res,exchange)
    try{
      const result=expectsPeer?handler(request,exchange.client):handler(request)
      if(typeof result?.then!=='function')return respond(result)
      // Promise.resolve adopts subclasses and other realms in a later job.
      // Subscribe directly so a later observer cannot change committed headers.
      return (isPromise(result)?result:Promise.resolve(result)).then(respond,fail)
    }catch(error){return fail(error)}
  }
}

export async function serve(options){
  const sockets=new Set()
  let pending=0,stopping,drained,forced=false,settled=false
  const dispatch=listener(options.fetch,{trustProxy:options.trustProxy,
    handlerArity:Object.hasOwn(options,'handlerArity')?options.handlerArity:undefined,
    protocol:options.protocol,onError:options.onError},()=>{
    pending--
    if(stopping&&!settled)server.closeIdleConnections()
    if(!pending)drained?.()
  })
  function receive(req,res){
    pending++
    void dispatch(req,res)
  }
  const secure=options.tls!==undefined
  const tls=secure?Object.fromEntries(Object.entries(options.tls).filter(([,v])=>v!==undefined)):undefined
  const server=secure?https.createServer({...options.serverOptions,...tls},receive):
    http.createServer(options.serverOptions??{},receive)
  function track(socket){
    if(forced||stopping&&!socket.bytesRead){socket.destroy();return}
    sockets.add(socket)
    socket.once('close',()=>sockets.delete(socket))
  }
  server.on('connection',track)
  if(secure)server.on('secureConnection',track)
  const host=options.hostname?.replace(/^\[(.*)]$/,'$1')||undefined
  const listening=once(server,'listening')
  // Use the TCP overload even for unchecked JavaScript callers. A string
  // passed as a positional port can otherwise create a named pipe.
  server.listen({port:options.port??3000,host})
  await listening
  const protocol=secure?'https':'http'
  let port,hostname,url
  try{
    const bound=server.address()
    if(!bound||typeof bound==='string')throw Error('Server did not bind to a TCP address')
    port=bound.port
    hostname=host??(['::','0.0.0.0'].includes(bound.address)?'localhost':bound.address)
    url=new URL(protocol+'://'+(isIP(hostname)===6?'['+hostname+']':hostname)+':'+port+'/')
  }catch(error){
    // Once bound, no startup error may strand an unreachable live listener.
    await stop(true)
    throw error
  }
  function stop(force=false){
    if(settled||stopping&&!force)return stopping
    stopping??=new Promise((resolve,reject)=>{
      const done=()=>{
        drained=undefined
        settled=true
        resolve()
      }
      server.close(err=>{
        if(err&&err.code!=='ERR_SERVER_NOT_RUNNING'){
          settled=true
          reject(err)
        }
        // A forced close can finish before the response 'close' callbacks.
        else if(pending)drained=done
        else done()
      })
    })
    if(force){forced=true;server.closeAllConnections()}
    else server.closeIdleConnections()
    for(const socket of sockets)if(force||!socket.bytesRead)socket.destroy()
    return stopping
  }
  return {server,protocol,url,port,hostname,get pendingRequests(){return pending},stop,
    closeIdleConnections(){server.closeIdleConnections()},
    ref(){server.ref()},unref(){server.unref()},[Symbol.asyncDispose](){return stop()}}
}
