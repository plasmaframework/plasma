import type {Schema} from './data-schema.js'

type Shape = Record<string, Schema<any, any>>
export interface SchemaCheckMetadata {
  readonly code?: string
  readonly values?: Record<string, unknown>
}
export interface SchemaMetadata {
  readonly checks: readonly SchemaCheckMetadata[]
  readonly inputChecks?: readonly SchemaCheckMetadata[]
  readonly acceptsUndefined?: boolean
  readonly shape?: Shape
}
export declare function getSchemaMetadata<S extends Shape>(schema: Schema<unknown, any> & {
  readonly '~shape': S | undefined
}): SchemaMetadata & {readonly shape: S}
export declare function getSchemaMetadata<I, O>(schema: Schema<I, O>): SchemaMetadata
export {}
