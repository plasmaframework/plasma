import {Database,type DatabaseOptions} from './table-database.js'

interface MysqlConfig {
  host?: string
  port?: number
  user?: string
  password?: string
  uri?: string
  database?: string
  multipleStatements?: boolean
  connectionLimit?: number
  waitForConnections?: boolean
  charset?: string
  query?: never
}
interface MysqlQueryable {
  query(...args: any[]): Promise<unknown>
  execute(...args: any[]): Promise<unknown>
}
/** A mysql2/promise pool, connection, URI or pool configuration. */
export type MysqlDatabaseInput = string | MysqlQueryable | MysqlConfig | (MysqlConfig & Record<string,unknown>)
export interface MysqlDatabaseOptions extends DatabaseOptions {
  characterSet?: string
  collation?: string
}
export declare class MysqlDatabase extends Database<'mysql'> {
  constructor(input: MysqlDatabaseInput,options?: MysqlDatabaseOptions)
}
export declare function createMysqlDatabase(input: MysqlDatabaseInput,options?: MysqlDatabaseOptions): MysqlDatabase

export {}
