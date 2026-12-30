import type { Middleware } from './package-router.js'

export interface MethodOverrideOptions {
  /** FormData field to inspect. Defaults to _method. */
  fieldName?: string
}

/** Install after middleware that stores FormData in the request context. */
export declare function methodOverride(options?: MethodOverrideOptions): Middleware

export {}
