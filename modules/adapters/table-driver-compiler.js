import {relationKeys,tableMetadataKey} from './table-common.js'
import {
  collectColumns,compileFromClause,compileGroupByClause,compileHavingClause,compileLimitOffsetClause,
  compileOrderByClause,compileReturningClause,compileWhereClause,quotePath
} from './table-sql-helpers.js'

export function identifier(value) { return '"' + value.replaceAll('"','""') + '"' }
export function mysqlIdentifier(value) { return '\x60' + value.replaceAll('\x60','\x60\x60') + '\x60' }

// Walk the original statement only. A value containing a question mark,
// comment delimiter or quote must never become another placeholder.
export function placeholders(text,mysql,replace) {
  const dollar = /\$(?:[a-zA-Z_]\w*)?\$/y
  // MySQL accepts parameter markers but no cast expressions for LIMIT,
  // including LIMIT offset,count. Comments may precede either marker.
  const page = mysql && /\b(?:limit|offset)\b/iy
  let paging = false
  let index = 0, start = 0, result = '', count = 0
  while (index < text.length) {
    const c = text[index++]
    if (c === '?') {
      result += text.slice(start,index - 1) + replace(count++,paging)
      start = index
    } else if (c === "'" || c === '"' || (mysql && c === '\x60')) {
      paging = false
      const escapes = mysql ? c !== '\x60' : c === "'" && /[Ee]/.test(text[index - 2] ?? '')
      while (index < text.length) {
        const next = text[index++]
        if (next === '\\' && escapes) index++
        else if (next === c) {
          if (text[index] !== c) break
          index++
        }
      }
    } else if ((mysql && c === '#') ||
               (c === '-' && text[index] === '-' && (!mysql || !(text.charCodeAt(index + 1) > 32)))) {
      while (index < text.length && text[index] !== '\n' && (mysql || text[index] !== '\r')) index++
    } else if (c === '/' && text[index] === '*') {
      index++
      if (mysql && text[index] === '!') continue
      let depth = 1
      while (index < text.length && depth) {
        const next = text[index++]
        if (next === '*' && text[index] === '/') { depth--; index++ }
        else if (!mysql && next === '/' && text[index] === '*') { depth++; index++ }
      }
    } else if (page && (paging || c === 'l' || c === 'L') && !/[\s,0-9]/.test(c)) {
      page.lastIndex = index - 1
      paging = text[index - 2] !== '.' && text[index - 2] !== '@' && page.test(text)
      if (paging) index = page.lastIndex
    } else if (!mysql && c === '$') {
      dollar.lastIndex = index - 1
      const marker = dollar.exec(text)?.[0]
      if (marker) {
        const end = text.indexOf(marker,dollar.lastIndex)
        index = end < 0 ? text.length : end + marker.length
      }
    }
  }
  return result + text.slice(start)
}

export function compile(dialect,operation) {
  const mysql = dialect === 'mysql', pg = dialect === 'postgres'
  const {kind,table} = operation
  if (kind === 'raw') {
    const {text,values} = operation.sql
    return {text:pg ? placeholders(text,false,i => '$' + (i + 1)) : text,values:[...values]}
  }
  const values = []
  const quoteIdentifier = mysql ? mysqlIdentifier : identifier
  const quote = value => quotePath(value,quoteIdentifier)
  function bindValue(value) {
    values.push(dialect === 'sqlite' && typeof value === 'boolean' ? +value : value)
    return pg ? '$' + values.length : '?'
  }
  const context = {values,quoteIdentifier,bindValue,ilike:pg ? 'ilike' : undefined}
  const where = () => compileWhereClause(operation.where,context)
  const assign = changes => Object.keys(changes).map(name => quote(name) + ' = ' + bindValue(changes[name])).join(', ')
  if (kind === 'select' || kind === 'count' || kind === 'exists') {
    const from = compileFromClause(table,operation.joins,context) + where() +
      compileGroupByClause(operation.groupBy,context) + compileHavingClause(operation.having,context)
    if (kind !== 'select') {
      return {text:'select count(*) as ' + quoteIdentifier('count') + ' from (select 1' + from +
        ') as ' + quoteIdentifier('__dt_count'),values}
    }
    let fields = operation.select === '*' ? '*' : operation.select.map(field =>
      quote(field.column) + ' as ' + quoteIdentifier(field.alias)).join(', ')
    let stamps
    const links = operation[relationKeys]
    if (links && (pg || mysql)) {
      // Wildcard joins often return two columns with the same name. An
      // outer SELECT cannot refer to either unambiguously. Keep the source
      // expression alongside the original projection and read it by index.
      const {name,columnDefinitions} = table[tableMetadataKey]
      for (const key of links) {
        if (columnDefinitions[key]?.type !== 'timestamp') continue
        const source = operation.select === '*' ? name+'.'+key :
          operation.select.findLast(field=>field.alias===key)?.column
        if (!source) continue
        // jsonb supports DISTINCT, unlike PostgreSQL's json type.
        fields += pg ? ', pg_catalog.to_jsonb('+quote(source)+')' : ', cast('+quote(source)+' as char)'
        stamps ??= []
        stamps.push(key)
      }
    }
    const text = 'select ' + (operation.distinct ? 'distinct ' : '') + fields + from +
      compileOrderByClause(operation.orderBy,context) +
      compileLimitOffsetClause(operation.limit,operation.offset,context)
    return stamps ? {text,values,stamps} : {text,values}
  }
  let text
  if (kind === 'delete') text = 'delete from ' + quote(table[tableMetadataKey].name) + where()
  else if (kind === 'update') text = 'update ' + quote(table[tableMetadataKey].name) + ' set ' + assign(operation.changes) + where()
  else if (kind === 'insert' || kind === 'insertMany' || kind === 'upsert') {
    const rows = kind === 'insertMany' ? operation.values : [operation.values]
    if (!rows.length) return {text:'select 0 where 1 = 0',values}
    const columns = collectColumns(rows)
    if (kind === 'upsert' && !columns.length) throw new Error('upsert requires at least one value')
    const metadata = table[tableMetadataKey]
    text = 'insert into ' + quote(metadata.name)
    if (columns.length) {
      const tuples = rows.map(row => '(' + columns.map(key =>
        bindValue(Object.hasOwn(row,key) ? row[key] : null)).join(', ') + ')')
      text += ' (' + columns.map(quote).join(', ') + ') values ' + tuples.join(', ')
    } else text += mysql ? ' () values ()' : ' default values'
    if (kind === 'upsert') {
      const changes = assign(operation.update ?? operation.values)
      if (mysql) {
        const noop = () => {
          const id = quote(metadata.primaryKey[0])
          return id + ' = ' + id
        }
        text += ' on duplicate key update ' + (changes || noop())
      } else {
        const target = operation.conflictTarget ?? metadata.primaryKey
        text += ' on conflict (' + target.map(quote).join(', ') + ')' +
          (changes ? ' do update set ' + changes : ' do nothing')
      }
    }
  } else throw new Error('Unsupported operation kind')
  if (!mysql) text += compileReturningClause(operation.returning,context)
  return {text,values}
}

export function emptyInsert(operation) {
  if (operation.kind === 'insertMany' && operation.values.length === 0) {
    return {affectedRows:0,insertId:undefined,rows:operation.returning ? [] : undefined}
  }
}

export function isRead(kind) {
  return kind === 'select' || kind === 'count' || kind === 'exists'
}

export function insertKey(operation) {
  if (['insert','insertMany','upsert'].includes(operation.kind)) {
    const primary = operation.table[tableMetadataKey].primaryKey
    if (primary.length === 1) return primary[0]
  }
}

export function rowResult(operation,rows,affectedRows) {
  const key = insertKey(operation), last = rows.at(-1)
  const insertId = key !== undefined && last && Object.hasOwn(last,key) ? last[key] : undefined
  return {rows,affectedRows,insertId}
}

export function normaliseRows(kind,input,mysql = false) {
  const count = kind === 'count' || kind === 'exists'
  return input.map(value => {
    if (!mysql && typeof value !== 'object') return {}
    const row = {...value}
    if (count && (typeof row.count === 'string' || typeof row.count === 'bigint')) {
      const number = Number(row.count)
      if (!Number.isNaN(number)) row.count = number
    }
    return row
  })
}

export function decodeBoolean(value,column) {
  return column.type === 'boolean' && (typeof value === 'number' || typeof value === 'bigint') ?
    Number(value) !== 0 : value
}
