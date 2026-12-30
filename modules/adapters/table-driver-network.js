import {AsyncLocalStorage} from 'node:async_hooks'
import {insertIdentity,relationKeys,storedIdentity,tableMetadataKey} from './table-common.js'
import {compile,emptyInsert,rowResult} from './table-driver-compiler.js'

const levels = new Set(['read uncommitted','read committed','repeatable read','serializable'])
const protectedNames = new Set(['mysql','sys','information_schema','performance_schema','postgres','template0','template1'])
const readbackClient = Symbol('readbackClient')

// Sort and page the original columns. A JavaScript Date alone cannot
// identify two rows in the same millisecond. Keep the server's spelling
// private, without reserving a column name in an application projection.
export function timestampProjection(operation,text,quote,format) {
  const keys = operation[storedIdentity]
  if (!keys) return
  const definitions = operation.table[tableMetadataKey].columnDefinitions
  const stamps = keys.filter(key => definitions[key]?.type === 'timestamp')
  if (!stamps.length) return
  if (operation.returning) {
    const extra = stamps.map(key => format(quote(key))).join(', ')
    return {text:text+', '+extra,stamps}
  }
  // A scoped mutation reads only the keys and bypasses public decoding.
  const fields = operation.select.map(field => {
    const name = quote(field.alias)
    return stamps.includes(field.column) ? format('k.'+name)+' as '+name : 'k.'+name
  })
  return {text:'select '+fields.join(', ')+' from ('+text+') as k'}
}

export function timestampResult(operation,stamps,fields,input,count) {
  const columns = fields.slice(0,-stamps.length)
  const rows = input.map(values => Object.fromEntries(columns.map(({name},i) => [name,values[i]])))
  const links = operation[relationKeys]
  const data = rowResult(operation,rows,links ? undefined : count)
  const exact = (row,index) => {
    let stored
    stamps.forEach((key,i) => {
      const value = input[index][columns.length+i]
      // MySQL pads with zeroes. Keep ordinary dates and custom parser
      // results when no precision would be lost.
      if (typeof value === 'string' && /\.\d{3}\d*[1-9]/.test(value)) {
        stored ??= {...row}
        stored[key] = value
      }
    })
    return stored
  }
  if (links) data[relationKeys] = rows.map(exact)
  else if (rows.length) data[storedIdentity] = exact(rows[0],0)
  return data
}

// Never infer a destructive target from process credentials, a default
// database, or conflicting URI and option names. Each dialect also checks
// the live connection before closing the original pool.
export function targetDatabase(config,engine) {
  const mysql = engine === 'MySQL'
  const uri = typeof config === 'string' ? config : mysql ? config.uri : config.connectionString
  let url, path
  if (uri) {
    try {
      url = new URL(uri)
      path = decodeURIComponent(url.pathname.slice(1))
    } catch { throw new Error('Invalid ' + engine + ' connection URL') }
    if (!(mysql ? url.protocol === 'mysql:' : ['postgres:','postgresql:'].includes(url.protocol)) ||
        url.searchParams.has('database') || url.searchParams.has('dbname') ||
        (path && config.database != null && path !== config.database)) {
      throw new Error(engine + ' database name does not match')
    }
  }
  const database = config.database ?? path
  if (typeof database !== 'string' || !database) throw new Error(engine + ' database config requires a database name')
  if (database.includes('\0') || protectedNames.has(database.toLowerCase())) {
    throw new Error('Refusing to recreate a system or unnamed database')
  }
  return {database,url}
}

export class NetworkDriver {
  #adapter
  #config
  #settings
  #client
  #pool
  #transactions = new Map()
  #serial = 0
  #queue = Promise.resolve()
  #scope = new AsyncLocalStorage()
  #active = 0
  #closed = false
  #resetting = false

  constructor(adapter,input,options) {
    this.#adapter = adapter
    this.#settings = {...options}
    if (input && typeof input.query === 'function') {
      this.#client = input
      this.#pool = adapter.isPool(input)
    } else {
      const uri = adapter.acceptsURI && typeof input === 'string' && input.trim().length > 0
      if (!uri && (!input || typeof input !== 'object' || Array.isArray(input))) {
        throw new TypeError('Invalid ' + adapter.label + ' database configuration')
      }
      this.#config = typeof input === 'string' ? input : adapter.copyConfig?.(input) ?? {...input}
      this.#pool = true
      this.#client = adapter.open(this.#config)
    }
  }

  get dialect() { return this.#adapter.dialect }
  get capabilities() { return this.#adapter.capabilities }
  compileSql(operation) { return [compile(this.dialect,operation)] }

  #ensureOpen() {
    if (this.#closed) throw new Error(this.#adapter.label + ' database is closed')
    if (this.#resetting) throw new Error(this.#adapter.label + ' database reset is in progress')
  }

  #transaction(token) {
    const client = this.#transactions.get(token)
    if (!client) throw new Error('Unknown transaction token: ' + token?.id)
    return client
  }

  async #use(transaction,run) {
    this.#ensureOpen()
    const client = transaction == null ? this.#client : this.#transaction(transaction)
    this.#active++
    try { return await run(client) }
    finally { this.#active-- }
  }

  async execute({operation,transaction,[insertIdentity]:identity}) {
    this.#ensureOpen()
    const empty = emptyInsert(operation)
    if (empty) return empty
    const statement = compile(this.dialect,operation)
    const run = client => this.#adapter.execute(client,statement,operation,operation.kind === 'insert' ? identity : undefined)
    if (!identity || !this.#pool || transaction != null) return this.#use(transaction,run)
    // A temporary table can shadow a different table on another session.
    // Acquire after preparation and keep the lease through all eager reads.
    if (!identity[readbackClient]) {
      this.#active++
      identity.release = () => {
        this.#active--
        identity[readbackClient]?.release()
      }
      identity[readbackClient] = await this.#reserve()
    }
    return run(identity[readbackClient])
  }
  async executeScript(sql,transaction) { await this.#use(transaction,client => client.query(sql)) }
  async hasTable(table,transaction) {
    return this.#use(transaction,client => this.#adapter.probe(client,table))
  }
  async hasColumn(table,column,transaction) {
    return this.#use(transaction,client => this.#adapter.probe(client,table,column))
  }

  async #reserve() {
    return this.#pool ? this.#adapter.acquire(this.#client) : this.#client
  }

  #discard(client,error) {
    if (this.#pool) this.#adapter.discard(client,error)
    // Leave externally owned handles alone but retire the driver after
    // an uncertain transaction outcome.
    else this.#closed = true
  }

  async beginTransaction(options) {
    this.#ensureOpen()
    const {isolationLevel,readOnly} = options ?? {}
    if (isolationLevel !== undefined && !levels.has(isolationLevel)) throw new TypeError('Invalid isolation level')
    if (readOnly !== undefined && typeof readOnly !== 'boolean') throw new TypeError('Invalid readOnly option')
    this.#active++
    try {
      const client = await this.#reserve()
      try { await this.#adapter.begin(client,isolationLevel,readOnly) }
      catch (error) { this.#discard(client,error); throw error }
      const token = Object.freeze({id:'tx_' + ++this.#serial})
      this.#transactions.set(token,client)
      return token
    } finally { this.#active-- }
  }

  async #end(token,command) {
    const client = this.#transaction(token)
    this.#transactions.delete(token)
    this.#active++
    try {
      await this.#adapter.end(client,command)
      if (this.#pool) client.release?.()
    } catch (error) {
      this.#discard(client,error)
      throw error
    } finally { this.#active-- }
  }

  async commitTransaction(token) { await this.#end(token,'commit') }
  async rollbackTransaction(token) { await this.#end(token,'rollback') }
  async #point(token,action,name) {
    await this.#transaction(token).query(action + ' ' + this.#adapter.quote(name))
  }
  async createSavepoint(token,name) { await this.#point(token,'savepoint',name) }
  async rollbackToSavepoint(token,name) { await this.#point(token,'rollback to savepoint',name) }
  async releaseSavepoint(token,name) { await this.#point(token,'release savepoint',name) }

  #idle(action) {
    const prefix = this.#adapter.label + ' database cannot ' + action
    if (this.#transactions.size) throw new Error(prefix + ' while transactions are open')
    if (this.#active || this.#resetting) throw new Error(prefix + ' while in use')
  }

  async close() {
    this.#idle('close')
    if (!this.#closed && this.#config != null) {
      this.#closed = true
      await this.#client.end()
    }
  }

  async wipe() {
    if (this.#config == null) throw new Error(this.#adapter.label + ' database wipe() requires config-based construction')
    this.#idle('wipe')
    this.#ensureOpen()
    this.#resetting = true
    try {
      await this.#adapter.recreate(this.#client,this.#config,this.#settings,async () => {
        this.#closed = true
        await this.#client.end()
      })
    } finally {
      this.#resetting = false
      if (this.#closed) {
        this.#client = this.#adapter.open(this.#config)
        this.#closed = false
      }
    }
  }

  async #locked(name,run) {
    const client = await this.#reserve()
    const driver = this.#pool ? new this.constructor(client) : this
    driver.#scope = this.#scope
    try {
      const unlock = await this.#adapter.lock(client,name)
      let value
      try {
        value = await run(driver)
        if (driver.#transactions.size) throw new Error('Migration left a transaction open')
      } catch (error) {
        try { await unlock() } catch {}
        throw error
      }
      await unlock()
      if (this.#pool) client.release?.()
      return value
    } catch (error) {
      if (this.#pool) this.#adapter.discard(client,error)
      throw error
    } finally {
      // A callback must not retain the authority of a released pool client.
      if (driver !== this) {
        driver.#closed = true
        driver.#transactions.clear()
      }
    }
  }

  async withMigrationLock(name,run) {
    this.#ensureOpen()
    if (this.#scope.getStore()) throw new Error(this.#adapter.label + ' migration lock is already held by this database')
    const before = this.#queue
    const {promise,resolve} = Promise.withResolvers()
    this.#queue = promise
    this.#active++
    try {
      await before
      return await this.#scope.run(true,() => this.#locked(name,run))
    } finally {
      this.#active--
      resolve()
    }
  }
}
