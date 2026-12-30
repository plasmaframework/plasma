import type { Middleware } from './package-router.js'
import type { FileUploadHandler, ParseFormDataOptions } from './form-data-future.js'
export { FormDataParseError, type FileUpload, type FileUploadHandler } from './form-data-future.js'

export interface FormDataOptions extends ParseFormDataOptions {
  /** Use an empty form on parse or handler errors. Limits always propagate. */
  suppressErrors?: boolean
  uploadHandler?: FileUploadHandler
}

export declare function formData(options?: FormDataOptions): Middleware<{
  key: typeof FormData
  value: FormData
  property: 'formData'
}>

export {}
