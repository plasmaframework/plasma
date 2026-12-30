import type {Cookie} from './cookie.js'
import type {Middleware} from './package-router.js'
import type {Session,SessionStorage} from './session.js'

/** Install a verified session as context.session and save it on a successful response. */
export declare function session(cookie: Cookie, storage: SessionStorage): Middleware<{
  key: typeof Session
  value: Session
  property: 'session'
}>

export {}
