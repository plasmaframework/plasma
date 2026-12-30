import type {AnyTable,OrderByClause} from './table-metadata.js'
import type {Predicate} from './table-operators.js'

type Row = Record<string,unknown>
export type SqlStatement = {text:string,values:unknown[]}
export type JoinType = 'inner'|'left'|'right'
export type JoinClause = {type:JoinType,table:AnyTable,on:Predicate}
export type SelectColumn = {column:string,alias:string}
export type ReturningSelection = '*'|string[]
type Write<T extends AnyTable> = {table:T,returning?:ReturningSelection}
type Read<T extends AnyTable> = {
  table:T,joins:JoinClause[],where:Predicate[],groupBy:string[],having:Predicate[]
}
export type SelectOperation<T extends AnyTable = AnyTable> = Read<T> & {
  kind:'select',select:'*'|SelectColumn[],distinct:boolean,orderBy:OrderByClause[],limit?:number,offset?:number
}
export type CountOperation<T extends AnyTable = AnyTable> = Read<T> & {kind:'count'}
export type ExistsOperation<T extends AnyTable = AnyTable> = Read<T> & {kind:'exists'}
export type InsertOperation<T extends AnyTable = AnyTable> = Write<T> & {kind:'insert',values:Row}
export type InsertManyOperation<T extends AnyTable = AnyTable> = Write<T> & {kind:'insertMany',values:Row[]}
export type DeleteOperation<T extends AnyTable = AnyTable> = Write<T> & {kind:'delete',where:Predicate[]}
export type UpdateOperation<T extends AnyTable = AnyTable> = Write<T> & {kind:'update',changes:Row,where:Predicate[]}
export type UpsertOperation<T extends AnyTable = AnyTable> = Write<T> & {
  kind:'upsert',values:Row,conflictTarget?:string[],update?:Row
}
export type RawOperation = {kind:'raw',sql:SqlStatement}
export type DataManipulationOperation = SelectOperation|CountOperation|ExistsOperation|InsertOperation|
  InsertManyOperation|DeleteOperation|UpdateOperation|UpsertOperation|RawOperation

export type TableRef = {name:string,schema?:string}
export type ForeignKeyAction = 'cascade'|'restrict'|'set null'|'set default'|'no action'
export type ColumnTypeName = 'varchar'|'text'|'integer'|'bigint'|'decimal'|'boolean'|'uuid'|
  'date'|'time'|'timestamp'|'json'|'binary'|'enum'
export type ColumnDefault = {kind:'literal',value:unknown}|{kind:'sql',expression:string}|{kind:'now'}
export type ColumnComputed = {expression:string,stored:boolean}
export type ColumnCheck = {name:string,expression:string}
export type IdentityOptions = {always?:boolean,start?:number,increment?:number}
export type ColumnReference = {
  name:string,table:TableRef,columns:string[],onDelete?:ForeignKeyAction,onUpdate?:ForeignKeyAction
}
export type ColumnDefinition = {
  type:ColumnTypeName,nullable?:boolean,primaryKey?:boolean,unique?:boolean|{name?:string}
  default?:ColumnDefault,computed?:ColumnComputed,references?:ColumnReference,checks?:ColumnCheck[]
  comment?:string,length?:number,precision?:number,scale?:number,unsigned?:boolean,withTimezone?:boolean
  enumValues?:string[],autoIncrement?:boolean,identity?:IdentityOptions,collate?:string,charset?:string
}

export type TransactionToken = {id:string,metadata?:Row}
export type TransactionOptions = {
  isolationLevel?:'read uncommitted'|'read committed'|'repeatable read'|'serializable'
  readOnly?:boolean
}
export type DataManipulationRequest = {operation:DataManipulationOperation,transaction?:TransactionToken}
export type DataManipulationResult = {rows?:Row[],affectedRows?:number,insertId?:unknown}
export type DatabaseCapabilities = Readonly<Record<'returning'|'savepoints'|'upsert'|'transactionalDdl'|'migrationLock',boolean>>
export interface DatabaseDriver<D extends string = string> {
  readonly dialect:D
  readonly capabilities:DatabaseCapabilities
  execute(request:DataManipulationRequest):Promise<DataManipulationResult>
  executeScript(sql:string,transaction?:TransactionToken):Promise<void>
  beginTransaction(options?:TransactionOptions):Promise<TransactionToken>
  commitTransaction(token:TransactionToken):Promise<void>
  rollbackTransaction(token:TransactionToken):Promise<void>
  hasTable(table:TableRef,transaction?:TransactionToken):Promise<boolean>
  hasColumn(table:TableRef,column:string,transaction?:TransactionToken):Promise<boolean>
  createSavepoint(token:TransactionToken,name:string):Promise<void>
  rollbackToSavepoint(token:TransactionToken,name:string):Promise<void>
  releaseSavepoint(token:TransactionToken,name:string):Promise<void>
  wipe():Promise<void>
  close():void|Promise<void>
  decodeValue?(value:unknown,column:ColumnDefinition):unknown
  withMigrationLock?<R>(name:string,run:(driver:DatabaseDriver<D>)=>Promise<R>):Promise<R>
}
