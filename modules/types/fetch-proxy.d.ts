export interface FetchProxyOptions {
  /** Preserve forwarding metadata supplied by a trusted upstream proxy.
   * With xForwardedHeaders true, rebuild the authority and keep extension fields.
   * Only select this after sanitising the headers at the network boundary.
   */
  compatibility?: 'remix-3.5.0'
  /** A Fetch transport that honours redirects, abort signals and decoded response bodies. */
  fetch?: typeof globalThis.fetch
  /** Defaults to manual unless the input requests error. Per-call redirect wins. */
  redirect?: RequestRedirect
  /** Rewrite existing upstream cookie domains to the public host. Defaults to true. */
  rewriteCookieDomain?: boolean
  /** Remove the target path prefix on path boundaries. Defaults to true. */
  rewriteCookiePath?: boolean
  /**
   * By default, omission strips Forwarded and X-Forwarded-* fields. True generates
   * protocol, host and port from the public origin. Explicit false preserves
   * existing forwarding fields for trusted callers only.
   */
  xForwardedHeaders?: boolean
  /**
   * Trusted HTTP(S) origin for forwarded fields and cookie domain rewrites.
   * Set this when the request URL may contain an untrusted host. Defaults
   * to the request URL's origin.
   */
  publicOrigin?: string | URL
}

export interface FetchProxy {
  (input: URL | RequestInfo, init?: RequestInit): Promise<Response>
}

/**
 * Forward to a fixed, credential-free HTTP(S) target. Cookies and authorisation
 * can travel upstream, so use a trusted target and trusted redirect destinations.
 */
export declare function createFetchProxy(target: string | URL, options?: FetchProxyOptions): FetchProxy

export {}
