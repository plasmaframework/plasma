export declare class MultipartParseError extends Error {
  constructor(message: string)
}
export declare class MaxHeaderSizeExceededError extends MultipartParseError {
  constructor(maxHeaderSize: number)
}
export declare class MaxFileSizeExceededError extends MultipartParseError {
  constructor(maxFileSize: number)
}
export declare class MaxPartsExceededError extends MultipartParseError {
  constructor(maxParts: number)
}
export declare class MaxTotalSizeExceededError extends MultipartParseError {
  constructor(maxTotalSize: number)
}

export interface ParseMultipartOptions {
  /** Boundary token without the leading two hyphens. At most 70 characters. */
  boundary: string
  /** Raw header bytes per part, excluding the separator. Defaults to 8192. */
  maxHeaderSize?: number
  /** Content bytes per part, including text fields. Defaults to 2 MiB. */
  maxFileSize?: number
  /** All parts, including unnamed ones. Defaults to 1000. */
  maxParts?: number
  /** Aggregate part content. Defaults to 20 times maxFileSize plus 1 MiB. */
  maxTotalSize?: number
}
export type MultipartParserOptions = Omit<ParseMultipartOptions, 'boundary'>
export interface MultipartHeaders {
  readonly [name: string]: string | undefined
}

export declare class MultipartPart {
  #private
  constructor(header: Uint8Array, content: Uint8Array[])
  readonly content: Uint8Array[]
  get arrayBuffer(): ArrayBuffer
  get bytes(): Uint8Array
  get headers(): MultipartHeaders
  get isFile(): boolean
  get isText(): boolean
  /** Untrusted client metadata. Choose storage paths independently. */
  get filename(): string | undefined
  get mediaType(): string | undefined
  get name(): string | undefined
  get size(): number
  get text(): string
}

/** Exhaust each write before sending more bytes. Validate the closing delimiter with finish(). */
export declare class MultipartParser {
  #private
  constructor(boundary: string, options?: MultipartParserOptions)
  readonly boundary: string
  readonly maxHeaderSize: number
  readonly maxFileSize: number
  readonly maxParts: number
  readonly maxTotalSize: number
  write(chunk: Uint8Array): Generator<MultipartPart, void, unknown>
  finish(): void
}

export declare function parseMultipart(message: Uint8Array | Iterable<Uint8Array>, options: ParseMultipartOptions): Generator<MultipartPart, void, unknown>
export declare function parseMultipartStream(stream: ReadableStream<Uint8Array>, options: ParseMultipartOptions): AsyncGenerator<MultipartPart, void, unknown>
export declare function getMultipartBoundary(contentType: string): string | null
export declare function isMultipartRequest(request: Request): boolean
export declare function parseMultipartRequest(request: Request, options?: MultipartParserOptions): AsyncGenerator<MultipartPart, void, unknown>

export {}
