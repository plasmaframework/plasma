import type { MultipartPart } from './multipart-future.js'
import type { ParseFormDataOptions } from './form-data-parser.js'
export {
  type ParseFormDataOptions, FormDataParseError, MaxFilesExceededError
} from './form-data-parser.js'
export {
  MultipartParseError, MaxHeaderSizeExceededError, MaxFileSizeExceededError,
  MaxPartsExceededError, MaxTotalSizeExceededError
} from './multipart-future.js'

/** A single-use upload. Read inside the handler or return the unread upload
 * to store it as a File. Treat the name and type as untrusted metadata. */
export declare class FileUpload implements Pick<File, keyof File> {
  #private
  readonly fieldName: string
  readonly lastModified: number
  readonly name: string
  readonly type: string
  readonly webkitRelativePath: ''
  constructor(part: MultipartPart, fieldName: string)
  get [Symbol.toStringTag](): string
  /** Throws until a complete read finishes. */
  get size(): number
  arrayBuffer(): Promise<ArrayBuffer>
  bytes(): Promise<Uint8Array<ArrayBuffer>>
  formData(): Promise<FormData>
  json(): Promise<any>
  slice(): never
  stream(): ReadableStream<Uint8Array<ArrayBuffer>>
  text(): Promise<string>
  toString(): never
}

type UploadResult = void | null | string | Blob | FileUpload
export interface FileUploadHandler {
  (file: FileUpload): UploadResult | Promise<UploadResult>
}

export declare function parseFormData(request: Request, uploadHandler?: FileUploadHandler): Promise<FormData>
export declare function parseFormData(request: Request, options?: ParseFormDataOptions, uploadHandler?: FileUploadHandler): Promise<FormData>

export {}
