import {createRequire} from 'node:module'
import {storedIdentity,tableMetadataKey} from './table-common.js'
import {quoteTableRef} from './table-sql-helpers.js'
import {identifier,isRead,normaliseRows,rowResult} from './table-driver-compiler.js'
import {NetworkDriver,targetDatabase,timestampProjection,timestampResult} from './table-driver-network.js'

const require = createRequire(import.meta.url)
const truth = value => typeof value === 'number' ? value > 0 : [true,'true','t','1'].includes(value)

const timestampText = name => 'pg_catalog.to_json('+name+')'
const jsonOid = 114, jsonbOid = 3802

// A hook can mutate a custom key in the returned row or insertId before
// the eager SELECT. Keep the server's original field for that bind while
// still running the caller's parser once and exposing its result to hooks.
function keyParsers(client,operation,stamps,projection) {
  const keys = operation[storedIdentity]
  if ((!stamps && !keys?.length) || typeof client.getTypeParser !== 'function') return
  const {afterRead,afterWrite,columnDefinitions} = operation.table[tableMetadataKey]
  const capture = operation.returning && (afterRead || afterWrite)
  if (!capture && !projection && !stamps) return
  // One parser per result column. A custom parser may intern objects, so
  // object identity alone cannot recover a composite primary key.
  const originals = capture ? [] : undefined
  let next = 0
  function visible(index,oid,format) {
    const parse = client.getTypeParser(oid,format)
    if (!originals) return parse
    return function(raw) {
      const original = ArrayBuffer.isView(raw) ? Uint8Array.from(raw) : raw
      const value = parse.call(this,raw)
      if (typeof value?.toPostgres === 'function') originals[index] ??= original
      return value
    }
  }
  return {
    getTypeParser(oid,format) {
      const index = next++
      if ((!stamps && !projection) || (oid !== jsonOid && oid !== jsonbOid)) return visible(index,oid,format)
      // pg sets up all column parsers before delivering a row. Only then
      // is the width of a wildcard known. Private JSON timestamps are the
      // final fields, or the projected key itself on a scoped mutation.
      let parse
      return function(raw) {
        const hidden = stamps ? index >= next - stamps.length :
          columnDefinitions[operation.select[index].column]?.type === 'timestamp'
        if (hidden) return JSON.parse(oid === jsonbOid && format === 'binary' ? raw.slice(1) : raw)
        parse ??= visible(index,oid,format)
        return parse.call(this,raw)
      }
    },
    capture(data,fields) {
      const row = data.rows[0]
      if (!originals || !row) return
      for (const key of keys) {
        if (columnDefinitions[key].type === 'json' || typeof row[key]?.toPostgres !== 'function') continue
        const index = fields.findIndex(field=>field.name===key)
        if (Object.hasOwn(originals,index)) {
          data[storedIdentity] ??= {...row}
          const parsed = row[key]
          const original = originals[index]
          // Leave conversion at SELECT Bind so serializer errors keep the
          // original cause and roll back. Hooks cannot change the bound key.
          data[storedIdentity][key] = {
            toPostgres(prepare) {
              prepare(parsed)
              return original
            }
          }
        }
      }
    }
  }
}

async function execute(client,{text,values,stamps},operation) {
  const projection = timestampProjection(operation,text,identifier,timestampText)
  if (projection) ({text,stamps} = projection)
  // Pool.query cannot expose per-connection type overrides. Borrow its
  // client only for the statement containing private timestamp fields.
  const lease = (stamps || projection) && postgres.isPool(client) ? await client.connect() : undefined
  const source = lease ?? client
  let result,types
  try {
    types = keyParsers(source,operation,stamps,projection)
    result = stamps || types
      ? await source.query({text,values,types,rowMode:stamps ? 'array' : undefined})
      : await source.query(text,values)
  } catch (error) {
    if (lease) postgres.discard(lease,error)
    throw error
  }
  lease?.release()
  const affected = isRead(operation.kind) ? undefined :
    result.rowCount ?? (operation.kind === 'raw' ? undefined : result.rows.length)
  const data = stamps ? timestampResult(operation,stamps,result.fields,result.rows,affected)
    : rowResult(operation,normaliseRows(operation.kind,result.rows),affected)
  types?.capture(data,result.fields)
  return data
}

async function probe(client,table,column) {
  const values = [quoteTableRef(table,identifier)]
  let text = 'select to_regclass($1) is not null as "exists"'
  if (column !== undefined) {
    text = 'select exists (select 1 from pg_attribute where attrelid = to_regclass($1) and attname = $2 and attnum > 0 and not attisdropped) as "exists"'
    values.push(column)
  }
  return truth((await client.query(text,values)).rows[0]?.exists)
}

async function begin(client,isolation,readOnly) {
  await client.query('begin')
  if (isolation || readOnly !== undefined) {
    const level = isolation ? ' isolation level ' + isolation : ''
    const mode = readOnly === undefined ? '' : readOnly ? ' read only' : ' read write'
    await client.query('set transaction' + level + mode)
  }
}

async function lock(client,name) {
  async function unlock() {
    const result = await client.query('select pg_advisory_unlock(hashtext($1)) as "released"',[name])
    if (!truth(result.rows[0]?.released)) throw new Error('Postgres migration lock was not held by the reserved connection')
  }
  const settings = await client.query("select current_setting('lock_timeout') as timeout")
  const previous = settings.rows[0].timeout
  const restore = () => client.query("select set_config('lock_timeout',$1,false)",[previous])
  await client.query('set lock_timeout to 60000')
  try { await client.query('select pg_advisory_lock(hashtext($1))',[name]) }
  catch (cause) {
    try { await restore() } catch {}
    throw new Error('Postgres migration lock could not be acquired',{cause})
  }
  try { await restore() }
  catch (error) {
    try { await unlock() } catch {}
    throw error
  }
  return unlock
}

// pg.Pool.options hides its password, including async providers. Snapshot
// it without widening the set of enumerable fields or invoking a provider.
function copyConfig(input) {
  const config = {...input}
  if ('password' in input && !Object.hasOwn(config,'password')) {
    Object.defineProperty(config,'password',{value:input.password})
  }
  return config
}

async function recreate(pool,config,options,detach) {
  const {database,url} = targetDatabase(config,'Postgres')
  const maintenance = options.maintenanceDatabase === database ? 'postgres' : options.maintenanceDatabase ?? 'postgres'
  const template = options.template ?? 'template0'
  if ([maintenance,template].some(name => typeof name !== 'string' || !name || name.includes('\0')) ||
      template === database || template === maintenance) {
    throw new Error('Invalid PostgreSQL template or maintenance database')
  }
  const identity = 'select pg_catalog.current_database() as name, system_identifier::text as system from pg_catalog.pg_control_system()'
  const current = (await pool.query(identity)).rows[0]
  if (current?.name !== database) throw new Error('PostgreSQL database name does not match')
  if (url) url.pathname = '/' + encodeURIComponent(maintenance)
  const {Client} = require('pg')
  const admin = new Client(Object.assign(copyConfig(config),{database:maintenance,connectionString:url?.href}))
  try {
    await admin.connect()
    const target = (await admin.query(identity)).rows[0]
    if (!current.system || target?.system !== current.system || target.name !== maintenance) {
      throw new Error('PostgreSQL maintenance connection does not match')
    }
    const result = await admin.query(
      'select exists(select 1 from pg_catalog.pg_database d join pg_catalog.pg_roles r on r.rolname=current_user ' +
      'where d.datname=$1 and (r.rolsuper or r.rolcreatedb) and ' +
      "(d.datistemplate or r.rolsuper or pg_catalog.pg_has_role(d.datdba,'USAGE')) " +
      'and not exists (select 1 from pg_catalog.pg_stat_activity where datid=d.oid)) as available',[template])
    if (result.rows[0]?.available !== true) throw new Error('PostgreSQL database template is unavailable')
    // Only close this driver's pool. PostgreSQL will refuse the drop if
    // another client still uses the database.
    await detach()
    await admin.query('drop database ' + identifier(database))
    await admin.query('create database ' + identifier(database) + ' template ' + identifier(template))
  } finally { await admin.end() }
}

const postgres = {
  label:'Postgres',dialect:'postgres',quote:identifier,
  capabilities:Object.freeze({returning:true,savepoints:true,upsert:true,transactionalDdl:true,migrationLock:true}),
  copyConfig,
  open(config) {
    const {Pool} = require('pg')
    return new Pool(config)
  },
  // A pool subclass can carry the same configuration metadata as a
  // standalone client. Keep the borrowed-client path independent of pg.
  isPool:client => typeof client.connect === 'function' && !('release' in client) &&
    (!('connectionParameters' in client) || ('totalCount' in client && 'idleCount' in client)),
  acquire:pool => pool.connect(),
  discard(client,error) {
    if (typeof client.release === 'function') client.release(error instanceof Error ? error : true)
    else void client.end().catch(() => {})
  },
  end:(client,command) => client.query(command),
  execute,probe,begin,lock,recreate
}

export class PostgresDatabaseDriver extends NetworkDriver {
  constructor(input,options = {}) {
    super(postgres,input,{maintenanceDatabase:options.maintenanceDatabase,template:options.template})
  }
}
