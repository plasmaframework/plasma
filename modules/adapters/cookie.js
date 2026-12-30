import {Cookie as RequestCookies} from './header-cookie.js'
import {SetCookie} from './header-set-cookie.js'

const utf8 = new TextEncoder()
const decoder = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true})
const token = /^[\w!#$%&'*+.^\x60|~-]+$/
const sites = {lax:'Lax',strict:'Strict',none:'None'}

function bytes(text) {
  const raw = atob(text)
  const output = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i)
  return output
}

function base64(data) {
  let raw = ''
  for (let i = 0; i < data.length; i += 8192) raw += String.fromCharCode(...data.subarray(i,i+8192))
  return btoa(raw)
}

function encodeText(text) {
  // TextEncoder would silently replace an unpaired surrogate.
  if (!text.isWellFormed()) throw new URIError('URI malformed')
  return base64(utf8.encode(text))
}

function decodeText(text) { return decoder.decode(bytes(text)) }

function keyLoader(secret) {
  if (typeof secret !== 'string' || !secret) throw new TypeError('Expected a non-empty cookie signing key')
  let key
  return () => key ??= globalThis.crypto.subtle.importKey(
    'raw',utf8.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']
  )
}

async function verify(text,keys) {
  const split = text.lastIndexOf('.')
  if (split < 0) return null
  const value = text.slice(0,split)
  let signature
  try { signature = bytes(text.slice(split+1)) }
  catch { return null }
  const input = utf8.encode(value)
  for (const key of keys) {
    if (await globalThis.crypto.subtle.verify('HMAC',await key(),signature,input)) return value
  }
  return null
}

function attributes(props) {
  for (const value of [props.domain,props.path]) {
    if (value != null && (typeof value !== 'string' || /[;\x00-\x1f\x7f]/.test(value))) {
      throw new TypeError('Invalid cookie attribute')
    }
  }
  if (props.sameSite != null) {
    const site = props.sameSite.toLowerCase()
    if (!Object.hasOwn(sites,site)) throw new TypeError('Invalid SameSite')
    props.sameSite = sites[site]
  }
  if (props.partitioned) props.secure = true
  return props
}

export class Cookie {
  #name
  #properties
  #encode
  #decode
  #keys

  constructor(name,options) {
    if (typeof name !== 'string' || !token.test(name)) throw new TypeError('Invalid cookie name')
    const {secrets = [],encode = encodeText,decode = decodeText,domain,expires,httpOnly,maxAge,
      partitioned,path = '/',sameSite = 'Lax',secure} = {__proto__:null,...options}
    if (!Array.isArray(secrets)) throw new TypeError('Expected an array of cookie signing keys')
    this.#name = name
    this.#properties = attributes({domain,expires:expires == null ? undefined : new Date(expires.getTime()),
      httpOnly,maxAge,partitioned,path,sameSite,secure})
    this.#encode = encode
    this.#decode = decode
    // Copy the key list so a caller cannot accidentally disable signing
    // after the session middleware has checked its configuration.
    this.#keys = Array.from(secrets,keyLoader)
  }

  get domain() { return this.#properties.domain }
  get expires() {
    const date = this.#properties.expires
    return date && new Date(date.getTime())
  }
  get httpOnly() { return this.#properties.httpOnly }
  get maxAge() { return this.#properties.maxAge }
  get name() { return this.#name }

  async parse(headerValue) {
    if (!headerValue) return null
    const value = new RequestCookies(headerValue).get(this.#name)
    if (!value) return value
    const raw = this.#keys.length ? await verify(value,this.#keys) : value
    if (raw == null) return null
    const decode = this.#decode
    try { return decode(raw) }
    catch { return null }
  }

  get partitioned() { return this.#properties.partitioned ?? false }
  get path() { return this.#properties.path }
  get sameSite() { return this.#properties.sameSite }
  get secure() { return this.#properties.secure }

  async serialize(value,props) {
    const options = attributes({...this.#properties,...props})
    let output = ''
    if (value !== '') {
      const encode = this.#encode
      output = encode(value)
      if (typeof output !== 'string' || /[\x00-\x1f\x7f]/.test(output)) throw new TypeError('Invalid encoded cookie value')
      if (this.#keys.length) {
        const key = await this.#keys[0]()
        const signature = await globalThis.crypto.subtle.sign('HMAC',key,utf8.encode(output))
        output += '.' + base64(new Uint8Array(signature)).replace(/=+$/,'')
      }
    }
    const header = new SetCookie({...options,name:this.#name,value:output}).toString()
    if (/[\x00-\x1f\x7f]/.test(header)) throw new TypeError('Invalid Set-Cookie header')
    return header
  }

  get signed() { return this.#keys.length !== 0 }
}

export function createCookie(name,options) { return new Cookie(name,options) }
