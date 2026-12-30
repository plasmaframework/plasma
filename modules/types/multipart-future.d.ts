import type {ParseMultipartOptions, MultipartParserOptions, MultipartHeaders} from './multipart-parser.js'
export {
  MultipartParseError, MaxHeaderSizeExceededError, MaxFileSizeExceededError,
  MaxPartsExceededError, MaxTotalSizeExceededError, getMultipartBoundary, isMultipartRequest,
  type ParseMultipartOptions, type MultipartParserOptions, type MultipartHeaders
} from './multipart-parser.js'

declare class PartContent {
  #private
}

/** Read once. Obtain instances from the streaming parser as headers arrive. */
export declare class MultipartPart implements AsyncIterable<Uint8Array<ArrayBuffer>> {
  #private
  constructor(header: Uint8Array, content: PartContent)
  /** Access starts a read. Consume or cancel this stream before advancing. */
  get body(): ReadableStream<Uint8Array<ArrayBuffer>>
  get bodyUsed(): boolean
  get headers(): MultipartHeaders
  get isFile(): boolean
  /** Untrusted client metadata. Choose storage paths independently. */
  get filename(): string | undefined
  get mediaType(): string | undefined
  get name(): string | undefined
  bytes(): Promise<Uint8Array<ArrayBuffer>>
  text(): Promise<string>
  [Symbol.asyncIterator](): AsyncIterator<Uint8Array<ArrayBuffer>>
}

/** Advancing drains unread bytes and still enforces all configured limits. */
export declare function parseMultipartStream(stream: ReadableStream<Uint8Array>, options: ParseMultipartOptions): AsyncGenerator<MultipartPart, void, unknown>
export declare function parseMultipartRequest(request: Request, options?: MultipartParserOptions): AsyncGenerator<MultipartPart, void, unknown>
export {}
