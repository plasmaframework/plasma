import {isRequestMethod} from './package-router.js'
import {Session} from './session.js'

const messages = {
  'invalid-origin':'Forbidden: invalid CSRF origin',
  'missing-token':'Forbidden: missing CSRF token',
  'invalid-token':'Forbidden: invalid CSRF token'
}

function tokenFor(owner,key) {
  const current = owner.get(key)
  if (typeof current === 'string' && current) return current
  const bytes = new Uint8Array(32)
  globalThis.crypto.getRandomValues(bytes)
  let token = ''
  for (const byte of bytes) token += byte.toString(16).padStart(2,'0')
  owner.set(key,token)
  return token
}

export function getCsrfToken(context,tokenKey = '_csrf') {
  const owner = context.get(Session)
  if (owner == null) throw new Error('Session is not started. Use session() middleware before csrf().')
  return tokenFor(owner,tokenKey)
}

function source(headers) {
  const origin = headers.get('Origin')
  if (origin?.trim()) return origin
  const referer = headers.get('Referer')
  if (referer) {
    try { return new URL(referer).origin }
    catch { return null }
  }
  return null
}

async function permitted(context,rule,allowMissing) {
  const origin = source(context.headers)
  if (origin == null) return allowMissing
  if (rule == null) return origin === context.url.origin
  if (typeof rule === 'function') return await rule(origin,context) === true
  for (const candidate of Array.isArray(rule) ? rule : [rule]) {
    if (candidate === origin) return true
    if (candidate instanceof RegExp && new RegExp(candidate.source,candidate.flags).test(origin)) return true
  }
  return false
}

async function submitted(context,resolve,headers,field) {
  if (resolve) return (await resolve(context))?.trim()
  for (const name of headers) {
    const token = context.headers.get(name)?.trim()
    if (token) return token
  }
  const value = context.get(FormData)?.get(field)
  if (typeof value === 'string') return value.trim()
}

// Compare all code units without returning on the first differing character.
function matches(left,right) {
  let different = left.length ^ right.length
  const length = Math.max(left.length,right.length)
  for (let i = 0; i < length; i++) different |= left.charCodeAt(i) ^ right.charCodeAt(i)
  return different === 0
}

function checkOwner(context,owner,key,token) {
  if (context.get(Session) !== owner || owner.get(key) !== token) {
    throw new Error('Session or CSRF token changed during validation')
  }
}

export function csrf(options = {}) {
  const option = name => Object.hasOwn(options,name) ? options[name] : undefined
  const key = option('tokenKey') ?? '_csrf'
  const field = option('fieldName') ?? '_csrf'
  const headers = option('headerNames') ?? ['X-Csrf-Token','X-Xsrf-Token','Csrf-Token']
  const safe = option('safeMethods') ?? ['GET','HEAD','OPTIONS']
  const missing = option('allowMissingOrigin') ?? true
  function reject(reason,context) {
    const callback = option('onError')
    return callback ? callback.call(options,reason,context) : new Response(messages[reason],{status:403})
  }
  return async (context,next) => {
    const owner = context.get(Session)
    if (owner == null) throw new Error('csrf middleware requires session() middleware to run before it')
    const token = tokenFor(owner,key)
    const method = context.request.method.toUpperCase()
    if (isRequestMethod(method) && safe.includes(method)) return next()

    // Either asynchronous resolver can publish new session state. A token
    // issued to a previous session must not authorise the next handler.
    const allowed = await permitted(context,option('origin'),missing)
    checkOwner(context,owner,key,token)
    if (!allowed) return reject('invalid-origin',context)
    const value = await submitted(context,option('value'),headers,field)
    checkOwner(context,owner,key,token)
    if (!value) return reject('missing-token',context)
    if (!matches(value,token)) return reject('invalid-token',context)
    return next()
  }
}
