// Studio replaces this module with its browser-local adapter. Only the
// native server can mark a response private and supply a per-session token.
// The Markdown and CSV converters also use the model outside a browser.
const profile = globalThis.document?.body?.dataset
const member = profile?.folioPrivate ? profile : null
export const networked = true
export const asset = name => '/' + name
export const media = id => '/api/media/' + id
export const address = path => path
export const pathOf = url => url.pathname
export const sharing = member
  ? 'Only members of this workspace can open this link.'
  : 'Anyone who can reach this server can read and edit the whole workspace. Share links only with people you trust.'

let locked = false
function lock() {
  if (locked) return
  locked = true
  window.dispatchEvent(new Event('folio:locked'))
  document.body.replaceChildren()
  location.reload()
}

if (member) {
  window.addEventListener('pagehide', () => { document.body.hidden = true })
  window.addEventListener('pageshow', event => { if (event.persisted) lock() })
}

export async function send(url, init) {
  if (!member) return fetch(url, init)
  const headers = new Headers(init.headers)
  headers.delete('X-Folio-Name')
  // A background tab must not display a new member's reads after an
  // account switch. Bind every API call from this document to its login.
  headers.set('X-CSRF-Token', member.csrf)
  const response = await fetch(url, { ...init, headers, mode: 'same-origin', credentials: 'same-origin' })
  if (response.status === 401 || response.status === 403) lock()
  return response
}

// Reauthorise the incremental index on every poll instead of retaining
// an event subscription across expiry, logout or a role change.
export function events() {
  if (!member) return new EventSource('/api/events')
  const stream = new EventTarget()
  stream.readyState = 1
  const timer = setInterval(() => {
    if (!document.hidden) stream.dispatchEvent(new Event('changed'))
  }, 5000)
  stream.close = () => { clearInterval(timer); stream.readyState = 2 }
  queueMicrotask(() => { if (stream.readyState === 1) stream.onopen?.() })
  return stream
}
