import {SetCookie} from './header-set-cookie.js'

const hop = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade']

function httpURL(input) {
  const url = new URL(input)
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) {
    throw new TypeError('Expected an HTTP(S) URL without credentials')
  }
  return url
}

function strip(headers) {
  const connection = headers.get('connection')
  if (connection) {
    for (const value of connection.split(',')) {
      const key = value.trim()
      if (/^[!#$%&'*+.^_\x60|~\w-]+$/.test(key)) headers.delete(key)
    }
  }
  for (const key of hop) headers.delete(key)
}

function outgoing(request, origin, forwarded, compatible) {
  const headers = new Headers(request.headers)
  strip(headers)
  headers.delete('host')
  headers.delete('accept-encoding')
  headers.delete('content-length')
  if (forwarded !== false) {
    headers.delete('forwarded')
    headers.delete('x-forwarded-for')
    // The trusted Fetch profile keeps custom extension fields. The
    // default strips all forwarding metadata, including unknown fields.
    // A Headers iterator is live, so collect names before mutating it.
    for (const key of [...headers.keys()]) {
      if (!compatible && key.startsWith('x-forwarded-')) headers.delete(key)
    }
  }
  if (forwarded === true) {
    headers.set('x-forwarded-host', origin.host)
    headers.set('x-forwarded-proto', origin.protocol.slice(0, -1))
    headers.set('x-forwarded-port', origin.port || (origin.protocol === 'https:' ? '443' : '80'))
  }
  return headers
}

function incoming(response, method, origin, base, rewriteDomain, rewritePath) {
  const headers = new Headers(response.headers)
  const decoded = method !== 'HEAD' && response.body !== null && headers.has('content-encoding')
  if (decoded || headers.has('transfer-encoding')) headers.delete('content-length')
  if (decoded) headers.delete('content-encoding')
  strip(headers)
  if (headers.has('set-cookie')) {
    const cookies = headers.getSetCookie()
    headers.delete('set-cookie')
    const host = origin.hostname
    const hostOnly = host === 'localhost' || host.includes(':') || /^\d+(?:\.\d+){3}$/.test(host)
    for (const value of cookies) {
      const cookie = new SetCookie(value)
      if (rewriteDomain && cookie.domain) cookie.domain = hostOnly ? undefined : host
      if (rewritePath && cookie.path) {
        if (cookie.path === base) cookie.path = '/'
        else if (cookie.path.startsWith(base + '/')) cookie.path = cookie.path.slice(base.length)
      }
      headers.append('set-cookie', cookie.toString())
    }
  }
  return headers
}

export function createFetchProxy(target, options) {
  const base = httpURL(target)
  base.pathname = base.pathname.replace(/\/+$/, '')
  base.hash = ''
  const config = {__proto__:null, ...options}
  const transport = config.fetch ?? globalThis.fetch
  const origin = config.publicOrigin === undefined ? undefined : httpURL(config.publicOrigin)
  if (origin && origin.href !== origin.origin + '/') throw new TypeError('Expected a public origin without path, query or fragment')
  const compatible = config.compatibility === 'remix-3.5.0'
  const forwarded = config.xForwardedHeaders ?? (compatible ? false : undefined)
  const domain = config.rewriteCookieDomain ?? true
  const path = config.rewriteCookiePath ?? true

  return async (input, init) => {
    const request = new Request(input, init)
    const publicURL = httpURL(request.url)
    // Set the path on a fixed authority, including for leading double slashes.
    const url = new URL(base)
    if (publicURL.search) url.search = publicURL.search
    if (publicURL.pathname !== '/') {
      url.pathname = base.pathname === '/' ? publicURL.pathname : base.pathname + publicURL.pathname
    }
    const authority = origin ?? publicURL
    const {method, cache, credentials, integrity, keepalive, mode, referrer, referrerPolicy, signal} = request
    const upstream = {
      method, cache, credentials, integrity, keepalive, mode, referrer, referrerPolicy, signal,
      ...init,
      headers:outgoing(request, authority, forwarded, compatible),
      redirect:init?.redirect ?? config.redirect ?? (request.redirect === 'follow' ? 'manual' : request.redirect)
    }
    if (method !== 'GET' && method !== 'HEAD') {
      upstream.body = request.body
      upstream.duplex = 'half'
    }
    let response
    try {
      signal.throwIfAborted()
      response = await transport(url, upstream)
      signal.throwIfAborted()
      const headers = incoming(response, method, authority, base.pathname, domain, path)
      return new Response(response.body, {headers, status:response.status, statusText:response.statusText})
    } catch (error) {
      const body = response ? response.body : request.body
      if (body && !body.locked) void body.cancel(error).catch(() => {})
      throw error
    }
  }
}
