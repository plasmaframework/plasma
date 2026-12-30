// All HTTP calls resolve in memory. The only client values are local test constants.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import {
  createGitHubAuthProvider, createFacebookAuthProvider, createGoogleAuthProvider, createXAuthProvider,
  createOIDCAuthProvider, createAuth0AuthProvider, createMicrosoftAuthProvider, createOktaAuthProvider,
  startExternalAuth, finishExternalAuth, refreshExternalAuth
} from 'remix/auth'
import { Session } from 'remix/session'
import { RequestContext } from 'remix/router'

const make = {github:createGitHubAuthProvider, facebook:createFacebookAuthProvider, google:createGoogleAuthProvider,
  x:createXAuthProvider, oidc:createOIDCAuthProvider, auth0:createAuth0AuthProvider, microsoft:createMicrosoftAuthProvider,
  okta:createOktaAuthProvider}

function fields(tokens) {
  return {access_token:tokens.accessToken, refresh_token:tokens.refreshToken ?? null, scope:tokens.scope ?? null,
    token_type:tokens.tokenType ?? null, id_token:tokens.idToken ?? null, expires_at_ms:tokens.expiresAt?.getTime() ?? null}
}

async function run(row) {
  const session = new Session('local')
  const context = path => {
    const ctx = new RequestContext(new Request('https://app.invalid' + path))
    ctx.set(Session,session,{property:'session'})
    return ctx
  }
  const provider = make[row.service]({
    clientId:'example',clientSecret:'synthetic',redirectUri:'https://app.invalid/callback',
    issuer:row.issuer, domain:'login.invalid', metadata:row.metadata ?? undefined,
    ...row.custom && {scopes:['profile','list:read'],authorizationParams:{prompt:'select account',scope:'replaced'},
      mapProfile({claims}) {return 'member:' + claims.sub}}
  })
  const trace = {status:0,location:'',account:'',provider:provider.name,profile:null,target:null,pending:false,
    calls:[],error:'',tokens:null,refreshed:null}
  let wires = row.wires, transaction
  globalThis.fetch = async (url, options={}) => {
    const headers = new Headers(options.headers)
    let auth = headers.get('Authorization') ?? ''
    if (auth.startsWith('Basic ')) {
      assert.equal(auth,'Basic '+btoa('example:synthetic'))
      auth='basic'
    } else if (auth) {
      assert.equal(auth,'Bearer sample')
      auth='bearer'
    }
    let body = String(options.body ?? '')
    if (body.includes('code_verifier=')) {
      assert.equal(new URLSearchParams(body).get('code_verifier'),transaction.codeVerifier)
      body=body.replace(transaction.codeVerifier,'VERIFIER')
    }
    trace.calls.push([String(url),options.method ?? 'GET',headers.get('Accept') ?? '',headers.get('Content-Type') ?? '',
      headers.get('User-Agent') ?? '',auth,body.replace('client_secret=synthetic','client_secret=TEST')])
    const wire = wires.find(w => w.url === String(url))
    if (!wire) throw Error('Unexpected provider endpoint')
    return Response.json(wire.body,{status:wire.status})
  }
  const options = {transactionKey:row.key,returnTo:row.returnTo}
  try {
    const res = await startExternalAuth(provider,context('/start'),options)
    trace.status = res.status
    transaction = session.get(row.key)
    const {state, codeVerifier} = transaction
    assert.match(state,/^[\w-]{43}$/)
    assert.match(codeVerifier,/^[\w-]{64}$/)
    const challenge = createHash('sha256').update(codeVerifier).digest('base64url')
    const url = new URL(res.headers.get('location'))
    assert.equal(url.searchParams.get('state'),state)
    assert.equal(url.searchParams.get('code_challenge'),challenge)
    assert.ok(!url.href.includes(codeVerifier))
    trace.location = url.href.replace(state,'STATE').replace(challenge,'CHALLENGE')
    if (row.callback === 'missing') session.unset(row.key)
    const query = {state:'state=wrong',absent:'code=ok',denied:'error=denied&error_description=declined',
      code:'state='+state}[row.callback] ?? 'code=demo%2Bvalue&state='+state
    const {result,returnTo} = await finishExternalAuth(provider,context('/callback?'+query),options)
    assert.equal(result.account.provider,provider.name)
    trace.account = result.account.providerAccountId
    trace.profile = result.profile
    trace.tokens = fields(result.tokens)
    trace.target = returnTo ?? null
    if (row.refresh) {
      wires = [row.refresh]
      const {tokens} = await refreshExternalAuth(provider,result.tokens)
      trace.refreshed = fields(tokens)
    }
  } catch (e) {
    if (e instanceof assert.AssertionError) throw e
    trace.error = e.message
  }
  trace.pending = session.has(row.key)
  return trace
}

Date.now = () => 0
const results = []
for (const row of JSON.parse(readFileSync(0,'utf8'))) results.push(await run(row))
process.stdout.write(JSON.stringify(results))
