// Server-side Fetch host for credentials and authorisation code flows.
import {Session} from './session.js'
import {exchange,fetchJSON,field,present,providerURL} from './package-auth-fetch.js'

function sessionFor(context,action) {
  const session = context.get(Session)
  if (session == null) {
    throw new Error('Session not found. Make sure session() middleware runs before ' + action + '().')
  }
  return session
}

export function completeAuth(context) {
  const session = sessionFor(context,'completeAuth')
  session.regenerateId(true)
  return session
}

export function createCredentialsAuthProvider(options) {
  return {name:options.name ?? 'password',parse:options.parse,verify:options.verify}
}

export async function verifyCredentials(provider,context) {
  const credentials = await provider.parse(context)
  return provider.verify(credentials,context)
}

const implementation = Symbol('oauth-provider-runtime')

export function createOAuthProvider(name,runtime) {
  return {name,[implementation]:runtime}
}

function runtimeFor(provider) {
  const runtime = field(provider,implementation)
  if (runtime == null) throw new Error('Invalid OAuth provider "' + provider.name + '".')
  return runtime
}

function localPath(value) {
  if (typeof value !== 'string' || !value.startsWith('/')) return
  const base = 'https://remix.local'
  if (!URL.canParse(value,base)) return
  const target = new URL(value,base)
  if (target.origin === base && !target.pathname.startsWith('//')) {
    return target.pathname + target.search + target.hash
  }
}

function encode(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
}

export async function startExternalAuth(provider,context,options = {}) {
  const session = sessionFor(context,'startExternalAuth')
  const transaction = {
    provider:provider.name,
    state:encode(crypto.getRandomValues(new Uint8Array(32))),
    codeVerifier:encode(crypto.getRandomValues(new Uint8Array(48))),
    returnTo:localPath(options.returnTo)
  }
  const location = await runtimeFor(provider).createAuthorizationURL(transaction)
  const response = new Response(null,{status:302,headers:{Location:String(location)}})
  session.set(options.transactionKey ?? '__auth',transaction)
  return response
}

export async function finishExternalAuth(provider,context,options = {}) {
  const session = sessionFor(context,'finishExternalAuth')
  const key = options.transactionKey ?? '__auth'
  try {
    const transaction = session.get(key)
    const params = context.url.searchParams
    if (params.has('error')) throw new Error(params.get('error_description') ?? params.get('error'))
    if (field(transaction,'provider') !== provider.name ||
        !present(field(transaction,'state')) || !present(field(transaction,'codeVerifier'))) {
      throw new Error('Missing OAuth transaction for "' + provider.name + '".')
    }
    const state = params.get('state')
    if (!state) throw new Error('Missing "state" in OAuth callback request.')
    if (state !== transaction.state) throw new Error('Invalid OAuth state.')
    const result = await runtimeFor(provider).handleCallback(context,transaction)
    return {result,returnTo:localPath(field(transaction,'returnTo'))}
  } finally {
    if (session.has(key)) session.unset(key)
  }
}

export async function refreshExternalAuth(provider,tokens) {
  const runtime = runtimeFor(provider)
  if (runtime.refreshTokens == null) {
    throw new Error('OAuth provider "' + provider.name + '" does not support refresh-token exchange.')
  }
  return {provider:provider.name,tokens:await runtime.refreshTokens(tokens)}
}

function metadataFor(name,options) {
  function validate(metadata) {
    for (const key of ['issuer','authorization_endpoint','token_endpoint']) {
      if (!present(field(metadata,key))) {
        const article = key === 'token_endpoint' ? 'a' : 'an'
        throw new Error('OIDC metadata for "' + name + '" did not include ' + article + ' ' + key + '.')
      }
    }
    // Reject unsafe discovery data before redirecting or exchanging a code.
    // Check again at the point of use if the application edits its metadata.
    for (const key of ['issuer','authorization_endpoint','token_endpoint','userinfo_endpoint']) {
      const url = field(metadata,key)
      if (present(url)) providerURL(url)
    }
    return metadata
  }
  let discovery
  return function endpoints() {
    if (options.metadata != null) return validate(options.metadata)
    if (!discovery) {
      const url = options.discoveryUrl ??
        String(options.issuer).replace(/\/$/,'') + '/.well-known/openid-configuration'
      // Share pending discovery, including the validation result. A failed
      // discovery must leave the provider available for a later retry.
      discovery = fetchJSON(url,'Failed to load OIDC metadata for "' + name + '".')
        .then(validate).catch(error => {
          discovery = undefined
          throw error
        })
    }
    return discovery
  }
}

async function profileFor(service,name,options,metadata,tokens,context) {
  const url = field(metadata,'userinfo_endpoint')
  if (!present(url)) throw new Error('OIDC provider "' + name + '" did not publish a userinfo_endpoint.')
  const headers = {Authorization:'Bearer ' + tokens.accessToken}
  if (service !== 'Facebook') headers.Accept = 'application/json'
  if (service === 'GitHub') headers['User-Agent'] = 'remix-auth'
  const failure = service === 'OIDC' ? 'Failed to load OIDC profile for "' + name + '".' :
    'Failed to load ' + service + ' profile.'
  const claims = await fetchJSON(url,failure,headers)
  if (service === 'OIDC') {
    // A mapper may replace or modify the profile, but the account must
    // always identify the original subject returned by the provider.
    const subject = field(claims,'sub')
    if (!present(subject)) throw new Error('OIDC provider "' + name + '" did not return a valid "sub" claim.')
    const profile = options.mapProfile == null ? claims :
      await options.mapProfile({claims,tokens,metadata,context})
    return [subject,profile]
  }
  const profile = service === 'X' ? field(claims,'data') : claims
  const id = field(profile,'id')
  if (service === 'GitHub') {
    if (!Number.isInteger(id)) throw new Error('GitHub profile did not include a valid id.')
    if (field(profile,'email') == null) {
      const emails = await fetchJSON('https://api.github.com/user/emails',
        'Failed to load GitHub email addresses.',headers)
      if (!Array.isArray(emails)) throw new Error('Expected an email list')
      const verified = entry => field(entry,'verified') === true
      const preferred = emails.find(entry => verified(entry) && field(entry,'primary') === true) ??
        emails.find(verified)
      if (typeof field(preferred,'email') === 'string') return [String(id),{...profile,email:preferred.email}]
    }
    return [String(id),profile]
  }
  for (const key of service === 'X' ? ['id','username','name'] : ['id']) {
    if (!present(field(profile,key))) throw new Error(service + ' profile did not include a valid ' + key + '.')
  }
  return [id,profile]
}

// Keep the protocol independent of the public provider name. In particular
// a custom OIDC provider named "x" must still use OIDC client authentication.
function external(service,name,options,defaults,metadata) {
  const scopes = options.scopes ?? defaults
  const basic = service === 'X'
  function redirectURI() {
    const value = String(options.redirectUri)
    providerURL(value)
    return value
  }
  const runtime = {
    async createAuthorizationURL(transaction) {
      const endpoints = await metadata()
      const url = providerURL(endpoints.authorization_endpoint)
      const verifier = new TextEncoder().encode(transaction.codeVerifier)
      const digest = await crypto.subtle.digest('SHA-256',verifier)
      const params = {
        ...service === 'OIDC' && options.authorizationParams,
        client_id:options.clientId,
        redirect_uri:redirectURI(),
        response_type:service === 'GitHub' ? undefined : 'code',
        scope:scopes.join(' '),
        state:transaction.state,
        code_challenge:encode(new Uint8Array(digest)),
        code_challenge_method:'S256'
      }
      for (const [key,value] of Object.entries(params)) {
        if (value != null) url.searchParams.set(key,value)
      }
      return url
    },
    async handleCallback(context,transaction) {
      const endpoints = await metadata()
      const code = context.url.searchParams.get('code')
      if (!code) throw new Error('Missing authorization code in OAuth callback request.')
      const tokens = await exchange(endpoints.token_endpoint,options,basic,{
        code,code_verifier:transaction.codeVerifier,grant_type:'authorization_code',
        redirect_uri:redirectURI()
      })
      const [providerAccountId,profile] = await profileFor(service,name,options,endpoints,tokens,context)
      return {provider:name,account:{provider:name,providerAccountId},profile,tokens}
    }
  }
  if (basic || service === 'OIDC') {
    runtime.refreshTokens = async previous => {
      const refresh = field(previous,'refreshToken')
      if (!present(refresh)) {
        const label = basic ? 'X provider' : 'OIDC provider "' + name + '"'
        throw new Error(label + ' did not receive a refresh token.')
      }
      const endpoints = await metadata()
      return exchange(endpoints.token_endpoint,options,basic,
        {grant_type:'refresh_token',refresh_token:refresh},previous)
    }
  }
  return createOAuthProvider(name,runtime)
}

export function createOIDCAuthProvider(options) {
  const name = options.name ?? 'oidc'
  return external('OIDC',name,options,['openid','profile','email'],metadataFor(name,options))
}

export function createGoogleAuthProvider(options) {
  const issuer = 'https://accounts.google.com'
  return createOIDCAuthProvider({
    ...options,name:'google',issuer,scopes:options.scopes ?? ['openid','email','profile'],
    metadata:{
      issuer,authorization_endpoint:issuer + '/o/oauth2/v2/auth',
      token_endpoint:'https://oauth2.googleapis.com/token',
      userinfo_endpoint:'https://openidconnect.googleapis.com/v1/userinfo'
    }
  })
}

export function createAuth0AuthProvider(options) {
  const domain = options.domain
  const issuer = new URL('/',providerURL(/^[a-z][\w+.-]*:\/\//i.test(domain) ? domain : 'https://' + domain))
  return createOIDCAuthProvider({...options,name:'auth0',issuer})
}

export function createMicrosoftAuthProvider(options) {
  const issuer = 'https://login.microsoftonline.com/' + (options.tenant ?? 'common') + '/v2.0'
  return createOIDCAuthProvider({...options,name:'microsoft',issuer})
}

export function createOktaAuthProvider(options) {
  return createOIDCAuthProvider({...options,name:'okta'})
}

export function createFacebookAuthProvider(options) {
  return external('Facebook','facebook',options,['public_profile','email'],() => ({
    authorization_endpoint:'https://www.facebook.com/dialog/oauth',
    token_endpoint:'https://graph.facebook.com/oauth/access_token',
    userinfo_endpoint:'https://graph.facebook.com/me?fields=id,name,email,picture'
  }))
}

export function createGitHubAuthProvider(options) {
  return external('GitHub','github',options,['read:user','user:email'],() => ({
    authorization_endpoint:'https://github.com/login/oauth/authorize',
    token_endpoint:'https://github.com/login/oauth/access_token',
    userinfo_endpoint:'https://api.github.com/user'
  }))
}

export function createXAuthProvider(options) {
  return external('X','x',options,['tweet.read','users.read'],() => ({
    authorization_endpoint:'https://x.com/i/oauth2/authorize',
    token_endpoint:'https://api.x.com/2/oauth2/token',
    userinfo_endpoint:'https://api.x.com/2/users/me?user.fields=profile_image_url,verified,description,url'
  }))
}
