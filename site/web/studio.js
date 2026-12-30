import { openStudio } from './studio-store.js'

// Static deployment of the Folio UI. Only the committed fixture comes from
// the network. Fragment links keep the page ID out of HTTP requests.
export const networked = false
export const asset = name => '/studio/' + name
export const sharing = 'This link opens a page in this browser’s demo. Other devices get their own sample data. Run the native app to share edits.'
export const address = path => '/studio/' + (path === '/' ? '' : '#' + path)
export const pathOf = url => url.pathname === '/studio/' ? url.hash.slice(1) || '/' : url.pathname
export const media = id => studio?.images.get(id) || asset('folio.svg')

let studio, opening
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('plasma-folio-studio') : null

async function open() {
  const response = await fetch(asset('seed.json'), { redirect: 'error' })
  if (!response.ok) throw Error('Cannot load the sample pages. Try reloading.')
  const seed = await response.json()
  try {
    studio = await openStudio(seed)
  } catch {
    throw Error('Allow local site storage to try Folio, or download the app from the tutorial.')
  }
  document.querySelector('#reset-demo').disabled = false
  return studio
}

export function events() {
  const stream = new EventTarget()
  const receive = ({ data }) => {
    if (data.space !== studio.space) return
    if (data.type === 'reset') {
      document.querySelector('#elsewhere').showModal()
      return
    }
    stream.dispatchEvent(new MessageEvent(data.type, { data: JSON.stringify({ id: data.id }) }))
  }
  channel?.addEventListener('message', receive)
  stream.close = () => channel?.removeEventListener('message', receive)
  queueMicrotask(() => stream.onopen?.())
  return stream
}

export async function send(path, { method = 'GET', body, headers, signal } = {}) {
  const url = new URL(path, location.href)
  if (url.origin !== location.origin || !url.pathname.startsWith('/api/') ||
      !['GET', 'POST'].includes(method) || (method === 'POST') !== (body !== undefined))
    return Response.json({ error: 'Invalid studio request.' }, { status: 400 })
  try {
    const store = await (opening ??= open())
    signal?.throwIfAborted()
    const input = typeof body === 'string' ? JSON.parse(body) : body
    const name = decodeURIComponent(new Headers(headers).get('X-Folio-Name') || 'Guest')
    const result = await store.request(url, input, name)
    if (method === 'POST') {
      const discussion = /^\/api\/pages\/([^/]+)\/comments/.exec(url.pathname)
      channel?.postMessage({ space: store.space, type: discussion ? 'discussion' : 'changed', id: discussion?.[1] })
    }
    return Response.json(result)
  } catch (error) {
    if (signal?.aborted) throw signal.reason
    const message = error.name === 'QuotaExceededError' ? 'Browser storage is full. Export your work before resetting.' :
      error.message || 'Could not save to this browser.'
    return Response.json(error.latest || { error: message }, { status: error.status || 500 })
  }
}

const reset = document.querySelector('#reset-studio')
// Delegate from the bar so WebKit also sends a click for a tap on its
// plain text. The open menu then receives the same outside click as a mouse.
document.querySelector('.demo-bar').addEventListener('click', event => {
  if (event.target.closest('#reset-demo:enabled')) reset.showModal()
})
document.querySelector('#confirm-reset').onclick = async event => {
  event.preventDefault()
  const button = event.currentTarget
  button.disabled = true
  try {
    await studio.reset()
    channel?.postMessage({ type: 'reset', space: studio.space })
    history.replaceState(null, '', '/studio/')
    location.reload()
  } catch {
    button.disabled = false
    reset.querySelector('[role=status]').textContent = 'Could not reset this demo. Reload the page and try again.'
  }
}
