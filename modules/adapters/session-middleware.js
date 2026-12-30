import {Session} from './session.js'
import {restore} from './session-state.js'

function unexpired(text) {
  if (!text) return null
  let data
  try { data = JSON.parse(text) }
  catch { return null }
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      !Object.hasOwn(data,'value') || typeof data.value !== 'string' ||
      !Object.hasOwn(data,'expires') || !Number.isFinite(data.expires)) return null
  return data.expires > Date.now() ? data.value : null
}

export function session(cookie,storage) {
  if (!cookie.signed) throw new Error('Session cookie must be signed')
  const {maxAge,expires} = cookie
  const expiring = maxAge != null || expires != null
  const fixed = expires == null ? undefined : Math.floor(expires.getTime()/1000)*1000
  if ((maxAge != null && (!Number.isFinite(maxAge) || !Number.isFinite(maxAge*1000))) ||
      (expires != null && !Number.isFinite(fixed))) throw new TypeError('Invalid session lifetime')
  if (cookie.httpOnly === false) {
    console.warn('Session cookie "' + cookie.name + '" is configured with httpOnly: false and may be accessible to client-side JavaScript.')
  }
  return async (context,next) => {
    if (context.has(Session)) throw new Error('Existing session found, refusing to overwrite')
    const decoded = await cookie.parse(context.headers.get('Cookie'))
    const value = expiring ? unexpired(decoded) : decoded
    const current = await storage.read(value)
    if (value && current.id === value) restore(current,value)
    context.set(Session,current,{property:'session'})
    const response = await next()
    if (context.get(Session) !== current) {
      throw new Error('Cannot save session that was initialized by another middleware/handler')
    }
    let saved = await storage.save(current)
    if (saved == null) return response
    if (expiring && saved !== '') {
      const deadline = maxAge == null ? fixed : Date.now() + maxAge*1000
      saved = JSON.stringify({value:saved,expires:deadline})
    }
    const result = new Response(response.body,response)
    result.headers.append('Set-Cookie',await cookie.serialize(saved,{
      httpOnly:cookie.httpOnly ?? true,
      secure:cookie.secure ?? context.url.protocol === 'https:'
    }))
    return result
  }
}
