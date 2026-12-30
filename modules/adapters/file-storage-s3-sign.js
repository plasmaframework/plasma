// Signature Version 4 for header-signed S3 requests. Only the current
// bucket's daily key is cached, and it cannot be exported from Web Crypto.
const encoder = new TextEncoder()
const algorithm = 'AWS4-HMAC-SHA256'
const checksum = 'UNSIGNED-PAYLOAD'

function hex(buffer) {
  return Array.from(new Uint8Array(buffer),byte => byte.toString(16).padStart(2,'0')).join('')
}

function hmacKey(bytes) {
  return crypto.subtle.importKey('raw',bytes,{name:'HMAC',hash:'SHA-256'},false,['sign'])
}

function sign(key,text) {
  return crypto.subtle.sign('HMAC',key,encoder.encode(text))
}

async function derive(secret,scope) {
  let key = await hmacKey(encoder.encode('AWS4' + secret))
  for (const component of scope.split('/')) key = await hmacKey(await sign(key,component))
  return key
}

function escape(value) {
  return encodeURIComponent(value).replace(/[!'()*]/g,char => '%' + char.charCodeAt(0).toString(16).toUpperCase())
}

function canonicalPath(path) {
  let decoded = path
  try { decoded = decodeURIComponent(path.replaceAll('+',' ')) } catch {}
  return escape(decoded).replaceAll('%2F','/')
}

function canonicalQuery(params) {
  const fields = new Map()
  for (const [name,value] of params) {
    if (!name) continue
    const key = escape(name)
    if (!fields.has(key)) fields.set(key,escape(value))
  }
  return [...fields.keys()].sort().map(key => key + '=' + fields.get(key)).join('&')
}

// Scan from the end once. A trailing-slash regex may backtrack over
// every suffix of a long run of interior slashes in a user-supplied key.
function stripTrailingSlashes(value) {
  let end = value.length
  while (end && value[end - 1] === '/') end--
  return value.slice(0,end)
}

function bucketURL({bucket,region,endpoint,forcePathStyle}) {
  if (typeof region !== 'string' || !/^[a-zA-Z0-9-]+$/.test(region)) throw new TypeError('invalid signing region')
  if (typeof bucket !== 'string' || !bucket || bucket === '.' || bucket === '..' || /[/\\]/.test(bucket)) {
    throw new TypeError('invalid S3 bucket')
  }
  let url
  try {
    url = new URL(endpoint ?? 'https://s3.' + region + '.amazonaws.com')
  } catch {}
  if (!url || !/^https?:$/.test(url.protocol) || !url.hostname || url.username || url.password || url.href.includes('#')) {
    throw new TypeError('expected an HTTP(S) S3 endpoint without user information or fragment')
  }
  const prefix = stripTrailingSlashes(url.pathname)
  if (forcePathStyle ?? endpoint != null) {
    url.pathname = prefix + '/' + encodeURIComponent(bucket)
  } else {
    if (!/^[a-zA-Z0-9.-]+$/.test(bucket)) throw new TypeError('invalid virtual-hosted bucket')
    const hostname = bucket.toLowerCase() + '.' + url.hostname
    url.hostname = hostname
    // The URL setter silently ignores some invalid hosts.
    if (url.hostname !== hostname) throw new TypeError('invalid virtual-hosted bucket')
    url.pathname = prefix
  }
  return url
}

function objectURL(base,key,mutation) {
  if (typeof key !== 'string' || !key) throw new TypeError('Invalid S3 object key: keys must not be empty')
  const path = stripTrailingSlashes(key).replace(/^\/+/,'')
  if (!path && mutation) throw new TypeError('a ' + mutation + ' needs an object path')
  if (/(?:^|\/)\.{1,2}(?:$|\/)/.test(path)) {
    throw new TypeError('Invalid S3 object key: period-only path segments are not supported')
  }
  const url = new URL(base)
  if (path) url.pathname = base.pathname.replace(/\/$/,'') + '/' + encodeURIComponent(path).replaceAll('%2F','/')
  return url
}

export function s3Client(options) {
  const {accessKeyId,secretAccessKey,sessionToken,region} = options
  for (const [name,value] of [['accessKeyId',accessKeyId],['secretAccessKey',secretAccessKey]]) {
    if (typeof value !== 'string' || !value) throw new TypeError(name + ' is a required option')
  }
  for (const value of [accessKeyId,sessionToken]) {
    if (value != null && (typeof value !== 'string' || /[^\t\x20-\x7e]/.test(value))) {
      throw new TypeError('invalid S3 signing header')
    }
  }
  const base = bucketURL(options)
  let cachedScope, pending
  function signingKey(scope) {
    if (cachedScope !== scope) {
      cachedScope = scope
      pending = derive(secretAccessKey,scope).catch(error => {
        if (cachedScope === scope) cachedScope = undefined
        throw error
      })
    }
    return pending
  }

  async function send(method,url,{headers:initial,body,signal} = {}) {
    const time = new Date().toISOString().replace(/[-:]|\.\d{3}/g,'')
    const scope = time.slice(0,8) + '/' + region + '/s3/aws4_request'
    const headers = new Headers(initial)
    headers.set('x-amz-date',time)
    headers.set('x-amz-content-sha256',checksum)
    if (sessionToken) headers.set('x-amz-security-token',sessionToken)
    const names = ['host',...[...headers.keys()].filter(name => name.startsWith('x-amz-'))]
    const signed = names.join(';')
    const canonical = names.map(name => name + ':' +
      (name === 'host' ? url.host : headers.get(name).replace(/\s+/g,' ')) + '\n').join('')
    const request = [method,canonicalPath(url.pathname),canonicalQuery(url.searchParams),
      canonical,signed,checksum].join('\n')
    const [digest,key] = await Promise.all([
      crypto.subtle.digest('SHA-256',encoder.encode(request)),signingKey(scope)
    ])
    const signature = await sign(key,[algorithm,time,scope,hex(digest)].join('\n'))
    headers.set('authorization',algorithm + ' Credential=' + accessKeyId + '/' + scope +
      ', SignedHeaders=' + signed + ', Signature=' + hex(signature))
    signal?.throwIfAborted()
    const outgoing = new Request(url,{method,headers,body,signal,redirect:'manual'})
    return options.fetch == null ? fetch(outgoing) : options.fetch(outgoing)
  }
  return {send,bucket:() => new URL(base),object:(key,mutation) => objectURL(base,key,mutation)}
}
