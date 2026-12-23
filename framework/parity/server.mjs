import { createServer } from 'node:http'
import { unsafeHTML } from 'remix/component'
import { jsx } from 'remix/component/jsx-runtime'
import { render } from 'remix/middleware/render'
import { staticFiles } from 'remix/middleware/static'
import { createRequestListener } from 'remix/node-fetch-server'
import { createRouter } from 'remix/router'
import { del, get, post } from 'remix/routes'
import { loadPage, notes, weather } from './model.mjs'
import { renderPage } from './view.mjs'

const router = createRouter({
  middleware: [staticFiles('../../public', { filter: (path) => path.includes('.'), index: false })],
})

function weatherDocument(html) {
  return jsx('html', {
    lang: 'en-AU',
    children: [
      jsx('head', {
        children: [
          jsx('meta', { charset: 'utf-8' }),
          jsx('meta', { name: 'viewport', content: 'width=device-width, initial-scale=1' }),
          jsx('title', { children: 'Cirrus · Weather' }),
          jsx('link', { rel: 'stylesheet', href: '/weather.css' }),
        ],
      }),
      jsx('body', {
        children: [
          jsx('div', { innerHTML: unsafeHTML(html) }),
          jsx('script', { type: 'module', src: '/weather.js' }),
        ],
      }),
    ],
  })
}

router.map(get('/'), {
  middleware: [render()],
  async handler(context) {
    const html = renderPage(await loadPage(context.url))
    return context.render(weatherDocument(html), { headers: { 'Cache-Control': 'no-store' } })
  },
})
router.map(get('/api/weather'), ({ request }) => weather(request))
for (const method of [get, post, del]) {
  router.map(method('/api/notes'), ({ request }) => notes(request))
}

const server = createServer(createRequestListener((request) => router.fetch(request)))
// Announce the ephemeral port only after the server is listening.
server.listen(0, '127.0.0.1', () => {
  console.log(`Remix · http://127.0.0.1:${server.address().port}`)
})
