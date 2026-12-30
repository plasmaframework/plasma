import type {IncomingMessage} from 'node:http'
import type {Readable} from 'node:stream'
import type {MultipartPart, ParseMultipartOptions, MultipartParserOptions} from './multipart-parser.js'
export {
  MultipartParseError, MaxHeaderSizeExceededError, MaxFileSizeExceededError,
  MaxPartsExceededError, MaxTotalSizeExceededError, MultipartParser, MultipartPart,
  getMultipartBoundary, type ParseMultipartOptions, type MultipartParserOptions, type MultipartHeaders
} from './multipart-parser.js'

export declare function parseMultipart(message: Buffer | Iterable<Buffer>, options: ParseMultipartOptions): Generator<MultipartPart, void, unknown>
export declare function parseMultipartStream(stream: Readable, options: ParseMultipartOptions): AsyncGenerator<MultipartPart, void, unknown>
export declare function isMultipartRequest(request: IncomingMessage): boolean
export declare function parseMultipartRequest(request: IncomingMessage, options?: MultipartParserOptions): AsyncGenerator<MultipartPart, void, unknown>

export {}
