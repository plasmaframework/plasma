import type {FormDataEntrySchema, FormDataSource} from './data-schema-form-data.js'
import type {ErrorMap, Issue, ParseOptions, Schema, ValidationResult} from './data-schema.js'
export {fields, file, files, type FormDataEntrySchema, type FormDataSource} from './data-schema-form-data.js'
export {
  parse, ValidationError, type InferInput, type InferOutput, type Issue, type ErrorMap, type ParseOptions
} from './data-schema.js'

export type FormFieldKind = 'text' | 'password' | 'number' | 'checkbox'
export interface FormFieldOptions {
  name?: string
  errorMap?: ErrorMap
  /** Exclude this submitted name and all its aliases from failure values. */
  sensitive?: boolean
}
export interface FormTextOptions extends FormFieldOptions { empty?: 'preserve' | 'undefined' }
export interface FormField<O = unknown, K extends FormFieldKind = FormFieldKind> extends FormDataEntrySchema<O> {
  readonly kind: 'field'
  readonly formKind: K
  readonly schema: Schema<unknown, O>
  readonly name?: string
  readonly errorMap?: ErrorMap
  readonly empty?: 'preserve' | 'undefined'
  readonly sensitive?: boolean
}

export type FormEntries = Readonly<Record<string, FormDataEntrySchema<unknown>>>
export type FormValue<E extends FormEntries> = {
  [K in keyof E]: E[K] extends FormDataEntrySchema<infer O> ? O : never
}
export type FormSchema<E extends FormEntries = FormEntries> =
  Schema<FormDataSource, FormValue<E>> & {readonly entries: Readonly<E>}

export type FormRawValue = string | boolean | readonly string[]
export interface FormErrors {
  fields: Readonly<Record<string, readonly string[]>>
  form?: readonly string[]
}
export interface FormSubmission {
  values: Readonly<Record<string, FormRawValue>>
  errors: FormErrors
}
export interface FormIssue { message: string, path?: readonly (string | number)[] }
export interface FormFailure extends FormSubmission { success: false, issues: readonly FormIssue[] }
export interface FormSuccess<T> { success: true, value: T }
export type FormParseResult<T> = FormFailure | FormSuccess<T>

export declare function text<O>(schema: Schema<unknown, O>, options?: FormTextOptions): FormField<O, 'text'>
export declare function password<O>(schema: Schema<unknown, O>, options?: FormTextOptions): FormField<O, 'password'>
export declare function number<O>(schema: Schema<unknown, O>, options?: FormFieldOptions): FormField<O, 'number'>
export declare function checkbox(): FormField<boolean, 'checkbox'>
export declare function checkbox<O>(schema: Schema<unknown, O>, options?: FormFieldOptions): FormField<O, 'checkbox'>
export declare function isFormField(entry: FormDataEntrySchema<unknown>): entry is FormField
export declare function validateField<O>(entry: FormField<O>, raw: unknown, path?: NonNullable<Issue['path']>, options?: ParseOptions): ValidationResult<O>
/** Only opt in for displayable values. Field keys, never submitted names. */
export declare function object<const E extends FormEntries>(entries: E, options?: {
  readonly compatibility: 'remix-3.5.0'
  readonly publicAliases: readonly (keyof E & string)[]
}): FormSchema<E>
/** Failure values omit sensitive aliases and files. Keep private values out of custom messages. */
export declare function parseSafe<E extends FormEntries>(schema: FormSchema<E>, data: unknown, options?: ParseOptions): FormParseResult<FormValue<E>>

export {}
