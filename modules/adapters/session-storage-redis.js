import {remoteSessions} from './session-remote.js'

const missingExpiry = () => Error('Redis client must implement setEx() or expire() when ttl is configured')

export function createRedisSessionStorage(client, options) {
  const {keyPrefix,ttl,useUnknownIds} = {__proto__:null,...options}
  const prefix = keyPrefix ?? 'session:'
  if (typeof prefix !== 'string' || !prefix.isWellFormed()) throw TypeError('Invalid Redis key prefix')
  if (ttl != null && !Number.isFinite(ttl)) throw TypeError('Invalid Redis TTL')
  const seconds = ttl == null ? undefined : Math.max(1,Math.floor(ttl))
  if (seconds != null && !Number.isSafeInteger(seconds)) throw RangeError('Invalid Redis TTL')
  if (seconds != null && typeof client.setEx !== 'function' && typeof client.expire !== 'function') {
    throw missingExpiry()
  }
  return remoteSessions(useUnknownIds === true, {
    async load(id) {
      const raw = await client.get(prefix + id)
      if (raw == null) return
      const record = JSON.parse(raw)
      // The Redis store treats a stored JSON null as an empty record.
      return record ?? []
    },
    remove(id) { return client.del(prefix + id) },
    async write(id,value,existingOnly) {
      const key = prefix + id
      if (existingOnly && typeof client.updateSession === 'function') {
        return await client.updateSession(key,value,seconds) === true
      }
      if (seconds === undefined) await client.set(key,value)
      else if (typeof client.setEx === 'function') await client.setEx(key,seconds,value)
      else {
        const expire = client.expire
        if (typeof expire !== 'function') throw missingExpiry()
        await client.set(key,value)
        await expire.call(client,key,seconds)
      }
      return true
    }
  })
}
