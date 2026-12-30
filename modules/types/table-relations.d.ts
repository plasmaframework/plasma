import type {
  AnyTable, OrderByClause, OrderDirection, PrimaryKeyInput, TableColumnInput, TableColumnName,
  TableName, TableRow, TableRowWith
} from './table-metadata.js'
import type { Predicate, WhereInput } from './table-operators.js'

export type QualifiedTableColumnName<T extends AnyTable> = `${TableName<T>}.${TableColumnName<T>}`
export type RelationCardinality = 'one' | 'many'
export type RelationKind = 'hasMany' | 'hasOne' | 'belongsTo' | 'hasManyThrough'
export type RelationResult<R extends AnyRelation> =
  R extends Relation<any, infer T, infer C, infer L>
    ? C extends 'many' ? TableRowWith<T, L>[] : TableRowWith<T, L> | null
    : never
export type RelationMapForTable<T extends AnyTable> = Record<string, Relation<T, AnyTable, RelationCardinality, any>>
export type LoadedRelationMap<M extends RelationMapForTable<any>> = { [K in keyof M]: RelationResult<M[K]> }
export type KeySelector<T extends AnyTable> = TableColumnName<T> | readonly TableColumnName<T>[]
export type HasManyOptions<S extends AnyTable, T extends AnyTable> = {
  foreignKey?: KeySelector<T>
  targetKey?: KeySelector<S>
}
export type HasOneOptions<S extends AnyTable, T extends AnyTable> = HasManyOptions<S, T>
export type BelongsToOptions<S extends AnyTable, T extends AnyTable> = HasManyOptions<T, S>
export type HasManyThroughOptions<S extends AnyTable, T extends AnyTable> = {
  through: Relation<S, AnyTable, RelationCardinality, any>
  throughForeignKey?: KeySelector<T>
  throughTargetKey?: string | string[]
}

export type RelationModifiers<T extends AnyTable> = {
  where: Predicate[]
  orderBy: OrderByClause[]
  limit?: number
  offset?: number
  with: RelationMapForTable<T>
}
export type ThroughRelationMetadata = {
  relation: AnyRelation
  throughSourceKey: string[]
  throughTargetKey: string[]
}
export type Relation<S extends AnyTable, T extends AnyTable, C extends RelationCardinality, Loaded extends Record<string, unknown> = {}> = {
  kind: 'relation'
  relationKind: RelationKind
  sourceTable: S
  targetTable: T
  cardinality: C
  sourceKey: string[]
  targetKey: string[]
  through?: ThroughRelationMetadata
  modifiers: RelationModifiers<T>
  where(input: WhereInput<TableColumnName<T> | QualifiedTableColumnName<T>>): Relation<S, T, C, Loaded>
  orderBy(column: TableColumnInput<T>, direction?: OrderDirection): Relation<S, T, C, Loaded>
  limit(value: number): Relation<S, T, C, Loaded>
  offset(value: number): Relation<S, T, C, Loaded>
  with<M extends RelationMapForTable<T>>(relations: M): Relation<S, T, C, Loaded & LoadedRelationMap<M>>
}
export type AnyRelation = Relation<AnyTable, AnyTable, RelationCardinality, any>

export declare function hasMany<S extends AnyTable, T extends AnyTable>(
  source: S, target: T, options?: HasManyOptions<S, T>
): Relation<S, T, 'many'>
export declare function hasOne<S extends AnyTable, T extends AnyTable>(
  source: S, target: T, options?: HasOneOptions<S, T>
): Relation<S, T, 'one'>
export declare function belongsTo<S extends AnyTable, T extends AnyTable>(
  source: S, target: T, options?: BelongsToOptions<S, T>
): Relation<S, T, 'one'>
export declare function hasManyThrough<S extends AnyTable, T extends AnyTable>(
  source: S, target: T, options: HasManyThroughOptions<S, T>
): Relation<S, T, 'many'>

export declare function getPrimaryKeyObject<T extends AnyTable>(table: T, value: PrimaryKeyInput<T>): Partial<TableRow<T>>
export declare function getCompositeKey(row: Record<string, unknown>, columns: readonly string[]): string
export declare function stableSerialize(value: unknown): string
