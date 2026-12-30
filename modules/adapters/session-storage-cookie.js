import {createSession} from './session.js'

const record = value => value != null && typeof value === 'object' && !Array.isArray(value)
const slot = value => value == null || record(value)

function payload(cookie) {
  if (!cookie || typeof cookie !== 'string') return
  let parsed
  try { parsed = JSON.parse(cookie) }
  catch { return }
  if (!record(parsed) || !Object.hasOwn(parsed,'i') || typeof parsed.i !== 'string') return
  const data = Object.hasOwn(parsed,'d') ? parsed.d : undefined
  if (data == null) return createSession(parsed.i)
  if (!Array.isArray(data)) return
  const values = data.length > 0 ? data[0] : null
  const flash = data.length > 1 ? data[1] : null
  if (slot(values) && slot(flash)) return createSession(parsed.i,[values,flash])
}

export function createCookieSessionStorage() {
  return {
    async read(cookie) { return payload(cookie) ?? createSession() },
    async save(session) {
      if (session.destroyed) return ''
      if (session.deleteId) {
        console.warn('Client-side session rotation cannot revoke a previously issued cookie')
      }
      return session.dirty ? JSON.stringify({i:session.id,d:session.data}) : null
    }
  }
}
