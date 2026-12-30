import {DataTableQueryError,isColumnReference,normalizeColumnInput} from './table-common.js'

// A filter object may contain arbitrary column names, including "type",
// "operator" and "value". Only locally constructed predicates bypass it.
const known = new WeakSet()
const qualified = /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+$/

export function isPredicate(value) { return known.has(value) }

export function createPredicate(node) {
  if (node.type === 'logical') Object.freeze(node.predicates)
  if (node.type === 'comparison' && (node.operator === 'in' || node.operator === 'notIn') && Array.isArray(node.value)) {
    Object.freeze(node.value)
  }
  known.add(node)
  return Object.freeze(node)
}

function compare(operator,input,right) {
  const column = normalizeColumnInput(input)
  const reference = isColumnReference(right)
  const value = reference ? normalizeColumnInput(right) : right
  const valueType = reference && qualified.test(column) ? 'column' : 'value'
  return createPredicate({type:'comparison',operator,column,value,valueType})
}

export function eq(column,value) { return compare('eq',column,value) }
export function ne(column,value) { return compare('ne',column,value) }
export function gt(column,value) { return compare('gt',column,value) }
export function gte(column,value) { return compare('gte',column,value) }
export function lt(column,value) { return compare('lt',column,value) }
export function lte(column,value) { return compare('lte',column,value) }

function bound(operator,input,value) {
  return createPredicate({type:'comparison',operator,column:normalizeColumnInput(input),value,valueType:'value'})
}
export function inList(column,values) { return bound('in',column,[...values]) }
export function notInList(column,values) { return bound('notIn',column,[...values]) }
export function like(column,value) { return bound('like',column,value) }
export function ilike(column,value) { return bound('ilike',column,value) }
export function between(column,lower,upper) {
  return createPredicate({type:'between',column:normalizeColumnInput(column),lower,upper})
}
export function isNull(column) {
  return createPredicate({type:'null',operator:'isNull',column:normalizeColumnInput(column)})
}
export function notNull(column) {
  return createPredicate({type:'null',operator:'notNull',column:normalizeColumnInput(column)})
}

export function normalizeWhereInput(input) {
  if (known.has(input)) return input
  if (input == null || typeof input !== 'object' || Array.isArray(input) ||
      ![null,Object.prototype].includes(Object.getPrototypeOf(input))) {
    throw new DataTableQueryError('Where input must be a predicate or plain object')
  }
  const predicates = Object.keys(input).map(name=>eq(name,input[name]))
  return createPredicate({type:'logical',operator:'and',predicates})
}

function group(operator,inputs) {
  const predicates = []
  for (const input of inputs) if (input) predicates.push(normalizeWhereInput(input))
  return createPredicate({type:'logical',operator,predicates})
}
export function and(...inputs) { return group('and',inputs) }
export function or(...inputs) { return group('or',inputs) }

export function getPredicateColumns(predicate) {
  const columns = [], stack = [predicate]
  while (stack.length) {
    const node = stack.pop()
    if (node.type === 'logical') {
      for (let i = node.predicates.length-1; i >= 0; i--) stack.push(node.predicates[i])
    } else {
      columns.push(node.column)
      if (node.type === 'comparison' && node.valueType === 'column') columns.push(node.value)
    }
  }
  return columns
}
