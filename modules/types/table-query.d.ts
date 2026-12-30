import type {ColumnInput,NormalizeColumnInput,tableMetadataKey,TableMetadataLike} from './table-common.js'
import type {ColumnDefinition,JoinType,SqlStatement} from './table-driver.js'
import type {Predicate,WhereInput} from './table-operators.js'
import type {LoadedRelationMap} from './table-relations.js'
import type {
  AnyRelation,AnyTable,ColumnBuilder,TableName,TablePrimaryKey,TableRow,TableValidate,TimestampConfig
} from './table-metadata.js'

export declare function rawSql(text:string,values?:unknown[]):SqlStatement
export declare function sql(strings:TemplateStringsArray,...values:unknown[]):SqlStatement

type Row = Record<string,unknown>
type Keys<R> = keyof R & string
type Shape<R> = {[K in keyof R]:R[K]}
type Columns<N extends string,R> = Shape<R & {[K in Keys<R> as `${N}.${K}`]:R[K]}>
type Merge<L,R> = {[K in Keys<L>|Keys<R>]: (K extends keyof L ? L[K] : never)|(K extends keyof R ? R[K] : never)}
type Alias<C,A> = {[K in keyof A]: C[NormalizeColumnInput<A[K]> & keyof C]}
// Preserve a known key tuple. A query without table information still
// needs a record of named key fields, even when its row type is any.
type SourceKey<T> = T extends QueryTableInput<any,any,infer K> ? K : never
type Key<R,K> = K extends readonly [infer P extends Keys<R>] ? R[P] :
  K extends readonly string[] ? Pick<R,K[number] & Keys<R>> : never
type WithColumns<R> = {[K in Keys<R>]:ColumnBuilder<R[K]>}
export type QueryTableInput<N extends string,R extends Row,K extends readonly Keys<R>[]> =
  TableMetadataLike<N,WithColumns<R>,K,TimestampConfig|null> & Row & {
    [tableMetadataKey]: {columnDefinitions:Record<string,ColumnDefinition>,validate?:TableValidate<Row>}
  }
export type QueryColumnTypesForTable<T extends AnyTable> = Columns<TableName<T>,TableRow<T>>
export type SourceRelations<T extends AnyTable> = Record<string,AnyRelation & {
  sourceTable:{[tableMetadataKey]:{name:TableName<T>}}
}>
export type WriteResult = {affectedRows:number,insertId?:unknown}
export type WriteRowResult<R> = WriteResult & {row:R|null}
export type WriteRowsResult<R> = WriteResult & {rows:R[]}
type Returning<R> = {returning?:'*'|Keys<R>[]}
type Change<R> = Returning<R> & {touch?:boolean}
type Upsert<R> = Change<R> & {conflictTarget?:Keys<R>[],update?:Partial<R>}
type Results<R,L> = {
  all:(R & L)[],first:(R & L)|null,find:(R & L)|null,count:number,exists:boolean
  insert:WriteResult|WriteRowResult<R>,upsert:WriteResult|WriteRowResult<R>
  insertMany:WriteResult|WriteRowsResult<R>,update:WriteResult|WriteRowsResult<R>,delete:WriteResult|WriteRowsResult<R>
}
type Mode = keyof Results<Row,Row>
type Phase<M extends Mode = Mode> = {mode:M,binding:'bound'|'unbound'}
type Bound = {binding:'bound',mode:'all'}
type Plan<M extends Mode> = {binding:'unbound',mode:M}
type Open<P extends Phase> = {binding:P['binding'],mode:'all'}
export type AnyQuery = Query<any,any,any,any,any>
declare const result:unique symbol
export type QueryExecutionResult<Q extends AnyQuery> = Q[typeof result]['value']
type Terminal<T extends AnyTable,C extends Row,R extends Row,L extends Row,P extends Phase,M extends Mode> =
  P['binding'] extends 'bound' ? Promise<Results<R,L>[M]> : Query<T,C,R,L,Plan<M>>
type Join<T extends AnyTable,C extends Row,R extends Row,L extends Row,P extends Phase,J extends AnyTable> =
  Query<T,Merge<C,QueryColumnTypesForTable<J>>,R,L,Open<P>>
export type QueryForTable<T extends AnyTable,L extends Row = {}> =
  Query<QueryTableInput<TableName<T>,TableRow<T>,TablePrimaryKey<T>>,QueryColumnTypesForTable<T>,TableRow<T>,L,Bound>

/** A terminal operation on an unbound query produces a plan for Database.exec. */
export declare class Query<T extends AnyTable,C extends Row = QueryColumnTypesForTable<T>,
  R extends Row = TableRow<T>,L extends Row = {},P extends Phase = Plan<'all'>> {
  #private
  readonly [result]:{phase:P,value:Results<R,L>[P['mode']]}
  constructor(table:T)
  select<S extends Keys<R>[]>(this:Query<T,C,R,L,Open<P>>,...columns:S):Query<T,C,Pick<R,S[number]>,L,Open<P>>
  select<A extends Record<string,ColumnInput<Keys<C>>>>(this:Query<T,C,R,L,Open<P>>,aliases:A):Query<T,C,Alias<C,A>,L,Open<P>>
  distinct(this:Query<T,C,R,L,Open<P>>,value?:boolean):Query<T,C,R,L,Open<P>>
  where(this:Query<T,C,R,L,Open<P>>,input:WhereInput<Keys<C>>):Query<T,C,R,L,Open<P>>
  having(this:Query<T,C,R,L,Open<P>>,input:WhereInput<Keys<C>>):Query<T,C,R,L,Open<P>>
  join<J extends AnyTable>(this:Query<T,C,R,L,Open<P>>,target:J,on:Predicate<Keys<C>|Keys<QueryColumnTypesForTable<J>>>,type?:JoinType):Join<T,C,R,L,P,J>
  leftJoin<J extends AnyTable>(this:Query<T,C,R,L,Open<P>>,target:J,on:Predicate<Keys<C>|Keys<QueryColumnTypesForTable<J>>>):Join<T,C,R,L,P,J>
  rightJoin<J extends AnyTable>(this:Query<T,C,R,L,Open<P>>,target:J,on:Predicate<Keys<C>|Keys<QueryColumnTypesForTable<J>>>):Join<T,C,R,L,P,J>
  groupBy(this:Query<T,C,R,L,Open<P>>,...columns:ColumnInput<Keys<C>>[]):Query<T,C,R,L,Open<P>>
  orderBy(this:Query<T,C,R,L,Open<P>>,column:ColumnInput<Keys<C>>,direction?:'asc'|'desc'):Query<T,C,R,L,Open<P>>
  limit(this:Query<T,C,R,L,Open<P>>,value:number):Query<T,C,R,L,Open<P>>
  offset(this:Query<T,C,R,L,Open<P>>,value:number):Query<T,C,R,L,Open<P>>
  with<M extends SourceRelations<T>>(this:Query<T,C,R,L,Open<P>>,relations:M):Query<T,C,R,L & LoadedRelationMap<M>,Open<P>>
  all(this:Query<T,C,R,L,Bound>):Promise<(R & L)[]>
  count(this:Query<T,C,R,L,Open<P>>):Terminal<T,C,R,L,P,'count'>
  exists(this:Query<T,C,R,L,Open<P>>):Terminal<T,C,R,L,P,'exists'>
  first(this:Query<T,C,R,L,Open<P>>):Terminal<T,C,R,L,P,'first'>
  find(this:Query<T,C,R,L,Open<P>>,value:Key<R,SourceKey<T>>):Terminal<T,C,R,L,P,'find'>
  insert(this:Query<T,C,R,L,Open<P>>,values:Partial<R>,options?:Change<R>):Terminal<T,C,R,L,P,'insert'>
  insertMany(this:Query<T,C,R,L,Open<P>>,values:Partial<R>[],options?:Change<R>):Terminal<T,C,R,L,P,'insertMany'>
  update(this:Query<T,C,R,L,Open<P>>,changes:Partial<R>,options?:Change<R>):Terminal<T,C,R,L,P,'update'>
  delete(this:Query<T,C,R,L,Open<P>>,options?:Returning<R>):Terminal<T,C,R,L,P,'delete'>
  upsert(this:Query<T,C,R,L,Open<P>>,values:Partial<R>,options?:Upsert<R>):Terminal<T,C,R,L,P,'upsert'>
}
export declare function query<N extends string,R extends Row,K extends readonly Keys<R>[]>(
  table:QueryTableInput<N,R,K>
):Query<QueryTableInput<N,R,K>,Columns<N,R>,R,{},Plan<'all'>>
export {}
