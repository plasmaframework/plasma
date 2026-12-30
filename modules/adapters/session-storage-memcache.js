import {createHash} from 'node:crypto'
import {createConnection} from 'node:net'
import {remoteSessions} from './session-remote.js'

const end = Buffer.from('\r\nEND\r\n')
const decode = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true})
const invalid = () => Error('Invalid Memcache response')

function address(server) {
  let url
  try { url = new URL('memcache://' + server) } catch {}
  if (!url?.hostname || url.username || url.password || (url.pathname && url.pathname !== '/') ||
      url.search || url.hash || url.port === '0' || typeof server !== 'string' || /[\x00-\x20]/.test(server)) {
    throw TypeError('Expected Memcache host[:port]')
  }
  return {host:url.hostname.replace(/^\[|\]$/g,''),port:Number(url.port || 11211)}
}

// Use one text-protocol command per connection. Bound the status line,
// then count bytes instead of scanning the body for a sentinel. Keep
// fragments until they arrive rather than allocating a peer-supplied size.
async function exchange(server, command, key) {
  const socket = createConnection(server)
  socket.setNoDelay(true)
  socket.setTimeout(5000,()=>socket.destroy(Error('Timed out waiting for Memcache response')))
  try {
    socket.write(command)
    let header = Buffer.alloc(0), remaining, length = 0
    const parts = []
    for await (let chunk of socket) {
      if (remaining === undefined) {
        if (header.length) chunk = Buffer.concat([header,chunk])
        const split = chunk.indexOf('\r\n')
        if (split < 0) {
          if (chunk.length > 1024) throw invalid()
          header = chunk
          continue
        }
        if (split > 1024) throw invalid()
        const line = decode.decode(chunk.subarray(0,split))
        chunk = chunk.subarray(split+2)
        if (key === undefined || line === 'END') {
          if (chunk.length) throw invalid()
          return key === undefined ? line : null
        }
        const value = /^VALUE (\S+) \d+ (\d+)$/.exec(line)
        if (!value || value[1] !== key) throw invalid()
        length = Number(value[2])
        if (!Number.isSafeInteger(length) || length > 1024 ** 3) throw invalid()
        remaining = length + end.length
      }
      remaining -= chunk.length
      if (remaining < 0) throw invalid()
      if (chunk.length) parts.push(chunk)
      if (!remaining) {
        const bytes = parts.length === 1 ? parts[0] : Buffer.concat(parts)
        if (!bytes.subarray(length).equals(end)) throw invalid()
        return decode.decode(bytes.subarray(0,length))
      }
    }
    throw Error('Memcache server closed the connection before response completed')
  } finally { socket.destroy() }
}

export function createMemcacheSessionStorage(server, options) {
  const endpoint = address(server)
  const {keyPrefix,ttlSeconds,useUnknownIds} = {__proto__:null,...options}
  const prefix = keyPrefix ?? 'remix:session:'
  const ttl = ttlSeconds ?? 0
  if (typeof prefix !== 'string' || !/^[\x21-\x7e]{0,186}$/.test(prefix)) throw TypeError('Invalid Memcache keyPrefix')
  if (!Number.isSafeInteger(ttl) || ttl < 0) throw TypeError('Memcache ttlSeconds must be a non-negative integer')
  const keyFor = id => prefix + createHash('sha256').update(id).digest('hex')
  return remoteSessions(useUnknownIds === true, {
    async load(id) {
      const key = keyFor(id)
      const text = await exchange(endpoint,'get ' + key + '\r\n',key)
      if (text == null) return
      try { return JSON.parse(text) }
      catch { throw Error('Failed to parse Memcache session data') }
    },
    async remove(id) {
      const line = await exchange(endpoint,'delete ' + keyFor(id) + '\r\n')
      if (line !== 'DELETED' && line !== 'NOT_FOUND') throw Error('Memcache delete failed')
    },
    async write(id,data,existingOnly) {
      const expires = ttl > 2592000 ? Math.floor(Date.now()/1000) + ttl : ttl
      if (expires > 0xffffffff) throw RangeError('Memcache expiry exceeds the protocol limit')
      const verb = existingOnly ? 'replace' : 'set'
      const header = [verb,keyFor(id),0,expires,Buffer.byteLength(data)].join(' ')
      const line = await exchange(endpoint,header + '\r\n' + data + '\r\n')
      if (existingOnly && line === 'NOT_STORED') return false
      if (line !== 'STORED') throw Error('Memcache ' + verb + ' failed')
      return true
    }
  })
}
