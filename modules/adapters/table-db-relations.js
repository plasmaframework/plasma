import { DataTableQueryError, relationKeys, tableMetadataKey } from './table-common.js'
import { and, eq, inList, or } from './table-predicates.js'
import { query, querySnapshot } from './table-query.js'
import { getCompositeKey } from './table-relations.js'
import { afterRead, put } from './table-db-hooks.js'

// Shared by scoped writes and eager loading. Composite keys are tuples, so
// independent IN lists would incorrectly match combinations across parents.
export function keyPredicate(rows, from, to = from) {
  if (to.length === 1) return inList(to[0], rows.map(row => row[from[0]]))
  return or(...rows.map(row => and(...to.map((column, i) => eq(column, row[from[i]])))))
}

function page(rows, { offset, limit }) {
  if (offset !== undefined) rows = rows.slice(offset)
  return limit === undefined ? rows : rows.slice(0, limit)
}

// Use the same physical tuple for SQL bindings and grouping. Keep it out
// of the public rows and let the entire index go after the root read.
const physical = (context, row) => context.bindings?.get(row) ?? row
const group = (context, row, keys) => getCompositeKey(physical(context, row), keys)

async function linkedRows(context, parents, relation, from, to, extra) {
  const distinct = new Map()
  for (const row of parents) {
    const values = physical(context, row)
    const key = getCompositeKey(values, from)
    if (!distinct.has(key)) distinct.set(key, values)
  }
  if (!distinct.size) return []
  let request = query(relation.targetTable).where(keyPredicate([...distinct.values()], from, to))
  const { where, orderBy, with: nested } = relation.modifiers
  for (const filter of where) request = request.where(filter)
  for (const { column, direction } of orderBy) request = request.orderBy(column, direction)
  const { table, state } = request.with(nested)[querySnapshot]()
  return selectRows(context, table, state, extra ? [...to, ...extra] : to)
}

// Apply limits to each parent's ordered children, never to the combined query.
async function linkedGroups(context, parents, relation, extra) {
  const { sourceKey, targetKey, modifiers } = relation
  const matches = await linkedRows(context, parents, relation, sourceKey, targetKey, extra)
  const groups = new Map()
  for (const row of matches) {
    const key = group(context, row, targetKey)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(row)
  }
  return parents.map(row => page(groups.get(group(context, row, sourceKey)) ?? [], modifiers))
}

async function throughGroups(context, parents, relation) {
  if (!relation.through) throw new DataTableQueryError('hasManyThrough relation is missing through metadata')
  const { relation: link, throughSourceKey: from, throughTargetKey: to } = relation.through
  const bridges = await linkedGroups(context, parents, link, from)
  // A bridge can connect several parents to the same target. Index the
  // recipients before walking target rows, preserving their query order.
  const recipients = new Map()
  const via = []
  for (const [index, rows] of bridges.entries()) {
    for (const row of rows) {
      const key = group(context, row, from)
      if (!recipients.has(key)) {
        recipients.set(key, new Set())
        via.push(row)
      }
      recipients.get(key).add(index)
    }
  }
  const { primaryKey } = relation.targetTable[tableMetadataKey]
  const matches = await linkedRows(context, via, relation, from, to, primaryKey)
  const buckets = parents.map(() => new Map())
  for (const row of matches) {
    const destinations = recipients.get(group(context, row, to))
    if (!destinations) continue
    const key = group(context, row, primaryKey)
    for (const index of destinations) {
      const bucket = buckets[index]
      if (!bucket.has(key)) bucket.set(key, row)
    }
  }
  return buckets.map(bucket => page([...bucket.values()], relation.modifiers))
}

export function copyRows(result) {
  return result.rows?.map(row => ({ ...row })) ?? []
}

export async function selectRows(context, table, state, targetKeys) {
  const { with: relations, ...clauses } = state
  const entries = Object.entries(relations)
  const request = { kind: 'select', table, ...clauses }
  if ((context.dialect === 'postgres' || context.dialect === 'mysql') && (targetKeys || entries.length)) {
    if (!context.bindings) context = { ...context, bindings: new WeakMap() }
    const keys = new Set(targetKeys)
    for (const [, rel] of entries) for (const key of rel.sourceKey) keys.add(key)
    request[relationKeys] = [...keys]
  }
  const result = await context.execute(request)
  const rows = copyRows(result)
  if (result[relationKeys]) {
    result[relationKeys].forEach((stored, index) => {
      if (stored) context.bindings.set(rows[index], stored)
    })
  }
  for (const [name, relation] of entries) {
    if (relation.sourceTable !== table) {
      throw new DataTableQueryError('Relation "' + name + '" is not defined for source table "' + table[tableMetadataKey].name + '"')
    }
    const load = relation.relationKind === 'hasManyThrough' ? throughGroups : linkedGroups
    const groups = await load(context, rows, relation)
    for (let i = 0; i < rows.length; i++) {
      put(rows[i], name, relation.cardinality === 'many' ? groups[i] : groups[i][0] ?? null)
    }
  }
  return rows
}

// Hook transformations can remove primary/foreign keys. Only perform them
// after every association is complete, from children to parents.
export function readTree(table, rows, relations) {
  const entries = Object.entries(relations)
  if (entries.length) {
    for (const row of rows) {
      for (const [name, { cardinality, targetTable, modifiers }] of entries) {
        const value = row[name]
        const many = cardinality === 'many'
        // Several parents can share this row. An earlier afterRead hook may
        // already have replaced a nested collection or record with a summary.
        if (value === null || typeof value !== 'object' || Array.isArray(value) !== many) continue
        const mapped = readTree(targetTable, many ? value : [value], modifiers.with)
        put(row, name, many ? mapped : mapped[0] ?? null)
      }
    }
  }
  return afterRead(table[tableMetadataKey], rows)
}
