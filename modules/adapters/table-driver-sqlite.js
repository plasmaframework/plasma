import {Database} from './table-database.js'
import {SqliteDatabaseDriver} from './table-driver-sqlite-client.js'

export class SqliteDatabase extends Database {
  constructor(input,options = {}) {
    super(new SqliteDatabaseDriver(input),options)
  }
}

export function createSqliteDatabase(input,options = {}) {
  return new SqliteDatabase(input,options)
}
