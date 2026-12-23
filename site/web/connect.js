// Only the optional review build has a companion Cirrus server.
// Keep the current host so the same static pages work on LAN and loopback.
const port = document.querySelector('meta[name=cirrus-port]')?.content
if (port && /^https?:$/.test(location.protocol)) {
  const app = new URL('/', location.href)
  app.port = port
  for (const link of document.querySelectorAll('[data-cirrus]')) {
    link.href = app.href
    link.hidden = false
  }
}
