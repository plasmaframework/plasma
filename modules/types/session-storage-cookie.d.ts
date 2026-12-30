import type {SessionStorage} from './session.js'

/**
 * Store JSON session data in a cookie value. Use with a signed session
 * cookie. The client can read the payload and retain previously issued cookies.
 */
export declare function createCookieSessionStorage(): SessionStorage

export {}
