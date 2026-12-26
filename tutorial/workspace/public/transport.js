// The native app uses same-origin HTTP, server events and real page URLs.
// Keep document links in the portable /p/id format, even on other hosts.
export const networked = true
export const send = (url, init) => fetch(url, init)
export const events = () => new EventSource('/api/events')
export const asset = name => '/' + name
export const media = id => '/api/media/' + id
export const address = path => path
export const pathOf = url => url.pathname
export const sharing = 'Anyone who can reach this server can read and edit the whole workspace. Share links only with people you trust.'
