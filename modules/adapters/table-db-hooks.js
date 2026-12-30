import { DataTableValidationError } from './table-common.js'

function invalid({ table, operation, source }, reason, issues, column) {
  const metadata = { table, operation }
  if (source) metadata.source = source
  if (column) metadata.column = column
  throw new DataTableValidationError(reason + ' table "' + table + '"', issues, { metadata })
}

function invoke(meta, source, operation, context) {
  const callback = meta[source]
  if (!callback) return
  const result = callback(context)
  const info = { table: meta.name, operation, source }
  const description = 'Invalid ' + source + ' callback result for'
  if (typeof result?.then === 'function') {
    // A rejected callback promise must not escape as an unhandled rejection.
    Promise.resolve(result).catch(() => {})
    invalid(info, description, [{ message: source + ' callbacks must be synchronous and cannot return a Promise' }])
  }
  if (source === 'afterWrite' || source === 'afterDelete') return
  const object = result !== null && typeof result === 'object'
  if (object && 'issues' in result) {
    const { issues } = result
    const key = issues[0]?.path?.[0]
    if (typeof key === 'string' && key) invalid(info, 'Invalid value for column "' + key + '" in', issues, key)
    invalid(info, 'Invalid value for', issues)
  }
  if (source === 'beforeDelete') {
    if (result !== undefined) invalid(info, description, [{ message: 'Expected beforeDelete to return nothing or { issues }' }])
    return
  }
  if (!object || !('value' in result)) {
    const validator = source === 'validate'
    const label = validator ? 'validator' : source
    invalid(info, validator ? 'Invalid validator result for' : description,
      [{ message: 'Expected ' + label + ' to return { value } or { issues }' }])
  }
  const { value } = result
  if (source !== 'afterRead') return checkedValues(meta, value, operation, source)
  if (!isRow(value)) invalid(info, description, [{ message: 'Expected afterRead to return an object value' }])
  return { ...value }
}

function isRow(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function checkedValues(meta, input, operation, source) {
  const info = { table: meta.name, operation, source }
  if (!isRow(input)) invalid(info, 'Invalid value for', [{ message: 'Expected object' }])
  const values = {}
  for (const key of Object.keys(input)) {
    if (!Object.hasOwn(meta.columns, key)) invalid(info, 'Unknown column "' + key + '" for', [], key)
    put(values, key, input[key])
  }
  return values
}

// A column or relation named "__proto__" is ordinary data.
export function put(target, key, value) {
  if (key === '__proto__') Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true })
  else target[key] = value
}

export function prepare(meta, input, operation, now, touch, inserting) {
  const { name: tableName, timestamps, columns } = meta
  let value = checkedValues(meta, input, operation)
  for (const source of ['beforeWrite', 'validate']) {
    if (meta[source]) value = invoke(meta, source, operation, { tableName, operation, value })
  }
  if (touch && timestamps) {
    function setTime(key) {
      if (Object.hasOwn(columns, key) && (!Object.hasOwn(value, key) || value[key] === undefined)) put(value, key, now)
    }
    if (inserting) setTime(timestamps.createdAt)
    setTime(timestamps.updatedAt)
  }
  return value
}

export function afterRead(meta, rows) {
  if (!meta.afterRead) return rows
  return rows.map(value => invoke(meta, 'afterRead', 'read', { tableName: meta.name, value }))
}

export function beforeDelete(meta, state) {
  const context = {
    tableName: meta.name, where: [...state.where], orderBy: [...state.orderBy], limit: state.limit, offset: state.offset
  }
  invoke(meta, 'beforeDelete', 'delete', context)
  return context
}

export function afterDelete(meta, context, affectedRows) {
  const { where, orderBy, limit, offset } = context
  invoke(meta, 'afterDelete', 'delete', { tableName: meta.name, where, orderBy, limit, offset, affectedRows })
}

export function afterWrite(meta, operation, values, { affectedRows, insertId }) {
  invoke(meta, 'afterWrite', operation, { operation, tableName: meta.name, values, affectedRows, insertId })
}
