// Exercise the public SQLite query terminals with real synchronous hooks.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { table, column as c, timestamps } from 'remix/data-table'
import { createSqliteDatabase } from 'remix/data-table/sqlite'

assert.ok(existsSync('.plasma-records'))
assert.equal(JSON.parse(readFileSync(new URL('./node_modules/remix/package.json', import.meta.url))).version, '3.5.0')
const db = createSqliteDatabase({ filename: 'fixture.sqlite' }, { now: () => '2026-12-30T00:00:00.007Z' })
const all = []
try {
  for (const { kind, key, stop, touch, returning, rollback } of JSON.parse(readFileSync(0))) {
    const events = []
    function record(stage, ctx) {
      assert.equal(ctx.tableName, 'cards')
      const { operation, value, values, affectedRows, insertId, limit, offset } = ctx
      events.push({ stage, operation: operation ?? (stage === 'read' ? 'read' : 'delete'),
        value: value ?? null, values: values ?? [], affected: affectedRows ?? 0, inserted: insertId ?? null,
        limit: limit ?? null, offset: offset ?? 0 })
      if (stage === stop) throw Error('callback')
    }
    const cards = table({
      name: 'cards', columns: { id: c.integer(), title: c.text(), ...timestamps() }, timestamps: true,
      beforeWrite(ctx) {
        record('before', ctx)
        if (!Object.hasOwn(ctx.value, 'title')) return { value: ctx.value }
        return { value: { ...ctx.value, title: ctx.value.title.trim() } }
      },
      validate(ctx) {
        record('validate', ctx)
        if (ctx.value.title === 'empty') return { issues: [{ message: 'empty' }] }
        if (!Object.hasOwn(ctx.value, 'title')) return { value: ctx.value }
        return { value: { ...ctx.value, title: ctx.value.title.toUpperCase() } }
      },
      afterRead(ctx) { record('read', ctx); return { value: { ...ctx.value, loaded: 1 } } },
      afterWrite(ctx) { record('written', ctx) },
      beforeDelete(ctx) { record('deleting', ctx) },
      afterDelete(ctx) { record('deleted', ctx) },
    })
    const original = { id: key, title: ' Blue ' }
    const options = { touch }
    if (returning === 'all') options.returning = '*'
    if (returning === 'title') options.returning = ['title']
    const run = async handle => {
      const query = handle.query(cards)
      switch (kind) {
        case 'insert': return query.insert(original, options)
        case 'default': return query.insert({ ...original, created_at: null }, options)
        case 'missing': return query.insert({ ...original, missing: 'x' }, options)
        case 'many': return query.insertMany([original, { id: key + 1, title: ' Dawn ' }], options)
        case 'empty': return query.insertMany([], options)
        case 'reject': return query.insertMany([original, { id: key + 1, title: ' empty ' }], options)
        case 'upsert': return query.upsert(original, options)
        case 'merge': return query.upsert(original, { ...options, conflictTarget: ['id'], update: { title: ' Sky ' } })
        case 'ignore': return query.upsert(original, { ...options, update: {} })
        case 'update': return query.where({ id: key }).update({ title: ' Warm ' }, options)
        case 'delete': return query.where({ id: key }).delete(options)
        case 'page': return query.where({ id: key }).orderBy('id').limit(1).offset(0).delete(options)
        case 'read': return { rows: await query.where({ id: key }).orderBy('id').all() }
        default: throw Error(kind)
      }
    }
    let result = null
    try {
      const output = rollback ? await db.transaction(run) : await run(db)
      result = { rows: output.rows ?? (output.row ? [output.row] : []), affected: output.affectedRows ?? 0,
        inserted: output.insertId ?? null }
    } catch (err) {
      const message = err.cause?.message ?? err.message
      if (stop) assert.equal(message, 'callback')
      else if (kind === 'missing') assert.match(message, /Unknown column/)
      else if (kind === 'reject') assert.match(message, /Invalid value for table/)
      else if (kind === 'insert') assert.match(message, /unique constraint/i)
      else throw err
    }
    const stored = (await db.exec('SELECT * FROM cards WHERE id IN (?, ?) ORDER BY id', [key, key + 1])).rows
    all.push({ result, events, stored })
  }
  console.log(JSON.stringify(all))
} finally {
  await db.close()
}
