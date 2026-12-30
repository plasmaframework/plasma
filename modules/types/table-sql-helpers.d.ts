import type {TableMetadataLike} from './table-common.js'
import type {Predicate} from './table-operators.js'

export type QuoteIdentifier = (name:string)=>string
export interface SqlCompileContext {
  quoteIdentifier:QuoteIdentifier
  bindValue(value:unknown):string
  ilike?:'ilike'|'lower-like'
}
type Join = {type:'left'|'inner'|'right',table:TableMetadataLike,on:Predicate}
type Order = {column:string,direction:'asc'|'desc'}
export declare function compileOrderByDirection(direction:unknown): 'ASC'|'DESC'
export declare function normalizeJoinType(type:string): string
export declare function collectColumns(rows:Record<string,unknown>[]): string[]
export declare function quotePath(path:string,quote:QuoteIdentifier): string
export declare function quoteTableRef(table:{schema?:string,name:string},quote:QuoteIdentifier): string
/** Use bindValue for runtime data. This helper quotes trusted literals for compatible dialects. */
export declare function quoteLiteral(value:unknown,options?:{booleansAsIntegers?:boolean}): string
export declare function compilePredicate(node:Predicate,context:SqlCompileContext): string
export declare function compileFromClause(table:TableMetadataLike,joins:Join[],context:SqlCompileContext): string
export declare function compileWhereClause(nodes:Predicate[],context:SqlCompileContext): string
export declare function compileHavingClause(nodes:Predicate[],context:SqlCompileContext): string
export declare function compileGroupByClause(names:string[],context:SqlCompileContext): string
export declare function compileOrderByClause(order:Order[],context:SqlCompileContext): string
export declare function compileLimitOffsetClause(limit:number|undefined,offset:number|undefined,context:SqlCompileContext): string
export declare function compileReturningClause(selection:'*'|string[]|undefined,context:SqlCompileContext): string
export {}
