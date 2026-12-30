import {createContextKey} from './package-router.js'
import {Session} from './session.js'

export const Auth = createContextKey()

function decision(method,result) {
  const status = Object.hasOwn(result,'status') ? result.status : undefined
  if (status === 'success' && Object.hasOwn(result,'identity')) {
    return {ok:true,identity:result.identity,method}
  }
  if (status === 'failure') {
    const {code,message,challenge} = result
    return {ok:false,error:{
      method,code:code ?? 'invalid_credentials',message:message ?? 'Invalid credentials',challenge
    }}
  }
  throw new Error('Invalid result from "' + method + '" auth scheme. Return null/undefined to skip, or a { status: \'success\' | \'failure\' } object.')
}

export function auth(options) {
  if (!options.schemes.length) throw new Error('auth() requires at least one authentication scheme')
  return async (context,next) => {
    let state = {ok:false}
    for (const scheme of options.schemes) {
      const result = await scheme.authenticate(context)
      if (result == null) continue
      // A rejected credential is final. Only an explicit skip falls through.
      state = decision(scheme.name,result)
      break
    }
    context.set(Auth,state,{property:'auth'})
    return next()
  }
}

function withChallenge(response,challenge) {
  if (challenge == null || response.headers.has('WWW-Authenticate')) return response
  try {
    // Reject control characters before Headers can trim a line break.
    if (typeof challenge !== 'string' || /[^\t\x20-\x7e\x80-\xff]/.test(challenge)) {
      throw new TypeError('Invalid authentication challenge')
    }
    const result = new Response(response.body,response)
    result.headers.append('WWW-Authenticate',challenge)
    return result
  } catch (error) {
    if (response.body && !response.body.locked) void response.body.cancel(error).catch(() => {})
    throw error
  }
}

export function requireAuth(options = {}) {
  return async (context,next) => {
    const state = context.get(Auth)
    if (state == null) throw new Error('Auth state not found. Make sure auth() middleware runs before requireAuth().')
    const ok = Object.hasOwn(state,'ok') ? state.ok : undefined
    if (typeof ok !== 'boolean' || (ok && !Object.hasOwn(state,'identity'))) {
      throw new TypeError('Invalid authentication state')
    }
    if (ok) {
      context.set(Auth,state,{property:'auth'})
      return next()
    }
    const response = options.onFailure ? await options.onFailure(context,state) :
      new Response('Unauthorized',{status:401})
    return withChallenge(response,state.error?.challenge)
  }
}

function headerScheme(options,bearer) {
  const name = options.name ?? (bearer ? 'bearer' : 'api-key')
  const header = options.headerName ?? (bearer ? 'Authorization' : 'X-Api-Key')
  const prefix = bearer ? options.scheme ?? 'Bearer' : null
  const challenge = bearer ? options.challenge ?? prefix : null
  function failure(message,code = 'invalid_credentials') {
    const result = {status:'failure',code,message}
    if (bearer) result.challenge = challenge
    return result
  }
  return {
    name,
    async authenticate(context) {
      const raw = context.headers.get(header)
      if (raw == null) return
      let value = raw
      if (bearer) {
        const fields = /^(\S+)\s+(.+)$/.exec(raw)
        if (!fields) return failure(header + ' header is malformed')
        if (fields[1].toLowerCase() !== prefix.toLowerCase()) return null
        value = fields[2]
      }
      const credential = value.trim()
      if (!credential) {
        return failure(bearer ? prefix + ' token is missing' : header + ' header is empty','missing_credentials')
      }
      const identity = await options.verify(credential,context)
      return identity == null ? failure('Invalid credentials') : {status:'success',identity}
    }
  }
}

export function createBearerTokenAuthScheme(options) { return headerScheme(options,true) }
export function createAPIAuthScheme(options) { return headerScheme(options,false) }

export function createSessionAuthScheme(options) {
  return {
    name:options.name ?? 'session',
    async authenticate(context) {
      const owner = context.get(Session)
      if (owner == null) {
        throw new Error('Session not found. Make sure session() middleware runs before createSessionAuthScheme().')
      }
      const value = options.read(owner,context)
      if (value == null) return
      const identity = await options.verify(value,context)
      if (identity != null) return {status:'success',identity}
      // An async verifier can install a different session. Only invalidate
      // the original session from which this credential was obtained.
      await options.invalidate?.(owner,context)
      return {status:'failure',code:options.code ?? 'invalid_credentials',message:options.message ?? 'Invalid session'}
    }
  }
}
