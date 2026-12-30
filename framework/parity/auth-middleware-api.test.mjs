import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {test} from 'node:test'
import ts from 'typescript'
import * as reference from 'remix/middleware/auth'
import {RequestContext as PinContext} from 'remix/router'
import {Session as PinSession} from 'remix/session'
import {createCookie as pinCookie} from 'remix/cookie'
import {session as pinSession} from 'remix/middleware/session'
import {createCookieSessionStorage as pinStorage} from 'remix/session-storage/cookie'
import * as plasma from '../src/auth-middleware.js'
import {RequestContext} from '../src/package-router.js'
import {Session} from '../src/session.js'
import {createCookie} from '../src/cookie.js'
import {session} from '../src/session-middleware.js'
import {createCookieSessionStorage} from '../src/session-storage-cookie.js'

const local = {...plasma,RequestContext,Session,createCookie,session,createCookieSessionStorage}
const pin = {...reference,RequestContext:PinContext,Session:PinSession,createCookie:pinCookie,
  session:pinSession,createCookieSessionStorage:pinStorage}
const ok = () => new Response('accepted')
const context = api => new api.RequestContext(new Request('https://example.test/private'))
const inspect = async response => [response.status,response.statusText,[...response.headers],await response.text()]

test('six runtime names, initial context state and invalid configuration diagnostics match the pin', async () => {
  const shape = api => Object.entries(api).map(([key,value]) => [key,typeof value,value.length])
  assert.deepEqual(shape(plasma),shape(reference))
  for (const api of [pin,local]) {
    const ctx = context(api)
    assert.equal(ctx.get(api.Auth),undefined)
    assert.throws(() => api.auth({schemes:[]}),/requires at least one authentication scheme/)
    await assert.rejects(api.requireAuth()(ctx,ok),/Auth state not found/)
    await assert.rejects(api.createSessionAuthScheme({}).authenticate(ctx),/Session not found/)
    const invalid = api.createAPIAuthScheme({headerName:'invalid header',verify:assert.fail})
    await assert.rejects(invalid.authenticate(ctx),TypeError)
    for (const result of [false,0,{},'success',{status:'unsupported'}]) {
      const scheme = {name:'custom',authenticate:() => result}
      await assert.rejects(api.auth({schemes:[scheme]})(ctx,assert.fail),{
        message:'Invalid result from "custom" auth scheme. Return null/undefined to skip, or a { status: \'success\' | \'failure\' } object.'
      })
      assert.equal(ctx.has(api.Auth),false)
    }
  }
})

test('header schemes distinguish absent, malformed, wrong-scheme, empty and rejected credentials', async () => {
  async function read(api,bearer,input) {
    const ctx = context(api)
    const seen = []
    const options = {verify:async (value,c) => {
      assert.equal(c,ctx)
      seen.push(value)
      return value === 'fixture' ? {id:0} : null
    }}
    const scheme = bearer ? api.createBearerTokenAuthScheme(options) : api.createAPIAuthScheme(options)
    if (input !== null) ctx.headers.set(bearer ? 'Authorization' : 'X-API-Key',input)
    const result = await scheme.authenticate(ctx)
    assert.ok(!ctx.has(api.Auth))
    return [Object.keys(scheme),scheme.name,result,seen]
  }
  for (const bearer of [true,false]) for (const input of [
    null,'','Bearer','Basic other','fixture',' Bearer fixture ','beARer\tfixture','Bearer one two',
    'Bearer\xa0fixture','Bearer\xa0\xa0','Bearer\x85fixture','Bearer \x85fixture\x85','\x85','\xa0','Bearer rejected'
  ]) assert.deepEqual(await read(local,bearer,input),await read(pin,bearer,input))
})

test('ordered resolution stops at the first decision and exposes the live state on both context accessors', async () => {
  async function trace(api,headers,user,custom) {
    const ctx = context(api)
    const calls = []
    const owner = new api.Session('fixture',[{user},{}])
    ctx.set(api.Session,owner,{property:'session'})
    for (const [name,value] of Object.entries(headers)) ctx.headers.set(name,value)
    const verify = name => async (value,c) => {
      assert.equal(c,ctx)
      calls.push([name,value])
      return value === 'yes' ? {id:7} : value === 'zero' ? 0 : value === 'false' ? false : null
    }
    const schemes = [
      {name:'first',authenticate:c => {assert.equal(c,ctx); calls.push('first'); return custom}},
      api.createBearerTokenAuthScheme({name:'token',headerName:'X-Token',scheme:'Token',challenge:'Token realm="Demo"',verify:verify('token')}),
      api.createAPIAuthScheme({name:'key',headerName:'X-Key',verify:verify('key')}),
      api.createSessionAuthScheme({name:'account',read:(s,c) => {
        assert.equal(c.session,s)
        calls.push('read')
        return s.get('user')
      },verify:verify('session'),code:'missing_credentials',message:'Expired',
      invalidate:async session => {await Promise.resolve();calls.push('remove');session.unset('user')}})
    ]
    const result = await api.auth({schemes})(ctx,async () => {
      assert.equal(ctx.auth,ctx.get(api.Auth))
      return api.requireAuth()(ctx,() => {calls.push('action');return ok()})
    })
    return [calls,ctx.auth,owner.data,await inspect(result)]
  }
  for (const input of [
    [{},undefined],[{},'yes'],[{},'no'],[{'x-token':'Basic v','x-key':'yes'},'no'],
    [{'x-token':'Token yes','x-key':'no'},'no'],[{'x-token':'Token no','x-key':'yes'},'yes'],
    [{'x-key':''},'yes'],[{'x-key':'zero'},'no'],[{'x-token':'Token false'},null],
    [{'x-key':'yes'},'yes',{status:'failure'}],[{},'yes',{status:'failure',message:'',challenge:''}],
    [{},'no',{status:'success',identity:{user:'client'}}],[{'x-key':'yes'},'no',null]
  ]) assert.deepEqual(await trace(local,...input),await trace(pin,...input))
})

test('failure handlers preserve redirects, response ownership, existing challenges, body and Latin-1 bytes', async () => {
  async function trace(api,mode) {
    const ctx = context(api)
    const rejected = {ok:false,error:{code:'invalid_credentials',message:'rejected',challenge:'  Bearer realm="Café"  '}}
    ctx.set(api.Auth,rejected)
    const prior = mode === 'prior' ? [['WWW-Authenticate','Own']] : []
    const failed = mode === 'redirect' ? Response.redirect('https://example.test/sign-in') :
      new Response('blocked',{status:403,statusText:'Stop',headers:[...prior,['Set-Cookie','a=1'],['Set-Cookie','b=2']]})
    const result = await api.requireAuth({onFailure:async (context,state) => {
      assert.equal(context,ctx)
      assert.equal(state,rejected)
      return failed
    }})(ctx,assert.fail)
    return [failed === result,failed.body === result.body,await inspect(result)]
  }
  for (const mode of ['redirect','prior','append']) assert.deepEqual(await trace(local,mode),await trace(pin,mode))
  for (const api of [pin,local]) {
    const ctx = context(api)
    for (const challenge of ['bad\nchallenge','realm="🌏"']) {
      ctx.set(api.Auth,{ok:false,error:{challenge}})
      await assert.rejects(api.requireAuth()(ctx,assert.fail),TypeError)
    }
    ctx.set(api.Auth,{ok:true,identity:'new',method:'manual'})
    assert.equal(await (await api.requireAuth()(ctx,() => new Response(ctx.auth.identity))).text(),'new')
    ctx.set(api.Auth,{ok:false})
    assert.equal(ctx.auth,ctx.get(api.Auth))
    assert.equal((await api.requireAuth()(ctx,assert.fail)).status,401)
  }
})

test('an async session failure invalidates only the session whose credentials were read', async () => {
  async function trace(api,phase) {
    const ctx = context(api)
    const calls = []
    const old = new api.Session('a',[{user:'stale'},{}])
    const next = new api.Session('b',[{user:'valid'},{}])
    ctx.set(api.Session,old)
    const skip = {name:'skip',authenticate(){if (phase === 'skip') ctx.set(api.Session,next)}}
    const scheme = api.createSessionAuthScheme({
      read(session,c){calls.push(['read',session.id,c.get(api.Session).id]);return session.get('user')},
      async verify(user,c) {
        calls.push(['verify',user,c.get(api.Session).id])
        await Promise.resolve()
        if (phase === 'verify') c.set(api.Session,next)
        return user === 'valid' ? user : null
      },
      async invalidate(session,c) { calls.push(['remove',session.id,c.get(api.Session).id]);session.unset('user') }
    })
    await api.auth({schemes:[skip,scheme]})(ctx,ok)
    return [ctx.auth,calls,old.data,next.data]
  }
  for (const phase of ['skip','verify','unchanged']) assert.deepEqual(await trace(local,phase),await trace(pin,phase))
})

test('session authentication through signed cookies persists invalidation and preserves successful credentials', async () => {
  async function request(api,user) {
    const ctx = context(api)
    const cookie = api.createCookie('sid',{secrets:['local-only']})
    const store = api.createCookieSessionStorage()
    const contents = JSON.stringify({i:'fixture',d:[{user},{}]})
    ctx.headers.set('Cookie',(await cookie.serialize(contents)).split(';')[0])
    const scheme = api.createSessionAuthScheme({
      read:session => session.get('user'),
      verify:async value => value === 'yes' ? {id:1} : null,
      invalidate:session => session.unset('user')
    })
    const result = await api.session(cookie,store)(ctx,() => api.auth({schemes:[scheme]})(ctx,() => api.requireAuth()(ctx,ok)))
    const saved = result.headers.get('set-cookie')
    if (user === 'no') assert.equal(await cookie.parse(saved.split(';')[0]),'{"i":"fixture","d":[{},{}]}')
    else assert.equal(saved,null)
    return [ctx.auth,ctx.session.dirty,await inspect(result)]
  }
  for (const user of ['yes','no',null]) assert.deepEqual(await request(local,user),await request(pin,user))
})

test('scheme and failure hook errors propagate without falling through to other schemes or actions', async () => {
  for (const api of [pin,local]) {
    for (const stage of ['scheme','read','verify','invalidate','onFailure']) {
      const ctx = context(api)
      ctx.set(api.Session,new api.Session('fixture'))
      const failure = new Error(stage)
      const fail = () => {throw failure}
      const scheme = stage === 'scheme' ? {name:'custom',authenticate:fail} : api.createSessionAuthScheme({
        read:stage === 'read' ? fail : () => 'stale',
        verify:async () => stage === 'verify' ? fail() : null,
        invalidate:async () => {if (stage === 'invalidate') fail()}
      })
      const auth = api.auth({schemes:[scheme,{name:'wrong',authenticate:assert.fail}]})
      await assert.rejects(auth(ctx,() => api.requireAuth({onFailure:fail})(ctx,assert.fail)),error => error === failure)
      assert.equal(ctx.has(api.Auth),stage === 'onFailure')
    }
  }
})

test('Plasma requires explicit authentication decisions, rejects line breaks and cancels discarded failure bodies', async () => {
  for (const result of [Object.create({status:'success',identity:1}),{status:'success'}]) {
    const settings = {schemes:[{name:'bad',authenticate:() => result}]}
    assert.equal((await pin.auth(settings)(context(pin),ok)).status,200)
    await assert.rejects(local.auth(settings)(context(local),assert.fail),/Invalid result/)
  }
  for (const state of [Object.create({ok:true,identity:1}),{ok:'true',identity:1},{ok:true}]) {
    const a = context(local), b = context(pin)
    a.set(local.Auth,state)
    b.set(pin.Auth,state)
    assert.equal((await pin.requireAuth()(b,ok)).status,200)
    await assert.rejects(local.requireAuth()(a,assert.fail),/Invalid authentication state/)
  }
  for (const api of [pin,local]) {
    const ctx = context(api)
    ctx.set(api.Auth,{ok:false,error:{challenge:'Bearer\n'}})
    let cancelled
    const stream = new ReadableStream({cancel(reason){cancelled = reason}})
    const result = api.requireAuth({onFailure:() => new Response(stream)})(ctx,assert.fail)
    if (api === pin) {
      const response = await result
      assert.equal(response.headers.get('WWW-Authenticate'),'Bearer')
      await response.body.cancel()
    } else {
      await assert.rejects(result,error => error === cancelled && error instanceof TypeError)
    }
  }
})

test('all public auth declaration roles retain scheme unions, context narrowing and failure diagnostics', () => {
  const files = new Map()
  for (const pinned of [true,false]) {
    const path = resolve(import.meta.dirname,pinned ? 'pin.mts' : 'local.mts').replaceAll('\\','/')
    const auth = pinned ? 'remix/middleware/auth' : '../src/auth-middleware.js'
    const router = pinned ? 'remix/router' : '../src/package-router.js'
    files.set(path,[
      "import {Auth,auth,requireAuth,createAPIAuthScheme,createBearerTokenAuthScheme,createSessionAuthScheme,",
      'type AuthFailure,type GoodAuth,type BadAuth,type AuthState,type AuthOptions,type AuthScheme,type AuthSchemeFailure,',
      'type AuthSchemeAuthenticateResult,type AuthSchemeResult,type AuthSchemeSuccess,type RequireAuthOptions,',
      "type APIAuthSchemeOptions,type BearerTokenAuthSchemeOptions,type SessionAuthSchemeOptions} from '"+auth+"'",
      "import {createMiddleware,type MiddlewareContext,type RequestContext} from '"+router+"'",
      'type User={id:number}',
      'const api:APIAuthSchemeOptions<User>={name:"client",headerName:"client-id",verify:key=>({id:key.length})}',
      'const bearer:BearerTokenAuthSchemeOptions<string>={scheme:"Token",challenge:"Token",verify:async v=>v}',
      'const session:SessionAuthSchemeOptions<User,number>={read:s=>Number(s.get("user")),verify:id=>({id}),invalidate:s=>s.unset("user"),code:"invalid_credentials"}',
      'const accepted:AuthSchemeSuccess<User>={status:"success",identity:{id:7}}',
      'const rejected:AuthSchemeFailure={status:"failure",message:"denied",challenge:"Token"}',
      'const result:AuthSchemeResult<User>=accepted, skipped:AuthSchemeAuthenticateResult<User>=undefined',
      'const custom:AuthScheme<User>={name:"custom",authenticate:ctx=>ctx.method==="GET"?result:rejected}',
      'const options:AuthOptions={schemes:[custom]}',
      'const checks:RequireAuthOptions={onFailure(ctx,bad){const error:AuthFailure|undefined=bad.error;return new Response(error?.message)}}',
      'const load=auth({schemes:[createAPIAuthScheme(api),createBearerTokenAuthScheme(bearer),createSessionAuthScheme(session),custom]})',
      'const stack=createMiddleware(load,requireAuth<User|string>(checks))',
      'declare const ctx:MiddlewareContext<[typeof load]>, granted:MiddlewareContext<typeof stack>, base:RequestContext',
      'const state:AuthState<User|string>=ctx.get(Auth), good:GoodAuth<User|string>=granted.auth',
      'if(ctx.auth.ok){const who:User|string=ctx.auth.identity}else{const denied:BadAuth=ctx.auth}',
      'const identity:User|string=granted.get(Auth).identity',
      '// @ts-expect-error Auth must be installed',
      'base.auth',
      '// @ts-expect-error The identity is only present after narrowing',
      'ctx.auth.identity',
      '// @ts-expect-error Both identity types remain possible',
      'const onlyUser:User=granted.auth.identity',
      '// @ts-expect-error The alias is read-only',
      'granted.auth=good',
      '// @ts-expect-error Invalid error categories cannot be supplied',
      'const wrong:AuthSchemeFailure={status:"failure",code:"other"}',
      '// @ts-expect-error A successful result requires an identity',
      'const absent:AuthSchemeResult<User>={status:"success"}',
      '// @ts-expect-error The verifier receives a string',
      'createAPIAuthScheme({verify:(value:number)=>value})',
      '// @ts-expect-error The failure hook must return a response',
      'requireAuth({onFailure:()=>false})'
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
