export declare class TarParseError extends Error {
  constructor(message: string)
}
export declare class MaxEntrySizeExceededError extends TarParseError {
  constructor(maxEntrySize: number)
}
export declare class MaxTotalSizeExceededError extends TarParseError {
  constructor(maxTotalSize: number)
}
export declare class MaxEntriesExceededError extends TarParseError {
  constructor(maxEntries: number)
}

export interface TarHeader {
  name: string
  mode: number | null
  uid: number | null
  gid: number | null
  size: number
  mtime: number | null
  type: string
  linkname: string | null
  uname: string
  gname: string
  devmajor: number | null
  devminor: number | null
  pax: Record<string, string> | null
}

export interface ParseTarHeaderOptions {
  /** Accept legacy headers without recognised USTAR or GNU magic. Defaults to true. */
  allowUnknownFormat?: boolean
  /** TextDecoder encoding for the fixed name and link fields. Defaults to UTF-8. */
  filenameEncoding?: string
  /** Defaults to relative paths and contained link targets. Preserve skips
   * lexical checks. Neither option guarantees safe filesystem extraction. */
  pathPolicy?: 'relative' | 'preserve'
}
export declare function parseTarHeader(block: Uint8Array, options?: ParseTarHeaderOptions): TarHeader

/** Limits accept non-negative safe integers or Infinity. */
export interface ParseTarOptions extends ParseTarHeaderOptions {
  /** Per body including metadata. Defaults to 2 MiB. */
  maxEntrySize?: number
  /** Raw bytes including padding and trailing data. Defaults to 20 MiB. */
  maxTotalSize?: number
  /** Non-empty headers, including metadata. Defaults to 5000. */
  maxEntries?: number
}
export type TarParserOptions = ParseTarOptions

type Archive = Uint8Array | Iterable<Uint8Array> | AsyncIterable<Uint8Array> | ReadableStream<Uint8Array>
type Handler = (entry: TarEntry) => void | Promise<void>
export declare function parseTar(archive: Archive, handler: Handler): Promise<void>
export declare function parseTar(archive: Archive, options: ParseTarOptions, handler: Handler): Promise<void>

export declare class TarParser {
  #private
  readonly maxEntrySize: number
  readonly maxTotalSize: number
  readonly maxEntries: number
  constructor(options?: TarParserOptions)
  /** Handlers start at the header and may run concurrently as more input arrives. */
  parse(archive: Archive, handler: Handler): Promise<void>
}

export declare class TarEntry {
  #private
  constructor(header: TarHeader, body: ReadableStream<Uint8Array>)
  arrayBuffer(): Promise<ArrayBuffer>
  get body(): ReadableStream<Uint8Array>
  get bodyUsed(): boolean
  bytes(): Promise<Uint8Array>
  get header(): TarHeader
  get name(): string
  get size(): number
  text(): Promise<string>
}

export {}
