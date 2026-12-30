interface FileLike {
  readonly name: string
  readonly size: number
  readonly type: string
  readonly lastModified: number
  stream(): ReadableStream<Uint8Array>
  arrayBuffer(): Promise<ArrayBuffer>
  slice(start?: number, end?: number, contentType?: string): {
    stream(): ReadableStream<Uint8Array>
  }
}

/** Supply the unquoted digest for a strong entity tag. */
export type FileDigestFunction<T extends FileLike = File> = (file: T) => Promise<string>

export interface FileResponseOptions<T extends FileLike = File> {
  cacheControl?: string
  /** Defaults to a weak tag derived from the size and modification time. */
  etag?: false | 'weak' | 'strong'
  /** Web Crypto buffers the file for strong tags. Use a custom digest for large files. */
  digest?: AlgorithmIdentifier | FileDigestFunction<T>
  /** Include Last-Modified and evaluate date conditions. Defaults to true. */
  lastModified?: boolean
  /** Defaults to true for MIME types that do not support compression. */
  acceptRanges?: boolean
}

/**
 * Stream a file or a single byte range after evaluating request preconditions.
 * Validate untrusted uploads before serving them inline. Their declared MIME
 * type alone cannot establish that the contents are safe.
 */
export declare function createFileResponse<T extends FileLike>(
  file: T, request: Request, options?: FileResponseOptions<T>
): Promise<Response>
export {}
