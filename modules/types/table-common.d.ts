export declare const tableMetadataKey: unique symbol
export declare const columnMetadataKey: unique symbol
export type TableMetadataLike<N extends string = string,C extends Record<string,unknown> = Record<string,unknown>,
  K extends readonly string[] = readonly string[],T = unknown> = {
  [tableMetadataKey]: {name:N,columns:C,primaryKey:K,timestamps:T}
}
export type ColumnReferenceLike<N extends string = string> = {
  kind:'column'
  [columnMetadataKey]: {tableName:string,columnName:string,qualifiedName:N}
}
export type ColumnInput<N extends string = string> = N | ColumnReferenceLike<N>
export type NormalizeColumnInput<I> = I extends ColumnReferenceLike<infer N> ? N : I
export declare function isColumnReference(input:unknown): input is ColumnReferenceLike
export declare function normalizeColumnInput<I extends ColumnInput>(input:I): NormalizeColumnInput<I>
type Options = {cause?:unknown,metadata?:Record<string,unknown>}
export declare class DataTableError extends Error {
  code:string
  metadata?:Record<string,unknown>
  constructor(message:string,options?:Options & {code?:string})
}
export declare class DataTableQueryError extends DataTableError {
  constructor(message:string,options?:Options)
}
export declare class DataTableDatabaseError extends DataTableError {
  constructor(message:string,options?:Options)
}
export declare class DataTableConstraintError extends DataTableError {
  constructor(message:string,options?:Options)
}
export declare class DataTableValidationError extends DataTableError {
  issues:ReadonlyArray<unknown>
  constructor(message:string,issues:ReadonlyArray<unknown>,options?:Options)
}
export {}
