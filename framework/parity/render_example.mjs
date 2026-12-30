import {createRouter} from 'plasma/router'
import {Frame} from 'plasma/component'
import {jsx} from 'plasma/component/jsx-runtime'
import {csp} from 'plasma/middleware/csp'
import {render} from 'plasma/middleware/render'

export const router = createRouter({
  middleware: [
    csp({policy: ({nonce}) => ({
      defaultSrc: ["'self'"],
      scriptSrc: ["'nonce-" + nonce + "'"],
      objectSrc: ["'none'"]
    })}),
    render()
  ],
  defaultHandler(context) {
    if (context.url.pathname === '/artist') {
      return context.render(jsx('span', {children: 'Local artist'}))
    }
    if (context.url.pathname !== '/') return new Response(null, {status: 404})
    return context.render(jsx('html', {children: [
      jsx('head', {children: jsx('title', {children: 'Album'})}),
      jsx('body', {children: jsx(Frame, {src: '/artist'})})
    ]}))
  }
})
