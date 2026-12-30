import {DataTableQueryError,normalizeColumnInput,tableMetadataKey} from './table-common.js'
import {getPredicateColumns,isPredicate,normalizeWhereInput} from './table-predicates.js'

export const bindQueryRuntime = Symbol('bindQueryRuntime')
export const querySnapshot = Symbol('querySnapshot')

const statements = new WeakSet()
export function rawSql(text,values = []) {
  const statement = {text,values}
  statements.add(statement)
  return statement
}
export function isSqlStatement(value) {
  return value != null && typeof value === 'object' && typeof value.text === 'string' && Array.isArray(value.values)
}
export function sql(strings,...inputs) {
  const args = []
  function bind(input) {
    if (statements.has(input) && isSqlStatement(input)) {
      for (const value of input.values) args.push(value)
      return input.text
    }
    if (Array.isArray(input)) {
      if (!input.length) throw TypeError('Cannot interpolate an empty array into SQL')
      return '('+input.map(bind).join(', ')+')'
    }
    args.push(input)
    return '?'
  }
  let text = strings[0] ?? ''
  for (let i = 1; i < strings.length; i++) text += bind(inputs[i-1]) + strings[i]
  return rawSql(text,args)
}

function validate(node,tables) {
  const fields = getPredicateColumns(node)
  if (!fields.length) return node
  const qualified = new Set(), seen = new Map()
  for (const table of tables) {
    const {name,columns} = table[tableMetadataKey]
    for (const key of Object.keys(columns)) {
      qualified.add(name+'.'+key)
      seen.set(key,(seen.get(key) ?? 0)+1)
    }
  }
  for (const field of fields) {
    if (qualified.has(field)) continue
    if (field.includes('.') || !seen.has(field)) throw new DataTableQueryError('Unknown predicate column "'+field+'"')
    if (seen.get(field)>1) throw new DataTableQueryError('Ambiguous predicate column "'+field+'". Use a qualified column name')
  }
  return node
}

function assertWrite(state,operation) {
  const invalid = []
  if (state.select !== '*') invalid.push('select()')
  if (state.distinct) invalid.push('distinct()')
  if (state.joins.length) invalid.push('join()')
  if (state.groupBy.length) invalid.push('groupBy()')
  if (state.having.length) invalid.push('having()')
  if (Object.keys(state.with).length) invalid.push('with()')
  if (operation !== 'update' && operation !== 'delete') {
    if (state.where.length) invalid.push('where()')
    if (state.orderBy.length) invalid.push('orderBy()')
    if (state.limit !== undefined) invalid.push('limit()')
    if (state.offset !== undefined) invalid.push('offset()')
  }
  if (invalid.length) throw new DataTableQueryError(operation+'() does not support these query modifiers: '+invalid.join(', '))
}

function copyPlan(plan) {
  const output = {...plan}
  if (plan.kind === 'find' && plan.value && typeof plan.value === 'object' && !Array.isArray(plan.value)) {
    output.value = {...plan.value}
  }
  if (plan.kind === 'insertMany') output.values = plan.values.map(row=>({...row}))
  else if (Object.hasOwn(plan,'values')) output.values = {...plan.values}
  if (Object.hasOwn(plan,'changes')) output.changes = {...plan.changes}
  if (Object.hasOwn(plan,'options') && plan.options) {
    output.options = {...plan.options}
    if (plan.kind === 'upsert') {
      const {conflictTarget,update} = output.options
      output.options.conflictTarget = conflictTarget ? [...conflictTarget] : undefined
      output.options.update = update ? {...update} : undefined
    }
  }
  return output
}

// Share unmodified private arrays across branches. Only an execution
// snapshot crosses the ownership boundary into a database driver.
export function cloneQueryState(state) {
  return {
    select:state.select === '*' ? '*' : state.select.map(item=>({...item})),
    distinct:state.distinct,joins:state.joins.map(join=>({...join})),where:[...state.where],
    groupBy:[...state.groupBy],having:[...state.having],orderBy:state.orderBy.map(order=>({...order})),
    limit:state.limit,offset:state.offset,with:{...state.with}
  }
}

export class Query {
  #table
  #runtime
  #state
  #plan

  constructor(table) {
    this.#table = table
    this.#state = {select:'*',distinct:false,joins:[],where:[],groupBy:[],having:[],orderBy:[],with:{}}
    this.#plan = {kind:'all'}
  }
  #derive(state,plan = this.#plan,runtime = this.#runtime) {
    const next = new Query(this.#table)
    next.#state = state
    next.#plan = plan
    next.#runtime = runtime
    return next
  }
  #patch(key,value) { return this.#derive({...this.#state,[key]:value}) }
  #append(key,value) { return this.#patch(key,[...this.#state[key],value]) }
  #sources() { return [this.#table,...this.#state.joins.map(join=>join.table)] }
  select(...input) {
    const first = input[0]
    const named = input.length === 1 && first && typeof first === 'object' && !Array.isArray(first)
    return this.#patch('select',named ?
      Object.keys(first).map(alias=>({column:normalizeColumnInput(first[alias]),alias})) :
      input.map(column=>({column,alias:column})))
  }
  distinct(value = true) { return this.#patch('distinct',value ?? this.#state.distinct) }
  where(input) { return this.#append('where',validate(normalizeWhereInput(input),this.#sources())) }
  having(input) { return this.#append('having',validate(normalizeWhereInput(input),this.#sources())) }
  join(table,on,type = 'inner') {
    if (!isPredicate(on)) throw new DataTableQueryError('Join condition must be a predicate')
    validate(on,[...this.#sources(),table])
    return this.#append('joins',{type,table,on})
  }
  leftJoin(table,on) { return this.join(table,on,'left') }
  rightJoin(table,on) { return this.join(table,on,'right') }
  orderBy(column,direction = 'asc') {
    return this.#append('orderBy',{column:normalizeColumnInput(column),direction})
  }
  groupBy(...columns) { return this.#patch('groupBy',[...this.#state.groupBy,...columns.map(normalizeColumnInput)]) }
  limit(value) { return this.#patch('limit',value === undefined ? this.#state.limit : value) }
  offset(value) { return this.#patch('offset',value === undefined ? this.#state.offset : value) }
  with(relations) { return this.#patch('with',{...this.#state.with,...relations}) }

  #finish(plan) {
    const query = this.#derive(this.#state,copyPlan(plan))
    return this.#runtime ? this.#runtime.exec(query) : query
  }
  #write(plan) {
    assertWrite(this.#state,plan.kind)
    return this.#finish(plan)
  }
  all() {
    if (!this.#runtime) throw new DataTableQueryError('Use db.exec(query) to execute an unbound Query')
    return this.#runtime.exec(this)
  }
  first() { return this.#finish({kind:'first'}) }
  find(value) { return this.#finish({kind:'find',value}) }
  count() { return this.#finish({kind:'count'}) }
  exists() { return this.#finish({kind:'exists'}) }
  insert(values,options) { return this.#write({kind:'insert',values,options}) }
  insertMany(values,options) { return this.#write({kind:'insertMany',values,options}) }
  update(changes,options) { return this.#write({kind:'update',changes,options}) }
  delete(options) { return this.#write({kind:'delete',options}) }
  upsert(values,options) { return this.#write({kind:'upsert',values,options}) }
  [querySnapshot]() { return {table:this.#table,state:cloneQueryState(this.#state),plan:copyPlan(this.#plan)} }
  [bindQueryRuntime](runtime) { return this.#derive(this.#state,this.#plan,runtime) }
}

export function query(table) { return new Query(table) }
