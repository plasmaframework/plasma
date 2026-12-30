import {tableMetadataKey} from './table-common.js'

export function compileOrderByDirection(direction) {
  if (typeof direction === 'string') {
    const value = direction.toLowerCase()
    if (value === 'asc' || value === 'desc') return value.toUpperCase()
  }
  throw TypeError('Invalid order by direction: expected "asc" or "desc"')
}

export function normalizeJoinType(type) {
  return type === 'left' || type === 'right' ? type : 'inner'
}

export function collectColumns(rows) {
  const seen = new Set()
  for (const row of rows) for (const key of Object.keys(row)) seen.add(key)
  return [...seen]
}

export function quotePath(path,quoteIdentifier) {
  return path.split('.').map(part=>part === '*' ? part : quoteIdentifier(part)).join('.')
}

export function quoteTableRef(table,quoteIdentifier) {
  return (table.schema ? quoteIdentifier(table.schema)+'.' : '') + quoteIdentifier(table.name)
}

// For trusted dialect-specific DDL only. Runtime data goes through bindValue.
export function quoteLiteral(value,options) {
  if (value === null) return 'null'
  if (typeof value === 'number' || typeof value === 'bigint') return String(value)
  if (typeof value === 'boolean') return options?.booleansAsIntegers ? String(+value) : String(value)
  const text = value instanceof Date ? value.toISOString() : String(value)
  return "'" + text.replaceAll("'","''") + "'"
}

const operators = {__proto__:null,eq:'=',ne:'<>',lt:'<',lte:'<=',gt:'>',gte:'>=',like:'like',ilike:'ilike'}

function comparison(node,field,context) {
  const {operator,value,valueType} = node
  if (operator === 'in' || operator === 'notIn') {
    const positive = operator === 'in'
    if (!Array.isArray(value) || !value.length) return positive ? '1 = 0' : '1 = 1'
    const params = value.map(item=>context.bindValue(item))
    return field + (positive ? ' in (' : ' not in (') + params.join(', ') + ')'
  }
  if (valueType === 'value' && value == null) {
    if (operator === 'eq') return field + ' is null'
    if (operator === 'ne') return field + ' is not null'
  }
  const op = operators[operator]
  if (!op) throw Error('Unsupported predicate')
  const right = valueType === 'column' ? quotePath(value,context.quoteIdentifier) : context.bindValue(value)
  if (operator === 'ilike' && context.ilike !== 'ilike') return 'lower('+field+') like lower('+right+')'
  return field+' '+op+' '+right
}

function group(nodes,context,conjunction) {
  return nodes.map(node=>'('+compilePredicate(node,context)+')').join(conjunction ? ' and ' : ' or ')
}

export function compilePredicate(node,context) {
  switch (node.type) {
    case 'logical': {
      const conjunction = node.operator === 'and'
      if (!node.predicates.length) return conjunction ? '1 = 1' : '1 = 0'
      return group(node.predicates,context,conjunction)
    }
    case 'null':
      return quotePath(node.column,context.quoteIdentifier) + (node.operator === 'isNull' ? ' is null' : ' is not null')
    case 'between':
      return quotePath(node.column,context.quoteIdentifier)+' between '+context.bindValue(node.lower)+' and '+context.bindValue(node.upper)
    case 'comparison':
      return comparison(node,quotePath(node.column,context.quoteIdentifier),context)
    default: throw Error('Unsupported predicate')
  }
}

export function compileFromClause(table,joins,context) {
  const name = input=>quotePath(input[tableMetadataKey].name,context.quoteIdentifier)
  let text = ' from '+name(table)
  for (const join of joins) {
    text += ' '+normalizeJoinType(join.type)+' join '+name(join.table)+' on '+compilePredicate(join.on,context)
  }
  return text
}

export function compileWhereClause(nodes,context) {
  return nodes.length ? ' where '+group(nodes,context,true) : ''
}
export function compileHavingClause(nodes,context) {
  return nodes.length ? ' having '+group(nodes,context,true) : ''
}
function columns(names,context) {
  return names.map(name=>quotePath(name,context.quoteIdentifier)).join(', ')
}
export function compileGroupByClause(names,context) {
  return names.length ? ' group by '+columns(names,context) : ''
}
export function compileOrderByClause(order,context) {
  if (!order.length) return ''
  return ' order by '+order.map(({column,direction})=>
    quotePath(column,context.quoteIdentifier)+' '+compileOrderByDirection(direction)).join(', ')
}
export function compileLimitOffsetClause(limit,offset,context) {
  const first = limit === undefined ? '' : ' limit '+context.bindValue(limit)
  return offset === undefined ? first : first+' offset '+context.bindValue(offset)
}
export function compileReturningClause(selection,context) {
  if (!selection) return ''
  return ' returning '+(selection === '*' ? '*' : columns(selection,context))
}
