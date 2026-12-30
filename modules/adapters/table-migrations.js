import { identifier, mysqlIdentifier } from './table-driver-compiler.js'
import { rawSql } from './table-query.js'

const defaultJournal = 'data_table_migrations'
const compare = (a, b) => a.id.localeCompare(b.id)
const label = migration => migration.id + '_' + migration.name
const status = ({ id, name }, state) => ({ id, name, status: state })

// Capture the scripts before the first await. The journal must describe the
// exact SQL that ran, even if the caller changes a descriptor during a lock.
function snapshot(input) {
  const array = Array.isArray(input)
  const entries = array ? input : input.list()
  const copy = entries.map(({ id, name, up, down, transaction }) => {
    if (typeof id !== 'string' || typeof name !== 'string' || typeof up !== 'string' ||
        (down !== undefined && typeof down !== 'string')) throw new TypeError('Invalid migration descriptor')
    return { id, name, up, down, transaction }
  })
  return array ? copy.sort(compare) : copy
}

function indexById(entries) {
  const index = new Map()
  for (const entry of entries) {
    if (index.has(entry.id)) throw new Error('Duplicate migration id: ' + entry.id)
    index.set(entry.id, entry)
  }
  return index
}

function targetId(entries, { to, step }) {
  if (to !== undefined && step !== undefined) throw new Error('Cannot combine "to" and "step" migration options in the same run')
  if (step !== undefined && (!Number.isInteger(step) || step < 1)) {
    throw new Error('Invalid migration step option. Expected a positive integer.')
  }
  if (to === undefined) return
  const matches = entries.filter(entry => entry.id === to || label(entry) === to)
  if (!matches.length) throw new Error('Unknown migration target: ' + to)
  if (matches.length > 1) throw new Error('Ambiguous migration target "' + to + '". Matches: ' + matches.map(label).join(', '))
  return matches[0].id
}

const directive = /^\s*--\s*data-table\/transaction\s*:\s*(auto|required|none)\s*$/i
function transactional(driver, entry) {
  let mode = entry.transaction
  if (mode === undefined) {
    // Only the forward script sets the default for both directions.
    for (const line of entry.up.split('\n')) {
      const found = directive.exec(line)
      if (!found) continue
      if (mode) throw new Error('Migration script declares more than one transaction directive')
      mode = found[1].toLowerCase()
    }
  } else if (!['auto', 'required', 'none'].includes(mode)) {
    throw new Error('Invalid migration transaction mode')
  }
  const supported = driver.capabilities.transactionalDdl
  if (mode === 'required' && !supported) {
    throw new Error('Migration "' + entry.id + '" requires transactional DDL, but the database does not support it')
  }
  return supported && mode !== 'none'
}

function checkLock(driver) {
  if (driver.capabilities.migrationLock && typeof driver.withMigrationLock !== 'function') {
    throw new Error('Database driver reports migration lock support but does not implement withMigrationLock()')
  }
}

const encoder = new TextEncoder()
async function checksum(entry) {
  const bytes = await crypto.subtle.digest('SHA-256', encoder.encode(entry.up))
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
}

function journalName(driver, name) {
  if (typeof name !== 'string' || !name.trim() || name.includes('\0')) throw new Error('Invalid migration journal name')
  const quote = driver.dialect === 'mysql' ? mysqlIdentifier : identifier
  // Only simple schema.table names are qualified. Quote every component,
  // retaining support for older journals with literal dots in their names.
  const simple = /^[a-z_][a-z_0-9]*(?:\.[a-z_][a-z_0-9]*)?$/i.test(name)
  const parts = simple ? (driver.dialect === 'postgres' ? name.toLowerCase() : name).split('.') : [name]
  const table = parts.map(quote).join('.'), legacy = quote(name)
  return { table, legacy: legacy === table ? undefined : legacy, schema: parts.length === 2 ? parts[0] : undefined, leaf: parts.at(-1) }
}

export function checkMigrationReset(driver, migrations, options = {}) {
  const { schema } = journalName(driver, options.journalTable ?? defaultJournal)
  if (driver.dialect === 'sqlite' && schema && schema.toLowerCase() !== 'main') {
    throw new Error('SQLite reset requires a persistent journal in the main database')
  }
  checkLock(driver)
  const entries = snapshot(migrations)
  indexById(entries)
  for (const entry of entries) transactional(driver, entry)
  return entries
}

const read = (driver, sql) => driver.execute({ operation: { kind: 'raw', sql: rawSql(sql) } })

async function exists(driver, table, leaf, schema) {
  if (driver.dialect === 'sqlite') {
    // A view can report "no such table" for a missing dependency. Consult
    // the catalogue directly so it cannot hide an existing legacy journal.
    const { rows } = await read(driver, 'pragma table_list(' + identifier(leaf) + ')')
    if (rows) return rows.some(row => !schema || row.schema.toLowerCase() === schema.toLowerCase())
  }
  try {
    await read(driver, 'select 1 from ' + table + ' limit 1')
    return true
  } catch (error) {
    // A connected database can also deny access to a journal. Do not mistake
    // a known engine error for absence or create another journal around it.
    if (error?.code === '42P01' || error?.code === 'ER_NO_SUCH_TABLE') return false
    if (error?.code === 'ERR_SQLITE_ERROR' && /no such table:/i.test(error.message)) return false
    if (error?.code) throw error
    // Custom drivers may not provide a code. Follow up with an independent
    // health probe so connection failures are still reported.
    await read(driver, 'select 1')
    return false
  }
}

function journalText(value) {
  if (typeof value === 'string' || typeof value === 'bigint' || Number.isSafeInteger(value)) return String(value)
  throw new Error('Invalid migration journal row')
}

async function journal(driver, name, create) {
  let { table, legacy, schema, leaf } = journalName(driver, name)
  const rows = new Map()
  if (legacy && await exists(driver, legacy, name)) {
    if (await exists(driver, table, leaf, schema)) throw new Error('Ambiguous migration journal: ' + name)
    table = legacy
  } else if (create) {
    await driver.executeScript('create table if not exists ' + table + ' (' +
      'id varchar(64) not null primary key, name varchar(255) not null, ' +
      'checksum varchar(128) not null, batch integer not null, ' +
      'applied_at timestamp not null default current_timestamp)')
  } else if (!await exists(driver, table, leaf, schema)) return { table, rows }
  const result = await read(driver, 'select id, name, checksum, batch, applied_at from ' + table + ' order by id asc')
  for (const row of result.rows ?? []) {
    const id = journalText(row.id)
    if (rows.has(id)) throw new Error('Duplicate migration journal id')
    const batch = Number(row.batch)
    if (!Number.isSafeInteger(batch) || !/^[+-]?\d+$/.test(String(row.batch).trim())) {
      throw new Error('Invalid migration journal batch')
    }
    const time = row.applied_at
    rows.set(id, {
      id, name: journalText(row.name), checksum: journalText(row.checksum), batch,
      appliedAt: new Date(time instanceof Date ? String(time) : journalText(time))
    })
  }
  return { table, rows }
}

async function verify(entries, rows, down) {
  let largest = -Infinity
  for (const row of rows.values()) {
    largest = Math.max(largest, row.batch)
    const entry = entries.get(row.id)
    if (!entry) {
      if (down) continue
      throw new Error('Applied migration "' + label(row) + '" is missing from current migrations')
    }
    const hash = await checksum(entry)
    if (hash !== row.checksum) {
      throw new Error('Migration checksum drift detected for "' + row.id + '" (journal=' + row.checksum + ', current=' + hash + ')')
    }
  }
  return rows.size ? largest + 1 : 1
}

async function execute(driver, table, entry, script, batch, down, useTransaction) {
  const transaction = useTransaction ? await driver.beginTransaction() : undefined
  try {
    if (script.trim()) await driver.executeScript(script, transaction)
    const sql = down
      ? rawSql('delete from ' + table + ' where id = ?', [entry.id])
      : rawSql('insert into ' + table + ' (id, name, checksum, batch) values (?, ?, ?, ?)',
        [entry.id, entry.name, await checksum(entry), batch])
    await driver.execute({ operation: { kind: 'raw', sql }, transaction })
  } catch (error) {
    if (transaction) {
      try { await driver.rollbackTransaction(transaction) }
      catch (rollback) { throw new AggregateError([error, rollback], 'Migration and rollback both failed', { cause: error }) }
    }
    throw error
  }
  // The driver owns cleanup after a failed commit. Never retry its writes.
  if (transaction) await driver.commitTransaction(transaction)
}

async function apply(driver, name, entries, down, options) {
  const target = targetId(entries, options)
  const index = indexById(entries)
  const { table, rows } = await journal(driver, name, !options.dryRun)
  const batch = await verify(index, rows, down)
  // Locale determines execution order. Ranges compare UTF-16 code units.
  let plan = entries.filter(({ id }) => rows.has(id) === down && (!target || (down ? id >= target : id <= target)))
  if (down) plan.reverse()
  if (options.step !== undefined) plan = plan.slice(0, options.step)
  if (down) {
    const missing = plan.find(entry => entry.down === undefined)
    if (missing) throw new Error('Migration "' + missing.id + '" has no down script')
  }
  const result = { applied: [], reverted: [], sql: [] }
  for (const entry of plan) {
    const script = down ? entry.down : entry.up
    const useTransaction = transactional(driver, entry)
    if (!options.dryRun) await execute(driver, table, entry, script, batch, down, useTransaction)
    result.sql.push(script)
    if (down) result.reverted.push(status(entry, 'pending'))
    else result.applied.push(status(entry, 'applied'))
  }
  return result
}

export function createMigrationRunner(driver, migrations, options = {}) {
  const name = options.journalTable ?? defaultJournal
  async function run(down, { to, step, dryRun } = {}) {
    const entries = snapshot(migrations)
    checkLock(driver)
    journalName(driver, name)
    const perform = connection => apply(connection, name, entries, down, { to, step, dryRun })
    return driver.withMigrationLock ? driver.withMigrationLock(name, perform) : perform(driver)
  }
  return {
    up(options = {}) { return run(false, options) },
    down(options = {}) { return run(true, options) },
    async status() {
      const entries = snapshot(migrations)
      const { rows } = await journal(driver, name, false)
      const result = []
      for (const entry of entries) {
        const row = rows.get(entry.id)
        if (!row) result.push(status(entry, 'pending'))
        else {
          const state = row.checksum === await checksum(entry) ? 'applied' : 'drifted'
          result.push({ ...row, name: entry.name, status: state })
          rows.delete(entry.id)
        }
      }
      for (const row of rows.values()) result.push({ ...row, status: 'missing' })
      return result.sort(compare)
    }
  }
}
