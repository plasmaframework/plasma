import {createRouter} from 'plasma/router'
import {createCookie} from 'plasma/cookie'
import {session} from 'plasma/middleware/session'
import {cop} from 'plasma/middleware/cop'
import {cors} from 'plasma/middleware/cors'
import {csrf, getCsrfToken} from 'plasma/middleware/csrf'
import {logger} from 'plasma/middleware/logger'
import {createTerminal} from 'plasma/terminal'

export function albumApp(secrets, storage, terminal = createTerminal()) {
  const cookie = createCookie('__Host-albums', {secrets, secure: true})
  const app = createRouter({middleware: [
    logger({format: '%method %pathname %status', colors: false,
      log: message => terminal.writeLine(message)}),
    cors({origin: 'https://albums.example', credentials: true}),
    cop(),
    session(cookie, storage),
    csrf({allowMissingOrigin: false})
  ]})
  app.get('/token', ctx => new Response(getCsrfToken(ctx), {
    headers: {'Cache-Control': 'no-store'}
  }))
  app.post('/favourite', ctx => {
    ctx.session.set('favourite', true)
    return new Response(null, {status: 204})
  })
  return app
}
