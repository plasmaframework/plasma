import {isRequestMethod} from './package-router.js'

function address(text) {
  if (!text) return
  let url
  try { url = new URL(text) }
  catch { return }
  if (url.host && !url.username && !url.password) return url
}

const authority = url => url.protocol + '//' + url.host
function trustedOrigin(input) {
  const text = input.trim()
  if (!text) throw new Error('trusted origin must not be empty')
  const error = 'invalid origin ' + JSON.stringify(input)
  if (text.endsWith('/')) throw new Error(error + ': trailing slash is not allowed')
  const url = address(text)
  if (!url) throw new Error(error)
  if (url.pathname !== '/' || url.search || url.hash) {
    throw new Error(error + ': path, query, and fragment are not allowed')
  }
  return authority(url)
}

// Compare URL path components as written. Decoding percent escapes here
// could turn a single component into two and broaden an exemption.
function segments(path) {
  const value = path.length > 1 && path.endsWith('/') ? path.slice(0,-1) : path
  return value === '/' ? [] : value.slice(1).split('/')
}

function exemption(input) {
  const text = input.trim()
  if (!text) throw new Error('bypass pattern must not be empty')
  const label = JSON.stringify(input)
  const invalid = reason => new Error('invalid bypass pattern ' + label + ': ' + reason)
  const prefix = /^([A-Z]+)\s+(\/.*)$/.exec(text)
  const method = prefix?.[1]
  if (method && !isRequestMethod(method)) throw new Error('invalid request method in bypass pattern ' + label)
  const path = prefix?.[2] ?? text
  if (!path.startsWith('/')) throw invalid('path must start with "/"')
  if (/[?#]/.test(path)) throw invalid('query strings and fragments are not supported')
  const parts = segments(path)
  let rest = false
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]
    if (!part) throw invalid('empty path segments are not allowed')
    if (!part.startsWith('{') || !part.endsWith('}')) continue
    const name = part.slice(1,-1)
    if (!name) throw invalid('empty wildcards are not allowed')
    if (name === '$') throw invalid('"{$}" is not supported in cop-middleware')
    if (name.endsWith('...')) {
      if (i + 1 !== parts.length) throw invalid('tail wildcards must be last')
      if (name === '...') throw invalid('tail wildcards require a name')
      rest = true
      parts.pop()
    } else parts[i] = null
  }
  return (verb,values,trailing) => {
    if ((method && verb !== method) || values.length < parts.length) return false
    for (let i = 0; i < parts.length; i++) {
      if (parts[i] !== null && parts[i] !== values[i]) return false
    }
    if (rest || path === '/') return true
    return path.endsWith('/') ? trailing || values.length > parts.length : !trailing && values.length === parts.length
  }
}

/** Check Fetch metadata before falling back to the legacy Origin host check. */
export function cop(options = {}) {
  const {trustedOrigins,insecureBypassPatterns,onDeny} = {__proto__:null,...options}
  const trusted = new Set(Array.from(trustedOrigins ?? [],trustedOrigin))
  const bypass = Array.from(insecureBypassPatterns ?? [],exemption)
  return async (context,next) => {
    const method = context.request.method.toUpperCase()
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return next()
    const site = context.headers.get('Sec-Fetch-Site')?.trim().toLowerCase()
    if (site === 'same-origin' || site === 'none') return next()
    const raw = context.headers.get('Origin')?.trim()
    const origin = address(raw)
    if (!site && (!raw || (origin && origin.host === context.url.host))) return next()
    if (origin && trusted.has(authority(origin))) return next()
    if (bypass.length) {
      const path = context.url.pathname
      const parts = segments(path), trailing = path.length > 1 && path.endsWith('/')
      if (bypass.some(matches => matches(method,parts,trailing))) return next()
    }
    if (onDeny) return onDeny(site ? 'cross-origin-request' : 'cross-origin-request-from-old-browser',context)
    const message = site ? 'Forbidden: cross-origin request detected from Sec-Fetch-Site header'
      : 'Forbidden: cross-origin request detected, and/or browser is out of date: Sec-Fetch-Site is missing, and Origin does not match Host'
    return new Response(message,{status:403})
  }
}
