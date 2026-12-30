import type {ColumnInput,ColumnReferenceLike,NormalizeColumnInput} from './table-common.js'

type Compare = 'eq'|'ne'|'gt'|'gte'|'lt'|'lte'|'like'|'ilike'
type Name<C> = NormalizeColumnInput<C> & string
type Qualified = `${string}.${string}`
export type Predicate<C extends string = string> =
  | {type:'comparison',operator:Compare|'in'|'notIn',column:C,value:unknown,valueType:'value'}
  | {type:'comparison',operator:Compare,column:C,value:C,valueType:'column'}
  | {type:'between',column:C,lower:unknown,upper:unknown}
  | {type:'null',operator:'isNull'|'notNull',column:C}
  | {type:'logical',operator:'and'|'or',predicates:Predicate<C>[]}

export type WhereObject<C extends string = string> = Partial<Record<C,unknown>>
export type WhereInput<C extends string = string> = Predicate<C> | WhereObject<C>
type Keys<T> = T extends Predicate<infer C> ? C : keyof T & string
type Comparison = {
  <L extends ColumnInput<Qualified>,R extends ColumnReferenceLike<Qualified>>(column:L,value:R): Predicate<Name<L>|Name<R>>
  <C extends ColumnInput>(column:C,value:unknown): Predicate<Name<C>>
}
export declare const eq:Comparison, ne:Comparison, lt:Comparison, lte:Comparison, gt:Comparison, gte:Comparison
export declare function inList<C extends ColumnInput>(column:C,values:readonly unknown[]): Predicate<Name<C>>
export declare function notInList<C extends ColumnInput>(column:C,values:readonly unknown[]): Predicate<Name<C>>
export declare function like<C extends ColumnInput>(column:C,value:string): Predicate<Name<C>>
export declare function ilike<C extends ColumnInput>(column:C,value:string): Predicate<Name<C>>
export declare function between<C extends ColumnInput>(column:C,lower:unknown,upper:unknown): Predicate<Name<C>>
export declare function isNull<C extends ColumnInput>(column:C): Predicate<Name<C>>
export declare function notNull<C extends ColumnInput>(column:C): Predicate<Name<C>>
export declare function and<T extends WhereInput[]>(...inputs:T): Predicate<Keys<T[number]>>
export declare function or<T extends WhereInput[]>(...inputs:T): Predicate<Keys<T[number]>>
export {}
