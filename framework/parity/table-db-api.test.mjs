import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as reference from 'remix/data-table'
import * as errors from '../src/table-common.js'
import * as metadata from '../src/table-metadata.js'
import * as ops from '../src/table-operators.js'
import * as queries from '../src/table-query.js'
import { Database } from '../src/table-database.js'

const local = { ...errors, ...metadata, ...ops, ...queries, Database }

function fixture(api, capabilities = {}) {
  const events = [], replies = [], failures = new Set()
  let clock = 0, sequence = 0
  function record(name, ...args) {
    events.push([name, ...args])
    if (failures.has(name)) throw new Error('failed ' + name)
  }
  const driver = {
    dialect: 'recording',
    capabilities: Object.freeze({ upsert: true, returning: true, savepoints: true, ...capabilities }),
    async execute({ operation, transaction }) {
      assert.equal(this, driver)
      const request = { ...operation }
      if (operation.table) request.table = api.getTableName(operation.table)
      if (operation.joins) request.joins = operation.joins.map(item => ({ ...item, table: api.getTableName(item.table) }))
      record(operation.kind, request, transaction)
      assert(replies.length, 'Unexpected ' + operation.kind)
      return replies.shift()
    },
    decodeValue(value, column) {
      assert.equal(this, driver)
      record('decode', column.type, value)
      if (column.type === 'json') return JSON.parse(value)
      if (column.type === 'boolean') return Boolean(value)
      return value
    },
    async beginTransaction(options) {
      const token = { id: String(sequence++) }
      record('begin', token, options)
      return token
    },
    async hasTable(...args) { record('table', ...args); return true },
    async hasColumn(...args) { record('column', ...args); return false }
  }
  for (const method of ['commitTransaction', 'rollbackTransaction', 'createSavepoint', 'releaseSavepoint',
    'rollbackToSavepoint', 'executeScript', 'close', 'wipe']) driver[method] = async (...args) => record(method, ...args)
  const db = new api.Database(driver, { now() { return new Date(clock++ * 1000) } })
  assert.equal(db.dialect, driver.dialect)
  assert.equal(db.capabilities, driver.capabilities)
  return { db, driver, events, replies, failures }
}

function describe(error) {
  const { name, message, code, issues, metadata, cause, errors } = error
  return { name, message, code, issues, metadata, cause: cause?.message, errors: errors?.map(item => item.message) }
}
async function failure(fn, errorType = Error) {
  try { await fn() } catch (error) {
    assert(error instanceof errorType, error)
    return describe(error)
  }
  assert.fail('Expected a failure')
}
function compare(name, trace) {
  test(name, { timeout: 5000 }, async () => {
    const expected = await trace(reference)
    assert.deepEqual(await trace(local), expected)
  })
}

compare('Database binds plans, raw SQL, typed comparison operands and output aliases', async api => {
  const { db, replies, events } = fixture(api)
  const { column: c, table, eq, and, inList, like, between } = api
  const one = table({ name: 'music.songs', columns: { id: c.integer(), details: c.json(), owner: c.integer(), active: c.boolean() } })
  const two = table({ name: 'artists', columns: { id: c.integer(), details: c.text(), profile: c.json() } })
  const base = api.query(one).join(two, and(eq(one.owner, two.id), eq(two.profile, 'Hi')))
    .where(and(inList(one.details, [{ x: 1 }, 'foo', null]), like(one.details, 'x%'),
      between(two.profile, true, [1]), eq(one.details, two.profile))).groupBy(one.id)
  const select = base.select({ details: two.details, owner: two.profile, active: one.active })
    .having({ owner: 'yes' }).distinct().orderBy(one.id, 'desc').limit(8).offset(2)
  const row = Object.freeze({ details: 'text', owner: '{"a":3}', active: 0, extra: 4 })
  replies.push({ rows: [row] }, { rows: [{ details: 'text', 'artists.profile': 'true', active: null }] },
    { rows: [{ count: 4 }] }, { rows: [{ count: 1 }] }, { rows: [{ exists: false }] },
    { rows: [{ id: 1 }, { id: 3 }] }, {}, {}, { rows: [{ details: 'unconverted' }] }, { affectedRows: 1 })
  const results = [
    await db.exec(select.first()), await db.exec(base), await db.exec(select.count()),
    await db.exec(select.exists()), await db.query(one).exists(), await db.count(one, { where: { active: false } }),
    await db.query(one).first(), await db.find(one, 3), await db.find(one, null),
    await db.exec(api.sql`SELECT * FROM artists WHERE id IN ${[2, 3]}`), await db.exec('SELECT ?', [3])
  ]
  assert.deepEqual(results[0], { details: 'text', owner: { a: 3 }, active: false, extra: 4 })
  assert.deepEqual(results.slice(2, 9), [4, true, false, 2, null, null, null])
  assert.equal(replies.length, 0)
  return { events, results }
})

compare('Write hooks, timestamps, validation, JSON and RETURNING order', async api => {
  const { db, replies, events } = fixture(api)
  const { table, column: c } = api
  const songs = table({
    name: 'songs', columns: { id: c.integer(), title: c.text(), info: c.json(), ...api.timestamps() }, timestamps: true,
    beforeWrite(context) { events.push(['before', context]); return { value: { ...context.value, title: context.value.title.trim() } } },
    validate(context) { events.push(['validate', context]); return { value: { ...context.value, title: context.value.title.toUpperCase() } } },
    afterRead(context) { events.push(['read', context]); return { value: { ...context.value, loaded: true } } },
    afterWrite(context) { events.push(['after', context]) },
    beforeDelete(context) { events.push(['deleting', context]) },
    afterDelete(context) { events.push(['deleted', context]) }
  })
  const entry = Object.freeze({ title: ' sky ', info: { colour: 'blue' } })
  const saved = { affectedRows: 1, insertId: 3, rows: [{ id: 3, title: 'SKY', info: '{"colour":"blue"}' }] }
  for (let i = 0; i < 10; i++) replies.push(saved)
  const results = [
    await db.create(songs, entry), await db.create(songs, entry, { returnRow: true }),
    await db.createMany(songs, [entry, { title: 'Red', created_at: null }], { returnRows: true }),
    await db.createMany(songs, [entry], { touch: false }),
    await db.exec(api.query(songs).upsert(entry, {
      returning: ['id', 'info'], update: { title: ' Y ', info: 'colour' }, conflictTarget: ['title']
    })),
    await db.update(songs, 3, { title: 'S' }), await db.updateMany(songs, { title: 'T' }, { where: { info: [2] } }),
    await db.delete(songs, 3), await db.deleteMany(songs, { where: { info: 'hello' } }),
    await db.query(songs).delete({ returning: '*' })
  ]
  assert.equal(results[1].loaded, true)
  assert.equal(results[7], true)
  assert.equal(replies.length, 0)
  return { events, results }
})

compare('Non-returning reloads, composite keys and missing rows', async api => {
  const results = []
  for (const returning of [false, true]) {
    const { db, replies, events } = fixture(api, { returning })
    const { column: c, table } = api
    const band = table({ name: 'bands', columns: { id: c.integer() } })
    const member = table({ name: 'members', columns: { band: c.integer(), name: c.text() }, primaryKey: ['band', 'name'] })
    const saved = { affectedRows: 1, insertId: 2, rows: [{ id: 2 }] }
    function respond(result) { replies.push(result); if (!returning) replies.push(result) }
    respond(saved)
    const row = await db.create(band, {}, { returnRow: true })
    respond(saved)
    const changed = await db.update(band, 2, { id: 3 })
    respond({})
    const noCreate = await failure(() => db.create(band, { id: 2 }, { returnRow: true }), api.DataTableQueryError)
    respond({})
    const noUpdate = await failure(() => db.update(band, 2, { id: 3 }), api.DataTableQueryError)
    replies.push(saved, saved, saved, saved)
    await db.create(band, { id: 2 }, { returnRow: true, with: {} })
    await db.update(band, 2, { id: 2 }, { with: {} })
    const keys = { band: 1, name: 'abc' }
    respond({ rows: [keys] })
    await db.create(member, keys, { returnRow: true })
    if (!returning) {
      replies.push({})
      results.push(await failure(() => db.create(member, {}, { returnRow: true }), api.DataTableQueryError))
      results.push(await failure(() => db.createMany(band, [], { returnRows: true }), api.DataTableQueryError))
    }
    assert.equal(replies.length, 0)
    results.push({ row, changed, events, noCreate, noUpdate })
  }
  return results
})

compare('Scoped writes and savepoints use isolated composite keys and preserve hook order', async api => {
  const { db, replies, events } = fixture(api)
  const { column: c } = api
  const albums = api.table({
    name: 'albums', columns: { tenant: c.integer(), id: c.integer(), label: c.text() }, primaryKey: ['tenant', 'id'],
    afterRead({ value }) { events.push(['read', value]); return { value } },
    afterWrite(value) { events.push(['wrote', value]) },
    beforeDelete(value) { events.push(['before', value]) },
    afterDelete(value) { events.push(['after', value]) }
  })
  const rows = [{ tenant: 1, id: 3 }, { tenant: 2, id: 4 }]
  const options = { where: api.gt('id', 1), orderBy: [['tenant', 'asc'], ['id', 'desc']], limit: 2, offset: 4 }
  replies.push({ rows }, { affectedRows: 2 }, {}, { rows }, { rows, affectedRows: 2 })
  const updated = await db.updateMany(albums, { label: 'updated' }, options)
  const empty = await db.deleteMany(albums, options)
  const deleted = await db.transaction(tx => tx.transaction(() =>
    tx.query(albums).where({ label: 'updated' }).limit(2).delete({ returning: '*' })))
  assert.equal(updated.affectedRows, 2)
  assert.equal(empty.affectedRows, 0)
  assert.deepEqual(deleted.rows, rows)
  assert.equal(events.filter(([event]) => event === 'read').length, 2)
  assert.equal(events.filter(([event]) => event === 'delete').length, 1)
  return { events, updated, empty, deleted }
})

compare('Eager loading respects composite keys, cardinality, two-stage paging, identity and read hooks', async api => {
  const { db, events, replies } = fixture(api)
  const { table, column: c, hasMany, hasOne, hasManyThrough, belongsTo } = api
  function afterRead({ tableName, value }) {
    events.push(['read', tableName, value.id])
    // The loader must finish matching on unmodified keys before this hook.
    return { value: { ...value, id: tableName + '-' + value.id } }
  }
  const bands = table({ name: 'bands', columns: { id: c.integer(), tenant: c.integer() }, primaryKey: ['tenant', 'id'], afterRead })
  const albums = table({
    name: 'albums', columns: { id: c.integer(), tenant: c.integer(), band: c.integer(), published: c.boolean() }, afterRead
  })
  const tracks = table({ name: 'tracks', columns: { id: c.integer(), album_id: c.integer() }, afterRead })
  const foreignKey = ['tenant', 'band']
  const owned = hasMany(bands, albums, { foreignKey }).where({ published: true }).orderBy('id', 'desc')
  const recordings = hasMany(albums, tracks).orderBy('id')
  const featured = hasManyThrough(bands, tracks, { through: owned.offset(1).limit(2) }).orderBy('id', 'desc').limit(2)
  const roots = [{ id: 1, tenant: 7 }, { id: 1, tenant: 8 }, { id: 3, tenant: 7 }]
  const releases = [
    { id: 15, tenant: 7, band: 1 }, { id: 14, tenant: 8, band: 1 }, { id: 13, tenant: 8, band: 1 },
    { id: 12, tenant: 7, band: 1 }, { id: 11, tenant: 7, band: 1 }
  ]
  const songs = [{ id: 5, album_id: 12 }, { id: 5, album_id: 11 }, { id: 4, album_id: 13 }, { id: 3, album_id: 11 }]
  for (const rows of [roots, releases, songs, releases, releases, songs, releases, roots]) replies.push({ rows })
  const all = await db.findMany(bands, { orderBy: ['tenant', 'asc'], limit: 3, offset: 0, with: {
    catalogue: owned.with({ recordings }).limit(2),
    recent: hasOne(bands, albums, { foreignKey }).offset(1),
    featured
  } })
  const reverse = await db.findMany(albums, { with: { artist: belongsTo(albums, bands, { foreignKey }) } })
  assert.deepEqual(all.map(item => item.featured.map(track => track.id)), [['tracks-5', 'tracks-3'], ['tracks-4'], []])
  assert.equal(all[2].recent, null)
  assert.equal(all[0].catalogue[1].recordings[0].id, 'tracks-5')
  assert.equal(reverse[1].artist.tenant, 8)
  assert.equal(replies.length, 0)
  replies.push({ rows: [] }, {}, { rows: roots })
  const empty = await db.findMany(bands, { with: { featured, owned } })
  const wrong = await failure(() => db.findOne(bands, { where: {}, with: { recordings } }), api.DataTableQueryError)
  const invalid = await failure(() => db.find(bands, roots[0], { with: { featured: { ...featured, through: undefined } } }), api.DataTableQueryError)
  return { events, all, reverse, empty, wrong, invalid }
})

compare('Shared eager rows skip nested fields already transformed by a read hook', async api => {
  const { db, replies } = fixture(api)
  const { column: c, table, belongsTo, hasMany, hasOne } = api
  const posts = table({ name: 'posts', columns: { id: c.integer(), author_id: c.integer() } })
  const events = []
  const authors = table({
    name: 'authors', columns: { id: c.integer() },
    afterRead({ value }) {
      events.push(['author', value.id])
      if (Array.isArray(value.notes)) value.notes = value.notes.length
      if (value.newest?.id) value.newest = value.newest.id
      if (value.first?.id) value.first = [value.first.id]
      return { value }
    }
  })
  const notes = table({
    name: 'notes', columns: { id: c.integer(), author_id: c.integer() },
    afterRead({ value }) {
      events.push(['note', value.id])
      return { value }
    }
  })
  const author = belongsTo(posts, authors).with({
    notes: hasMany(authors, notes),
    newest: hasOne(authors, notes).orderBy('id', 'desc'),
    first: hasOne(authors, notes).orderBy('id', 'asc')
  })
  const one = { id: 8, author_id: 4 }, two = { id: 9, author_id: 4 }
  for (const rows of [
    [{ id: 1, author_id: 4 }, { id: 2, author_id: 4 }, { id: 3, author_id: 7 }],
    [{ id: 4 }], [one, two], [two, one], [one, two]
  ]) replies.push({ rows })
  const rows = await db.findMany(posts, { with: { author } })
  const expected = { id: 4, notes: 2, newest: 9, first: [8] }
  assert.deepEqual(rows.map(row => row.author), [expected, expected, null])
  assert.deepEqual(events, [['note', 8], ['note', 9], ['note', 9], ['note', 8], ['author', 4], ['author', 4]])
  assert.equal(replies.length, 0)
  return { rows, events }
})

compare('Typed lifecycle failures retain issues, sources, affected columns and synchronous callback requirements', async api => {
  const { db, events, replies } = fixture(api)
  const results = []
  for (const source of ['beforeWrite', 'validate', 'beforeDelete', 'afterDelete', 'afterRead', 'afterWrite']) {
    for (const mode of ['async', 'issues', 'empty', 'bad', 'unknown']) {
      if (source.startsWith('after') && source !== 'afterRead' && mode !== 'async') continue
      if (source === 'afterRead' && mode === 'unknown') continue
      const t = api.table({
        name: 't', columns: { id: api.column.integer() },
        [source]() {
          if (mode === 'async') return Promise.resolve({ value: {} })
          if (mode === 'issues') return api.fail('no permission', ['id', 1])
          if (mode === 'empty') return {}
          if (mode === 'bad') return { value: null }
          return { value: { other: false } }
        }
      })
      if (source.startsWith('after')) replies.push({ rows: [{ id: 1 }] })
      const action = source.endsWith('Delete') ? () => db.delete(t, 1)
        : source === 'afterRead' ? () => db.find(t, 1) : () => db.create(t, { id: 1 })
      results.push(await failure(action, api.DataTableValidationError))
    }
  }
  assert.equal(replies.length, 0)
  return { events, results }
})

compare('Unsupported operations, unsafe scopes and driver errors stop at the correct boundary', async api => {
  const { db, events, failures, replies } = fixture(api, { returning: false, upsert: false })
  const t = api.table({ name: 't', columns: { id: api.column.integer(), value: api.column.json() } })
  const request = db.query(t)
  const results = []
  for (const action of [
    () => request.insert({}, { returning: '*' }), () => request.insertMany([{}, {}]),
    () => request.insertMany([], { returning: '*' }), () => request.upsert({ id: 1 }),
    () => request.update({}), () => request.update({ id: 1 }, { returning: '*' }),
    () => request.delete({ returning: '*' }), () => request.where({}).delete(),
    () => request.where(api.or({ id: 1 }, api.notInList('id', []))).update({ id: 2 }),
    () => request.where(api.and({}, api.notInList('id', []))).delete()
  ]) results.push(await failure(action, api.DataTableQueryError))
  results.push(await failure(() => request.insert({ other: 2 }), api.DataTableValidationError))
  results.push(await failure(() => request.insert({ value: 1n }), TypeError))
  assert.equal(events.length, 0)
  failures.add('raw')
  results.push(await failure(() => db.exec('broken'), api.DataTableDatabaseError))
  replies.push({ rows: [{ value: '{' }] })
  results.push(await failure(() => request.all(), api.DataTableDatabaseError))
  return { events, results }
})

compare('Transaction scope, serial siblings, nested ancestor reuse and closed handles', async api => {
  const { db, events, replies } = fixture(api)
  const { promise: entered, resolve: start } = Promise.withResolvers()
  const { promise: gate, resolve: proceed } = Promise.withResolvers()
  const results = []
  let root, child
  replies.push({}, {}, {})
  await db.transaction(async tx => {
    root = tx
    assert.equal(tx.dialect, db.dialect)
    assert.equal(tx.capabilities, db.capabilities)
    assert.equal(tx.now().valueOf(), 0)
    for (const name of ['migrate', 'migrationStatus', 'close', 'wipe', 'reset']) {
      results.push(await failure(() => tx[name]([]), api.DataTableQueryError))
    }
    await tx.executeScript('TRUSTED')
    assert(await tx.hasTable({ name: 'songs' }))
    assert.equal(await tx.hasColumn({ name: 'songs' }, 'id'), false)
    const first = tx.transaction(async nested => {
      child = nested
      start()
      await gate
      await tx.transaction(inner => inner.exec('first'))
      await nested.exec('second')
      return 2
    })
    await entered
    const second = tx.transaction(async nested => {
      await nested.exec('third')
      return 3
    })
    await Promise.resolve()
    assert.equal(events.filter(([name]) => name === 'createSavepoint').length, 1)
    proceed()
    results.push(await Promise.all([first, second]))
    results.push(await failure(() => child.exec('closed'), api.DataTableQueryError))
  }, { isolationLevel: 'serializable', readOnly: true })
  for (const tx of [root, child]) {
    for (const call of [() => tx.hasTable({ name: 't' }), () => tx.hasColumn({ name: 't' }, 'id'),
      () => tx.executeScript('closed'), () => tx.transaction(() => 5), () => tx.exec('closed')]) {
      results.push(await failure(call, api.DataTableQueryError))
    }
  }
  await db.transaction(tx => tx.transaction(() => 4))
  await db.wipe()
  await db.close()
  return { events, results }
})

compare('Rollback and release failures aggregate causes without double rollback or accidental commits', async api => {
  const out = []
  for (const faults of [[], ['rollbackTransaction'], ['rollbackToSavepoint'], ['releaseSavepoint'],
    ['rollbackToSavepoint', 'releaseSavepoint'], ['beginTransaction'], ['commitTransaction'], ['createSavepoint']]) {
    const { db, events, failures } = fixture(api)
    for (const key of faults) failures.add(key)
    const error = await failure(() => db.transaction(tx => tx.transaction(() => {
      if (!failures.has('commitTransaction')) throw new Error('failed callback')
    })))
    out.push({ events, error })
  }
  const { db, events } = fixture(api, { savepoints: false })
  out.push({ error: await failure(() => db.transaction(tx => tx.transaction(() => 0)), api.DataTableQueryError), events })
  return out
})

compare('A failing nested sibling closes the transaction before pending work starts', async api => {
  const { db, events } = fixture(api)
  let pending
  const failed = await failure(() => db.transaction(async tx => {
    const first = tx.transaction(() => { throw new Error('stop') })
    pending = tx.transaction(() => { events.push(['unexpected']) })
    return Promise.all([first, pending])
  }))
  const closed = await failure(() => pending, api.DataTableQueryError)
  assert.equal(events.filter(([name]) => name === 'createSavepoint').length, 1)
  return { failed, closed, events }
})

test('Rejected hook promises are consumed and prototype-like fields stay own data', async () => {
  const { db, events, replies } = fixture(local)
  const { column: c } = local
  const columns = { id: c.integer(), ['__proto__']: c.json() }
  const invalid = local.table({ name: 'bad', columns, validate: async () => { throw Error('invalid') } })
  await assert.rejects(db.create(invalid, {}), local.DataTableValidationError)
  assert.equal(events.length, 0)
  const t = local.table({ name: 'safe', columns })
  replies.push({ rows: [{ id: 2, ['__proto__']: '{"data":1}' }] }, { rows: [{ id: 2 }] }, {})
  const saved = await db.create(t, { ['__proto__']: { data: 1 } }, { returnRow: true })
  assert.deepEqual(saved, { id: 2, ['__proto__']: { data: 1 } })
  assert.equal(events[0][1].values.__proto__, '{"data":1}')
  const item = await db.find(t, 2, { with: { ['__proto__']: local.hasOne(t, t, { foreignKey: 'id' }) } })
  assert.equal(Object.getPrototypeOf(item), Object.prototype)
  assert.equal(item.__proto__, null)
})

test('Migrate rejects misspelt directions before touching a driver, including dry runs', async () => {
  // The pin treats every non-up value as down. Exercise that behaviour
  // using a read-only journal fixture, then require explicit local intent.
  const entry = { id: '1', name: 'songs', up: 'UP', down: 'DOWN' }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(entry.up))
  const row = { id: '1', name: 'songs', batch: 1, applied_at: '2026-01-01', checksum: Buffer.from(digest).toString('hex') }
  async function plan(api, direction) {
    const { db, replies } = fixture(api)
    replies.push({}, { rows: [row] })
    return db.migrate([entry], { direction, dryRun: true })
  }
  const referencePlan = await plan(reference, 'upp')
  assert.deepEqual(referencePlan.sql, ['DOWN'])
  assert.deepEqual(await plan(local, 'down'), referencePlan)
  const { db, events } = fixture(local)
  for (const direction of ['upp', 'UP', '', 0, null, {}, false]) {
    for (const dryRun of [true, false]) await assert.rejects(db.migrate([entry], { direction, dryRun }), {
      name: 'RangeError', message: 'Invalid migration direction'
    })
  }
  assert.deepEqual(events, [])
})

test('non-returning eager inserts use the prepared key and reject an unusable generated id', async () => {
  for (const api of [reference,local]) {
    const {db,replies,events} = fixture(api,{returning:false})
    const columns = {id:api.column.integer()}
    const changed = api.table({name:'entries',columns,
      beforeWrite({value}) { return {value:{...value,id:7}} },
      afterWrite({values}) { values[0].id = 8 }
    })
    const plain = api.table({name:'entries',columns})
    for (const [model,values,insertId,expected] of [
      [changed,{id:1},0,api===local?7:1], [plain,{id:0},0,0], [plain,{},73,73]
    ]) {
      replies.push({affectedRows:1,insertId},{rows:[{id:expected}]})
      await db.create(model,values,{returnRow:true})
      const request = events.filter(([kind])=>kind==='select').at(-1)[1]
      assert.equal(request.where[0].predicates[0].value,expected)
    }
    if (api===reference) continue
    for (const insertId of [0,0n,'0',null,undefined]) {
      replies.push({affectedRows:1,insertId})
      await assert.rejects(db.create(plain,{},{returnRow:true}),api.DataTableQueryError)
    }
    assert.equal(events.filter(([kind])=>kind==='select').length,3)
  }
})

test('readback snapshots mutable keys before hooks and keeps each concurrent insert private',async()=>{
  const {db,replies,events} = fixture(local)
  const docs = local.table({name:'docs',columns:{id:local.column.binary()},
    afterRead({value}) { value.id[0] = 9; return {value} }
  })
  for (const id of [1,2,1,2]) replies.push({rows:[{id:Uint8Array.of(id)}]})
  await Promise.all([1,2].map(id=>db.create(docs,{id:Uint8Array.of(id)},{returnRow:true,with:{}})))
  const selected = events.filter(([kind])=>kind==='select').map(([,op])=>op.where[0].predicates[0].value[0])
  assert.deepEqual(selected,[1,2])
  assert.equal(replies.length,0)
})

test('a hook cannot supply a missing stored key or change the original non-returning update target',async()=>{
  const {db,replies,events} = fixture(local)
  const docs = local.table({name:'docs',columns:{id:local.column.integer()},
    afterRead(){return {value:{id:1}}}
  })
  for (const row of [{},{id:null}]) {
    replies.push({rows:[row]})
    await assert.rejects(db.create(docs,{},{returnRow:true,with:{}}),local.DataTableQueryError)
  }
  assert.equal(events.some(([kind])=>kind==='select'),false)
  const target = {id:1}
  const plain = fixture(local,{returning:false})
  plain.replies.push({affectedRows:1},{rows:[{id:1}]})
  const pending = plain.db.update(docs,target,{id:2})
  target.id=3
  await pending
  assert.equal(plain.events.find(([kind])=>kind==='select')[1].where[0].predicates[0].value,1)
})

test('scoped writes reject the whole page before a mutation if any selected key is incomplete',async()=>{
  for (const method of ['updateMany','deleteMany']) {
    for (const invalid of [{tenant:1,id:null},{tenant:1},{id:2},Object.create({tenant:1,id:2})]) {
      const {db,events,replies} = fixture(local)
      const items = local.table({name:'items',primaryKey:['tenant','id'],
        columns:{tenant:local.column.integer(),id:local.column.text(),label:local.column.text()},
        afterWrite:assert.fail,afterDelete:assert.fail})
      replies.push({rows:[{tenant:1,id:'valid'},invalid]})
      const options = {where:{tenant:1},limit:2}
      const work = method === 'updateMany' ? db.updateMany(items,{label:'changed'},options) : db.deleteMany(items,options)
      await assert.rejects(work,{code:'DATA_TABLE_QUERY_ERROR',message:/missing or null primary key/})
      assert.deepEqual(events.filter(([name])=>name!=='decode').map(([name])=>name),['begin','select','rollbackTransaction'])
      assert.equal(events[0][1],events.at(-1)[1])
    }
  }
})

test('non-returning updates bind the requested date key even when a hook mutates the caller value',async()=>{
  for (const api of [reference, local]) {
    const {db,replies,events} = fixture(api,{returning:false})
    const target = {id:new Date(1000)}
    const docs = api.table({name:'docs',columns:{id:api.column.timestamp(),label:api.column.text()},
      beforeWrite({value}) { target.id.setTime(2000); return {value} }
    })
    const expected = api === local ? 1000 : 2000
    replies.push({affectedRows:1},{rows:[{id:new Date(expected),label:'mine'}]})
    await db.update(docs,target,{label:'mine'})
    assert.equal(+target.id,2000)
    const keys = events.filter(([kind])=>kind==='update' || kind==='select')
      .map(([,request])=>+request.where[0].predicates[0].value)
    assert.deepEqual(keys,[expected,expected])
  }
})
