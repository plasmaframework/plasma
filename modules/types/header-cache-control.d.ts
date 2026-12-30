export interface CacheControlInit {
  maxAge?: number
  maxStale?: number
  minFresh?: number
  sMaxage?: number
  noCache?: true
  noStore?: true
  noTransform?: true
  onlyIfCached?: true
  mustRevalidate?: true
  proxyRevalidate?: true
  mustUnderstand?: true
  private?: true
  public?: true
  immutable?: true
  staleWhileRevalidate?: number
  staleIfError?: number
}
export interface CacheControl extends CacheControlInit {}
export declare class CacheControl {
  constructor(init?: string | CacheControlInit)
  toString(): string
  static from(value: string | CacheControlInit | null): CacheControl
}

export {}
