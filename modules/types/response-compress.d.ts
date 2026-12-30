import type { BrotliOptions, ZlibOptions } from 'node:zlib'

/** Content codings in server preference order. Identity is a fallback. */
export type Encoding = 'br' | 'gzip' | 'deflate'

export interface CompressResponseOptions {
  /** Minimum declared content length in bytes. Defaults to 1024 when a length is present. */
  threshold?: number
  /** Defaults to Brotli, gzip and deflate. An empty list disables negotiation. */
  encodings?: Encoding[]
  /** HTML and event streams default to Z_SYNC_FLUSH. */
  zlib?: ZlibOptions
  /** HTML and event streams default to BROTLI_OPERATION_FLUSH. */
  brotli?: BrotliOptions
}

/** Negotiate the response coding, returning a streaming body or a 406 if identity is refused. */
export declare function compressResponse(
  response: Response, request: Request, options?: CompressResponseOptions
): Promise<Response>

export {}
