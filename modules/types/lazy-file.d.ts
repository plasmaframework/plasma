/** Signed byte offsets. The start is inclusive and the end exclusive. */
export interface ByteRange {
  start: number
  end: number
}
export declare function getIndexes(range: ByteRange, size: number): [number, number]
export declare function getByteLength(range: ByteRange, size: number): number

type ByteStream = ReadableStream<Uint8Array<ArrayBuffer>>
export interface LazyContent {
  byteLength: number
  /** Open a fresh stream for each request, using absolute byte offsets when supplied. */
  stream(start?: number, end?: number): ByteStream
}

export interface LazyBlobOptions {
  type?: string
  range?: ByteRange
  /** Drain an entire nested part per pull. Only for trusted, finite streams. */
  compatibility?: 'remix-3.5.0'
}
export interface LazyFileOptions extends LazyBlobOptions {
  lastModified?: number
}

type Source = LazyContent | (BlobPart | LazyBlob | LazyFile)[]

/** Use stream() for Fetch. toBlob() materialises the full content for native Blob consumers. */
export declare class LazyBlob implements Blob {
  #private
  constructor(parts: Source, options?: LazyBlobOptions)
  get [Symbol.toStringTag](): string
  arrayBuffer(): Promise<ArrayBuffer>
  bytes(): Promise<Uint8Array<ArrayBuffer>>
  get size(): number
  get type(): string
  slice(start?: number, end?: number, contentType?: string): LazyBlob
  stream(): ByteStream
  text(): Promise<string>
  toBlob(): Promise<Blob>
  toString(): never
}

/** A named lazy source. Call toFile() before appending it to a native FormData. */
export declare class LazyFile implements File {
  #private
  constructor(parts: Source, name: string, options?: LazyFileOptions)
  readonly name: string
  readonly lastModified: number
  readonly webkitRelativePath: ''
  get [Symbol.toStringTag](): string
  arrayBuffer(): Promise<ArrayBuffer>
  bytes(): Promise<Uint8Array<ArrayBuffer>>
  get size(): number
  get type(): string
  slice(start?: number, end?: number, contentType?: string): LazyBlob
  stream(): ByteStream
  text(): Promise<string>
  toBlob(): Promise<Blob>
  toFile(): Promise<File>
  toString(): never
}
export {}
