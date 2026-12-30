import type { Middleware } from './package-router.js'
import type { CompressResponseOptions } from './response-compress.js'

type Setting<K extends keyof CompressResponseOptions> =
  NonNullable<CompressResponseOptions[K]> | ((response: Response) => NonNullable<CompressResponseOptions[K]>)

export interface CompressionOptions {
  /** Minimum declared body size in bytes. Defaults to 1024. */
  threshold?: number
  /** Replace the default MIME registry check. Receives the type without parameters. */
  filterMediaType?: (mediaType: string) => boolean
  /** Server preference order, optionally selected per response. */
  encodings?: Setting<'encodings'>
  zlib?: Setting<'zlib'>
  brotli?: Setting<'brotli'>
}

/** Negotiate content coding after the downstream response is available. */
export declare function compression(options?: CompressionOptions): Middleware

export {}
