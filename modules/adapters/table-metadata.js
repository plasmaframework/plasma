import { columnMetadataKey, tableMetadataKey } from './table-common.js'

export { columnMetadataKey, tableMetadataKey }
export { belongsTo, hasMany, hasManyThrough, hasOne } from './table-relations.js'

function tableRef(name) {
  const [schema, ...rest] = name.split('.')
  return rest.length ? { schema, name: rest.join('.') } : { name }
}

// Builders are mutable, even when a modifier narrows the output type.
// Building a table takes a snapshot without replacing the caller's builders.
export class ColumnBuilder {
  #definition
  constructor(definition) { this.#definition = definition }
  nullable() { this.#definition.nullable = true; return this }
  notNull() { this.#definition.nullable = false; return this }
  default(value) { this.#definition.default = { kind: 'literal', value }; return this }
  defaultNow() { this.#definition.default = { kind: 'now' }; return this }
  defaultSql(expression) { this.#definition.default = { kind: 'sql', expression }; return this }
  primaryKey() { this.#definition.primaryKey = true; return this }
  unique(name) { this.#definition.unique = name ? { name } : true; return this }
  references(table, columnsOrName, name) {
    const keys = name === undefined ? 'id' : columnsOrName
    const { onDelete, onUpdate } = this.#definition.references ?? {}
    this.#definition.references = {
      table: tableRef(table),
      columns: Array.isArray(keys) ? [...keys] : [keys],
      onDelete, onUpdate,
      name: name === undefined ? String(columnsOrName) : name
    }
    return this
  }
  #action(key, value) {
    const ref = this.#definition.references
    if (!ref) throw new Error(key + '() requires references() to be set first')
    ref[key] = value
    return this
  }
  onDelete(action) { return this.#action('onDelete', action) }
  onUpdate(action) { return this.#action('onUpdate', action) }
  check(expression, name) {
    const checks = this.#definition.checks ??= []
    checks.push({ expression, name })
    return this
  }
  comment(text) { this.#definition.comment = text; return this }
  computed(expression, options) {
    this.#definition.computed = { expression, stored: options?.stored ?? true }
    return this
  }
  unsigned() { this.#definition.unsigned = true; return this }
  autoIncrement() { this.#definition.autoIncrement = true; return this }
  identity(options) { this.#definition.identity = options ?? {}; return this }
  collate(name) { this.#definition.collate = name; return this }
  charset(name) { this.#definition.charset = name; return this }
  length(value) { this.#definition.length = value; return this }
  precision(value, scale) {
    this.#definition.precision = value
    if (scale !== undefined) this.#definition.scale = scale
    return this
  }
  scale(value) { this.#definition.scale = value; return this }
  timezone(enabled = true) { this.#definition.withTimezone = enabled; return this }
  build() {
    const { checks } = this.#definition
    return { ...this.#definition, checks: checks ? [...checks] : undefined }
  }
}

function temporal(type, options) {
  return new ColumnBuilder({ type, precision: options?.precision, withTimezone: options?.withTimezone })
}

export const column = {
  varchar(length) { return new ColumnBuilder({ type: 'varchar', length }) },
  text() { return new ColumnBuilder({ type: 'text' }) },
  integer() { return new ColumnBuilder({ type: 'integer' }) },
  bigint() { return new ColumnBuilder({ type: 'bigint' }) },
  decimal(precision, scale) { return new ColumnBuilder({ type: 'decimal', precision, scale }) },
  boolean() { return new ColumnBuilder({ type: 'boolean' }) },
  uuid() { return new ColumnBuilder({ type: 'uuid' }) },
  date() { return new ColumnBuilder({ type: 'date' }) },
  time(options) { return temporal('time', options) },
  timestamp(options) { return temporal('timestamp', options) },
  json() { return new ColumnBuilder({ type: 'json' }) },
  binary(length) { return new ColumnBuilder({ type: 'binary', length }) },
  enum(values) { return new ColumnBuilder({ type: 'enum', enumValues: [...values] }) }
}

export function timestamps() {
  return {
    created_at: new ColumnBuilder({ type: 'timestamp' }),
    updated_at: new ColumnBuilder({ type: 'timestamp' })
  }
}

export function fail(messageOrIssues, path) {
  const issues = typeof messageOrIssues === 'string' ? [{ message: messageOrIssues, path }] : [...messageOrIssues]
  return { issues }
}

function primaryKeys(name, columns, keys) {
  if (keys === undefined) {
    if (!Object.hasOwn(columns, 'id')) throw new Error('Table "' + name + '" must include an "id" column or an explicit primaryKey')
    return ['id']
  }
  const list = Array.isArray(keys) ? [...keys] : [keys]
  if (!list.length) throw new Error('Table "' + name + '" primaryKey must contain at least one column')
  for (const key of list) {
    if (!Object.hasOwn(columns, key)) throw new Error('Table "' + name + '" primaryKey column "' + key + '" does not exist')
  }
  return list
}

export function table(options) {
  const { name, columns } = options
  const primaryKey = primaryKeys(name, columns, options.primaryKey)
  const times = options.timestamps
  const timestamps = times ? { createdAt: times.createdAt ?? 'created_at', updatedAt: times.updatedAt ?? 'updated_at' } : null
  const result = Object.create(null)
  // Use own data properties even for identifiers such as "__proto__".
  const definitions = Object.fromEntries(Object.keys(columns).map(columnName => {
    const builder = columns[columnName]
    if (!(builder instanceof ColumnBuilder)) {
      throw new Error('Invalid column "' + columnName + '" for table "' + name + '". Expected a column(...) builder')
    }
    const reference = Object.freeze({ tableName: name, columnName, qualifiedName: name + '.' + columnName })
    result[columnName] = Object.freeze({ kind: 'column', [columnMetadataKey]: reference })
    return [columnName, builder.build()]
  }))
  const { beforeWrite, afterWrite, beforeDelete, afterDelete, afterRead, validate } = options
  Object.defineProperty(result, tableMetadataKey, {
    value: Object.freeze({
      name, columns, primaryKey, timestamps, columnDefinitions: Object.freeze(definitions),
      beforeWrite, afterWrite, beforeDelete, afterDelete, afterRead, validate
    })
  })
  return Object.freeze(result)
}

export function getTableReference(table) {
  const { name, columns, primaryKey, timestamps } = table[tableMetadataKey]
  return { kind: 'table', name, columns, primaryKey, timestamps }
}

export function getTableName(table) { return table[tableMetadataKey].name }
export function getTableColumns(table) { return table[tableMetadataKey].columns }
export function getTableColumnDefinitions(table) { return table[tableMetadataKey].columnDefinitions }
export function getTableValidator(table) { return table[tableMetadataKey].validate }
export function getTableBeforeWrite(table) { return table[tableMetadataKey].beforeWrite }
export function getTableAfterWrite(table) { return table[tableMetadataKey].afterWrite }
export function getTableBeforeDelete(table) { return table[tableMetadataKey].beforeDelete }
export function getTableAfterDelete(table) { return table[tableMetadataKey].afterDelete }
export function getTableAfterRead(table) { return table[tableMetadataKey].afterRead }
export function getTablePrimaryKey(table) { return table[tableMetadataKey].primaryKey }
export function getTableTimestamps(table) { return table[tableMetadataKey].timestamps }
