import { tableMetadataKey } from './table-common.js'
import { createPredicate } from './table-predicates.js'

// Bind by declared column, including schema-qualified joins. A bare name
// returned by SELECT * may be ambiguous when the tables use different types.
function lookup(operation) {
  const tables = [operation.table[tableMetadataKey]]
  for (const join of operation.joins ?? []) tables.push(join.table[tableMetadataKey])
  function resolve(name) {
    const dot = name.lastIndexOf('.')
    const owner = dot < 0 ? undefined : name.slice(0, dot)
    const key = name.slice(dot + 1)
    let found
    for (const { name, columnDefinitions: columns } of tables) {
      if (owner !== undefined && owner !== name) continue
      if (!Object.hasOwn(columns, key)) continue
      const definition = columns[key]
      if (owner !== undefined) return definition
      if (found && found.type !== definition.type) return
      found = definition
    }
    return found
  }
  const aliases = Array.isArray(operation.select)
    ? new Map(operation.select.map(({ alias, column }) => [alias, column])) : null
  return { resolve, output: aliases ? key => resolve(aliases.get(key) ?? key) : resolve }
}

// Do not change values observable by lifecycle hooks or rows owned by a driver.
function mapValues(row, convert) {
  let result = row
  for (const key of Object.keys(row)) {
    const value = row[key]
    if (value == null) continue
    const changed = convert(key, value)
    if (changed === value) continue
    if (result === row) result = { ...row }
    result[key] = changed
  }
  return result
}

// SQLite returns the exact JSON text. Re-encoding its parsed value could
// select a different key that only differs in whitespace or numeric spelling.
class StoredJson {
  constructor(text) { this.text = text }
}

export function copyKey(table, keys, row, { encoded = false, dialect } = {}) {
  const definitions = table[tableMetadataKey].columnDefinitions
  return Object.fromEntries(keys.map(key => {
    const value = Object.hasOwn(row, key) ? row[key] : undefined
    if (encoded && value != null && definitions[key].type === 'json') return [key, new StoredJson(value)]
    // Hooks receive shallow row copies, including mutable dates and byte arrays.
    // Copy just the visible bytes. structuredClone shares SharedArrayBuffer storage.
    if (ArrayBuffer.isView(value) && definitions[key].type !== 'json') {
      return [key, new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice()]
    }
    // pg prepares custom parser values at Bind, passing its own recursive
    // converter. Cloning rejects own methods and drops prototype methods.
    if (dialect === 'postgres' && definitions[key].type !== 'json' &&
        typeof value?.toPostgres === 'function') return [key, value]
    return [key, value !== null && typeof value === 'object' ? structuredClone(value) : value]
  }))
}

// The connection may be acquired asynchronously. Bind the same private
// values used for the reload, without adding omitted/generated columns or
// passing the StoredJson predicate wrapper to the client.
export function insertValues(values, where) {
  return mapValues(values, (key, value) => Object.hasOwn(where, key) && !(where[key] instanceof StoredJson)
    ? where[key] : value)
}

function json(value) {
  if (value instanceof StoredJson) return value.text
  return value == null ? value : JSON.stringify(value)
}

function bind(node, resolve) {
  if (node.type === 'logical') {
    const predicates = node.predicates.map(item => bind(item, resolve))
    return predicates.some((item, i) => item !== node.predicates[i]) ? createPredicate({ ...node, predicates }) : node
  }
  if (resolve(node.column)?.type !== 'json') return node
  if (node.type === 'between') return createPredicate({ ...node, lower: json(node.lower), upper: json(node.upper) })
  const { operator, value } = node
  // LIKE operates on the stored text. A reference to another column is not a parameter.
  if (node.valueType !== 'value' || operator === 'like' || operator === 'ilike') return node
  const list = (operator === 'in' || operator === 'notIn') && Array.isArray(value)
  return createPredicate({ ...node, value: list ? value.map(json) : json(value) })
}

export function encode(operation) {
  if (operation.kind === 'raw') return operation
  const { resolve, output } = lookup(operation)
  const convert = (key, value) => resolve(key)?.type === 'json' ? json(value) : value
  const row = input => mapValues(input, convert)
  const request = { ...operation }
  if (operation.kind === 'insertMany') request.values = operation.values.map(row)
  else if (operation.values) request.values = row(operation.values)
  if (operation.changes) request.changes = row(operation.changes)
  if (operation.update) request.update = row(operation.update)
  if (operation.where) request.where = operation.where.map(item => bind(item, resolve))
  if (operation.having) request.having = operation.having.map(item => bind(item, output))
  if (operation.joins) request.joins = operation.joins.map(join => ({ ...join, on: bind(join.on, resolve) }))
  return request
}

export function decode(driver, operation, result) {
  const { kind } = operation
  if (!driver.decodeValue || !result.rows || kind === 'count' || kind === 'exists' || kind === 'raw') return result
  const { output } = lookup(operation)
  const cache = new Map()
  function convert(key, value) {
    if (!cache.has(key)) cache.set(key, output(key))
    const definition = cache.get(key)
    return definition ? driver.decodeValue(value, definition) : value
  }
  return { ...result, rows: result.rows.map(row => mapValues(row, convert)) }
}
