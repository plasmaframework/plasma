import { normalizeColumnInput, tableMetadataKey } from './table-common.js'
import { normalizeWhereInput } from './table-predicates.js'

const irregular = {
  people: 'person', men: 'man', women: 'woman', children: 'child', teeth: 'tooth',
  feet: 'foot', geese: 'goose', mice: 'mouse', data: 'datum', media: 'medium',
  indices: 'index', vertices: 'vertex', analyses: 'analysis', statuses: 'status',
  categories: 'category', companies: 'company', addresses: 'address'
}

// Only inflect the final snake_case component. As in the native planner,
// built-in property names do not participate in dictionary lookup.
function foreignKey(name) {
  const start = name.lastIndexOf('_') + 1
  const word = name.slice(start), lower = word.toLowerCase()
  let stem = word
  if (Object.hasOwn(irregular, lower)) {
    stem = irregular[lower]
    if (word[0] === word[0].toUpperCase()) stem = stem[0].toUpperCase() + stem.slice(1)
  } else if (lower.length > 3 && lower.endsWith('ies')) stem = word.slice(0, -3) + 'y'
  else if (/(?:sses|shes|ches|xes|zes)$/.test(lower)) stem = word.slice(0, -2)
  else if (lower.endsWith('s') && !lower.endsWith('ss')) stem = word.slice(0, -1)
  return name.slice(0, start) + stem + '_id'
}

function selectKeys(metadata, option, input, fallback) {
  if (input === undefined) return fallback
  const keys = Array.isArray(input) ? input : [input]
  const { name, columns } = metadata
  if (!keys.length) throw new Error('Option "' + option + '" for table "' + name + '" must not be empty')
  for (const key of keys) {
    if (!Object.hasOwn(columns, key)) throw new Error('Unknown column "' + key + '" in option "' + option + '" for table "' + name + '"')
  }
  return keys
}

function checkArity(left, right, a, b) {
  if (a.length !== b.length) {
    throw new Error('Relation key mismatch between "' + left.name + '" (' + a.join(', ') +
      ') and "' + right.name + '" (' + b.join(', ') + ')')
  }
}

function direct(relationKind, sourceTable, targetTable, options) {
  const source = sourceTable[tableMetadataKey], target = targetTable[tableMetadataKey]
  const reverse = relationKind === 'belongsTo'
  const sourceKey = reverse
    ? selectKeys(source, 'foreignKey', options?.foreignKey, [foreignKey(target.name)])
    : selectKeys(source, 'targetKey', options?.targetKey, source.primaryKey)
  const targetKey = reverse
    ? selectKeys(target, 'targetKey', options?.targetKey, target.primaryKey)
    : selectKeys(target, 'foreignKey', options?.foreignKey, [foreignKey(source.name)])
  checkArity(source, target, sourceKey, targetKey)
  return relation({
    relationKind, sourceTable, targetTable, sourceKey, targetKey,
    cardinality: relationKind === 'hasMany' ? 'many' : 'one'
  })
}

export function hasMany(source, target, options) { return direct('hasMany', source, target, options) }
export function hasOne(source, target, options) { return direct('hasOne', source, target, options) }
export function belongsTo(source, target, options) { return direct('belongsTo', source, target, options) }

export function hasManyThrough(sourceTable, targetTable, options) {
  const via = options.through
  if (via.sourceTable !== sourceTable) {
    throw new Error('hasManyThrough expects a through relation whose source table matches ' + sourceTable[tableMetadataKey].name)
  }
  const middle = via.targetTable[tableMetadataKey], target = targetTable[tableMetadataKey]
  const a = selectKeys(middle, 'throughTargetKey', options.throughTargetKey, middle.primaryKey)
  const b = selectKeys(target, 'throughForeignKey', options.throughForeignKey, [foreignKey(middle.name)])
  checkArity(middle, target, a, b)
  return relation({
    relationKind: 'hasManyThrough', cardinality: 'many', sourceTable, targetTable,
    sourceKey: via.sourceKey, targetKey: via.targetKey,
    through: { relation: via, throughSourceKey: [...a], throughTargetKey: [...b] }
  })
}

// Each fluent branch owns its key lists and modifier containers. Nested
// relations, column references and predicates keep their original identity.
function relation(base, change) {
  const { relationKind, sourceTable, targetTable, cardinality, sourceKey, targetKey, through } = base
  const previous = base.modifiers
  const modifiers = {
    where: previous ? [...previous.where] : [],
    orderBy: previous ? [...previous.orderBy] : [],
    limit: previous?.limit, offset: previous?.offset,
    with: { ...previous?.with }
  }
  change?.(modifiers)
  const result = {
    kind: 'relation', relationKind, sourceTable, targetTable, cardinality,
    sourceKey: [...sourceKey], targetKey: [...targetKey], through, modifiers,
    where(input) {
      const predicate = normalizeWhereInput(input)
      return relation(result, next => { next.where.push(predicate) })
    },
    orderBy(column, direction = 'asc') {
      const clause = { column: normalizeColumnInput(column), direction }
      return relation(result, next => { next.orderBy.push(clause) })
    },
    limit(value) { return relation(result, next => { next.limit = value ?? next.limit }) },
    offset(value) { return relation(result, next => { next.offset = value ?? next.offset }) },
    with(relations) { return relation(result, next => { next.with = { ...next.with, ...relations } }) }
  }
  return result
}

export function getPrimaryKeyObject(table, value) {
  const { name, primaryKey } = table[tableMetadataKey]
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    if (primaryKey.length === 1) return { [primaryKey[0]]: value }
    throw new Error('Composite primary keys require an object value')
  }
  return Object.fromEntries(primaryKey.map(key => {
    if (!Object.hasOwn(value, key)) throw new Error('Missing key "' + key + '" for primary key lookup on "' + name + '"')
    return [key, value[key]]
  }))
}

export function stableSerialize(value) {
  if (value == null || ['bigint', 'number', 'boolean'].includes(typeof value)) return String(value)
  if (value instanceof Date) return 'date:' + value.toISOString()
  return JSON.stringify(value)
}

export function getCompositeKey(row, columns) {
  return columns.map(column => stableSerialize(row[column])).join('::')
}
