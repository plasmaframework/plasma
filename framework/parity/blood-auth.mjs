// Isolated development reference. Every session, key, nonce and request lives
// in this process. Only the public outcomes leave the fixture.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createCredentialsAuthProvider, verifyCredentials, completeAuth } from 'remix/auth'
import { auth, requireAuth, createAPIAuthScheme, createBearerTokenAuthScheme,
  createSessionAuthScheme } from 'remix/middleware/auth'
import { RequestContext } from 'remix/router'
import { cors } from 'remix/middleware/cors'
import { csp, getCspNonce } from 'remix/middleware/csp'
import { csrf, getCsrfToken } from 'remix/middleware/csrf'
import { createCookie } from 'remix/cookie'
import { session } from 'remix/middleware/session'
import { createMemorySessionStorage } from 'remix/session-storage/memory'

for (const [name,version] of Object.entries({
  remix:'3.5.0', '@remix-run/auth':'1.0.4', '@remix-run/auth-middleware':'1.0.4',
  '@remix-run/session':'1.0.2', '@remix-run/session-middleware':'1.0.5',
  '@remix-run/cors-middleware':'1.0.5', '@remix-run/csp-middleware':'1.0.3',
  '@remix-run/cookie':'1.0.4', '@remix-run/csrf-middleware':'1.0.4',
  '@remix-run/headers':'1.1.2', '@remix-run/fetch-router':'1.1.1',
})) {
  const path = new URL('./node_modules/' + name + '/package.json',import.meta.url)
  assert.equal(JSON.parse(readFileSync(path)).version,version,name)
}

const origin = 'https://notes.example'
const reader = 'https://reader.example'
const other = 'https://other.example'
const headers = ['www-authenticate','access-control-allow-origin','access-control-allow-credentials',
  'access-control-allow-headers','access-control-allow-methods','access-control-allow-private-network',
  'access-control-max-age','access-control-expose-headers','vary','content-security-policy',
  'content-security-policy-report-only','reporting-endpoints','x-handler']
const rows = []
const sessions = []
const context = (path,init) => new RequestContext(new Request(origin + path,init))
const reach = () => { throw Error('Unexpected continuation') }
const allow = cors({
  origin:[reader,'https://writer.example'],credentials:true,methods:[' get ', 'POST','GET','','DELETE'],
  exposedHeaders:['X-Page','x-page',' X-Trace '], maxAge:120, allowPrivateNetwork:true,
})
const modes = {
  usual:allow,
  fixed:cors({origin:reader,methods:['post','PUT'],allowedHeaders:['X-Scope','x-SCOPE','Content-Type'],
    preflightContinue:true}),
  public:cors({origin:'*',preflightStatusCode:200}),
  closed:cors({origin:false}),
}
const identity = subject => ({subject,scope:'notes'})
const schemes = [{
  name:'first',
  authenticate(ctx) {
    const value = ctx.headers.get('X-First')
    if (value === null) return null
    if (value === 'known') return {status:'success',identity:identity('member')}
    return {status:'failure',code:'unavailable',message:'Membership required',challenge:'Example realm="notes"'}
  },
},createBearerTokenAuthScheme({verify:value => value === 'known' ? identity('reader') : null}),
createAPIAuthScheme({verify:value => value === 'known' ? identity('editor') : null})]
const identify = auth({schemes})
const named = auth({schemes:[
  createBearerTokenAuthScheme({headerName:'X-Access',scheme:'Token',challenge:'Token realm="notes"',
    name:'staff',verify:value => value === 'known' ? identity('reader') : null}),
  createAPIAuthScheme({headerName:'X-Service',name:'service',verify:value => value === 'known' ? identity('editor') : null}),
]})
const guard = requireAuth()
const optional = ctx => {
  const state = ctx.auth
  const text = state.ok ? ['ok',state.method,state.identity.subject,state.identity.scope] :
    state.error ? ['failed',state.error.method,state.error.code,state.error.message,state.error.challenge ?? ''] :
    ['anonymous']
  return new Response(text.join('|'), {headers:{'X-Handler':'yes',Vary:'Accept-Encoding, origin'}})
}
function access(ctx,path) {
  const failed = suffix => requireAuth({onFailure:() => new Response('Denied',{status:403,
    headers:suffix ? {'WWW-Authenticate':'App'} : {}})})
  const middleware = path === '/named' ? named : identify
  return middleware(ctx, () => {
    if (path === '/optional') return optional(ctx)
    const protect = path === '/custom' ? failed(false) : path === '/preserve' ? failed(true) : guard
    return protect(ctx, () => optional(ctx))
  })
}

const enforced = csp({
  policy:({nonce}) => "DEFAULT-src 'self'; script-src 'nonce-"+nonce+"'; default-src 'ignored'; report-to app",
  reportOnlyPolicy:({nonce}) => "style-src 'nonce-"+nonce+"'; object-src 'none'",
  reportingEndpoints:{app:'https://notes.example/report'},
})
const secondary = csp({policy:"frame-ancestors 'none'"})
const filtered = csp({reportOnlyPolicy:"object-src 'none'",filter:response => response.status === 202})
const nonces = new Set()
function policy(ctx,path) {
  if (path === '/filter') return filtered(ctx,() => new Response('Review',{status:202}))
  if (path === '/skip') return filtered(ctx,() => new Response('Body',{headers:{'Content-Type':'text/html'}}))
  function page() {
    const nonce = getCspNonce(ctx)
    assert.ok(nonce && !nonces.has(nonce))
    nonces.add(nonce)
    const text = path === '/text'
    const status = path === '/cached' ? 304 : path === '/html-error' ? 422 : 200
    const output = new Response(status === 304 ? null : text ? 'plain' : nonce,{status,
      headers:{'Content-Type':text ? 'text/plain' : 'text/html; charset=utf-8'}})
    if (path === '/merge') {
      output.headers.set('Reporting-Endpoints','old="/existing"')
      output.headers.append('Content-Security-Policy',"img-src 'none'")
    }
    return output
  }
  return enforced(ctx, () => path === '/nested' ? secondary(ctx,page) : page())
}

async function run(label,path,status,fields={},method='GET',mode='usual') {
  const ctx = context(path,{method,headers:fields})
  const reply = await modes[mode](ctx,() => {
    return ['/html','/html-error','/text','/cached','/merge','/nested','/filter','/skip'].includes(path)
      ? policy(ctx,path) : access(ctx,path)
  })
  assert.equal(reply.status,status,label)
  const nonce = getCspNonce(ctx)
  const redact = value => nonce ? value.replaceAll(nonce,'{nonce}') : value
  const result = {status,body:redact(await reply.text()),headers:{}}
  for (const key of headers) if (reply.headers.has(key)) result.headers[key] = redact(reply.headers.get(key))
  if (path === '/html') {
    assert.equal(result.body,'{nonce}')
    assert.match(result.headers['content-security-policy'],/'nonce-\{nonce\}'/)
  }
  rows.push({label,path,method,fields,mode,result})
}

assert.throws(() => auth({schemes:[]}),/at least one/)
await assert.rejects(guard(context('/'),reach),/Auth state not found/)
await assert.rejects(auth({schemes:[createSessionAuthScheme({read:() => '',verify:() => null})]})(context('/'),reach),
  /Session not found/)
assert.throws(() => csp({}),/requires policy/)
assert.throws(() => csp({policy:'invalid_name here'}),/Invalid CSP directive/)
assert.throws(() => csp({policy:"img-src 'none', object-src 'none'"}),/single Content Security Policy/)
assert.throws(() => csp({policy:'sandbox',reportingEndpoints:{'Invalid':'/report'}}),/Invalid reporting endpoint/)

const token = {Authorization:'Bearer known'}
const key = {'X-Api-Key':'known'}
const refused = {Authorization:'Bearer unknown'}
await run('optional guest','/optional',200)
await run('require identity','/required',401)
await run('bearer','/required',200,token)
await run('case and spacing','/required',200,{Authorization:'bEaReR   known'})
await run('api key','/required',200,key)
await run('unrelated scheme abstains','/required',200,{Authorization:'Other value',...key})
await run('early success','/required',200,{'X-First':'known',...refused,...key})
await run('early failure','/optional',200,{'X-First':'no',...token})
await run('custom challenge','/required',401,{'X-First':'no',...token})
await run('failed bearer stops','/required',401,{...refused,...key})
await run('optional failure','/optional',200,{...refused,...key})
await run('malformed','/optional',200,{Authorization:'Bearer'})
await run('blank key','/optional',200,{'X-Api-Key':''})
await run('rejected key','/required',401,{'X-Api-Key':'no'})
await run('custom denial','/custom',403,refused)
await run('preserve challenge','/preserve',403,refused)
await run('custom bearer header','/named',200,{'X-Access':'Token known'})
await run('custom bearer challenge','/named',401,{'X-Access':'Token wrong','X-Service':'known'})
await run('custom api header','/named',200,{'X-Access':'Other value','X-Service':'known'})

await run('allowed actual','/required',200,{Origin:reader,...token})
await run('allowed error','/required',401,{Origin:reader,...refused})
await run('unlisted actual','/optional',200,{Origin:other})
await run('plain options','/optional',200,{Origin:reader},'OPTIONS')
const preflight = {Origin:reader,'Access-Control-Request-Method':'POST'}
await run('preflight','/required',204,preflight,'OPTIONS')
await run('requested headers','/required',204,{...preflight,'Access-Control-Request-Headers':'X-Page, Authorization'},'OPTIONS')
await run('private network','/required',204,{...preflight,'Access-Control-Request-Private-Network':'true'},'OPTIONS')
await run('preflight refused','/optional',403,{...preflight,Origin:other},'OPTIONS')
await run('no origin','/required',204,{'Access-Control-Request-Method':'GET'},'OPTIONS')
await run('allow list governs method','/required',204,{...preflight,'Access-Control-Request-Method':'PUT'},'OPTIONS')
await run('continued preflight','/optional',200,{...preflight,'Access-Control-Request-Headers':'X-Scope'},'OPTIONS','fixed')
await run('continued auth error','/required',401,preflight,'OPTIONS','fixed')
await run('continued unlisted origin','/optional',200,{...preflight,Origin:other},'OPTIONS','fixed')
await run('explicit public','/optional',200,{Origin:other},'GET','public')
await run('preflight status','/optional',200,preflight,'OPTIONS','public')
await run('closed policy','/optional',200,{Origin:reader},'GET','closed')
await run('closed preflight','/optional',403,preflight,'OPTIONS','closed')
await run('report only on text','/filter',202)
await run('custom CSP filter','/skip',200)
await run('composed CORS and CSP','/html',200,{Origin:reader})
for (const path of ['/html','/html-error','/text','/cached','/merge','/nested']) {
  await run(path,path,path === '/cached' ? 304 : path === '/html-error' ? 422 : 200)
}

const account = createCredentialsAuthProvider({
  parse:ctx => ctx.request.formData(),
  verify:form => form.getAll('name').length === 1 && form.getAll('code').length === 1 &&
    form.get('name') === 'member' && form.get('code') === 'known' ? identity('member') : null,
})
const directory = createSessionAuthScheme({
  read:s => s.get('member'),
  verify:name => name === 'member' ? identity(name) : null,
})
const storage = createMemorySessionStorage()
assert.throws(() => session(createCookie('sid'),storage),/must be signed/)
const useSession = session(createCookie('__Host-plasma',{
  secrets:[randomBytes(32).toString('hex')],maxAge:600,sameSite:'Lax',path:'/',
}),storage)
const csrfGuard = csrf({allowMissingOrigin:false,headerNames:['X-CSRF-Token']})
const sessionAuth = auth({schemes:[directory]})
const empty = context('/start')
assert.throws(() => completeAuth(empty),/Session not found/)
await useSession(empty,async () => {
  await assert.rejects(useSession(empty,reach),/Existing session/)
  return new Response()
})
let cookie = '', proof = ''
async function visit(label,path,status,options={}) {
  const post = path === '/login' || path === '/logout' || path === '/write'
  const fields = new Headers()
  if (cookie) fields.set('Cookie',cookie)
  let body
  if (post) {
    fields.set('Origin',options.outside ? other : options.reader ? reader : origin)
    if (!options.missing) fields.set('X-CSRF-Token',proof)
    body = new URLSearchParams({name:'member',code:options.invalid ? 'other' : 'known'})
    if (options.repeated) body.append('name','member')
  }
  const ctx = context(path,{method:post ? 'POST' : 'GET',headers:fields,body})
  const reply = await allow(ctx,() => useSession(ctx,() => csrfGuard(ctx,() => sessionAuth(ctx,async () => {
    if (path === '/start') return Response.json({csrf:getCsrfToken(ctx)})
    if (path === '/login') {
      const member = await verifyCredentials(account,ctx)
      if (!member) return new Response(null,{status:401})
      const current = completeAuth(ctx)
      current.unset('_csrf')
      current.set('member',member.subject)
      current.flash('notice','Welcome')
      return Response.json({csrf:getCsrfToken(ctx)})
    }
    return guard(ctx,() => {
      if (path === '/logout') {
        ctx.session.destroy()
        return new Response(null,{status:204})
      }
      return Response.json({user:ctx.auth.identity.subject,notice:ctx.session.get('notice') ?? ''})
    })
  }))))
  assert.equal(reply.status,status,label)
  if (options.reader) assert.equal(reply.headers.get('Access-Control-Allow-Origin'),reader)
  const result = {status}
  const line = reply.headers.getSetCookie().find(value => value.startsWith('__Host-plasma='))
  if (status === 204) {
    assert.match(line,/^__Host-plasma=;/)
    cookie = proof = ''
    result.cleared = true
  } else if (status === 200) {
    const data = await reply.json()
    if (data.csrf) {
      if (line) {
        for (const attr of ['Path=/','HttpOnly','Secure','Max-Age=600','SameSite=Lax']) assert.ok(line.includes(attr))
        const next = line.split(';')[0]
        assert.notEqual(next,cookie)
        assert.notEqual(data.csrf,proof)
        cookie = next
        proof = data.csrf
        result.issued = true
      } else {
        assert.equal(proof,data.csrf)
        result.existing = true
      }
    } else Object.assign(result,data)
  }
  sessions.push({label,path,options,result})
}
await visit('issue anonymous','/start',200)
await visit('read existing','/start',200)
await visit('no identity','/who',401)
await visit('require origin','/login',403,{outside:true})
await visit('require proof','/login',403,{missing:true})
await visit('rejected provider input','/login',401,{invalid:true})
await visit('ambiguous provider input','/login',401,{repeated:true})
await visit('complete authentication','/login',200)
await visit('flash once','/who',200)
await visit('read after flash','/who',200)
await visit('protected action','/write',200)
await visit('CORS does not replace CSRF','/write',403,{reader:true})
await visit('refuse cross-origin logout','/logout',403,{outside:true})
await visit('preserve identity','/who',200)
await visit('end session','/logout',204)
assert.equal(sessions[8].result.notice,'Welcome')
assert.equal(sessions[9].result.notice,'')
process.stdout.write(JSON.stringify({headers,rows,sessions}))
