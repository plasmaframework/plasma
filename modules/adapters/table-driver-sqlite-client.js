import {lstatSync,realpathSync} from 'node:fs'
import {unlink} from 'node:fs/promises'
import {basename,dirname,join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {
  compile,decodeBoolean,emptyInsert,identifier,insertKey,isRead,normaliseRows,rowResult
} from './table-driver-compiler.js'

const capabilities = Object.freeze({
  returning:true,savepoints:true,upsert:true,transactionalDdl:true,migrationLock:false
})

function configuration(input) {
  const {filename,foreignKeys,busyTimeout = 5000} = input
  if (!Number.isSafeInteger(busyTimeout) || busyTimeout < 0) throw new TypeError('Invalid SQLite busy timeout')
  if (typeof filename !== 'string' || !filename || filename.includes('\0') || ['.','..'].includes(basename(filename))) {
    throw new TypeError('Missing SQLite filename')
  }
  // Keep resets anchored to the original directory even if the caller later
  // changes cwd, retargets a symlink or mutates the configuration object.
  const file = filename === ':memory:' ? filename : join(realpathSync(dirname(filename)),basename(filename))
  return {file,foreignKeys,timeout:busyTimeout > 2147483647 ? 0 : busyTimeout}
}

function checkedFiles(file) {
  if (file === ':memory:') return []
  if (realpathSync(dirname(file)) !== dirname(file)) throw new Error('SQLite database directory changed')
  const files = [file,file + '-wal',file + '-shm',file + '-journal']
  for (const path of files) {
    const stat = lstatSync(path,{throwIfNoEntry:false})
    if (stat && !stat.isFile()) throw new Error('Expected a regular SQLite file')
  }
  return files
}

function open({file,foreignKeys,timeout}) {
  const Client = 'Bun' in globalThis ? import.meta.require?.('bun:sqlite').Database :
    globalThis.process?.getBuiltinModule?.('node:sqlite')?.DatabaseSync
  if (!Client) throw new Error('SQLite config-based construction requires node:sqlite (Node.js 22.5+) or bun:sqlite; pass a SQLite database client instead')
  checkedFiles(file)
  const db = new Client(file)
  try {
    db.exec('pragma foreign_keys = ' + (foreignKeys ? 'on' : 'off'))
    db.exec('pragma busy_timeout = ' + timeout)
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

async function erase(file) {
  for (let attempt = 0; ; attempt++) {
    try { return await unlink(file) }
    catch (error) {
      if (error.code === 'ENOENT') return
      if (attempt === 10 || !['EBUSY','EPERM','EMFILE','ENFILE'].includes(error.code)) throw error
      await delay(100 * (attempt + 1))
    }
  }
}

function timestamp(date) {
  return date.toISOString().replace('T',' ').replace(/(?:\.000)?Z$/,'')
}

function parameter(value) {
  if (value == null) return null
  if (typeof value === 'boolean') return +value
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new TypeError('SQLite Date parameters must be valid dates')
    return timestamp(value)
  }
  if (typeof value === 'object' && !ArrayBuffer.isView(value)) {
    throw new TypeError('SQLite object parameters must be Date or typed array instances')
  }
  return value
}

function reads(operation,statement) {
  if (operation.kind !== 'raw') return isRead(operation.kind) || operation.returning !== undefined
  if (typeof statement.reader === 'boolean') return statement.reader
  if (statement.columns) return statement.columns().length > 0
  try { return statement.columnNames?.length > 0 } catch { return false }
}

// Node and Bun expose sqlite3_get_autocommit under different names. Other
// clients need only implement prepare/exec and may expose neither flag.
function transactionState(db) {
  try {
    const live = db.isTransaction ?? db.inTransaction
    if (typeof live === 'boolean') return live
  } catch {
    // An unavailable flag must not replace the original statement error.
  }
}

export class SqliteDatabaseDriver {
  #config
  #db
  #active
  #lost
  #sequence = 0
  #wiping = false

  constructor(input) {
    if (typeof input.prepare === 'function' && typeof input.exec === 'function') this.#db = input
    else {
      this.#config = configuration(input)
      this.#db = open(this.#config)
    }
  }

  get dialect() { return 'sqlite' }
  get capabilities() { return capabilities }
  compileSql(operation) { return [compile('sqlite',operation)] }

  decodeValue(value,column) {
    if (typeof value !== 'string') return decodeBoolean(value,column)
    if (column.type === 'json') {
      try { return JSON.parse(value) } catch { return value }
    }
    if (column.type === 'timestamp') {
      const date = new Date(value.replace(' ','T') + 'Z')
      if (!Number.isNaN(date.getTime()) && timestamp(date) === value) return date
    }
    return value
  }

  #connection(transaction,cleanup = false) {
    if (!this.#db) throw new Error('SQLite database is closed')
    if (transaction != null && transaction !== this.#active) {
      throw new Error('Unknown transaction token: ' + transaction.id)
    }
    if (this.#active && !cleanup) {
      if (this.#lost) throw this.#lost
      if (transactionState(this.#db) === false) {
        this.#lost = new Error('SQLite transaction has ended')
        throw this.#lost
      }
    }
    return this.#db
  }

  // A constraint or trigger may roll back the entire transaction. Remember
  // the loss before control returns to a callback that could catch the error
  // or open a new transaction on the borrowed handle.
  #statement(target,method,args) {
    if (!this.#active) return target[method](...args)
    try {
      const result = target[method](...args)
      if (transactionState(this.#db) === false) this.#lost = new Error('SQLite transaction has ended')
      return result
    } catch (cause) {
      const state = transactionState(this.#db)
      if (state !== true) this.#lost = new Error(state === false ?
        'SQLite transaction has ended' : 'SQLite transaction state is unknown',{cause})
      throw cause
    }
  }

  async execute({operation,transaction}) {
    const empty = emptyInsert(operation)
    const database = this.#connection(empty ? undefined : transaction)
    if (empty) return empty
    const {text,values} = compile('sqlite',operation)
    const statement = database.prepare(text)
    const args = values.map(parameter)
    if (reads(operation,statement)) {
      const rows = normaliseRows(operation.kind,this.#statement(statement,'all',args))
      const affected = isRead(operation.kind) || operation.kind === 'raw' ? undefined : rows.length
      return rowResult(operation,rows,affected)
    }
    const {changes,lastInsertRowid} = this.#statement(statement,'run',args)
    return {affectedRows:Number(changes),insertId:insertKey(operation) === undefined ? undefined : lastInsertRowid}
  }

  async executeScript(sql,transaction) {
    this.#statement(this.#connection(transaction),'exec',[sql])
  }

  async hasTable({name,schema},transaction) {
    const master = (schema ? identifier(schema) + '.' : '') + 'sqlite_master'
    const sql = 'select 1 from ' + master + ' where type = ? and name = ? limit 1'
    return this.#connection(transaction).prepare(sql).get('table',name) != null
  }

  async hasColumn({name,schema},column,transaction) {
    const sql = 'pragma ' + (schema ? identifier(schema) + '.' : '') + 'table_info(' + identifier(name) + ')'
    return this.#connection(transaction).prepare(sql).all().some(row => row.name === column)
  }

  #idle(action) {
    if (this.#active) throw new Error('SQLite database cannot ' + action + ' while transactions are open')
    if (this.#wiping) throw new Error('SQLite database reset is already in progress')
  }

  #detach() {
    const db = this.#db
    this.#db = undefined
    if (this.#config) db?.close()
  }

  close() {
    this.#idle('close')
    if (this.#config) this.#detach()
  }

  async wipe() {
    if (!this.#config) throw new Error('SQLite database wipe() requires config-based construction')
    this.#idle('wipe')
    const files = checkedFiles(this.#config.file)
    this.#wiping = true
    try {
      this.#detach()
      try { for (const file of files) await erase(file) }
      finally { this.#db = open(this.#config) }
    } finally {
      this.#wiping = false
    }
  }

  async beginTransaction(options) {
    const db = this.#connection()
    if (options?.isolationLevel === 'read uncommitted') db.exec('pragma read_uncommitted = true')
    db.exec('begin')
    this.#active = Object.freeze({id:'tx_' + ++this.#sequence})
    return this.#active
  }

  #transaction(token,cleanup = false) {
    if (token == null) throw new TypeError('Missing transaction token')
    return this.#connection(token,cleanup)
  }

  #finish(token,commit) {
    const db = this.#transaction(token,true)
    const lost = this.#lost
    this.#active = undefined
    this.#lost = undefined
    const state = transactionState(db)
    // Never finish a replacement transaction opened by the owner. For an
    // opaque handle with a failed statement only a rollback is safe.
    if (lost && state === true) throw lost
    const uncertain = lost && state === undefined
    let failure = uncertain ? lost : undefined
    if (commit && !uncertain) {
      try { db.exec('commit'); return }
      catch (error) { failure = error }
    }
    try { db.exec('rollback') }
    catch (rollback) {
      // The connection may still have uncommitted work. A borrowed handle
      // remains caller-owned but must never be used by this driver again.
      const errors = commit ? [failure,rollback] : [rollback]
      if (state !== false) {
        try {
          this.#detach()
          if (this.#config) this.#db = open(this.#config)
        } catch (cleanup) { errors.push(cleanup) }
      }
      if (errors.length === 1) throw rollback
      if (commit && uncertain) throw new AggregateError(errors,'SQLite transaction state is unknown and rollback failed',{cause:lost})
      throw new AggregateError(errors,commit ? 'SQLite commit and rollback both failed' :
        'SQLite rollback and connection cleanup both failed',{cause:errors[0]})
    }
    if (commit) throw failure
  }

  async commitTransaction(token) { this.#finish(token,true) }
  async rollbackTransaction(token) { this.#finish(token,false) }
  async createSavepoint(token,name) { this.#transaction(token).exec('savepoint ' + identifier(name)) }
  #cleanup(token,sql) {
    const db = this.#transaction(token,true)
    // Keep SQLite's original missing-savepoint errors after auto-rollback.
    if (this.#lost && transactionState(db) !== false) throw this.#lost
    db.exec(sql)
  }
  async rollbackToSavepoint(token,name) { this.#cleanup(token,'rollback to savepoint ' + identifier(name)) }
  async releaseSavepoint(token,name) { this.#cleanup(token,'release savepoint ' + identifier(name)) }
}
