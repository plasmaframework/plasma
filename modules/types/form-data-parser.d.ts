import type { MultipartParserOptions, MultipartPart } from './multipart-parser.js'
export {
  MultipartParseError, MaxHeaderSizeExceededError, MaxFileSizeExceededError,
  MaxPartsExceededError, MaxTotalSizeExceededError
} from './multipart-parser.js'

export declare class FormDataParseError extends Error {
  constructor(message: string, options?: ErrorOptions)
}
export declare class MaxFilesExceededError extends FormDataParseError {
  constructor(maxFiles: number)
}

/** A buffered file. Treat the submitted name and media type as untrusted metadata. */
export declare class FileUpload extends File {
  readonly fieldName: string
  constructor(part: MultipartPart, fieldName: string)
  stream(): ReadableStream<Uint8Array<ArrayBuffer>>
}

type UploadResult = void | null | string | Blob
export interface FileUploadHandler {
  (file: FileUpload): UploadResult | Promise<UploadResult>
}

/** Limits must be non-negative safe integers. The default aggregate content
 * limit is maxFiles times maxFileSize plus one MiB. */
export interface ParseFormDataOptions extends MultipartParserOptions {
  /** Maximum number of named file uploads. Defaults to 20. */
  maxFiles?: number
}

export declare function parseFormData(request: Request, uploadHandler?: FileUploadHandler): Promise<FormData>
export declare function parseFormData(request: Request, options?: ParseFormDataOptions, uploadHandler?: FileUploadHandler): Promise<FormData>

export {}
