// Chapter 10 is a thirteen-heading outline. Here the same small application
// supplies the missing examples in two independent, private installations.
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {test} from 'node:test'
import {chapter, compareBrowsers, local, pinned, usingPage} from './blood-workflows.mjs'

const project = chapter('10-auth-sessions-security.md',
  'e0aa163f8f0f727ea58759768877c4d882e28e544c03cc437b207c6b6a9e4c0b',0,13)
const home = 'https://records.test', client = 'https://editor.test'
function response(text,status=200,headers={}) {
  return new Response(text,{status,headers:{'Cache-Control':'no-store',...headers}})
}

function application(p, store, cookie) {
  const {load} = p
  const s = load('data-schema'), f = load('data-schema/form-data')
  const {session} = load('middleware/session')
  const {formData} = load('middleware/form-data')
  const {csrf,getCsrfToken} = load('middleware/csrf')
  const {cop} = load('middleware/cop'), {cors} = load('middleware/cors')
  const {auth,requireAuth,createSessionAuthScheme,createBearerTokenAuthScheme,
    createAPIAuthScheme} = load('middleware/auth')
  const {createCredentialsAuthProvider,verifyCredentials,completeAuth,createOAuthProvider,
    startExternalAuth,finishExternalAuth,refreshExternalAuth} = load('auth')
  const {createRouter} = load('router')
  const member = {id:7,tenant:'blue',role:'editor'}
  const login = f.object({name:f.field(s.string()),code:f.field(s.string())})
  const credentials = createCredentialsAuthProvider({
    parse:c => s.parseSafe(login,c.formData),
    verify:parsed => parsed.success && parsed.value.name==='member' && parsed.value.code==='fixture' ? member : null,
  })
  // The external protocol is synthetic. Built-in providers and discovery
  // use the dedicated in-process transport in auth-package-api.test.mjs.
  const external = createOAuthProvider('records',{
    createAuthorizationURL:tx => new URL('https://identity.test/authorise?state='+tx.state),
    async handleCallback(c) {
      assert.equal(c.url.searchParams.get('code'),'example')
      return {account:{providerAccountId:'local'},tokens:{accessToken:'first',refreshToken:'renew'}}
    },
    async refreshTokens(value) {
      assert.equal(value.refreshToken,'renew')
      return {...value,accessToken:'next'}
    },
  })
  const schemes = [
    createSessionAuthScheme({read:state=>state.get('member'),verify:id=>id===member.id ? member : null}),
    createBearerTokenAuthScheme({verify:v=>v==='reader'?{...member,role:'reader'}:null}),
    createAPIAuthScheme({verify:v=>v==='editor'?member:null}),
    {name:'fixture',authenticate:c=>c.headers.has('X-Guest')?{status:'success',identity:{...member,id:8}}:null},
  ]
  const protectedAction = requireAuth({onFailure(c) {
    if (c.headers.get('X-Remix-Frame')) return response('<p>Sign in</p>',401,{'Content-Type':'text/html'})
    if (c.headers.get('Accept')==='text/html') return response('',303,{Location:'/login'})
    return response('Login required',401)
  }})
  const router = createRouter({middleware:[
    cors({origin:client,credentials:true,methods:['GET','POST'],allowedHeaders:['X-CSRF-Token']}),
    cop(),session(cookie,store),formData(),csrf({allowMissingOrigin:false}),auth({schemes}),
  ]})
  router.get('/form', c=>response(getCsrfToken(c)))
  router.post('/login',async c=>{
    const user = await verifyCredentials(credentials,c)
    if (!user) return response('Try again',401)
    const state = completeAuth(c)
    state.set('member',user.id)
    state.flash('welcome','Signed in')
    state.unset('_csrf')
    return response('',303,{Location:'/account'})
  })
  router.get('/account',c=>protectedAction(c,async()=>{
    const notice = c.session.get('welcome') ?? ''
    return response([c.auth.method,c.auth.identity.role,notice].join('/'))
  }))
  router.post('/albums/:tenant/:id',c=>protectedAction(c,async()=>{
    const {id,role,tenant} = c.auth.identity
    const item = {tenant:c.params.tenant,owner:Number(c.params.id),state:c.formData.get('state')}
    if (tenant!==item.tenant || item.owner!==id || role!=='editor') return response('Denied',403)
    if (item.state!=='draft') return response('Already published',409)
    return response('Published')
  }))
  router.post('/logout',c=>protectedAction(c,async()=>{
    c.session.destroy()
    return response('Signed out')
  }))
  router.get('/connect',c=>startExternalAuth(external,c,{returnTo:'/account'}))
  router.get('/callback',async c=>{
    const {result,returnTo} = await finishExternalAuth(external,c)
    if (result.account.providerAccountId!=='local') return response('Not a member',403)
    const state = completeAuth(c)
    state.set('member',member.id)
    state.set('tokens',result.tokens)
    state.unset('_csrf')
    return response('',303,{Location:returnTo})
  })
  router.post('/refresh',c=>protectedAction(c,async()=>{
    const renewed = await refreshExternalAuth(external,c.session.get('tokens'))
    assert.equal(renewed.tokens.accessToken,'next')
    c.session.set('tokens',renewed.tokens)
    return response('Refreshed')
  }))
  return router
}

async function workflow(dir, storage) {
  const p = project(dir)
  p.complete()
  mkdirSync(p.root,{recursive:true})
  const {createCookie} = p.load('cookie')
  const preference = createCookie('colour',{secure:true,sameSite:'Lax',path:'/'})
  assert.equal(await preference.parse((await preference.serialize('navy')).split(';')[0]),'navy')
  const old = randomBytes(32).toString('hex'), current = randomBytes(32).toString('hex')
  const signed = secrets => createCookie('__Host-records',{
    secrets,secure:true,httpOnly:true,sameSite:'Lax',path:'/',maxAge:600,
  })
  const initial = signed([old]), rotated = signed([current,old])
  const store = storage==='memory' ? p.load('session-storage/memory').createMemorySessionStorage()
    : p.load('session-storage/fs').createFsSessionStorage(join(p.root,'sessions'))
  const trace = []
  let router = application(p,store,initial), pair
  async function visit(path,status,{body,headers={},method=body?'POST':'GET',source=home}={}) {
    const fields = new Headers(headers)
    if (pair) fields.set('Cookie',pair)
    if (source) fields.set('Origin',source)
    const res = await router.fetch(new Request(home+path,{method,headers:fields,
      body:body?new URLSearchParams(body):undefined}))
    const text = await res.text()
    assert.equal(res.status,status,method+' '+path+' '+text.slice(0,60))
    const issued = res.headers.get('Set-Cookie')
    if (issued) {
      for (const flag of ['HttpOnly','Secure','Path=/','SameSite=Lax','Max-Age=600']) assert.ok(issued.includes(flag),flag)
      pair = issued.split(';')[0]
    }
    trace.push([method,new URL(home+path).pathname,status,!!issued,path==='/form'?'token':text,
      path==='/connect'?'external':res.headers.get('Location'),res.headers.get('Access-Control-Allow-Origin'),
      res.headers.get('Access-Control-Allow-Credentials'),res.headers.get('WWW-Authenticate')])
    return {text,headers:res.headers}
  }
  const guest = (await visit('/form',200)).text
  assert.match(guest,/^[0-9a-f]{64}$/)
  const first = pair
  router = application(p,store,rotated)
  assert.equal((await visit('/form',200)).text,guest)
  await visit('/account',401)
  await visit('/account',303,{headers:{Accept:'text/html'}})
  await visit('/account',401,{headers:{'X-Remix-Frame':'true'}})
  for (const [headers,expected] of [[{Authorization:'Bearer reader'},'bearer/reader/'],
    [{'X-Api-Key':'editor'},'api-key/editor/'],[{'X-Guest':'yes'},'fixture/editor/']]) {
    assert.equal((await visit('/account',200,{headers})).text,expected)
  }
  await visit('/account',401,{headers:{Authorization:'Bearer rejected','X-Api-Key':'editor'}})
  await visit('/albums/blue/7',403,{headers:{Authorization:'Bearer reader'},body:{state:'draft',_csrf:guest}})
  const preflight = await visit('/account',204,{method:'OPTIONS',source:client,
    headers:{'Access-Control-Request-Method':'GET','Access-Control-Request-Headers':'X-CSRF-Token'}})
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'),client)
  assert.equal(preflight.headers.get('Access-Control-Allow-Credentials'),'true')
  const visible = await visit('/account',401,{source:client})
  assert.equal(visible.headers.get('Access-Control-Allow-Origin'),client)
  const body = {name:'member',code:'fixture',_csrf:guest}
  await visit('/login',403,{body,source:client,headers:{'Sec-Fetch-Site':'cross-site'}})
  await visit('/login',403,{body,source:null})
  await visit('/login',403,{body:{...body,_csrf:''}})
  await visit('/login',401,{body:{name:'member',_csrf:guest}})
  await visit('/login',401,{body:{...body,code:'declined'}})
  await visit('/login',303,{body})
  assert.notEqual(pair,first)
  assert.ok(await signed([current]).parse(pair))
  assert.ok(!await initial.parse(pair))
  assert.equal((await visit('/account',200)).text,'session/editor/Signed in')
  assert.equal((await visit('/account',200,{headers:{Authorization:'Bearer reader'}})).text,'session/editor/')
  const token = (await visit('/form',200)).text
  assert.notEqual(token,guest)
  const headers = {'X-CSRF-Token':token}
  const save = (tenant,id,state,status) => visit('/albums/'+tenant+'/'+id,status,{headers,body:{state}})
  await save('other',7,'draft',403)
  await save('blue',8,'draft',403)
  await save('blue',7,'published',409)
  await save('blue',7,'draft',200)
  await visit('/logout',200,{body:{_csrf:token}})
  await visit('/account',401)
  const redirect = await visit('/connect',302)
  const state = new URL(redirect.headers.get('Location')).searchParams.get('state')
  assert.ok(state)
  await visit('/callback?code=example&state='+encodeURIComponent(state),303)
  const refreshed = (await visit('/form',200)).text
  await visit('/refresh',200,{body:{_csrf:refreshed}})
  await visit('/logout',200,{body:{_csrf:refreshed}})
  await visit('/account',401)
  return trace
}

for (const storage of ['memory','fs']) test('10 '+storage+' login, policy, flash, external identity, refresh and logout',async()=>{
  const expected = await workflow(pinned,storage)
  assert.deepEqual(await workflow(local,storage),expected)
})

compareBrowsers('10 trusted frame, escaped review and explicit module policy',async(browser,dir)=>{
  const p = project(dir)
  p.write('badge',`import {clientEntry} from 'remix/component'
    export const Badge=clientEntry(import.meta.url,function Badge(handle){
      return () => <span id="badge">{handle.props.name}</span>
    })`)
  const {createElement:h,unsafeHTML} = p.load('component')
  const {renderToStream} = p.load('component/server')
  const {Badge} = await p.read('badge')
  const review = '<b>Visitor text</b>'
  const tree = h('html',{},h('body',{},
    h('p',{id:'review'},review),
    h('section',{innerHTML:unsafeHTML('<strong>Reviewed</strong>')}),
    h(Badge,{name:'Guest'})))
  const html = await new Response(renderToStream(tree,{resolveClientEntry:()=>
    ({href:'/entry.js',exportName:'Badge'})})).text()
  const script = p.bundle(`export {run,defaultResolveFrame} from 'remix/component'
    export {Badge} from './badge.mjs'`)
  const record = '<p>Trusted catalogue</p>'
  return usingPage(browser,{html,script,record},async (page,errors)=>{
    const result = await page.evaluate(async()=>{
      const calls = []
      async function loadModule(href,name) {
        const url = new URL(href,location.href)
        if (url.href !== location.origin+'/entry.js' || name !== 'Badge') throw Error('Unapproved module')
        calls.push(name)
        return (await import(url.href))[name]
      }
      const app = window.guide.run({loadModule})
      try {
        await app.ready()
        const ref = window.guide.defaultResolveFrame
        const frame = await ref('/albums/one',{target:'details'})
        const rejected = []
        for (const task of [()=>ref('https://elsewhere.invalid/page',{target:'details'}),
          ()=>loadModule('/other.js','Badge'),()=>loadModule('https://elsewhere.invalid/entry.js','Badge'),
          ()=>loadModule('/entry.js','Extra')]) {
          try {await task();rejected.push(false)}catch {rejected.push(true)}
        }
        return {calls,rejected,body:await frame.text(),review:document.querySelector('#review').textContent,
          markup:document.querySelectorAll('#review b').length,approved:document.querySelector('section strong').textContent}
      } finally {app.dispose()}
    })
    assert.deepEqual(result,{calls:['Badge'],rejected:[true,true,true,true],body:record,review,markup:0,approved:'Reviewed'})
    // WebKit also reports the blocked same-origin fetch as a page error.
    // Preserve and compare that exact diagnostic. Fail on every other one.
    const reports = errors.splice(0)
    assert.deepEqual(reports,browser.browserType().name()==='webkit'?['/elsewhere.invalid/page.']:[])
    return {result,reports}
  })
})
