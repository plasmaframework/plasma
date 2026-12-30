import {Database} from './table-database.js'
import {PostgresDatabaseDriver} from './table-driver-postgres-client.js'

export class PostgresDatabase extends Database {
  constructor(input,options = {}) {
    super(new PostgresDatabaseDriver(input,options),options)
  }
}

export function createPostgresDatabase(input,options = {}) {
  return new PostgresDatabase(input,options)
}
