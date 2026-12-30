import type {Middleware,RequestContext} from './package-router.js'

export type CopFailureReason = 'cross-origin-request' | 'cross-origin-request-from-old-browser'
export interface CopDenyHandler {
  (reason: CopFailureReason, context: RequestContext): Response | Promise<Response>
}
export interface CopOptions {
  trustedOrigins?: readonly string[]
  /** Explicit path exemptions. A trailing slash also matches descendants. */
  insecureBypassPatterns?: readonly string[]
  onDeny?: CopDenyHandler
}
export declare function cop(options?: CopOptions): Middleware

export {}
