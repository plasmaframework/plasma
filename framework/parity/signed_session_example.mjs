import {createCookie} from 'plasma/cookie'
import {createCookieSessionStorage} from 'plasma/session-storage/cookie'
import {session} from 'plasma/middleware/session'
import {createRouter} from 'plasma/router'

export function preferences(secrets) {
  const cookie = createCookie('__Host-prefs', {
    secrets, secure: true, path: '/', maxAge: 3600
  })
  const app = createRouter({middleware: [session(cookie, createCookieSessionStorage())]})
  app.get('/language', ({session}) => {
    const language = session.get('language') ?? 'en-AU'
    if (!session.has('language')) session.set('language', language)
    return Response.json({language})
  })
  return app
}
