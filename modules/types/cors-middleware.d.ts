import type {Middleware,RequestContext} from './package-router.js'

export type CorsOriginResolverResult = string | boolean | null | undefined
export interface CorsOriginResolver {
  (origin: string, context: RequestContext): CorsOriginResolverResult | Promise<CorsOriginResolverResult>
}
export type CorsOrigin = string | RegExp | readonly (string | RegExp)[] | boolean | CorsOriginResolver
export type CorsAllowedHeadersResolverResult = readonly string[] | null | undefined
export interface CorsAllowedHeadersResolver {
  (request: Request, context: RequestContext): CorsAllowedHeadersResolverResult | Promise<CorsAllowedHeadersResolverResult>
}
export interface CorsOptions {
  origin?: CorsOrigin
  methods?: readonly string[]
  allowedHeaders?: readonly string[] | CorsAllowedHeadersResolver
  exposedHeaders?: readonly string[]
  credentials?: boolean
  maxAge?: number
  preflightContinue?: boolean
  preflightStatusCode?: number
  allowPrivateNetwork?: boolean
}
export declare function cors(options?: CorsOptions): Middleware

export {}
