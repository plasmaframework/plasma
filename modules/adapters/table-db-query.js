import { DataTableQueryError, tableMetadataKey } from './table-common.js'
import { normalizeWhereInput } from './table-predicates.js'
import { getPrimaryKeyObject } from './table-relations.js'
import { afterDelete, afterRead, afterWrite, beforeDelete, prepare } from './table-db-hooks.js'
import { copyRows, keyPredicate, readTree, selectRows } from './table-db-relations.js'

export async function executeQuery(context, { table, state, plan }) {
  const { kind } = plan
  switch (kind) {
    case 'count':
    case 'exists': {
      const { where, joins, groupBy, having } = state
      const { rows } = await context.execute({ kind, table, joins, where, groupBy, having })
      const first = rows?.[0]
      const count = typeof first?.count === 'number' ? first.count : rows?.length ?? 0
      if (kind === 'count') return count
      return typeof first?.exists === 'boolean' ? first.exists : count > 0
    }
    case 'all':
    case 'first':
    case 'find': {
      if (kind === 'find') state.where.push(normalizeWhereInput(getPrimaryKeyObject(table, plan.value)))
      if (kind !== 'all') state.limit = 1
      const rows = readTree(table, await selectRows(context, table, state), state.with)
      return kind === 'all' ? rows : rows[0] ?? null
    }
    case 'insert':
    case 'insertMany':
    case 'upsert':
    case 'update':
    case 'delete':
      return write(context, table, state, plan)
    default:
      throw new DataTableQueryError('Unknown query execution mode')
  }
}

function unconditional(node) {
  if (node.type === 'logical') return node.operator === 'and'
    ? node.predicates.every(unconditional) : node.predicates.some(unconditional)
  return node.type === 'comparison' && node.operator === 'notIn' && Array.isArray(node.value) && !node.value.length
}

function selection(context, kind, returning) {
  if (!returning) return
  if (!context.capabilities.returning) throw new DataTableQueryError(kind + '() returning is not supported by this database')
  return returning === '*' ? '*' : [...returning]
}

function modify(context, request, state) {
  if (!state.orderBy.length && state.limit === undefined && state.offset === undefined) {
    return context.execute(request)
  }
  // Pin the affected keys within the same transaction as the write. This
  // also covers drivers whose UPDATE/DELETE does not support ORDER BY.
  return context.transaction(async tx => {
    const table = request.table
    const { name, primaryKey } = table[tableMetadataKey]
    const select = primaryKey.map(column => ({ column, alias: column }))
    const { with: _, ...clauses } = state
    const { rows: keys } = await tx.execute({ kind: 'select', table, ...clauses, select }, { keys: primaryKey })
    if (!keys?.length) return { affectedRows: 0 }
    // SQLite permits several rows with the same nullable primary key.
    // A derived IS NULL predicate could change rows outside the page.
    if (!primaryKey.length || keys.some(row => primaryKey.some(key => !Object.hasOwn(row, key) || row[key] == null))) {
      throw new DataTableQueryError('Cannot scope ' + request.kind + '() by a missing or null primary key for table "' + name + '"')
    }
    return tx.execute({ ...request, where: [keyPredicate(keys, primaryKey)] })
  })
}

async function write(context, table, state, { kind, options, values, changes }) {
  const meta = table[tableMetadataKey]
  const touch = options?.touch ?? true
  const operation = kind === 'delete' || kind === 'update' ? kind : 'create'
  const request = { kind, table }
  const prepared = []
  const stage = (input, inserting) => {
    const row = prepare(meta, input, operation, context.now(), touch, inserting)
    prepared.push(row)
    return row
  }
  let result, deletion
  if (operation === 'create') {
    if (kind === 'upsert' && !context.capabilities.upsert) throw new DataTableQueryError('Database does not support upsert')
    if (kind === 'insertMany') {
      request.values = values.map(value => stage(value, true))
      if (prepared.length && prepared.every(row => !Object.keys(row).length)) {
        throw new DataTableQueryError('insertMany() requires at least one explicit value across the batch')
      }
    } else {
      request.values = stage(values, true)
      if (kind === 'upsert') {
        request.conflictTarget = options?.conflictTarget
        request.update = options?.update ? stage(options.update, false) : undefined
      }
    }
    if (options?.returning) request.returning = selection(context, kind, options.returning)
    result = await context.execute(request)
  } else {
    request.returning = selection(context, kind, options?.returning)
    if (kind === 'update') {
      request.changes = stage(changes, false)
      if (!Object.keys(request.changes).length) throw new DataTableQueryError('update() requires at least one change')
    }
    // An explicit empty filter must never silently widen to the whole table.
    if (state.where.length && state.where.every(unconditional)) {
      throw new DataTableQueryError(kind + '() does not allow a structurally unconditional where clause')
    }
    request.where = state.where
    if (kind === 'delete') deletion = beforeDelete(meta, state)
    result = await modify(context, request, state)
  }
  const summary = { affectedRows: result.affectedRows ?? 0, insertId: result.insertId }
  const single = kind === 'insert' || kind === 'upsert'
  const read = () => afterRead(meta, copyRows(result))
  if (request.returning && single) summary.row = read()[0] ?? null
  if (deletion) afterDelete(meta, deletion, summary.affectedRows)
  else afterWrite(meta, operation, prepared, summary)
  if (request.returning && !single) summary.rows = read()
  return summary
}
