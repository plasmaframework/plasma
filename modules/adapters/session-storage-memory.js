import {createSession} from './session.js'
import {updating} from './session-state.js'

// structuredClone gives ordinary objects an independent snapshot, but the
// bytes of shared buffers still alias the caller's memory. Check the clone
// once on write, without calling application getters a second time.
function snapshot(data) {
  const copy = structuredClone(data)
  if (typeof SharedArrayBuffer === 'undefined') return copy
  const pending = [copy], seen = new Set()
  const Memory = globalThis.WebAssembly?.Memory
  while (pending.length) {
    const value = pending.pop()
    if (value === null || typeof value !== 'object' || seen.has(value)) continue
    seen.add(value)
    const view = ArrayBuffer.isView(value) || (Memory && value instanceof Memory)
    if ((view ? value.buffer : value) instanceof SharedArrayBuffer) {
      throw new DOMException('Session data cannot contain shared memory','DataCloneError')
    }
    if (view) continue
    if (value instanceof Map) {
      for (const [key,item] of value) pending.push(key,item)
    } else if (value instanceof Set) {
      for (const item of value) pending.push(item)
    } else if (value instanceof Error) {
      pending.push(value.cause,value.errors)
    } else {
      for (const item of Object.values(value)) pending.push(item)
    }
  }
  return copy
}

/** Process-local records for development and tests. Each request owns its snapshot. */
export function createMemorySessionStorage(options) {
  const reuse = options != null && Object.hasOwn(options,'useUnknownIds') && options.useUnknownIds === true
  const records = new Map()
  return {
    async read(cookie) {
      if (typeof cookie !== 'string' || cookie === '') return createSession()
      const stored = records.get(cookie)
      if (stored) return createSession(cookie,structuredClone(stored))
      return reuse ? createSession(cookie) : createSession()
    },
    async save(session) {
      const previous = session.deleteId
      // Snapshot before deleting on rotation. A non-cloneable value must
      // leave the old record intact so the application can handle the error.
      const data = !session.destroyed && session.dirty ? snapshot(session.data) : null
      if (!reuse && updating(session) && !records.has(session.id)) return null
      if (previous) records.delete(previous)
      if (session.destroyed) {
        records.delete(session.id)
        return ''
      }
      if (!data) return null
      records.set(session.id,data)
      return session.id
    }
  }
}
