import type {AnyParams,ContextEntries,Middleware,RequestContext,RequestMethod} from './package-router.js'

type Context = RequestContext<AnyParams,ContextEntries>
export type CsrfOriginResolverResult = boolean | null | undefined
export interface CsrfOriginResolver {
  (origin: string, context: Context): CsrfOriginResolverResult | Promise<CsrfOriginResolverResult>
}
export type CsrfOrigin = string | RegExp | readonly (string | RegExp)[] | CsrfOriginResolver
export type CsrfTokenResolverResult = string | null | undefined
export interface CsrfTokenResolver {
  (context: Context): CsrfTokenResolverResult | Promise<CsrfTokenResolverResult>
}
export type CsrfFailureReason = 'invalid-origin' | 'missing-token' | 'invalid-token'
export interface CsrfOptions {
  tokenKey?: string
  fieldName?: string
  headerNames?: readonly string[]
  safeMethods?: readonly RequestMethod[]
  origin?: CsrfOrigin
  allowMissingOrigin?: boolean
  value?: CsrfTokenResolver
  onError?: (reason: CsrfFailureReason, context: Context) => Response | Promise<Response>
}
/** Install after session() and any form parser. Neither helper reads the request body. */
export declare function csrf(options?: CsrfOptions): Middleware
export declare function getCsrfToken(context: Context, tokenKey?: string): string
export {}
