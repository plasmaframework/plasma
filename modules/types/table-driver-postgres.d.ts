import type {Client,Pool,PoolClient,PoolConfig} from 'pg'
import {Database,type DatabaseOptions} from './table-database.js'

// Keep the structural client accepted by earlier Plasma releases.
interface PostgresQueryable {
  query(...args: any[]): unknown
}
/** A pg pool, borrowed or standalone client, or explicit pool configuration. */
export type PostgresDatabaseInput = PoolConfig | Pool | Client | PoolClient | PostgresQueryable
export interface PostgresDatabaseOptions extends DatabaseOptions {
  maintenanceDatabase?: string
  template?: string
}
export declare class PostgresDatabase extends Database<'postgres'> {
  constructor(input: PostgresDatabaseInput,options?: PostgresDatabaseOptions)
}
export declare function createPostgresDatabase(input: PostgresDatabaseInput,options?: PostgresDatabaseOptions): PostgresDatabase

export {}
