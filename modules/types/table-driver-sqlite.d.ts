import {Database,type DatabaseOptions} from './table-database.js'

export interface SqliteRunResult {
  changes: number | bigint
  lastInsertRowid: unknown
}
export interface SqliteStatement {
  all(...values: unknown[]): unknown[]
  get(...values: unknown[]): unknown
  run(...values: unknown[]): SqliteRunResult
  reader?: boolean
  columns?: () => unknown[]
  columnNames?: string[]
}
/** Supplied clients remain caller-owned. */
export interface SqliteDatabaseClient {
  prepare(sql: string): SqliteStatement
  exec(sql: string): unknown
  close?: () => void
}
export interface SqliteDatabaseConfig {
  /** Use :memory: or an application-owned file in a private directory. */
  filename: string
  /** Defaults to false, including on Node. */
  foreignKeys?: boolean
  /** Milliseconds. Defaults to 5000. */
  busyTimeout?: number
}
export declare class SqliteDatabase extends Database<'sqlite'> {
  constructor(input: SqliteDatabaseClient | SqliteDatabaseConfig,options?: DatabaseOptions)
}
export declare function createSqliteDatabase(
  input: SqliteDatabaseClient | SqliteDatabaseConfig,options?: DatabaseOptions
): SqliteDatabase

export {}
