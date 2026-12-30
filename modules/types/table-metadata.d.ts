import { columnMetadataKey, tableMetadataKey } from './table-common.js'
import type { ColumnInput, ColumnReferenceLike, TableMetadataLike } from './table-common.js'
import type { ColumnDefinition, ForeignKeyAction, IdentityOptions } from './table-driver.js'
import type { Predicate } from './table-operators.js'
import type { QualifiedTableColumnName } from './table-relations.js'

export { columnMetadataKey, tableMetadataKey }
export { belongsTo, hasMany, hasManyThrough, hasOne } from './table-relations.js'
export type {
  AnyRelation, BelongsToOptions, HasManyOptions, HasManyThroughOptions, HasOneOptions,
  KeySelector, Relation, RelationCardinality, RelationKind, RelationMapForTable
} from './table-relations.js'

export declare class ColumnBuilder<T = unknown> {
  #private
  constructor(definition: ColumnDefinition)
  nullable(): ColumnBuilder<T | null>
  notNull(): ColumnBuilder<Exclude<T, null>>
  default(value: unknown): ColumnBuilder<T>
  defaultNow(): ColumnBuilder<T>
  defaultSql(expression: string): ColumnBuilder<T>
  primaryKey(): ColumnBuilder<T>
  unique(name?: string): ColumnBuilder<T>
  references(table: string, name: string): ColumnBuilder<T>
  references(table: string, columns: string | string[], name: string): ColumnBuilder<T>
  onDelete(action: ForeignKeyAction): ColumnBuilder<T>
  onUpdate(action: ForeignKeyAction): ColumnBuilder<T>
  check(expression: string, name: string): ColumnBuilder<T>
  comment(text: string): ColumnBuilder<T>
  computed(expression: string, options?: { stored?: boolean }): ColumnBuilder<T>
  unsigned(): ColumnBuilder<T>
  autoIncrement(): ColumnBuilder<T>
  identity(options?: IdentityOptions): ColumnBuilder<T>
  collate(name: string): ColumnBuilder<T>
  charset(name: string): ColumnBuilder<T>
  length(value: number): ColumnBuilder<T>
  precision(value: number, scale?: number): ColumnBuilder<T>
  scale(value: number): ColumnBuilder<T>
  timezone(enabled?: boolean): ColumnBuilder<T>
  build(): ColumnDefinition
}

type TimeOptions = { precision?: number, withTimezone?: boolean }
export type ColumnNamespace = {
  varchar(length: number): ColumnBuilder<string>
  text(): ColumnBuilder<string>
  integer(): ColumnBuilder<number>
  bigint(): ColumnBuilder
  decimal(precision: number, scale: number): ColumnBuilder<number>
  boolean(): ColumnBuilder<boolean>
  uuid(): ColumnBuilder<string>
  date(): ColumnBuilder
  time(options?: TimeOptions): ColumnBuilder
  timestamp(options?: TimeOptions): ColumnBuilder
  json(): ColumnBuilder
  binary(length?: number): ColumnBuilder
  enum<V extends readonly string[]>(values: V): ColumnBuilder<V[number]>
}
export declare const column: ColumnNamespace
export declare function timestamps(): Record<'created_at' | 'updated_at', ColumnBuilder<Date | string | number>>

type Row = Record<string, unknown>
type Expand<T> = { [K in keyof T]: T[K] }
export type OrderDirection = 'asc' | 'desc'
export type OrderByClause = { column: string, direction: OrderDirection }
export type TableValidationOperation = 'create' | 'update'
export type TableWriteOperation = TableValidationOperation
export type TableLifecycleOperation = TableWriteOperation | 'delete' | 'read'
export type ValidationIssue = { message: string, path?: (string | number)[] }
export type ValidationFailure = { issues: readonly ValidationIssue[] }
export declare function fail(message: string, path?: (string | number)[]): ValidationFailure
export declare function fail(issues: readonly ValidationIssue[]): ValidationFailure

export type TableValidationContext<R extends Row> = { operation: TableValidationOperation, tableName: string, value: Partial<R> }
export type TableValidationResult<R extends Row> = { value: Partial<R> } | ValidationFailure
export type TableValidate<R extends Row> = (context: TableValidationContext<R>) => TableValidationResult<R>
export type TableBeforeWriteContext<R extends Row> = TableValidationContext<R>
export type TableBeforeWriteResult<R extends Row> = TableValidationResult<R>
export type TableBeforeWrite<R extends Row> = (context: TableBeforeWriteContext<R>) => TableBeforeWriteResult<R>
export type TableAfterWriteContext<R extends Row> = {
  operation: TableWriteOperation
  tableName: string
  values: readonly Partial<R>[]
  affectedRows: number
  insertId?: unknown
}
export type TableAfterWrite<R extends Row> = (context: TableAfterWriteContext<R>) => void
export type TableBeforeDeleteContext = {
  tableName: string
  where: readonly Predicate[]
  orderBy: readonly OrderByClause[]
  limit?: number
  offset?: number
}
export type TableBeforeDeleteResult = void | ValidationFailure
export type TableBeforeDelete = (context: TableBeforeDeleteContext) => TableBeforeDeleteResult
export type TableAfterDeleteContext = TableBeforeDeleteContext & { affectedRows: number }
export type TableAfterDelete = (context: TableAfterDeleteContext) => void
export type TableAfterReadContext<R extends Row> = { tableName: string, value: Partial<R> }
export type TableAfterReadResult<R extends Row> = TableValidationResult<R>
export type TableAfterRead<R extends Row> = (context: TableAfterReadContext<R>) => TableAfterReadResult<R>

export type TimestampConfig = { createdAt: string, updatedAt: string }
export type TimestampOptions = boolean | Partial<TimestampConfig>
export type TableColumnsDefinition = Record<string, ColumnBuilder<any>>
type ColumnName<C extends TableColumnsDefinition> = keyof C & string
type ColumnOutput<C> = C extends ColumnBuilder<infer T> ? T : never
type RowOf<C extends TableColumnsDefinition> = { [K in ColumnName<C>]: ColumnOutput<C[K]> }
type Definitions<C extends TableColumnsDefinition> = { [K in ColumnName<C>]: ColumnDefinition }
type Hooks<R extends Row> = {
  beforeWrite?: TableBeforeWrite<R>
  afterWrite?: TableAfterWrite<R>
  beforeDelete?: TableBeforeDelete
  afterDelete?: TableAfterDelete
  afterRead?: TableAfterRead<R>
  validate?: TableValidate<R>
}

export type ColumnReference<N extends string, C extends string> = ColumnReferenceLike<`${N}.${C}`> & {
  [columnMetadataKey]: { tableName: N, columnName: C, qualifiedName: `${N}.${C}` }
}
export type AnyColumn = ColumnReference<string, string>
export type ColumnReferenceForQualifiedName<Q extends string> = AnyColumn & { [columnMetadataKey]: { qualifiedName: Q } }
export type Table<N extends string, C extends TableColumnsDefinition, K extends readonly ColumnName<C>[]> =
  TableMetadataLike<N, C, K, TimestampConfig | null> & {
    [tableMetadataKey]: Hooks<RowOf<C>> & { columnDefinitions: Definitions<C> }
  } & { [P in ColumnName<C>]: ColumnReference<N, P> }
export type AnyTable = TableMetadataLike<string, TableColumnsDefinition, readonly string[], TimestampConfig | null> & {
  [tableMetadataKey]: {
    columnDefinitions: Record<string, ColumnDefinition>
    beforeWrite?: unknown
    afterWrite?: unknown
    beforeDelete?: unknown
    afterDelete?: unknown
    afterRead?: unknown
    validate?: TableValidate<Row>
  }
} & Row
export type TableName<T extends AnyTable> = T[typeof tableMetadataKey]['name']
export type TableColumns<T extends AnyTable> = T[typeof tableMetadataKey]['columns']
export type TablePrimaryKey<T extends AnyTable> = T[typeof tableMetadataKey]['primaryKey']
type TableTimestamps<T extends AnyTable> = T[typeof tableMetadataKey]['timestamps']
export type TableColumnName<T extends AnyTable> = ColumnName<TableColumns<T>>
export type TableColumnInput<T extends AnyTable> = ColumnInput<TableColumnName<T> | QualifiedTableColumnName<T>>
export type TableRow<T extends AnyTable> = RowOf<TableColumns<T>>
export type TableRowWith<T extends AnyTable, Loaded extends Row = {}> = Expand<TableRow<T> & Loaded>
export type TableReference<T extends AnyTable = AnyTable> = {
  kind: 'table'
  name: TableName<T>
  columns: TableColumns<T>
  primaryKey: TablePrimaryKey<T>
  timestamps: TableTimestamps<T>
}
export type PrimaryKeyInput<T extends AnyTable> =
  TablePrimaryKey<T> extends readonly [infer K extends string]
    ? K extends TableColumnName<T> ? ColumnOutput<TableColumns<T>[K]> : never
    : { [K in TablePrimaryKey<T>[number] & TableColumnName<T>]: ColumnOutput<TableColumns<T>[K]> }

type Key<C extends TableColumnsDefinition> = ColumnName<C> | readonly ColumnName<C>[] | undefined
type ResolveKey<C extends TableColumnsDefinition, K extends Key<C>> =
  K extends readonly (infer P extends ColumnName<C>)[] ? readonly P[] :
  K extends ColumnName<C> ? readonly [K] :
  'id' extends ColumnName<C> ? readonly ['id'] : readonly ColumnName<C>[]

export declare function table<N extends string, C extends TableColumnsDefinition, K extends Key<C> = undefined>(
  options: { name: N, columns: C, primaryKey?: K, timestamps?: TimestampOptions } & Hooks<RowOf<C>>
): Table<N, C, ResolveKey<C, K>>
export declare function getTableReference<T extends AnyTable>(table: T): TableReference<T>
export declare function getTableName<T extends AnyTable>(table: T): TableName<T>
export declare function getTableColumns<T extends AnyTable>(table: T): TableColumns<T>
export declare function getTableColumnDefinitions<T extends AnyTable>(table: T): Definitions<TableColumns<T>>
export declare function getTableValidator<T extends AnyTable>(table: T): TableValidate<TableRow<T>> | undefined
export declare function getTableBeforeWrite<T extends AnyTable>(table: T): TableBeforeWrite<TableRow<T>> | undefined
export declare function getTableAfterWrite<T extends AnyTable>(table: T): TableAfterWrite<TableRow<T>> | undefined
export declare function getTableBeforeDelete<T extends AnyTable>(table: T): TableBeforeDelete | undefined
export declare function getTableAfterDelete<T extends AnyTable>(table: T): TableAfterDelete | undefined
export declare function getTableAfterRead<T extends AnyTable>(table: T): TableAfterRead<TableRow<T>> | undefined
export declare function getTablePrimaryKey<T extends AnyTable>(table: T): TablePrimaryKey<T>
export declare function getTableTimestamps<T extends AnyTable>(table: T): TableTimestamps<T>
