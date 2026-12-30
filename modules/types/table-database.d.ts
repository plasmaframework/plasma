import type {DatabaseDriver,DatabaseCapabilities,DataManipulationResult,SqlStatement,TableRef,TransactionOptions} from './table-driver.js'
import type {DatabaseMigrateOptions,DatabaseMigrationStatusOptions,DatabaseResetOptions,Migrations,MigrateResult,MigrationStatusEntry} from './table-migrations.js'
import type {AnyTable,OrderDirection,PrimaryKeyInput,TableRow,TableRowWith} from './table-metadata.js'
import type {LoadedRelationMap} from './table-relations.js'
import type {WhereInput} from './table-operators.js'
import type {
  AnyQuery,QueryColumnTypesForTable,QueryExecutionResult,QueryForTable,QueryTableInput,SourceRelations,WriteResult
} from './table-query.js'

type Row = Record<string,unknown>
type Loaded<T extends AnyTable,M extends SourceRelations<T>> = TableRowWith<T,LoadedRelationMap<M>>
type PickRows<T extends AnyTable> = {
  where:SingleTableWhere<T>,orderBy?:OrderByInput<T>,limit?:number,offset?:number
}
export type SingleTableColumn<T extends AnyTable> = Extract<keyof QueryColumnTypesForTable<T>,string>
export type SingleTableWhere<T extends AnyTable> = WhereInput<SingleTableColumn<T>>
export type OrderByTuple<T extends AnyTable> = [column:SingleTableColumn<T>,direction?:OrderDirection]
export type OrderByInput<T extends AnyTable> = OrderByTuple<T>|OrderByTuple<T>[]
export type CountOptions<T extends AnyTable> = {where?:SingleTableWhere<T>}
export type FindManyOptions<T extends AnyTable,M extends SourceRelations<T> = {}> = Partial<PickRows<T>> & {with?:M}
export type FindOneOptions<T extends AnyTable,M extends SourceRelations<T> = {}> =
  Pick<PickRows<T>,'where'|'orderBy'> & {with?:M}
export type UpdateOptions<T extends AnyTable,M extends SourceRelations<T> = {}> = {touch?:boolean,with?:M}
export type DeleteManyOptions<T extends AnyTable> = PickRows<T>
export type UpdateManyOptions<T extends AnyTable> = PickRows<T> & {touch?:boolean}
export type CreateRowOptions<T extends AnyTable,M extends SourceRelations<T> = {}> =
  UpdateOptions<T,M> & {returnRow:true}
export type CreateResultOptions = {touch?:boolean,returnRow?:false}
export type CreateManyResultOptions = {touch?:boolean,returnRows?:false}
export type CreateManyRowsOptions = {touch?:boolean,returnRows:true}
export interface DatabaseOptions {now?:()=>unknown}

export declare class Database<D extends string = string> {
  #private
  constructor(driver:DatabaseDriver<D>,options?:DatabaseOptions)
  get dialect():D
  get capabilities():DatabaseCapabilities
  now():unknown
  executeScript(sql:string):Promise<void>
  hasTable(table:TableRef):Promise<boolean>
  hasColumn(table:TableRef,column:string):Promise<boolean>
  close():Promise<void>
  wipe():Promise<void>
  migrate(migrations:Migrations,options?:DatabaseMigrateOptions):Promise<MigrateResult>
  migrationStatus(migrations:Migrations,options?:DatabaseMigrationStatusOptions):Promise<MigrationStatusEntry[]>
  reset(options:DatabaseResetOptions):Promise<void>
  query<N extends string,R extends Row,K extends readonly (keyof R & string)[]>(
    table:QueryTableInput<N,R,K>
  ):QueryForTable<QueryTableInput<N,R,K>>
  create<T extends AnyTable>(table:T,values:Partial<TableRow<T>>,options?:CreateResultOptions):Promise<WriteResult>
  create<T extends AnyTable,M extends SourceRelations<T> = {}>(
    table:T,values:Partial<TableRow<T>>,options:CreateRowOptions<T,M>
  ):Promise<Loaded<T,M>>
  createMany<T extends AnyTable>(table:T,values:Partial<TableRow<T>>[],options?:CreateManyResultOptions):Promise<WriteResult>
  createMany<T extends AnyTable>(table:T,values:Partial<TableRow<T>>[],options:CreateManyRowsOptions):Promise<TableRow<T>[]>
  find<T extends AnyTable,M extends SourceRelations<T> = {}>(
    table:T,key:PrimaryKeyInput<T>,options?:{with?:M}
  ):Promise<Loaded<T,M>|null>
  findOne<T extends AnyTable,M extends SourceRelations<T> = {}>(
    table:T,options:FindOneOptions<T,M>
  ):Promise<Loaded<T,M>|null>
  findMany<T extends AnyTable,M extends SourceRelations<T> = {}>(
    table:T,options?:FindManyOptions<T,M>
  ):Promise<Loaded<T,M>[]>
  count<T extends AnyTable>(table:T,options?:CountOptions<T>):Promise<number>
  update<T extends AnyTable,M extends SourceRelations<T> = {}>(
    table:T,key:PrimaryKeyInput<T>,changes:Partial<TableRow<T>>,options?:UpdateOptions<T,M>
  ):Promise<Loaded<T,M>>
  updateMany<T extends AnyTable>(table:T,changes:Partial<TableRow<T>>,options:UpdateManyOptions<T>):Promise<WriteResult>
  delete<T extends AnyTable>(table:T,key:PrimaryKeyInput<T>):Promise<boolean>
  deleteMany<T extends AnyTable>(table:T,options:DeleteManyOptions<T>):Promise<WriteResult>
  exec(statement:string|SqlStatement,values?:unknown[]):Promise<DataManipulationResult>
  exec<Q extends AnyQuery>(input:Q):Promise<QueryExecutionResult<Q>>
  transaction<R>(work:(database:Database<D>)=>Promise<R>,options?:TransactionOptions):Promise<R>
}
export {}
