import { DataTableDatabaseError, DataTableQueryError, insertIdentity, storedIdentity, tableMetadataKey } from './table-common.js'
import { bindQueryRuntime, isSqlStatement, query, querySnapshot, rawSql } from './table-query.js'
import { getPrimaryKeyObject } from './table-relations.js'
import { copyKey, insertValues, encode, decode } from './table-db-codec.js'
import { executeQuery } from './table-db-query.js'
import { checkMigrationReset, createMigrationRunner } from './table-migrations.js'

// Resolve the active savepoint when a nested callback reuses an ancestor
// handle. Loading the Node context API is unnecessary for ordinary queries.
let contexts
function loadContexts(moduleName = 'node:async_hooks') {
  return contexts ??= import(moduleName).then(({ AsyncLocalStorage }) => new AsyncLocalStorage(), () => null)
}

function ordered(request, orderBy) {
  if (!orderBy?.length) return request
  const clauses = Array.isArray(orderBy[0]) ? orderBy : [orderBy]
  for (const [column, direction] of clauses) request = request.orderBy(column, direction)
  return request
}

function page(request, options) {
  request = ordered(request, options?.orderBy)
  if (options?.limit !== undefined) request = request.limit(options.limit)
  if (options?.offset !== undefined) request = request.offset(options.offset)
  return request
}

function generatedId(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value !== 0
  if (typeof value === 'bigint') return value !== 0n
  return typeof value === 'string' && value.length > 0 && !/^0+$/.test(value)
}

export class Database {
  #driver
  #clock
  #context
  #scope
  #closed = false
  #counter = { next: 0 }
  #tail = Promise.resolve()

  constructor(driver, options) {
    this.#driver = driver
    this.#clock = options?.now ?? (() => new Date())
    const db = this
    this.#context = {
      get capabilities() { return db.capabilities },
      get dialect() { return db.dialect },
      now: () => this.now(),
      execute: (operation, identity) => this.#execute(operation, identity),
      transaction: fn => this.#run(tx => fn(tx.#context))
    }
  }

  get dialect() { return this.#driver.dialect }
  get capabilities() { return this.#driver.capabilities }
  now() { return this.#clock() }

  #token() {
    if (this.#closed || this.#scope?.finished) throw new DataTableQueryError('Transaction is already closed')
    return this.#scope?.token
  }
  executeScript(sql) { return this.#driver.executeScript(sql, this.#token()) }
  hasTable(table) { return this.#driver.hasTable(table, this.#token()) }
  hasColumn(table, column) { return this.#driver.hasColumn(table, column, this.#token()) }

  #requireRoot(name) {
    if (this.#scope) throw new DataTableQueryError('Cannot call ' + name + '() from a transaction-scoped database')
  }
  async close() {
    this.#requireRoot('close')
    await this.#driver.close()
  }
  async wipe() {
    this.#requireRoot('wipe')
    await this.#driver.wipe()
  }
  async migrate(migrations, options) {
    this.#requireRoot('migrate')
    const { direction = 'up', journalTable, ...bounds } = options ?? {}
    if (direction !== 'up' && direction !== 'down') throw new RangeError('Invalid migration direction')
    const runner = createMigrationRunner(this.#driver, migrations, { journalTable })
    return direction === 'up' ? runner.up(bounds) : runner.down(bounds)
  }
  async migrationStatus(migrations, options = {}) {
    this.#requireRoot('migrationStatus')
    return createMigrationRunner(this.#driver, migrations, options).status()
  }
  async reset(options) {
    this.#requireRoot('reset')
    const { migrations, journalTable, seed } = options
    if (seed !== undefined && typeof seed !== 'function') throw new TypeError('Invalid migration seed')
    const checked = checkMigrationReset(this.#driver, migrations, { journalTable })
    await this.wipe()
    await this.migrate(checked, { journalTable })
    if (seed) await seed.call(options, this)
  }

  query(table) { return query(table)[bindQueryRuntime](this) }
  async exec(input, values = []) {
    if (typeof input === 'string') input = rawSql(input, values)
    if (isSqlStatement(input)) return this.#execute({ kind: 'raw', sql: input })
    return executeQuery(this.#context, input[querySnapshot]())
  }

  async #execute(operation, identity) {
    const transaction = this.#token()
    const request = { operation: encode(operation), transaction }
    try {
      if (identity && operation.kind === 'insert' && !operation.returning) {
        identity.where = copyKey(operation.table, identity.keys, request.operation.values, { encoded: true })
        request.operation.values = insertValues(request.operation.values, identity.where)
      }
      // Eager reads must see the same session as their write, even when
      // RETURNING supplied the key and an afterWrite hook borrows the pool.
      if (identity?.reload && (this.dialect === 'mysql' || this.dialect === 'postgres')) {
        request[insertIdentity] = identity
      }
      if (identity && ((this.dialect === 'postgres' && (!identity.reload || operation.returning)) ||
          (this.dialect === 'mysql' && !identity.reload && operation.kind === 'select'))) {
        request.operation[storedIdentity] = identity.keys
      }
      const result = await this.#driver.execute(request)
      if (identity && !identity.reload && operation.kind === 'select') {
        // Scoped UPDATE/DELETE must use the selected storage keys. Public
        // decoding can collapse SQLite JSON spellings and numeric booleans.
        if (this.dialect === 'mysql') return result
        if (this.dialect === 'sqlite') {
          return { rows: result.rows?.map(row => copyKey(operation.table, identity.keys, row, { encoded: true })) }
        }
      }
      if (identity && operation.returning && result.rows?.[0]) {
        identity.where = copyKey(operation.table, identity.keys, result[storedIdentity] ?? result.rows[0], {
          encoded: this.dialect === 'sqlite', dialect: this.dialect
        })
      }
      return decode(this.#driver, operation, result)
    } catch (cause) {
      throw new DataTableDatabaseError('Database execution failed', {
        cause, metadata: { dialect: this.dialect, operationKind: operation.kind }
      })
    }
  }

  // Keep the write identity private to this request. Read hooks can change
  // the displayed key, but must never redirect the subsequent SELECT.
  async #writeAndReload(input, relations, original) {
    const snapshot = input[querySnapshot]()
    const { table } = snapshot
    const identity = { keys: [...table[tableMetadataKey].primaryKey], where: original, reload: true, release: undefined }
    const context = { ...this.#context, execute: operation => this.#execute(operation, identity) }
    try {
      const result = await executeQuery(context, snapshot)
      if (!original && !this.#checkIdentity(snapshot, result, identity)) return null
      const read = query(table).where(identity.where).with(relations).first()
      return await executeQuery(context, read[querySnapshot]())
    } finally {
      identity.release?.()
    }
  }

  #checkIdentity({ table, plan }, { row, rows, insertId }, identity) {
    const { name } = table[tableMetadataKey]
    const { keys, where } = identity
    if (plan.options.returning) {
      const visible = plan.kind === 'insert' ? row : rows[0]
      if (!visible) {
        if (plan.kind === 'update') return false
        throw new DataTableQueryError('create({ returnRow: true }) failed to return an inserted row')
      }
      if (!keys.length || keys.some(key => where[key] == null || !Object.hasOwn(visible, key) || visible[key] == null)) {
        throw new DataTableQueryError('Cannot reload a missing or null primary key for table "' + name + '"')
      }
    } else {
      if (!identity.checked && keys.length === 1 && where[keys[0]] === undefined && generatedId(insertId)) {
        where[keys[0]] = insertId
      }
      if (identity.invalid || !keys.length || keys.some(key => where[key] == null)) {
        throw new DataTableQueryError('create({ returnRow: true }) requires primary key values for table "' +
          name + '" when the database does not support RETURNING')
      }
    }
    return true
  }

  async create(table, values, options) {
    const touch = options?.touch
    if (options?.returnRow !== true) return this.query(table).insert(values, { touch })
    const returning = this.capabilities.returning
    if (returning && !options.with) {
      const { row } = await this.query(table).insert(values, { touch, returning: '*' })
      if (!row) throw new DataTableQueryError('create({ returnRow: true }) failed to return an inserted row')
      return row
    }
    const insert = query(table).insert(values, { touch, returning: returning ? '*' : undefined })
    const saved = await this.#writeAndReload(insert, options.with)
    if (!saved) throw new DataTableQueryError('create({ returnRow: true }) failed to load inserted row')
    return saved
  }
  async createMany(table, values, options) {
    const request = this.query(table)
    const touch = options?.touch
    if (options?.returnRows !== true) return request.insertMany(values, { touch })
    if (!this.capabilities.returning) throw new DataTableQueryError('createMany({ returnRows: true }) is not supported by this database')
    return (await request.insertMany(values, { touch, returning: '*' })).rows
  }

  async find(table, value, options) {
    if (value == null) return null
    const request = this.query(table)
    return (options?.with ? request.with(options.with) : request).find(value)
  }
  async findOne(table, options) {
    const request = ordered(this.query(table).where(options.where), options.orderBy)
    return (options.with ? request.with(options.with) : request).first()
  }
  async findMany(table, options) {
    let request = this.query(table)
    if (options?.where !== undefined) request = request.where(options.where)
    request = page(request, options)
    return (options?.with ? request.with(options.with) : request).all()
  }
  async count(table, options) {
    const request = this.query(table)
    return (options?.where === undefined ? request : request.where(options.where)).count()
  }

  async update(table, value, changes, options) {
    const where = getPrimaryKeyObject(table, value)
    const touch = options?.touch
    const relations = options?.with
    let updated
    if (this.capabilities.returning) {
      const change = query(table).where(where).update(changes, { touch, returning: '*' })
      updated = relations ? await this.#writeAndReload(change, relations) : (await this.exec(change)).rows[0]
    } else {
      const original = copyKey(table, Object.keys(where), where)
      const change = query(table).where(original).update(changes, { touch })
      updated = await this.#writeAndReload(change, relations, original)
    }
    if (!updated) throw new DataTableQueryError('update() failed to find row for table "' + table[tableMetadataKey].name + '"')
    return updated
  }
  async updateMany(table, changes, options) {
    return page(this.query(table).where(options.where), options).update(changes, { touch: options.touch })
  }
  async delete(table, value) {
    const result = await this.query(table).where(getPrimaryKeyObject(table, value)).delete()
    return result.affectedRows > 0
  }
  async deleteMany(table, options) {
    return page(this.query(table).where(options.where), options).delete()
  }

  transaction(callback, options) { return this.#run(callback, options) }

  #child(scope) {
    const tx = new Database(this.#driver, { now: this.#clock })
    tx.#counter = this.#counter
    tx.#scope = scope
    return tx
  }
  #invoke(callback) {
    const { storage } = this.#scope
    if (!storage) return callback(this)
    const active = new Map(storage.getStore())
    active.set(this.#scope, this)
    return storage.run(active, () => callback(this))
  }

  async #run(callback, options) {
    const driver = this.#driver
    if (this.#scope) {
      this.#token()
      const active = this.#scope.storage?.getStore()?.get(this.#scope)
      const owner = active && !active.#closed ? active : this
      if (!owner.capabilities.savepoints) throw new DataTableQueryError('Nested transactions require database savepoint support')
      return owner.#savepoint(callback)
    }
    const token = await driver.beginTransaction(options)
    const scope = { token, storage: await loadContexts(), finished: false }
    let result
    try {
      result = await this.#child(scope).#invoke(callback)
    } catch (cause) {
      scope.finished = true
      try {
        await driver.rollbackTransaction(token)
      } catch (rollback) {
        throw new AggregateError([cause, rollback], 'Database transaction and rollback both failed', { cause })
      }
      throw cause
    }
    scope.finished = true
    await driver.commitTransaction(token)
    return result
  }

  async #savepoint(callback) {
    // Siblings share a SQL stack and must not overlap. Each child has its
    // own queue so descendants can enter immediately, in stack order.
    const previous = this.#tail
    let unlock
    const ticket = this.#tail = new Promise(resolve => { unlock = resolve })
    await previous
    let failed = true
    try {
      const token = this.#token()
      const name = 'sp_' + this.#counter.next++
      await this.#driver.createSavepoint(token, name)
      this.#token()
      const tx = this.#child(this.#scope)
      let result
      try {
        result = await tx.#invoke(callback)
      } catch (cause) {
        tx.#closed = true
        const failures = [cause]
        for (const method of ['rollbackToSavepoint', 'releaseSavepoint']) {
          try { await this.#driver[method](token, name) } catch (error) { failures.push(error) }
        }
        if (failures.length > 1) throw new AggregateError(failures, 'Nested transaction cleanup failed', { cause })
        throw cause
      }
      tx.#closed = true
      this.#token()
      await this.#driver.releaseSavepoint(token, name)
      failed = false
      return result
    } finally {
      // Give a rejected Promise.all and its parent transaction the current
      // turn to close the scope before starting an already queued sibling.
      if (failed && this.#tail !== ticket) setTimeout(unlock, 0)
      else unlock()
    }
  }
}
