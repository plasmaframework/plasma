import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import ts from 'typescript'
import * as pin from 'remix/data-table'
import * as metadata from '../src/table-metadata.js'
import * as operators from '../src/table-operators.js'
import * as relations from '../src/table-relations.js'

const local = { ...metadata, ...operators }
const failure = action => {
  try { action() }
  catch (error) { return [error.name, error.message, error.code] }
  assert.fail('Expected an exception')
}
const compare = inspect => assert.deepEqual(inspect(local), inspect(pin))
const hooks = {
  afterWrite: 'getTableAfterWrite', beforeWrite: 'getTableBeforeWrite',
  afterDelete: 'getTableAfterDelete', beforeDelete: 'getTableBeforeDelete',
  afterRead: 'getTableAfterRead', validate: 'getTableValidator'
}

test('metadata public arities, all constructors, optional keys and builder snapshots match the pin', () => {
  assert.equal(Object.keys(metadata).length, 23)
  for (const [name, value] of Object.entries(metadata)) {
    assert.equal(typeof value, typeof pin[name])
    if (typeof value === 'function') assert.equal(value.length, pin[name].length, name)
  }
  compare(({ column: c, ColumnBuilder, timestamps }) => {
    const arities = obj => Object.getOwnPropertyNames(obj).map(name => [name, obj[name].length])
    const values = ['b', 'a', 'b'], cols = ['account_id', 'region']
    const builders = [
      c.varchar(80), c.text(), c.integer(), c.bigint(), c.decimal(8, 2), c.boolean(), c.uuid(), c.date(),
      c.time(), c.timestamp(), c.time({ withTimezone: false, precision: 0 }), c.timestamp({ precision: 3, withTimezone: true }),
      c.json(), c.binary(), c.binary(0), c.enum(values), ...Object.values(timestamps())
    ]
    assert.equal(Object.keys(c).length, 13)
    for (const b of builders) assert.ok(b instanceof ColumnBuilder)
    values.push('late')
    const column = c.integer()
    const trace = []
    for (const [method, ...args] of [
      ['nullable'], ['notNull'], ['default', false], ['defaultNow'], ['defaultSql', 'now()'],
      ['primaryKey'], ['unique'], ['unique', ''], ['unique', 'key'], ['unsigned'], ['autoIncrement'],
      ['identity'], ['identity', { always: true, start: 10, increment: 2 }], ['collate', 'nocase'],
      ['charset', 'utf8mb4'], ['length', 42], ['precision', 6, 2], ['precision', 3], ['scale', 0],
      ['timezone'], ['timezone', false], ['check', 'id > 0', 'positive'], ['check', 'id <> 10', 'skip_ten'],
      ['comment', 'note'], ['computed', '1+2'], ['computed', '1+2', { stored: false }],
      ['references', 'users', 'owner'], ['onDelete', 'cascade'], ['onUpdate', 'set null'],
      ['references', 'public.users', 'account_id', 'custom'], ['references', 'a.b.c', cols, 'composite']
    ]) {
      assert.equal(column[method](...args), column)
      trace.push(structuredClone(column.build()))
    }
    cols.push('late')
    const built = column.build()
    built.checks.length = 0
    assert.equal(column.build().checks.length, 2)
    assert.deepEqual(column.build().references.columns, ['account_id', 'region'])
    const spec = { type: 'uuid' }
    new ColumnBuilder(spec).default('abc').nullable()
    return {
      spec, trace, constructors: builders.map(b => b.build()), arities: [arities(c), arities(ColumnBuilder.prototype)],
      errors: ['onUpdate', 'onDelete'].map(action => failure(() => c.text()[action]('cascade')))
    }
  })
})

test('private symbols keep metadata and callback identities separate from SQL identifiers and descriptors', () => {
  compare(api => {
    const { table, column: c, tableMetadataKey: tk, columnMetadataKey: ck } = api
    assert.notEqual(tk, ck)
    const names = ['name', 'constructor', 'toString', 'valueOf', 'tableMetadataKey', '0', '1', 'hasOwnProperty', '']
    const columns = Object.fromEntries(names.map(name => [name, c.varchar(40)]))
    Object.setPrototypeOf(columns, { inherited: 1 })
    Object.defineProperty(columns, 'hidden', { value: 1 })
    columns[Symbol('private')] = 1
    const namesInOrder = Object.keys(columns), primaryKey = ['constructor', 'name']
    const calls = []
    const callbacks = Object.fromEntries(Object.keys(hooks).map(name => [name, input => {
      calls.push([name, input])
      return name === 'validate' ? api.fail('bad', ['items', 0]) : { value: input.value }
    }]))
    const config = { name: 'catalog.notes', columns, primaryKey, timestamps: { updatedAt: 'changed' } }
    const row = table({ ...config, ...callbacks }), plain = table(config)
    primaryKey.pop()
    assert.equal(Object.getPrototypeOf(row), null)
    assert.equal(Object.getOwnPropertyDescriptor(row, tk).enumerable, false)
    assert.equal(Object.isFrozen(row), true)
    assert.equal(Object.isFrozen(row[tk]), true)
    assert.equal(Object.isFrozen(api.getTableColumnDefinitions(row)), true)
    assert.deepEqual(Object.keys(row), namesInOrder)
    assert.equal(api.getTableColumns(row), columns)
    assert.equal(api.getTablePrimaryKey(row), row[tk].primaryKey)
    assert.deepEqual(api.getTablePrimaryKey(row), ['constructor', 'name'])
    for (const [name, getter] of Object.entries(hooks)) {
      assert.equal(api[getter](plain), undefined)
      assert.equal(api[getter](row), callbacks[name])
      assert.equal(row[tk][name], callbacks[name])
      assert.throws(() => api[getter]({ ...row }), TypeError)
      api[getter](row)({ value: { name: 'x' } })
    }
    const refs = namesInOrder.map(key => {
      const ref = row[key]
      assert.equal(Object.isFrozen(ref), true)
      assert.equal(Object.isFrozen(ref[ck]), true)
      assert.deepEqual(Object.keys(ref), ['kind'])
      assert.throws(() => { ref[ck].columnName = 'other' }, TypeError)
      return [ref[ck], api.eq(ref, 'x')]
    })
    const snapshot = api.getTableReference(row)
    assert.notEqual(snapshot, api.getTableReference(row))
    assert.equal(snapshot.primaryKey, api.getTablePrimaryKey(row))
    assert.equal(snapshot.timestamps, api.getTableTimestamps(row))
    assert.equal(snapshot.columns, columns)
    snapshot.name = 'other'
    assert.equal(api.getTableName(row), 'catalog.notes')
    columns.name.length(88)
    const definitions = api.getTableColumnDefinitions(row)
    assert.equal(definitions.name.length, 40)
    assert.equal(api.getTableColumnDefinitions(row), definitions)
    const times = [undefined, false, true, {}, { createdAt: '', updatedAt: 'updated' }].map(timestamps =>
      api.getTableTimestamps(table({ name: 'data', columns: { id: c.integer() }, timestamps })))
    const issues = [{ message: 'bad' }]
    const failures = [api.fail('issue'), api.fail('issue', ['name', 0]), api.fail(issues)]
    assert.notEqual(failures[2].issues, issues)
    assert.equal(failures[2].issues[0], issues[0])
    return { refs, calls, definitions, failures, times, names: [tk.description, ck.description] }
  })
})

test('missing keys precede invalid builders, and __proto__ is retained as a safe physical column', () => {
  compare(({ table, column: c }) => [
    { columns: {} }, { columns: { title: c.text() }, primaryKey: [] },
    { columns: { a: {} }, primaryKey: 'missing' }, { columns: { id: c.integer(), bad: {} } },
    { columns: Object.create({ id: c.integer() }) }, { columns: {}, primaryKey: 'constructor' }
  ].map(options => failure(() => table({ ...options, name: 'test' }))))
  for (const api of [pin, local]) {
    const columns = { ['__proto__']: api.column.integer() }
    const t = api.table({ name: 'identifiers', columns, primaryKey: '__proto__' })
    const definitions = api.getTableColumnDefinitions(t)
    assert.equal(t.__proto__[api.columnMetadataKey].qualifiedName, 'identifiers.__proto__')
    assert.deepEqual(definitions.__proto__, columns.__proto__.build())
    assert.equal(Object.hasOwn(definitions, '__proto__'), api === local)
    if (api === local) assert.equal(Object.getPrototypeOf(definitions), Object.prototype)
  }
})

function models({ table, column: c }) {
  const people = table({ name: 'people', columns: { id: c.integer(), code: c.text() } })
  const articles = table({ name: 'articles', columns: { id: c.integer(), person_id: c.integer(), title: c.text() } })
  const replies = table({ name: 'replies', columns: { id: c.integer(), article_id: c.integer() } })
  return { people, articles, replies }
}

test('relation modifiers branch independently, including detached methods, nested eager loads and through identities', () => {
  compare(api => {
    const { people, articles, replies } = models(api)
    const raw = api.hasMany(people, articles)
    const { where } = raw
    const predicate = api.eq(articles.title, 'first')
    const filtered = where(predicate).where({ id: 42, person_id: 3 }).orderBy(articles.title).orderBy('id', 'desc')
    const page = filtered.limit(10).offset(3).limit(0)
    const through = api.hasManyThrough(people, replies, { through: page })
    const author = api.belongsTo(articles, people)
    const related = page.with({ author }).with({ replies: api.hasMany(articles, replies) })
    const reordered = related.with({ author: api.hasOne(articles, people, { foreignKey: 'id' }) })
    assert.equal(filtered.modifiers.where[0], predicate)
    assert.equal(related.modifiers.with.author, author)
    assert.equal(through.through.relation, page)
    assert.equal(through.sourceTable, people)
    assert.equal(through.targetTable, replies)
    assert.equal(raw.modifiers.where.length, 0)
    assert.equal(filtered.modifiers.limit, undefined)
    assert.equal(page.modifiers.limit, 0)
    assert.notEqual(page.sourceKey, filtered.sourceKey)
    assert.notEqual(page.targetKey, filtered.targetKey)
    for (const key of ['where', 'orderBy', 'with']) assert.notEqual(filtered.modifiers[key], page.modifiers[key])
    const description = r => {
      const { where, orderBy, limit, offset, with: loaded } = r.modifiers
      const { relationKind, sourceKey, targetKey, cardinality, through, kind } = r
      return {
        kind, relationKind, sourceKey, targetKey, cardinality, where, orderBy, limit, offset,
        through: through && [through.throughSourceKey, through.throughTargetKey],
        loaded: Object.entries(loaded).map(([name, child]) => [name, description(child)]),
        methods: Object.keys(r).filter(k => typeof r[k] === 'function').map(k => [k, r[k].length])
      }
    }
    return [raw, filtered, page, through, author, related, reordered].map(description)
  })
})

test('default foreign keys, explicit composite keys and option validation across all four relation constructors', () => {
  compare(api => {
    const { people, articles, replies } = models(api)
    const names = [
      'people', 'MEN', 'Women', 'app_children', 'team_Teeth', 'feet', 'client_geese', 'miCe', 'Data', 'MEDIA',
      'indices', 'vertices', 'audit_analyses', 'app_statuses', 'categories', 'companies', 'addresses',
      'news', 'parties', 'ies', 's', 'SS', 'boxes', 'bushes', 'ches', 'buzzes', 'glasses', 'octopuses',
      'store__People', '__proto__', 'toString', 'owner_', '🦘ies', 'Ångströms', 'ÉQUIPES', '部門_会社s'
    ]
    const defaults = names.map(name => {
      const model = api.table({ name, columns: { id: api.column.integer() } })
      return [
        api.hasMany(model, articles).targetKey, api.hasOne(model, articles).targetKey,
        api.belongsTo(articles, model).sourceKey,
        api.hasManyThrough(people, articles, { through: api.hasMany(people, model) }).through.throughTargetKey
      ]
    })
    const targetKey = ['code', 'id'], foreignKey = ['title', 'person_id']
    const via = api.hasMany(people, articles, { targetKey, foreignKey })
    const through = api.hasManyThrough(people, replies, { through: via, throughTargetKey: foreignKey, throughForeignKey: ['id', 'article_id'] })
    targetKey.pop()
    foreignKey.pop()
    const errors = [
      () => api.hasMany(people, articles, { targetKey: [], foreignKey: [] }),
      () => api.hasMany(people, articles, { targetKey: ['id', 'code'] }),
      () => api.hasOne(people, articles, { foreignKey: 'constructor' }),
      () => api.belongsTo(articles, people, { foreignKey: 'x', targetKey: 'y' }),
      () => api.hasManyThrough(articles, replies, { through: via }),
      () => api.hasManyThrough(people, replies, { through: via, throughTargetKey: 'x' }),
      () => api.hasManyThrough(people, replies, { through: via, throughForeignKey: [] }),
      () => api.hasManyThrough(people, replies, { through: via, throughForeignKey: ['id', 'article_id'] }),
      ...[null, [], new Date(), true].map(input => () => via.where(input))
    ].map(failure)
    return [defaults, through.through.throughSourceKey, through.through.throughTargetKey, via.sourceKey, via.targetKey, errors]
  })
})

test('implicit names avoid inherited dictionary lookups and empty replacement failures, explicit legacy names still work', () => {
  for (const api of [pin, local]) {
    const model = name => api.table({ name, columns: { id: api.column.integer() } })
    const infer = name => api.hasOne(model(name), model('rows')).targetKey[0]
    const legacy = String(Object) + '_id'
    if (api === local) {
      assert.equal(infer('S'), '_id')
      assert.equal(infer('constructor'), 'constructor_id')
    } else {
      assert.throws(() => infer('S'), TypeError)
      assert.equal(infer('constructor'), legacy)
    }
    const rows = api.table({ name: 'rows', columns: { id: api.column.integer(), [legacy]: api.column.integer() } })
    assert.deepEqual(api.hasOne(model('constructor'), rows, { foreignKey: legacy }).targetKey, [legacy])
  }
})

test('lookup helpers preserve scalar and compound keys and reject missing or inherited lookup values', async () => {
  const helpers = await import(new URL('./lib/table.js', import.meta.resolve('@remix-run/data-table')))
  const inspect = (api, { getPrimaryKeyObject, getCompositeKey, stableSerialize }) => {
    const { people } = models(api)
    const pair = api.table({ name: 'pairs', columns: api.getTableColumns(people), primaryKey: ['code', 'id'] })
    const row = { id: 3n, code: 'a::b', stamp: new Date(0), active: false, count: null }
    return [
      getPrimaryKeyObject(people, 3), getPrimaryKeyObject(people, row), getPrimaryKeyObject(pair, row),
      getCompositeKey(row, ['code', 'id', 'stamp', 'active', 'count', 'missing']),
      [NaN, Infinity, -0, 0, null, undefined, [2, 3], { foo: 'bar' }].map(stableSerialize),
      failure(() => getPrimaryKeyObject(pair, 1)), failure(() => getPrimaryKeyObject(pair, { code: 1 }))
    ]
  }
  assert.deepEqual(inspect(local, relations), inspect(pin, helpers))
  const inherited = Object.create({ id: 42 })
  assert.deepEqual(helpers.getPrimaryKeyObject(models(pin).people, inherited), { id: 42 })
  assert.throws(() => relations.getPrimaryKeyObject(models(local).people, inherited), /Missing key "id"/)
})

test('strict table types preserve qualified columns, validation hooks, nullability, compound keys and nested relation results', () => {
  const files = new Map()
  for (const [name, path] of [['local', '../src/table-metadata.js'], ['reference', 'remix/data-table']]) {
    files.set(join(import.meta.dirname, name + '-table-metadata.mts'), [
      "import * as t from '" + path + "'",
      'const c: t.ColumnNamespace = t.column',
      'const people = t.table({name:"people",columns:{id:c.integer().primaryKey(), name:c.varchar(40).nullable(), status:c.enum(["new","ready"] as const), ...t.timestamps()},',
      '  timestamps:{updatedAt:"changed"},',
      '  beforeWrite({value}) {return {value}}, afterRead({value}) {return {value}},',
      '  afterDelete({affectedRows}) {const n:number = affectedRows}, beforeDelete({where}) {if (!where.length) return t.fail("unsafe")},',
      '  afterWrite({operation,values}) {const names = values.map(v=>v.name)},',
      '  validate({value}) {return value.name ? {value} : t.fail("blank", ["name", 0])}',
      '})',
      'const fk = c.integer().references("people","owner").onDelete("cascade").onUpdate("no action")',
      'const posts = t.table({name:"posts", columns:{id:c.integer(), person_id:fk, title:c.text().nullable().notNull()}})',
      'const pair = t.table({name:"pair", columns:{id:c.integer(), key:c.text()}, primaryKey:["key","id"] as const})',
      'const key: t.PrimaryKeyInput<typeof pair> = {key:"a",id:1}',
      'const user: t.PrimaryKeyInput<typeof people> = 1',
      'const column: t.ColumnReferenceForQualifiedName<"posts.title"> = posts.title',
      'const qualified: "people.id" = people.id[t.columnMetadataKey].qualifiedName',
      'const model: "people" = t.getTableName(people)',
      'const keys: readonly ["id"] = t.getTablePrimaryKey(people)',
      'const row: t.TableRow<typeof people> = {id:1, name:null, status:"ready", created_at:new Date(), updated_at:1}',
      'const parent = t.belongsTo(posts, people, {foreignKey:"person_id"})',
      'const children = t.hasMany(people, posts).where({title:"hello"}).orderBy(posts.id, "desc").limit(5).offset(0)',
      'const withOwner = children.with({owner:parent})',
      'const via = t.hasManyThrough(people, pair, {through:children,throughTargetKey:"id",throughForeignKey:"id"})',
      'const relation: t.Relation<typeof people, typeof posts, "many", {owner: typeof row | null}> = withOwner',
      'const declarations: t.RelationMapForTable<typeof people> = {children, via}',
      'const definition = t.getTableColumnDefinitions(people).name',
      'new t.ColumnBuilder<string>(definition).references("a.b", ["key","id"], "fk").check("a","check_a")',
      't.getTableValidator(posts)?.({tableName:"posts",operation:"update",value:{title:"new"}})',
      '// @ts-expect-error missing compound key',
      'const partial: t.PrimaryKeyInput<typeof pair> = {id:1}',
      '// @ts-expect-error enum values are constrained',
      'const status: t.TableRow<typeof people>["status"] = "other"',
      '// @ts-expect-error notNull removes null',
      'const title: t.TableRow<typeof posts>["title"] = null',
      '// @ts-expect-error invalid action',
      'fk.onDelete("other")',
      '// @ts-expect-error references require a constraint name',
      'fk.references("people")',
      '// @ts-expect-error unknown primary key',
      't.table({name:"bad", columns:{id:c.integer()}, primaryKey:"unknown"})',
      '// @ts-expect-error the relation orders by target columns',
      'children.orderBy(people.name)',
      '// @ts-expect-error foreign key is on the source table',
      't.belongsTo(posts,people,{foreignKey:"name"})',
      '// @ts-expect-error unknown target filter',
      'children.where({name:"wrong"})',
      '// @ts-expect-error many-through requires an intermediate relation',
      't.hasManyThrough(people,posts,{})'
    ].join('\n'))
  }
  const options = { strict: true, noEmit: true, types: [], module: ts.ModuleKind.NodeNext, target: ts.ScriptTarget.ESNext }
  const host = ts.createCompilerHost(options)
  const { readFile, fileExists } = host
  host.readFile = file => files.get(file) ?? readFile(file)
  host.fileExists = file => files.has(file) || fileExists(file)
  const program = ts.createProgram([...files.keys()], options, host)
  assert.deepEqual(ts.getPreEmitDiagnostics(program).map(d => ts.formatDiagnostic(d, host)), [])
  const checker = program.getTypeChecker()
  const declarations = program.getSourceFiles()
  const reference = declarations.find(d => d.fileName.endsWith('/@remix-run/data-table/dist/index.d.ts'))
  const expected = reference.statements.filter(s => ts.isExportDeclaration(s) &&
    ['./lib/table.ts', './lib/column.ts'].includes(s.moduleSpecifier.text)).flatMap(s => s.exportClause.elements.map(e => e.name.text))
  const own = declarations.find(d => d.fileName.endsWith('/src/table-metadata.d.ts'))
  assert.deepEqual(checker.getExportsOfModule(checker.getSymbolAtLocation(own)).map(symbol => symbol.name).sort(), expected.sort())
})
