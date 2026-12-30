import {createRequire} from 'node:module'
import {Buffer} from 'node:buffer'
import {decodeBoolean,insertKey,mysqlIdentifier as quote,normaliseRows,placeholders} from './table-driver-compiler.js'
import {tableMetadataKey} from './table-common.js'
import {quotePath} from './table-sql-helpers.js'
import {NetworkDriver,targetDatabase,timestampProjection,timestampResult} from './table-driver-network.js'

const require = createRequire(import.meta.url)
const isRows = result => Array.isArray(result) && !Array.isArray(result[0])

function truth(value) {
  if (typeof value === 'bigint' || typeof value === 'number') return value > 0
  return value === true || value === '1' || (typeof value === 'string' && value.toLowerCase() === 'true')
}

function parameter(value) {
  if (value == null) return null
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer,value.byteOffset,value.byteLength)
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value
  if (typeof value === 'object') {
    throw new TypeError('MySQL object parameters must be Date or typed array instances')
  }
  if (typeof value === 'number' && !Number.isFinite(value)) throw new TypeError('MySQL number parameters must be finite')
  return value
}

// Give prepared expressions the same types as the corresponding MySQL
// literals. Without these casts the server can decode bytes as UTF-8 or
// compute exact decimal and BIGINT differences in double precision.
function marker(values,index,paging) {
  const value = values[index] = parameter(values[index])
  if (paging) {
    if ((!Number.isSafeInteger(value) && typeof value !== 'bigint') || value < 0 || value > 18446744073709551615n) {
      throw new RangeError('MySQL LIMIT and OFFSET require non-negative integer parameters in range')
    }
    // Older mysql2 sends all JS numbers as DOUBLE. The server rejects
    // DOUBLE for a row count but accepts exact digits as bound data.
    values[index] = String(value)
    return '?'
  }
  if (Buffer.isBuffer(value)) return 'cast(? as binary)'
  if (value instanceof Date) return 'cast(cast(? as datetime(3)) as char)'
  if (typeof value !== 'number' && typeof value !== 'bigint') return '?'
  if (Number.isSafeInteger(value)) return 'cast(? as signed)'
  const digits = String(value)
  if (digits.includes('e')) return '?' // Scientific notation is approximate in MySQL.
  const sign = digits.startsWith('-') ? 1 : 0
  const point = digits.indexOf('.')
  const precision = digits.length - sign - (point < 0 ? 0 : 1)
  if (precision > 65) throw new RangeError('MySQL integer parameters cannot exceed 65 digits')
  const scale = point < 0 ? 0 : digits.length - point - 1
  // Bind exact digits rather than rounding a floating point value twice.
  // An unsigned cast alone can give a prepared marker a signed input type.
  const signed = !scale && value >= -9223372036854775808n && value <= 9223372036854775807n
  if (!signed || typeof value === 'number') values[index] = digits
  if (signed) return 'cast(? as signed)'
  const exact = 'cast(? as decimal(' + precision + ',' + scale + '))'
  return !scale && !sign && value <= 18446744073709551615n ? 'cast(' + exact + ' as unsigned)' : exact
}

const timestampText = name => 'cast('+name+' as char)'

async function execute(client,{text,values,stamps},operation,identity) {
  if (operation.kind === 'raw' || values.length) {
    let slots = 0
    text = placeholders(text,true,(index,paging) => {
      if (index >= values.length) throw new TypeError('MySQL statement has more placeholders than values')
      slots++
      return marker(values,index,paging)
    })
    if (slots !== values.length) throw new TypeError('MySQL statement has more values than placeholders')
  }
  const projection = timestampProjection(operation,text,quote,timestampText)
  if (projection) text = projection.text
  if (stamps) {
    const query = {sql:text,values,rowsAsArray:true}
    const [input,fields] = values.length ? await client.execute(query) : await client.query(query)
    return timestampResult(operation,stamps,fields,input)
  }
  // With NO_BACKSLASH_ESCAPES a client-side quoted literal can change
  // meaning on the server. Use binary parameters for every bound value.
  const [result] = values.length ? await client.execute(text,values) : await client.query(text,[])
  if (isRows(result)) return {rows:normaliseRows(operation.kind,result,true)}
  const affectedRows = typeof result?.affectedRows === 'number' ? result.affectedRows : 0
  if (identity) await identify(client,operation.table,result?.insertId,identity)
  return {affectedRows,insertId:insertKey(operation) === undefined ? undefined : result?.insertId}
}

// An insert packet can identify a secondary AUTO_INCREMENT column. Use
// fresh metadata on the same connection before trusting a generated key.
async function identify(client,table,reported,identity) {
  const {keys,where} = identity
  identity.checked = true
  if (reported == null || reported === 0 || reported === '0' || reported === 0n) return
  if ((typeof reported === 'number' && !Number.isSafeInteger(reported)) || !/^-?\d+$/.test(String(reported))) {
    identity.invalid = true
    return
  }
  const id = BigInt(reported)
  if (keys.length === 1 && where[keys[0]] === reported) return
  const name = quotePath(table[tableMetadataKey].name,quote)
  const [fields] = await client.query("show columns from " + name + " where `Key` = 'PRI'")
  const remaining = new Set(keys)
  for (const {Field,Extra,Type} of fields) {
    const key = keys.find(key=>key.toLowerCase() === Field.toLowerCase())
    if (!remaining.delete(key)) {
      identity.invalid = true
      return
    }
    if (/\bauto_increment\b/i.test(Extra)) {
      where[key] = /\bunsigned\b/i.test(Type) ? BigInt.asUintN(64,id) : BigInt.asIntN(64,id)
    }
  }
  if (remaining.size) identity.invalid = true
}

async function probe(client,{name,schema},column) {
  const fields = schema ? [schema,name] : [name]
  const columnCheck = column !== undefined
  if (columnCheck) fields.push(column)
  const sql = 'select exists(select 1 from information_schema.' + (columnCheck ? 'columns' : 'tables') +
    ' where table_schema = ' + (schema ? '?' : 'database()') + ' and table_name = ?' +
    (columnCheck ? ' and column_name = ?' : '') + ') as ' + quote('exists')
  const [rows] = await client.execute(sql,fields)
  return isRows(rows) && truth(rows[0]?.exists)
}

async function begin(client,isolation,readOnly) {
  if (isolation) await client.query('set transaction isolation level ' + isolation)
  if (readOnly !== undefined) await client.query('set transaction read ' + (readOnly ? 'only' : 'write'))
  await client.beginTransaction()
}

async function lock(client,name) {
  const [rows] = await client.execute('select lock_name, get_lock(lock_name, 60) as ' + quote('acquired') +
    " from (select sha2(concat(coalesce(database(), ''), ':', ?), 256) as lock_name) as migration_lock",[name])
  const row = isRows(rows) && rows[0]
  if (!row || typeof row.lock_name !== 'string' || !truth(row.acquired)) {
    throw new Error('MySQL migration lock could not be acquired')
  }
  return async () => {
    const [result] = await client.execute('select release_lock(?) as ' + quote('released'),[row.lock_name])
    if (!isRows(result) || !truth(result[0]?.released)) {
      throw new Error('MySQL migration lock was not held by the reserved connection')
    }
  }
}

async function recreate(pool,config,{characterSet,collation},detach) {
  const {database,url} = targetDatabase(config,'MySQL')
  const identity = 'select database() as name, @@server_uuid as server_id'
  const [rows] = await pool.query(identity)
  if (rows[0]?.name !== database) throw new Error('MySQL database name does not match')
  const server = typeof config === 'string' ? {} : {...config}
  for (const key of ['connectionLimit','maxIdle','idleTimeout','queueLimit','waitForConnections','resetOnRelease']) {
    delete server[key]
  }
  server.database = 'information_schema'
  if (url) {
    url.pathname = '/'
    server.uri = url.href
  }
  const admin = await require('mysql2/promise').createConnection(server)
  try {
    const [target] = await admin.query(identity)
    if (!rows[0].server_id || target[0]?.server_id !== rows[0].server_id || target[0].name !== 'information_schema') {
      throw new Error('MySQL maintenance connection does not match')
    }
    let creation = 'create database ' + quote(database)
    if (characterSet != null || collation != null) {
      const [rows] = await admin.execute('select exists(select 1 from information_schema.collations ' +
        'where binary character_set_name=coalesce(?,character_set_name) ' +
        'and binary collation_name=coalesce(?,collation_name)) as valid',[characterSet ?? null,collation ?? null])
      if (!truth(rows[0]?.valid)) throw new Error('Invalid MySQL character set or collation')
      if (characterSet != null) creation += ' character set ' + quote(characterSet)
      if (collation != null) creation += ' collate ' + quote(collation)
    }
    await detach()
    await admin.query('drop database ' + quote(database))
    await admin.query(creation)
  } finally { await admin.end() }
}

const mysql = {
  label:'MySQL',dialect:'mysql',acceptsURI:true,quote,
  capabilities:Object.freeze({returning:false,savepoints:true,upsert:true,transactionalDdl:false,migrationLock:true}),
  open:config => require('mysql2/promise').createPool(typeof config === 'string' ? config : {...config}),
  isPool:client => typeof client.getConnection === 'function',
  acquire:pool => pool.getConnection(),
  discard(client) {
    if (typeof client.destroy === 'function') client.destroy()
    else void client.end().catch(() => {})
  },
  end:(client,command) => client[command](),
  execute,probe,begin,lock,recreate
}

export class MysqlDatabaseDriver extends NetworkDriver {
  constructor(input,options = {}) { super(mysql,input,options) }
  decodeValue(value,column) { return decodeBoolean(value,column) }
}
