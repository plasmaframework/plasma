import {Database} from './table-database.js'
import {MysqlDatabaseDriver} from './table-driver-mysql-client.js'

export class MysqlDatabase extends Database {
  constructor(input,options = {}) {
    super(new MysqlDatabaseDriver(input,options),options)
  }
}

export function createMysqlDatabase(input,options = {}) {
  return new MysqlDatabase(input,options)
}
