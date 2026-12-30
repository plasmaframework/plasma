import type { IncomingMessage, RequestListener, Server, ServerOptions, ServerResponse } from 'node:http'
import type { Http2ServerRequest, Http2ServerResponse } from 'node:http2'
import type { Server as SecureServer } from 'node:https'
import type { TlsOptions } from 'node:tls'

export interface ClientAddress {
  address: string
  family: 'IPv4' | 'IPv6'
  port: number
}
type FetchResult = Response | Promise<Response>
type RequestHandler = (request: Request) => FetchResult
export type FetchHandler = (request: Request, client: ClientAddress) => FetchResult
// A generic signature and a regular signature suppress each other's
// contextual typing until TypeScript filters by required parameter count.
// Defaults and rest parameters leave only RequestHandler as context.
// Two required parameters remove the short signature, exposing FetchHandler.
// Keep FetchHandler last in each intersection for wrappers using apply.
type ContextualHandler<Extra extends [] | [ClientAddress]> =
  (<R extends Request>(request: R, ...extra: Extra) => FetchResult) & FetchHandler
type Callback = ContextualHandler<[]> | ContextualHandler<[ClientAddress]> | RequestHandler
export type ErrorHandler = (error: unknown) => Response | void | Promise<Response | void>
export interface RequestOptions {
  host?: string
  /** HTTP or HTTPS, optionally ending with a colon. Empty selects the default. */
  protocol?: string
  trustProxy?: boolean
}
type Arity = 1 | 2 | undefined
type HandlerFor<N extends Arity> = [N] extends [undefined] ? Callback :
  [N] extends [1] ? RequestHandler : [N] extends [2] ? FetchHandler :
  RequestHandler & FetchHandler
export interface RequestListenerOptions<N extends Arity = undefined> extends RequestOptions {
  onError?: ErrorHandler
  /** Leave unset to use JavaScript function length. 1 passes just the request.
   * 2 passes the peer even to a rest tuple. With trustProxy enabled the address
   * can come from forwarding headers. */
  handlerArity?: N
}
type Incoming = IncomingMessage | Http2ServerRequest
type Outgoing = ServerResponse | Http2ServerResponse
export function createHeaders(req: Incoming): Headers
export function createRequest(req: Incoming, res: Outgoing, options?: RequestOptions): Request
export function sendResponse(res: Outgoing, response: Response): Promise<void>
type Http2Listener = (req: Http2ServerRequest, res: Http2ServerResponse) => void
type ListenerArgs = Parameters<RequestListener> | Parameters<Http2Listener>
// Parameters<T> uses the last signature. Keep HTTP/1 there for ordinary
// wrappers, while forwarding a complete pair from either Node protocol.
type NodeListener = Http2Listener & RequestListener & {
  call(thisArg: unknown, ...args: ListenerArgs): void
  apply(thisArg: unknown, args: ListenerArgs): void
  bind(thisArg: unknown): NodeListener
  bind(thisArg: unknown, req: IncomingMessage): (res: Parameters<RequestListener>[1]) => void
  bind(thisArg: unknown, req: Http2ServerRequest): (res: Http2ServerResponse) => void
  bind(thisArg: unknown, ...args: ListenerArgs): () => void
}
export function createRequestListener<N extends Arity = undefined>(
  handler: HandlerFor<N>, options?: RequestListenerOptions<N>
): NodeListener

export class FastResponse extends Response {
  json(): Promise<unknown>
  static json(data: unknown, init?: ResponseInit): FastResponse
  static redirect(url: string | URL, status?: number): FastResponse
}

export interface ServeOptions<N extends Arity = undefined> extends Omit<RequestListenerOptions<N>, 'host'> {
  fetch: HandlerFor<N>
  port?: number
  hostname?: string
  tls?: TlsOptions
  serverOptions?: ServerOptions
}
export interface FetchServer<S extends Server | SecureServer = Server | SecureServer> {
  readonly server: S
  readonly port: number
  readonly hostname: string
  readonly url: URL
  readonly protocol: S extends SecureServer ? 'https' : 'http'
  readonly pendingRequests: number
  stop(force?: boolean): Promise<void>
  closeIdleConnections(): void
  ref(): void
  unref(): void
  [Symbol.asyncDispose](): Promise<void>
}
export function serve<N extends Arity = undefined>(options: ServeOptions<N> & {tls: TlsOptions}): Promise<FetchServer<SecureServer>>
export function serve<N extends Arity = undefined>(options: ServeOptions<N> & {tls?: undefined}): Promise<FetchServer<Server>>
export function serve<N extends Arity = undefined>(options: ServeOptions<N>): Promise<FetchServer>

export {}
