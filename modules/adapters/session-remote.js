import {createSession} from './session.js'
import {updating} from './session-state.js'

function validId(id) {
  if (typeof id !== 'string' || !id.isWellFormed()) throw new TypeError('Expected a Unicode session ID')
  return id
}

// The adapters own key construction and conditional writes. Snapshot the
// new record before awaiting deletion, including JSON serialisation errors.
export function remoteSessions(reuse, backend) {
  return {
    async read(cookie) {
      if (typeof cookie !== 'string' || !cookie) return createSession()
      const value = await backend.load(validId(cookie))
      if (value != null) return createSession(cookie,value)
      return reuse ? createSession(cookie) : createSession()
    },
    async save(session) {
      const {id,deleteId,destroyed,dirty} = session
      const existingOnly = !reuse && updating(session)
      const data = dirty && !destroyed ? JSON.stringify(session.data) : undefined
      validId(id)
      if (deleteId) await backend.remove(validId(deleteId))
      if (destroyed) {
        await backend.remove(id)
        return ''
      }
      if (!dirty) return null
      return await backend.write(id,data,existingOnly) ? id : null
    }
  }
}
