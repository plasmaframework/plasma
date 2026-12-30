import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {resolve} from 'node:path'
import {beforeEach,test} from 'node:test'
import ts from 'typescript'
import * as reference from 'remix/auth'
import {RequestContext as PinContext} from 'remix/router'
import {Session as PinSession} from 'remix/session'
import * as plasma from '../src/package-auth.js'
import {RequestContext} from '../src/package-router.js'
import {Session} from '../src/session.js'

const local = {...plasma,RequestContext,Session}
const pin = {...reference,RequestContext:PinContext,Session:PinSession}
const client = {clientId:'test café',clientSecret:'fixture+&=',redirectUri:new URL('https://app.test/cb?mode=login')}
const metadata = {
  issuer:'https://id.test',authorization_endpoint:'https://id.test/start?lang=a&lang=b&state=one&state=two',
  token_endpoint:'https://id.test/token',userinfo_endpoint:'https://id.test/info'
}
const token = {access_token:'fixture',refresh_token:'renew',scope:'email, read\uFEFFwrite',expires_in:12.25,
  token_type:'Bearer',id_token:'opaque'}
const claims = {sub:'007',name:'Zoë'}
const sessionKey = 'login'

function context(api,withSession = true) {
  const ctx = new api.RequestContext(new Request(client.redirectUri))
  if (withSession) ctx.set(api.Session,new api.Session('original'),{property:'session'})
  return ctx
}

// No provider or application request leaves the process. An unplanned
// request fails the case even if it was made along an expected error path.
beforeEach(t => {
  t.mock.method(Date,'now',() => 1_700_000_000_000)
  t.mock.method(globalThis,'fetch',(...args) => t.transport ? t.transport(...args) : assert.fail('Unexpected fetch'))
})

test('public function arities, parsed credential decisions, error propagation and session rotation', async () => {
  const shape = api => Object.entries(api).map(([name,fn]) => [name,fn.name,fn.length])
  assert.deepEqual(shape(plasma),shape(reference))
  for (const api of [pin,local]) {
    const absent = context(api,false)
    assert.throws(() => api.completeAuth(absent),/Session not found.*completeAuth/)
    await assert.rejects(api.startExternalAuth({},absent),/Session not found.*startExternalAuth/)
    await assert.rejects(api.finishExternalAuth({},absent),/Session not found.*finishExternalAuth/)
    for (const value of ['invalid','ok','bad-parse','bad-verify']) {
      const ctx = context(api), calls = []
      ctx.session.set('cart',7)
      const problem = new Error('fixture')
      const provider = api.createCredentialsAuthProvider({
        name:value === 'ok' ? 'local' : undefined,
        parse(c) {
          assert.equal(c,ctx)
          calls.push('parse')
          if (value === 'bad-parse') throw problem
          return value
        },
        async verify(input,c) {
          assert.equal(c,ctx)
          assert.equal(input,value)
          calls.push('verify')
          if (input === 'bad-verify') throw problem
          return input === 'ok' ? {id:12} : null
        }
      })
      assert.equal(provider.name,value === 'ok' ? 'local' : 'password')
      const result = api.verifyCredentials(provider,ctx)
      if (value.startsWith('bad-')) await assert.rejects(result,e => e === problem)
      else assert.deepEqual(await result,value === 'ok' ? {id:12} : null)
      assert.deepEqual(calls,value === 'bad-parse' ? ['parse'] : ['parse','verify'])
      assert.equal(ctx.session.id,'original')
      if (value === 'ok') {
        assert.equal(api.completeAuth(ctx),ctx.session)
        assert.notEqual(ctx.session.id,'original')
        assert.equal(ctx.session.deleteId,'original')
        assert.equal(ctx.session.get('cart'),7)
        ctx.session.destroy()
        assert.throws(() => api.completeAuth(ctx),/destroyed/)
      }
    }
  }
})

test('custom runtimes retain private state, consume failures and revalidate the return path', async () => {
  for (const api of [pin,local]) {
    const ctx = context(api)
    const invalid = {name:'fake'}
    await assert.rejects(api.startExternalAuth(invalid,ctx),/Invalid OAuth provider "fake"/)
    await assert.rejects(api.refreshExternalAuth(invalid,{}),/Invalid OAuth provider "fake"/)
    const broken = api.createOAuthProvider('custom',{createAuthorizationURL(){throw new Error('bad start')}})
    await assert.rejects(api.startExternalAuth(broken,ctx),/bad start/)
    assert.equal(ctx.session.dirty,false)
    const provider = api.createOAuthProvider('custom',{
      createAuthorizationURL(tx) {
        tx.providerState = 'extra'
        return new URL('https://example.test/authorise')
      },
      async handleCallback(c,tx) {
        assert.equal(c,ctx)
        if (c.url.searchParams.has('fail')) throw new Error('callback failed')
        return {provider:'custom',account:{provider:'custom',providerAccountId:'7'},profile:{id:7},
          tokens:{accessToken:'access',resource:tx.providerState}}
      },
      async refreshTokens(tokens) { return {...tokens,accessToken:'new'} }
    })
    for (const path of ['/a/../ok here?q=1#end','relative','//other.test','/\\other.test','/a/..//other',null]) {
      await api.startExternalAuth(provider,ctx,{returnTo:path})
      const tx = ctx.session.get('__auth')
      const expected = path?.startsWith('/a/../ok') ? '/ok%20here?q=1#end' : undefined
      assert.equal(tx.returnTo,expected)
      ctx.url.search = '?state=' + tx.state
      const {result,returnTo} = await api.finishExternalAuth(provider,ctx)
      assert.equal(returnTo,expected)
      assert.deepEqual(await api.refreshExternalAuth(provider,result.tokens),{
        provider:'custom',tokens:{accessToken:'new',resource:'extra'}
      })
      await assert.rejects(api.finishExternalAuth(provider,ctx),/Missing OAuth transaction/)
    }
    for (const mode of ['wrong-provider','callback','changed-return']) {
      await api.startExternalAuth(provider,ctx,{returnTo:'/good'})
      const tx = ctx.session.get('__auth')
      ctx.url.search = '?state=' + tx.state
      if (mode === 'wrong-provider') {
        tx.provider = 'other'
        await assert.rejects(api.finishExternalAuth(provider,ctx),/Missing OAuth transaction/)
      } else if (mode === 'callback') {
        ctx.url.searchParams.set('fail','1')
        await assert.rejects(api.finishExternalAuth(provider,ctx),/callback failed/)
      } else {
        tx.returnTo = '//other.test'
        assert.equal((await api.finishExternalAuth(provider,ctx)).returnTo,undefined)
      }
      assert.equal(ctx.session.has('__auth'),false)
    }
  }
})

async function flow(t,api,kind,replies,{custom = false,query = '?state=STATE&code=abc%2B%26+%C3%A9',settings} = {}) {
  const ctx = context(api), calls = []
  const options = {...client,issuer:new URL('https://issuer.test/tenant/'),domain:'auth.test/path?q=1',
    ...custom && {scopes:['one','two'],tenant:'organisations',authorizationParams:{
      prompt:'login',state:'ignored',scope:'ignored',skip:undefined,2:'numeric',code_challenge:'ignored'
    }},
    ...custom && kind === 'OIDC' && {name:'x',async mapProfile(input) {
      assert.equal(input.context,ctx)
      return {sub:'mapped',origin:input.metadata.issuer,original:input.claims.sub,kind:input.tokens.tokenType}
    }},...settings}
  const provider = api['create' + kind + 'AuthProvider'](options)
  let tx,location,result,refresh,error
  t.transport = async (input,init) => {
    const request = new Request(input,init)
    if (api === local) {
      assert.equal(request.redirect,'manual')
      assert.ok(init.signal instanceof AbortSignal)
    }
    let body = await request.text()
    if (init.body?.has('code_verifier')) {
      assert.equal(init.body.get('code_verifier'),tx.codeVerifier)
      body = body.replace(tx.codeVerifier,'VERIFIER')
    }
    const reply = replies[calls.length]
    calls.push([request.url,request.method,Object.fromEntries(request.headers),body])
    assert.notEqual(reply,undefined,'unexpected request to ' + request.url)
    return typeof reply === 'function' ? reply() : Response.json(reply)
  }
  try {
    const redirect = await api.startExternalAuth(provider,ctx,{returnTo:'/account',transactionKey:sessionKey})
    assert.equal(redirect.status,302)
    tx = ctx.session.get(sessionKey)
    assert.match(tx.state,/^[\w-]{43}$/)
    assert.match(tx.codeVerifier,/^[\w-]{64}$/)
    const url = new URL(redirect.headers.get('Location'))
    const challenge = createHash('sha256').update(tx.codeVerifier).digest('base64url')
    assert.deepEqual(url.searchParams.getAll('state'),[tx.state])
    assert.equal(url.searchParams.get('code_challenge'),challenge)
    assert.equal(url.searchParams.get('code_challenge_method'),'S256')
    location = url.href.replace(tx.state,'STATE').replace(challenge,'CHALLENGE')
    ctx.url.search = query.replace('STATE',tx.state)
    result = await api.finishExternalAuth(provider,ctx,{transactionKey:sessionKey})
    const tokens = Object.freeze({...result.result.tokens,extension:'tenant'})
    refresh = await api.refreshExternalAuth(provider,tokens)
  } catch (e) {
    if (e.code === 'ERR_ASSERTION') throw e
    error = [e.name,e.message]
  }
  assert.equal(ctx.session.has(sessionKey),false)
  assert.equal(calls.length,replies.length,JSON.stringify({kind,calls,error}))
  return {name:provider.name,calls,location,result,refresh,error}
}

async function compare(t,kind,replies,options) {
  const expected = await flow(t,pin,kind,replies,options)
  const actual = await flow(t,local,kind,replies,options)
  assert.deepEqual(actual,expected,kind)
  if (actual.result) {
    assert.deepEqual(Object.keys(actual.result.result.tokens),Object.keys(expected.result.result.tokens))
  }
  return actual
}

test('all eight built-in providers agree on PKCE, endpoints, scopes, headers, token forms, profiles and refresh', async t => {
  for (const kind of ['GitHub','Facebook','X','Google','OIDC','Microsoft','Auth0','Okta']) {
    for (const custom of [false,true]) {
      const replies = ['OIDC','Microsoft','Auth0','Okta'].includes(kind) ? [metadata] : []
      replies.push(token)
      if (kind === 'GitHub') {
        if (custom) replies.push({id:7,email:'known'})
        else replies.push({id:7},[{email:'other',verified:true},{email:'primary',primary:true,verified:true}])
      } else if (kind === 'Facebook') replies.push({id:'7'})
      else if (kind === 'X') replies.push({data:{id:'7',username:'test',name:'Test'}})
      else replies.push(claims)
      const supported = kind !== 'GitHub' && kind !== 'Facebook'
      if (supported) replies.push(custom ? {access_token:'next',refresh_token:'rotated',expires_in:45,scope:'one'} :
        {access_token:'next'})
      const {result,refresh,error} = await compare(t,kind,replies,{custom})
      assert.equal(result.returnTo,'/account')
      if (supported) {
        assert.equal(error,undefined)
        assert.equal(refresh.tokens.refreshToken,custom ? 'rotated' : 'renew')
        assert.equal(refresh.tokens.extension,'tenant')
      } else assert.match(error[1],/does not support refresh-token exchange/)
      if (kind === 'OIDC' && custom) assert.equal(result.result.account.providerAccountId,'007')
    }
  }
})

test('provider failures stop at the expected request and consume the transaction', async t => {
  for (const query of ['?error=denied','?error=rejected&error_description=declined','?code=a','?state=&code=a',
    '?state=wrong&code=a','?state=STATE','?state=STATE&code=']) {
    assert.ok((await compare(t,'Google',[],{query})).error)
  }
  const unavailable = () => new Response(null,{status:503})
  for (const [kind,...replies] of [
    ['OIDC',{}],['OIDC',{issuer:'a'}],['OIDC',{issuer:'x',authorization_endpoint:'z'}],
    ['OIDC',{...metadata,userinfo_endpoint:''},token],['OIDC',unavailable],
    ['Google',[]],['Google',{}],['Google',{error:'invalid',error_description:'revoked'}],
    ['Google',() => Response.json({message:'bad input'},{status:400})],
    ['Google',unavailable],['Google',token,{}],['Google',token,unavailable],
    ['Google',token,claims,{error:'denied'}],['Google',token,claims,unavailable],
    ['Google',{access_token:'a'},claims],['Facebook',token,{id:12}],
    ['GitHub',token,{id:'7'}],['GitHub',token,{id:7},unavailable],
    ['X',token,{}],['X',token,{data:{id:'7'}}],['X',token,{data:{id:'7',username:'demo'}}],
    ['X',{access_token:'a'},{data:{id:'7',name:'Test',username:'test'}}]
  ]) {
    assert.ok((await compare(t,kind,replies)).error)
  }
  const failure = await compare(t,'OIDC',[metadata,token,claims],{
    settings:{mapProfile(){throw new Error('mapping failed')}}
  })
  assert.equal(failure.error[1],'mapping failed')
})

test('failed discovery retries, simultaneous starts share one discovery and state stays request-specific', async t => {
  for (const api of [pin,local]) {
    let count = 0
    const discoveryUrl = new URL('https://override.test/discovery')
    t.transport = async input => {
      assert.equal(String(input),discoveryUrl.href)
      if (++count === 1) return Response.json({error:'offline'})
      return Response.json(metadata)
    }
    const provider = api.createOIDCAuthProvider({...client,issuer:metadata.issuer,discoveryUrl})
    const first = context(api), second = context(api)
    await assert.rejects(api.startExternalAuth(provider,first),/offline/)
    assert.equal(first.session.dirty,false)
    await Promise.all([first,second].map(ctx => api.startExternalAuth(provider,ctx)))
    const left = first.session.get('__auth'), right = second.session.get('__auth')
    assert.notEqual(left.state,right.state)
    assert.notEqual(left.codeVerifier,right.codeVerifier)
    await api.startExternalAuth(provider,context(api))
    assert.equal(count,2)
  }
})

test('overlapping sign-ins share a discovery failure and only a new call retries', async t => {
  for (const api of [pin,local]) {
    const first = Promise.withResolvers()
    let calls = 0
    t.transport = async input => {
      assert.equal(String(input),metadata.issuer + '/.well-known/openid-configuration')
      if (++calls === 1) return first.promise
      return Response.json(metadata)
    }
    const provider = api.createOktaAuthProvider({...client,issuer:metadata.issuer})
    const users = [context(api),context(api)]
    const failed = Promise.allSettled(users.map(ctx => api.startExternalAuth(provider,ctx)))
    first.resolve(Response.json({message:'temporarily unavailable'},{status:503}))
    for (const result of await failed) {
      assert.equal(result.status,'rejected')
      assert.equal(result.reason.message,'temporarily unavailable')
    }
    assert.equal(calls,1)
    assert.ok(users.every(ctx => !ctx.session.dirty))
    for (const ctx of users) assert.equal((await api.startExternalAuth(provider,ctx)).status,302)
    assert.equal(calls,2)
    assert.notEqual(users[0].session.get('__auth').state,users[1].session.get('__auth').state)
  }
})

test('transport matches valid streamed JSON and retains native byte, header, expiry and size limits', async t => {
  const encoded = new TextEncoder().encode('\uFEFF\uFEFF' + JSON.stringify(claims))
  const streamed = () => new Response(new ReadableStream({
    start(controller) {
      for (const byte of encoded) controller.enqueue(Uint8Array.of(byte))
      controller.close()
    }
  }))
  const outcome = await compare(t,'Google',[token,streamed,{access_token:'next'}])
  assert.deepEqual(outcome.result.result.profile,claims)

  const invalid = new TextEncoder().encode('{"sub":"x?"}')
  invalid[invalid.indexOf(63)] = 0xff
  const broken = () => new Response(invalid)
  const replaced = await flow(t,pin,'Google',[token,broken,{access_token:'next'}])
  assert.equal(replaced.result.result.account.providerAccountId,'x\uFFFD')
  assert.match((await flow(t,local,'Google',[token,broken])).error[1],/invalid UTF-8/)

  const huge = {...token,expires_in:1e24}
  const invalidDate = await flow(t,pin,'Google',[huge,claims,{access_token:'next'}])
  assert.ok(Number.isNaN(invalidDate.result.result.tokens.expiresAt.getTime()))
  assert.match((await flow(t,local,'Google',[huge])).error[1],/Date range/)
  const unsafe = {...token,access_token:'demo\r\n'}
  const trimmed = await flow(t,pin,'Google',[unsafe,claims,{access_token:'next'}])
  assert.equal(trimmed.calls[1][2].authorization,'Bearer demo')
  assert.match((await flow(t,local,'Google',[unsafe])).error[1],/Invalid OAuth request header/)
  const userinfo = {...metadata,token_endpoint:'https://user:fixture@id.test/token'}
  const badUrl = await flow(t,local,'OIDC',[],{settings:{metadata:userinfo}})
  assert.deepEqual(badUrl.error,['TypeError','OAuth request URL must not contain credentials.'])
  const invalidUrl = await flow(t,local,'OIDC',[],{settings:{discoveryUrl:'https://user:fixture@bad host/'}})
  assert.deepEqual(invalidUrl.error,['TypeError','Invalid OAuth request URL.'])
  const malformed = () => new Response('fixture-with-sensitive-text')
  assert.equal((await flow(t,pin,'Google',[malformed])).error[0],'SyntaxError')
  assert.deepEqual((await flow(t,local,'Google',[malformed])).error,['SyntaxError','Invalid OAuth provider JSON.'])
  let cancelled = false
  const large = () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(4 * 1024 * 1024 + 1))
    },
    cancel() { cancelled = true }
  }))
  assert.match((await flow(t,local,'Google',[large])).error[1],/exceeds 4 MiB/)
  assert.equal(cancelled,true)
})

test('native account rules reject inherited transactions, false verification flags and subject replacement', async t => {
  for (const api of [pin,local]) {
    const ctx = context(api)
    const inherited = Object.create({provider:'custom',state:'demo',codeVerifier:'fixture'})
    ctx.session.set('__auth',inherited)
    ctx.url.search = '?state=demo'
    const provider = api.createOAuthProvider('custom',{async handleCallback() { return 'accepted' }})
    if (api === pin) assert.equal((await api.finishExternalAuth(provider,ctx)).result,'accepted')
    else await assert.rejects(api.finishExternalAuth(provider,ctx),/Missing OAuth transaction/)
    assert.equal(ctx.session.has('__auth'),false)
    const emails = [{email:'invalid',verified:'false',primary:true},{email:'valid',verified:true}]
    const github = await flow(t,api,'GitHub',[token,{id:7},emails])
    assert.equal(github.result.result.profile.email,api === pin ? 'invalid' : 'valid')
    const mapped = await flow(t,api,'OIDC',[metadata,token,claims,{access_token:'next'}],{
      settings:{mapProfile({claims}) { claims.sub = 'edited'; return claims }}
    })
    assert.equal(mapped.result.result.account.providerAccountId,api === pin ? 'edited' : '007')
    assert.equal(mapped.result.result.profile.sub,'edited')
  }
})

test('built-in providers validate URL schemes and userinfo before redirects and requests', async t => {
  const settings = {...client,issuer:metadata.issuer,metadata}
  for (const [url,error] of [
    ['file:///tmp/fixture',/must use HTTP or HTTPS/],
    ['https://fixture:secret@id.test/',/must not contain credentials/]
  ]) {
    for (const key of ['issuer','authorization_endpoint','token_endpoint','userinfo_endpoint']) {
      const options = {...settings,metadata:{...metadata,[key]:url}}
      const authorised = await pin.startExternalAuth(pin.createOIDCAuthProvider(options),context(pin))
      assert.equal(authorised.status,302)
      const ctx = context(local)
      await assert.rejects(local.startExternalAuth(local.createOIDCAuthProvider(options),ctx),error)
      assert.equal(ctx.session.dirty,false)
    }
    assert.throws(() => local.createAuth0AuthProvider({...client,domain:url}),error)
    for (const options of [{...settings,metadata:undefined,discoveryUrl:url},{...settings,redirectUri:url}]) {
      await assert.rejects(local.startExternalAuth(local.createOIDCAuthProvider(options),context(local)),error)
    }
    const mutable = {...metadata}
    const provider = local.createOIDCAuthProvider({...settings,metadata:mutable})
    const ctx = context(local)
    await local.startExternalAuth(provider,ctx)
    ctx.url.search = '?code=accepted&state=' + ctx.session.get('__auth').state
    mutable.token_endpoint = url
    await assert.rejects(local.finishExternalAuth(provider,ctx),error)
    await assert.rejects(local.refreshExternalAuth(provider,{refreshToken:'local'}),error)
    assert.equal(ctx.session.has('__auth'),false)
  }
  t.transport = () => assert.fail('Custom runtime must own its transport')
  const trusted = local.createOAuthProvider('custom',{
    createAuthorizationURL:() => new URL('example-app://callback')
  })
  assert.equal((await local.startExternalAuth(trusted,context(local))).headers.get('Location'),'example-app://callback')
})

test('all 46 declaration roles preserve provider names, custom tokens, mapped profiles and errors', () => {
  const files = new Map()
  for (const pinned of [true,false]) {
    const path = resolve(import.meta.dirname,pinned ? 'pin.mts' : 'local.mts').replaceAll('\\','/')
    const auth = pinned ? 'remix/auth' : '../src/package-auth.js'
    const router = pinned ? 'remix/router' : '../src/package-router.js'
    const code = [
      "import * as a from '" + auth + "'",
      "import type {RequestContext} from '" + router + "'",
      'declare const ctx:RequestContext',
      'const credentials:a.CredentialsAuthProviderOptions<string,number>={parse:c=>c.method,verify:async v=>v.length||null}',
      'const password:a.CredentialsAuthProvider<string,number,"password">=a.createCredentialsAuthProvider(credentials)',
      'const decision:number|null=await a.verifyCredentials(password,ctx)',
      'a.completeAuth(ctx).set("user",decision)',
      'type Tokens=a.OAuthTokens & {tenant:string}',
      'type Member={id:number}',
      'const account:a.OAuthAccount<"custom">={provider:"custom",providerAccountId:"7"}',
      'const result:a.OAuthResult<Member,"custom",Tokens>={account,provider:"custom",profile:{id:7},tokens:{accessToken:"a",tenant:"b"}}',
      'const runtime:a.OAuthProviderRuntime<Member,"custom",Tokens>={',
      '  createAuthorizationURL(tx:a.OAuthTransaction){tx.providerState="one";return new URL("https://id.test/")},',
      '  handleCallback:async(c,tx)=>result,refreshTokens:async t=>({...t,tenant:t.tenant})}',
      'const custom:a.OAuthProvider<Member,"custom",Tokens>=a.createOAuthProvider("custom",runtime)',
      'const start:a.StartExternalAuthOptions={returnTo:null},finish:a.FinishExternalAuthOptions={transactionKey:"flow"}',
      'const response:Response=await a.startExternalAuth(custom,ctx,start)',
      'const finished:a.FinishedExternalAuthResult<Member,"custom",Tokens>=await a.finishExternalAuth(custom,ctx,finish)',
      'const refreshed:a.RefreshedExternalAuthResult<"custom",Tokens>=await a.refreshExternalAuth(custom,finished.result.tokens)',
      'const tenant:string=refreshed.tokens.tenant',
      'const client={clientId:"demo",clientSecret:"fixture",redirectUri:new URL("https://app.test/cb")}',
      'const metadata:a.OIDCAuthProviderMetadata={issuer:"a",authorization_endpoint:"b",token_endpoint:"c",scopes_supported:["email"]}',
      'const oidc:a.OIDCAuthProviderOptions<a.OIDCAuthProfile & {role:string},"team">={...client,issuer:"a",name:"team",metadata,',
      ' mapProfile:async({claims,context,metadata,tokens})=>({...claims,role:context.method+metadata.issuer+tokens.accessToken})}',
      'const role:string=(await a.finishExternalAuth(a.createOIDCAuthProvider(oidc),ctx)).result.profile.role',
      'const email:a.GitHubAuthProviderEmail={email:"a",primary:true,verified:true,visibility:null}',
      'const picture:a.FacebookAuthProviderPicture={data:{url:"p"}}'
    ]
    for (const [kind,extra] of Object.entries({
      GitHub:'',Facebook:'',X:'',Auth0:',domain:"id.test"',Okta:',issuer:"id"',
      Microsoft:',tenant:"common"',Google:',authorizationParams:{prompt:"login"}'
    })) {
      const name = kind.toLowerCase()
      code.push(
        'const ' + name + ':a.' + kind + 'AuthProviderOptions={...client' + extra + '}',
        'const ' + name + 'Provider:a.OAuthProvider<a.' + kind + 'AuthProfile,"' + name + '">=a.create' +
          kind + 'AuthProvider(' + name + ')'
      )
    }
    code.push(
      'const login:string=(await a.finishExternalAuth(githubProvider,ctx)).result.profile.login',
      'declare const transaction:a.OAuthTransaction',
      '// @ts-expect-error The state cannot be replaced',
      'transaction.state="x"',
      '// @ts-expect-error Refresh needs the custom tenant data',
      'a.refreshExternalAuth(custom,{accessToken:"a"})',
      '// @ts-expect-error Narrowing a nullable credential decision is required',
      'const sure:number=decision',
      '// @ts-expect-error The issuer is required',
      'a.createOIDCAuthProvider(client)',
      '// @ts-expect-error A mapped profile needs a subject',
      'a.createOIDCAuthProvider({...client,issuer:"a",mapProfile:()=>({role:"member"})})',
      '// @ts-expect-error The provider name is fixed',
      'const wrong:"facebook"=githubProvider.name',
      '// @ts-expect-error An Auth0 domain is required',
      'a.createAuth0AuthProvider(client)'
    )
    files.set(path,code.join('\n'))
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
