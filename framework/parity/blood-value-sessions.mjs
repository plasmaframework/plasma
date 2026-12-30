// Development oracle. Only the generated native consumer writes the candidate files.
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createRedisSessionStorage } from 'remix/session-storage/redis'
import { createMemcacheSessionStorage } from 'remix/session-storage/memcache'
import { Session, createSession, createSessionId } from 'remix/session'
import { createCookieSessionStorage } from 'remix/session-storage/cookie'
import { createFsSessionStorage } from 'remix/session-storage/fs'
import { createMemorySessionStorage } from 'remix/session-storage/memory'

// redis-cli speaks to a loopback instance created by session_caches.py.
// The pinned adapter supplies the key, record and choice of expiry operation.
function redis({port, split}) {
  function call(...args) {
    let output = execFileSync('redis-cli', ['-h', '127.0.0.1', '-p', String(port), '--json', ...args.map(String)],
      {encoding: 'utf8', timeout: 3000})
    return JSON.parse(output)
  }
  return {
    get: key => call('GET', key),
    set: (key, value) => call('SET', key, value),
    del: key => call('DEL', key),
    expire: (key, ttl) => call('EXPIRE', key, ttl),
    ...(!split && { setEx: (key, ttl, value) => call('SETEX', key, ttl, value) }),
  }
}

async function exercise(row) {
  let options = { useUnknownIds: row.keep }
  let store = row.store === 'redis' ? createRedisSessionStorage(redis(row.cache),
      {...options, keyPrefix: row.cache.prefix, ttl: row.cache.ttl})
    : row.store === 'memcache' ? createMemcacheSessionStorage('127.0.0.1:' + row.cache.port,
      {...options, keyPrefix: row.cache.prefix, ttlSeconds: row.cache.ttl})
    : row.store === 'cookie' ? createCookieSessionStorage()
    : row.store === 'files' ? createFsSessionStorage(row.root, options)
    : createMemorySessionStorage(options)
  let wire = row.first
  let s = row.initial ? createSession(wire ?? 'trusted', row.initial) : await store.read(wire)
  let snapshot = (key, saved = null, error = null) => ({
    id: s.id, deleted: s.deleteId ?? null, dead: s.destroyed, dirty: s.dirty, size: s.size, data: s.data,
    has: s.has(key), found: s.get(key) !== undefined, value: s.get(key) ?? null, saved, error,
  })
  let states = [snapshot('notice')]
  let warnings = 0
  let warn = console.warn
  console.warn = () => { warnings++ }
  try {
    for (let {kind, key, item} of row.operations) {
      let saved = null, error = null
      try {
        switch (kind) {
          case 'set': s.set(key, item); break
          case 'unset': s.unset(key); break
          case 'flash': s.flash(key, item); break
          case 'keep': s.regenerateId(); break
          case 'rotate': s.regenerateId(true); break
          case 'destroy': s.destroy(); break
          case 'save': saved = await store.save(s); wire = saved ?? wire; break
          case 'read': s = await store.read(wire); break
          case 'original': s = await store.read(row.first); break
          case 'new': s = new Session(createSessionId()); break
        }
      } catch (cause) {
        error = cause.message
      }
      states.push(snapshot(key, saved, error))
    }
  } finally {
    console.warn = warn
  }
  return { states, warnings }
}

let results = []
for (let row of JSON.parse(readFileSync(0, 'utf8'))) {
  try {
    results.push(await exercise(row))
  } catch (error) {
    if (!row.expectFailure) throw error
    results.push({ rejected: true })
  }
}
process.stdout.write(JSON.stringify(results))
