import type {ContextKey,Middleware,RequestContext} from './package-router.js'
import type {Session} from './session.js'

export interface AuthFailure {
  method?: string
  code: 'missing_credentials' | 'invalid_credentials'
  message: string
  challenge?: string
}
export interface GoodAuth<T = unknown> {
  ok: true
  identity: T
  method: string
}
export interface BadAuth {
  ok: false
  error?: AuthFailure
}
export type AuthState<T = unknown> = GoodAuth<T> | BadAuth
export declare const Auth: ContextKey<AuthState>

export interface AuthSchemeSuccess<T = unknown> {
  status: 'success'
  identity: T
}
export interface AuthSchemeFailure {
  status: 'failure'
  code?: AuthFailure['code']
  message?: string
  challenge?: string
}
export type AuthSchemeResult<T = unknown> = AuthSchemeSuccess<T> | AuthSchemeFailure
export type AuthSchemeAuthenticateResult<T = unknown> = AuthSchemeResult<T> | null | undefined | void
type Awaitable<T> = T | Promise<T>
export interface AuthScheme<T = unknown> {
  name: string
  /** Return null or undefined to try another scheme. Rejection stops the chain. */
  authenticate(context: RequestContext): Awaitable<AuthSchemeAuthenticateResult<T>>
}
type Schemes = readonly AuthScheme<any>[]
type Identity<S> = S extends AuthScheme<infer T> ? T : never
type Install<State> = Middleware<{key: typeof Auth, value: State, property: 'auth'}>
export interface AuthOptions<S extends Schemes = AuthScheme<any>[]> {
  schemes: readonly [...S]
}
export declare function auth<S extends Schemes>(options: AuthOptions<S>): Install<AuthState<Identity<S[number]>>>
export interface RequireAuthOptions {
  onFailure?: (context: RequestContext, auth: BadAuth) => Awaitable<Response>
}
export declare function requireAuth<T = unknown>(options?: RequireAuthOptions): Install<GoodAuth<T>>

export interface APIAuthSchemeOptions<T> {
  name?: string
  headerName?: string
  verify(key: string, context: RequestContext): Awaitable<T | null>
}
export interface BearerTokenAuthSchemeOptions<T> extends APIAuthSchemeOptions<T> {
  scheme?: string
  challenge?: string
}
export interface SessionAuthSchemeOptions<T,V = unknown> {
  name?: string
  read(session: Session, context: RequestContext): V | null | undefined
  verify(value: V, context: RequestContext): Awaitable<T | null>
  invalidate?(session: Session, context: RequestContext): Awaitable<void>
  code?: AuthFailure['code']
  message?: string
}
export declare function createAPIAuthScheme<T>(options: APIAuthSchemeOptions<T>): AuthScheme<T>
export declare function createBearerTokenAuthScheme<T>(options: BearerTokenAuthSchemeOptions<T>): AuthScheme<T>
export declare function createSessionAuthScheme<T,V = unknown>(options: SessionAuthSchemeOptions<T,V>): AuthScheme<T>

export {}
