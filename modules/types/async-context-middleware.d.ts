import type { AsyncRequestContext, Middleware } from './package-router.js'

export type { AsyncRequestContext }

/** Make this request's context available to downstream asynchronous work. */
export declare function asyncContext(): Middleware
/** Throws outside a call scoped by asyncContext(). */
export declare function getContext(): AsyncRequestContext

export {}
