import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {test} from 'node:test'
import ts from 'typescript'
import * as pinCop from 'remix/middleware/cop'
import * as pinCors from 'remix/middleware/cors'
import * as pinCsrf from 'remix/middleware/csrf'
import {RequestContext as PinContext} from 'remix/router'
import {Session as PinSession} from 'remix/session'
import * as cop from '../src/cop-middleware.js'
import * as cors from '../src/cors-middleware.js'
import * as csrf from '../src/csrf-middleware.js'
import {RequestContext} from '../src/package-router.js'
import {Session} from '../src/session.js'

const local = {...cop,...cors,...csrf,RequestContext,Session}
const pin = {...pinCop,...pinCors,...pinCsrf,RequestContext:PinContext,Session:PinSession}
const home = 'https://app.test', client = 'https://client.test', other = 'https://other.test'
const token = 'request-token'
function request(api,{method='POST',effective=method,path='/write',headers={},body} = {}) {
  const context = new api.RequestContext(new Request(home+path,{method,body}))
  context.method = effective
  for (const [name,value] of Object.entries(headers)) context.headers.set(name,value)
  return context
}

async function run(api,kind,options,input={}) {
  const ctx = request(api,input)
  if (kind === 'csrf') {
    const state = new api.Session('known',[{[options.tokenKey ?? '_csrf']:token},{}])
    ctx.set(api.Session,state,{property:'session'})
    if (input.form) {
      const data = new FormData()
      for (const [name,value] of input.form) data.append(name,value)
      ctx.set(FormData,data)
    }
  }
  let calls = 0, downstream
  const output = await api[kind](options)(ctx,async () => {
    calls++
    downstream = input.redirect ? Response.redirect(home+'/next',307) : new Response('handled',{
      status:202,statusText:'Ready',
      headers:[['Vary',input.vary ?? 'Accept, origin'],['Access-Control-Allow-Origin','prior'],
        ['Set-Cookie','one=1'],['Set-Cookie','two=2']]
    })
    return downstream
  })
  assert.equal(ctx.request.bodyUsed,false)
  return {calls,identity:output === downstream,bodyIdentity:output.body === downstream?.body,
    status:output.status,statusText:output.statusText,headers:[...output.headers],cookies:output.headers.getSetCookie(),
    text:await output.text()}
}
async function compare(kind,options,input) {
  const result = await run(local,kind,options,input)
  assert.deepEqual(result,await run(pin,kind,options,input),JSON.stringify(input))
  return result
}

test('origin entry points and COP configuration failures match the pinned public paths', () => {
  const shape = api => Object.entries(api).map(([name,value]) => [name,value.length])
  for (const [a,b] of [[cop,pinCop],[cors,pinCors],[csrf,pinCsrf]]) assert.deepEqual(shape(a),shape(b))
  const invalid = {
    trustedOrigins:[' ','https://user@app.test','null','https://x/','https://x/a','https://x?q=1','https://x#frag','https://x:99999'],
    insecureBypassPatterns:['','TRACE /path','post /lower','relative','/x?q=1','/x#hash','/x//y','/{}','/{$}','/{...}','/{all...}/item']
  }
  for (const [key,values] of Object.entries(invalid)) for (const value of values) {
    const options = {[key]:[value]}
    let error
    assert.throws(() => pin.cop(options),reason => {error = reason; return true})
    assert.throws(() => local.cop(options),{name:error.name,message:error.message})
  }
})

test('COP checks original methods, working headers, normalised authorities and exact path exemptions', async () => {
  const settings = {trustedOrigins:[' https://CLIENT.test:443 '],
    insecureBypassPatterns:['POST /hook/{id}','/files/{rest...}','/static/','/exact']}
  for (const [method,effective,origin,site] of [
    ['GET','POST',other,'cross-site'],['POST','GET',other,'cross-site'],['OPTIONS','PATCH',client,'cross-site'],
    ['PATCH','PATCH',other,'none'],['DELETE','DELETE',other,'SAME-ORIGIN'],['POST','POST',home,'same-site'],
    ['PUT','PUT',client,'cross-site'],['POST','POST','https://user@client.test','cross-site'],
    ['POST','POST','https://app.test:443',''],['POST','POST','http://app.test',''],['POST','POST','null',''],
    ['POST','POST','https://app.test:8080',''],['POST','POST','',''],['POST','POST','','unknown']
  ]) await compare('cop',settings,{method,effective,headers:{origin,'sec-fetch-site':site}})

  for (const [path,accepted] of [['/hook/a',true],['/hook/%2F?x=2',true],['/hook/a/',false],['/hook/a/b',false],
    ['/files',true],['/files/x/y',true],['/static',false],['/static/',true],['/static/a',true],
    ['/static/%2e%2e/write',false],['/exact',true],['/exact/',false]]) {
    const result = await compare('cop',settings,{path,headers:{origin:other}})
    assert.equal(result.calls,Number(accepted))
  }
  await compare('cop',settings,{path:'/hook/a',method:'DELETE',headers:{origin:other}})
  for (const site of ['', 'cross-site']) {
    const result = await compare('cop',{onDeny:async (reason,c) => new Response(reason+' '+c.url.pathname,{status:418})},
      {headers:{origin:other,'sec-fetch-site':site}})
    assert.equal(result.status,418)
  }
})

const preflight = {'access-control-request-method':'patch','access-control-request-headers':'X-Data, Test',
  'access-control-request-private-network':'TRUE'}

test('CORS preflight follows the effective method, snapshots Vary, handles null and denied origins and preserves responses', async () => {
  const pattern = /client/g
  pattern.lastIndex = 3
  for (const [options,method,effective,headers,extra] of [
    [{},'POST','OPTIONS',preflight],
    [{origin:false},'OPTIONS','OPTIONS',{...preflight,origin:client}],
    [{origin:false,preflightContinue:true},'OPTIONS','OPTIONS',{...preflight,origin:client}],
    [{origin:client},'OPTIONS','OPTIONS',{...preflight,origin:other}],
    [{origin:[client,'*']},'GET','GET',{origin:client}],
    [{origin:[client,'*']},'GET','GET',{origin:other}],
    [{origin:true,exposedHeaders:[' X-Trace ','x-trace','ETag','']},'OPTIONS','GET',{...preflight,origin:client}],
    [{origin:pattern,allowPrivateNetwork:true,preflightContinue:true},'OPTIONS','OPTIONS',{...preflight,origin:client}],
    [{origin:pattern},'GET','GET',{origin:client},{redirect:true}],
    [{origin:/client/,allowedHeaders:[],maxAge:-1},'OPTIONS','OPTIONS',{...preflight,origin:client}],
    [{origin:[/client/],credentials:true,preflightStatusCode:200,methods:[' post ','','get','POST'],
      allowedHeaders:[' Test ','test','X-ID'],allowPrivateNetwork:true,maxAge:3.9},'POST','OPTIONS',{...preflight,origin:client}],
    [{origin:true,preflightContinue:true},'GET','OPTIONS',{...preflight,origin:client},{vary:'*'}],
    [{credentials:true},'OPTIONS','OPTIONS',{origin:client}],
    [{credentials:true,origin:'*'},'OPTIONS','OPTIONS',{origin:client}],
    [{},'GET','GET',{}]
  ]) await compare('cors',options,{method,effective,headers,...extra})
  assert.equal(pattern.lastIndex,3)
})

test('CORS callback order, dynamic allow headers and error propagation', async () => {
  async function trace(api,result) {
    const calls = []
    const options = {
      origin:async (origin,ctx) => {calls.push([origin,ctx.method]); return 'https://resolved.test'},
      allowedHeaders:async (req,ctx) => {
        calls.push([req === ctx.request,req.method,ctx.headers.get('origin')])
        return result
      }
    }
    const response = await run(api,'cors',options,{effective:'OPTIONS',headers:{...preflight,origin:client}})
    return [calls,response]
  }
  for (const result of [null,undefined,[],['X','x','Y']]) assert.deepEqual(await trace(local,result),await trace(pin,result))
  for (const api of [pin,local]) {
    const input = {method:'OPTIONS',headers:{...preflight,origin:client}}
    const failure = new Error('policy failed')
    for (const hook of ['origin','allowedHeaders']) {
      await assert.rejects(run(api,'cors',{[hook]:async () => {throw failure}},input),error => error === failure)
    }
    await assert.rejects(run(api,'cors',{preflightStatusCode:199},input),RangeError)
    await assert.rejects(run(api,'cors',{origin:() => 'broken\nvalue'},input),TypeError)
    await assert.rejects(run(api,'cop',{onDeny:async () => {throw failure}},inputWithOrigin()),error => error === failure)
  }
})

function inputWithOrigin() { return {headers:{origin:other}} }

test('CSRF creates a secure token once for each key, requires a live session and keeps a pre-existing string', async () => {
  for (const api of [pin,local]) {
    const ctx = request(api,{method:'GET'})
    assert.throws(() => api.getCsrfToken(ctx),/Session is not started/)
    await assert.rejects(api.csrf()(ctx,async () => new Response()),/requires session/)
    const state = new api.Session('known',[{_csrf:0,another:'existing'},{}])
    ctx.set(api.Session,state)
    assert.equal(api.getCsrfToken(ctx,'another'),'existing')
    assert.equal(state.dirty,false)
    const response = await api.csrf()(ctx,() => new Response('ok'))
    assert.equal(await response.text(),'ok')
    const created = api.getCsrfToken(ctx)
    assert.match(created,/^[a-f0-9]{64}$/)
    assert.equal(api.getCsrfToken(ctx),created)
    assert.equal(state.get('_csrf'),created)
    assert.equal(state.dirty,true)
    assert.notEqual(api.getCsrfToken(ctx,'fresh'),created)
    state.destroy()
    assert.throws(() => api.getCsrfToken(ctx),/Session has been destroyed/)
  }
})

test('CSRF checks original method, origin and Referer, token header precedence and parsed form data without reading a body', async () => {
  const valid = {'X-CSRF-Token':token}
  const form = [['_csrf',' '+token+' ']]
  const pattern = /^https:\/\/client\.test$/g
  pattern.lastIndex = 4
  for (const [options,input,expected] of [
    [{},{method:'GET',effective:'POST',headers:{origin:other}},202],
    [{},{method:'POST',effective:'GET'},403],
    [{safeMethods:['POST']},{headers:{origin:other}},202],
    [{safeMethods:[]},{method:'GET'},403],
    [{allowMissingOrigin:false},{headers:valid},403],
    [{allowMissingOrigin:false},{headers:{...valid,referer:home+'/page'}},202],
    [{},{headers:{...valid,origin:other,referer:home}},403],
    [{},{headers:{...valid,origin:'',referer:other}},403],
    [{},{headers:{...valid,referer:'not a url'}},202],
    [{origin:client},{headers:{...valid,origin:client}},202],
    [{origin:[other,pattern]},{headers:{...valid,origin:client}},202],
    [{origin:pattern},{headers:{...valid,origin:client}},202],
    [{},{headers:{'X-Xsrf-Token':token,'X-Csrf-Token':'wrong'},form},403],
    [{},{headers:{'X-Csrf-Token':'','X-Xsrf-Token':' '+token}},202],
    [{},{headers:{'Csrf-Token':token}},202],
    [{},{headers:{'Csrf-Token':token+'x'}},403],
    [{},{form},202],
    [{},{body:'_csrf='+token},403],
    [{},{form:[['_csrf',new File([token],'submitted')],...form]},403],
    [{tokenKey:'custom',fieldName:'secret',headerNames:[]},{form:[['secret',token]]},202],
    [{headerNames:['My-Token']},{headers:{'My-Token':token}},202],
    [{value:async () => null},{headers:valid},403],
    [{value:async () => ' '+token+' '},{headers:{'Csrf-Token':'wrong'}},202],
    [{origin:async () => 'truthy'},{headers:{...valid,origin:other}},403]
  ]) assert.equal((await compare('csrf',options,input)).status,expected)
  assert.equal(pattern.lastIndex,4)
})

test('CSRF custom error responses and thrown policy failures preserve reason and context', async () => {
  const options = {onError:async (reason,ctx) => new Response(reason+' '+ctx.request.method,{status:422})}
  for (const [input,reason] of [[inputWithOrigin(),'invalid-origin'],[{},'missing-token'],
    [{headers:{'Csrf-Token':'invalid'}},'invalid-token']]) {
    assert.equal((await compare('csrf',options,input)).text,reason+' POST')
  }
  for (const api of [pin,local]) for (const hook of ['origin','value','onError']) {
    const failure = new Error('policy failed')
    await assert.rejects(run(api,'csrf',{[hook]:async () => {throw failure}},{headers:{origin:home}}),error => error === failure)
  }
})

test('Plasma rechecks both session identity and token after each asynchronous CSRF resolver', async () => {
  for (const phase of ['origin','value']) for (const change of ['session','token','same']) {
    for (const api of [pin,local]) {
      const ctx = request(api,{headers:{origin:home,'Csrf-Token':token}})
      const owner = new api.Session('known',[{_csrf:token},{}])
      ctx.set(api.Session,owner)
      const guard = api.csrf({[phase]:async () => {
        await Promise.resolve()
        if (change === 'token') owner.set('_csrf','replacement')
        else ctx.set(api.Session,change === 'same' ? owner : new api.Session('known',[{_csrf:token},{}]))
        return phase === 'origin' ? true : token
      }})
      let calls = 0
      const result = guard(ctx,() => {calls++; return new Response()})
      if (change !== 'same' && api === local) {
        await assert.rejects(result,/Session or CSRF token changed/)
        assert.equal(calls,0)
      } else {
        assert.equal((await result).status,200)
        assert.equal(calls,1)
      }
    }
  }
})

test('inherited properties cannot grant bypasses or activate credentialed origin reflection', async () => {
  for (const [kind,config] of [['cop',{insecureBypassPatterns:['/']}],['cop',{trustedOrigins:[other]}],
    ['csrf',{safeMethods:['POST']}]]) {
    const options = Object.create(config)
    assert.equal((await run(pin,kind,options,inputWithOrigin())).status,202)
    assert.equal((await run(local,kind,options,inputWithOrigin())).status,403)
  }
  const options = Object.create({origin:'*',credentials:true})
  const headers = async api => new Headers((await run(api,'cors',options,inputWithOrigin())).headers)
  assert.equal((await headers(pin)).get('Access-Control-Allow-Credentials'),'true')
  assert.equal((await headers(local)).has('Access-Control-Allow-Credentials'),false)
})

test('strict consumers accept every public option and narrow typed failures and resolver results', () => {
  const files = new Map()
  for (const pinned of [true,false]) {
    const path = resolve(import.meta.dirname,pinned ? 'pin.mts' : 'local.mts').replaceAll('\\','/')
    const spec = kind => pinned ? 'remix/middleware/'+kind : '../src/'+kind+'-middleware.js'
    files.set(path,[
      "import {cop,type CopOptions,type CopFailureReason,type CopDenyHandler} from '"+spec('cop')+"'",
      "import {cors,type CorsOptions,type CorsOrigin,type CorsOriginResolver,type CorsOriginResolverResult,type CorsAllowedHeadersResolver,type CorsAllowedHeadersResolverResult} from '"+spec('cors')+"'",
      "import {csrf,getCsrfToken,type CsrfOptions,type CsrfOrigin,type CsrfOriginResolver,type CsrfOriginResolverResult,type CsrfTokenResolver,type CsrfTokenResolverResult,type CsrfFailureReason} from '"+spec('csrf')+"'",
      'const deny:CopDenyHandler=async (reason:CopFailureReason,ctx)=>new Response(reason+ctx.url.host)',
      'const protection:CopOptions={trustedOrigins:["https://example.test"] as const,insecureBypassPatterns:["POST /api"],onDeny:deny}',
      'const resolve:CorsOriginResolver=async (origin,ctx)=>{const r:CorsOriginResolverResult=ctx.method==="GET"?origin:false;return r}',
      'const origin:CorsOrigin=[/example/,"https://test"] as const',
      'const headers:CorsAllowedHeadersResolver=(req,ctx)=>{const result:CorsAllowedHeadersResolverResult=req===ctx.request?["x"]:null;return result}',
      'const policy:CorsOptions={origin,methods:["GET"],allowedHeaders:headers,exposedHeaders:["y"],credentials:true,maxAge:5,preflightContinue:false,preflightStatusCode:200,allowPrivateNetwork:true}',
      'const source:CsrfOriginResolver=async (origin,ctx)=>{const result:CsrfOriginResolverResult=ctx.url.origin===origin;return result}',
      'const csrfOrigin:CsrfOrigin=source',
      'const submitted:CsrfTokenResolver=async ctx=>{const value:CsrfTokenResolverResult=ctx.headers.get("x");return value}',
      'const check:CsrfOptions={tokenKey:"key",fieldName:"field",headerNames:["x"],safeMethods:["GET","HEAD"],origin:csrfOrigin,allowMissingOrigin:false,value:submitted,',
      'onError:(reason:CsrfFailureReason,ctx)=>{const token:string=getCsrfToken(ctx);return new Response(reason)}}',
      'cop(protection);cors(policy);cors({origin:resolve});csrf(check)',
      '// @ts-expect-error An unknown denial reason cannot occur',
      'const bad:CopFailureReason="invalid-token"',
      '// @ts-expect-error Denial hooks return responses',
      'cop({onDeny:()=>"denied"})',
      '// @ts-expect-error Allowed headers are arrays',
      'cors({allowedHeaders:()=>"x"})',
      '// @ts-expect-error CORS callbacks return origins or a decision',
      'cors({origin:()=>42})',
      '// @ts-expect-error Only supported request methods are safe',
      'csrf({safeMethods:["TRACE"]})',
      '// @ts-expect-error CSRF origin callbacks require decisions',
      'csrf({origin:()=>"/"})',
      '// @ts-expect-error Unknown CSRF failure reason',
      'const invalid:CsrfFailureReason="denied"',
      '// @ts-expect-error Submitted tokens are strings',
      'csrf({value:()=>1})'
    ].join('\n'))
  }
  const options = {strict:true,noEmit:true,types:[],target:ts.ScriptTarget.ESNext,
    module:ts.ModuleKind.NodeNext,lib:['lib.esnext.d.ts','lib.dom.d.ts','lib.dom.iterable.d.ts']}
  const host = ts.createCompilerHost(options)
  const {fileExists,readFile} = host
  host.fileExists = path => files.has(path) || fileExists(path)
  host.readFile = path => files.get(path) ?? readFile(path)
  const program = ts.createProgram([...files.keys()],options,host)
  assert.deepEqual(ts.getPreEmitDiagnostics(program).map(d => ts.formatDiagnostic(d,host)),[])
})
