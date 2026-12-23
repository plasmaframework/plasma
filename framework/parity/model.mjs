// Offline development fixture. Never request a forecast during a comparison.
import { readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const read = (file) => JSON.parse(readFileSync(resolve(process.cwd(), '../../data', file), 'utf8'))
const cities = read('cities.json')
const captured = read('forecast.json')
const first = '2006-01-01',
  last = '2025-12-31'
const validDay = (day) =>
  typeof day === 'string' &&
  day >= first &&
  day <= last &&
  /^\d{4}-\d\d-\d\d$/.test(day) &&
  !isNaN(Date.parse(day)) &&
  new Date(day).toISOString().slice(0, 10) === day
let database
function connection() {
  if (database) return database
  if (!process.env.WEATHER_DB || !statSync(process.env.WEATHER_DB).isFile())
    throw Error('Set WEATHER_DB to a seeded database')
  const db = new DatabaseSync(process.env.WEATHER_DB, { timeout: 5000 })
  db.exec('PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL')
  const prepare = (text) => db.prepare(text)
  database = {
    db,
    summary: prepare(
      'SELECT count(*) AS count,min(low) AS low,max(high) AS high,round(avg(high),1) AS avgHigh,round(sum(rain),1) AS rain,sum(rain>=1) AS wet FROM weather WHERE day BETWEEN ? AND ?',
    ),
    record: prepare(
      "SELECT w.day,w.low,w.high,w.rain,coalesce(n.body,'') AS body,CASE WHEN n.body<>'' THEN n.version ELSE 0 END AS version FROM weather w LEFT JOIN notes n ON n.day=w.day WHERE w.day=?",
    ),
    insert: prepare(
      "INSERT INTO notes(day,body,version) VALUES(?,?,1) ON CONFLICT(day) DO UPDATE SET body=excluded.body,version=notes.version+1 WHERE notes.body='' RETURNING day",
    ),
    update: prepare(
      "UPDATE notes SET body=?,version=version+1 WHERE day=? AND version=? AND body<>'' RETURNING day",
    ),
    remove: prepare(
      "UPDATE notes SET body='' WHERE day=? AND version=? AND body<>'' RETURNING day",
    ),
  }
  return database
}
export async function loadPage(input) {
  const q = new URL(input, 'http://localhost').searchParams
  let ids = (q.get('places') ?? 'sydney').split(',')
  let from = q.get('from') ?? first,
    to = q.get('to') ?? last,
    day = q.get('day') ?? last
  let error
  if (
    ids.length > 4 ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !cities.some((c) => c.id === id)) ||
    ![from, to, day].every(validDay) ||
    from > to
  ) {
    ids = ['sydney']
    from = first
    to = day = last
    error = 'Invalid place or date range. Showing Sydney and the full archive.'
  }
  const places = ids.map((id) => ({ id, forecast: captured[id], source: 'snapshot' }))
  const db = connection()
  const history = db.summary.get(from, to),
    record = db.record.get(day)
  if (!record || !history.count) throw Error('Incomplete weather archive')
  return { cities, places, from, to, day, history, record, ...(error ? { error } : {}) }
}
const reply = (body, status = 200) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
const fail = (status, error) => reply({ error }, status)
export async function weather(request) {
  return reply(await loadPage(request.url))
}
export async function notes(request) {
  if (request.method === 'GET') {
    const day = new URL(request.url).searchParams.get('day')
    return validDay(day) ? reply(connection().record.get(day)) : fail(400, 'Invalid date')
  }
  if (!['POST', 'DELETE'].includes(request.method)) return fail(405, 'Method not allowed')
  if (request.headers.get('sec-fetch-site') === 'cross-site') return fail(403, 'Cross-site write')
  if (
    request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json'
  )
    return fail(415, 'Expected application/json')
  if (+request.headers.get('content-length') > 8192) return fail(413, 'Body too large')
  let data
  try {
    const bytes = await request.arrayBuffer()
    if (bytes.byteLength > 8192) return fail(413, 'Body too large')
    data = JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(bytes))
  } catch {
    return fail(400, 'Invalid JSON')
  }
  const { day, version } = data ?? {}
  const body = typeof data?.body === 'string' ? data.body.trim() : ''
  if (
    !validDay(day) ||
    !Number.isInteger(version) ||
    version < 0 ||
    version > 2147483646 ||
    (request.method === 'POST' && (!body || [...body].length > 500 || !body.isWellFormed()))
  )
    return fail(400, 'Invalid note')
  const sql = connection()
  sql.db.exec('BEGIN')
  try {
    const changed =
      request.method === 'DELETE'
        ? sql.remove.get(day, version)
        : version === 0
          ? sql.insert.get(day, body)
          : sql.update.get(body, day, version)
    if (!changed) {
      sql.db.exec('ROLLBACK')
      return fail(409, 'This note has changed. Reload the day before saving.')
    }
    const record = sql.record.get(day)
    sql.db.exec('COMMIT')
    return reply(record)
  } catch (error) {
    sql.db.exec('ROLLBACK')
    throw error
  }
}
