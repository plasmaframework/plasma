import type {Schema, InferOutput} from './data-schema.js'

export type FormDataSource = FormData | URLSearchParams
export interface FormDataEntrySchema<O> {
  kind: 'field' | 'fields' | 'file' | 'files'
  name?: string
  schema: Schema<any, O>
}
export interface FormDataFieldOptions { name?: string }
export interface FormDataFieldsOptions { name?: string }
export interface FormDataFileOptions { name?: string }
export interface FormDataFilesOptions { name?: string }
export type FormDataSchema = Record<string, FormDataEntrySchema<any>>
export type ParsedFormData<S extends FormDataSchema> = {
  [K in keyof S]: S[K] extends FormDataEntrySchema<infer O> ? O : never
}
export type FormDataObjectSchema<S extends FormDataSchema> = Schema<FormDataSource, ParsedFormData<S>>

/** Validate first or repeated values without converting empty strings or unnamed files. */
export declare function object<S extends FormDataSchema>(schema: S): FormDataObjectSchema<S>
export declare function field<S extends Schema<any, any>>(schema: S, options?: FormDataFieldOptions): FormDataEntrySchema<InferOutput<S>>
export declare function fields<S extends Schema<any, any>>(schema: S, options?: FormDataFieldsOptions): FormDataEntrySchema<InferOutput<S>> & {kind: 'fields'}
export declare function file<S extends Schema<any, any>>(schema: S, options?: FormDataFileOptions): FormDataEntrySchema<InferOutput<S>> & {kind: 'file'}
export declare function files<S extends Schema<any, any>>(schema: S, options?: FormDataFilesOptions): FormDataEntrySchema<InferOutput<S>> & {kind: 'files'}

export {}
