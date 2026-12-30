import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import ts from 'typescript'
import * as pin from 'remix/data-table/migrations'
import * as files from 'remix/data-table/migrations/node'
import * as local from '../src/table-migrations-api.js'
import * as node from '../src/table-migrations-node.js'

async function capture(call) {
  try { return await call() }
  catch (error) { return { name: error.name, message: error.message, code: error.code } }
}

test('public migration name parser enforces exact prefix widths, Unicode labels and line boundaries', async () => {
  for (const [a, b] of [[local, pin], [node, files]]) {
    assert.deepEqual(Object.keys(a), Object.keys(b))
    for (const key of Object.keys(a)) assert.equal(a[key].length, b[key].length)
  }
  for (const name of [
    '1_one', '000_ leading spaces ', '01_🚆_trains', '123__', '42_é', '9'.repeat(64) + '_x',
    '9'.repeat(65) + '_x', '', '_no_id', '1_', 'x_a', '1.0_a', '１２_a', '01_a\nb', '01_a\u2028b', '01_a\r\n'
  ]) assert.deepEqual(await capture(() => local.parseMigrationDirectoryName(name)),
    await capture(() => pin.parseMigrationDirectoryName(name)), name)
})

test('registries retain descriptor identity, reject duplicate IDs and list in stable locale order', async () => {
  const input = ['z', '_', 'A', 'e\u0301', 'é', 'o', 'O', '2', '10', '🚆', '__proto__', ''].map(id => ({ id, name: 'test', up: '' }))
  async function inspect(api) {
    const registry = api.createMigrationRegistry(input)
    const { register, list } = registry
    const first = list()
    assert.notEqual(first, list())
    for (const entry of first) assert.ok(input.includes(entry))
    const duplicate = first.pop()
    const errors = [
      await capture(() => register({ ...duplicate, name: 'other' })),
      await capture(() => api.createMigrationRegistry([duplicate, duplicate]))
    ]
    assert.ok(errors.every(e => e.message.startsWith('Duplicate migration id:')))
    const later = { id: '01', up: 'select 1', name: 'late' }
    register(later)
    assert.equal(list().length, input.length + 1)
    assert.ok(list().includes(later))
    return { first, second: list(), errors }
  }
  assert.deepEqual(await inspect(local), await inspect(pin))
})

test('Node discovery keeps optional scripts, diagnostics, seed snapshots and read errors', async t => {
  const root = await mkdtemp(join(tmpdir(), 'plasma-load-migrations-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  let i = 0
  async function fixture(scripts) {
    const directory = join(root, String(++i))
    await mkdir(directory)
    await writeFile(join(directory, 'ignored'), '')
    for (const [name, up, down] of scripts) {
      const dir = join(directory, name)
      await mkdir(dir)
      if (up !== undefined) await writeFile(join(dir, 'up.sql'), up)
      if (down !== undefined) await writeFile(join(dir, 'down.sql'), down)
    }
    return directory
  }
  const good = await fixture([
    ['002_東京', Buffer.from([239, 187, 191, 88, 255]), ''], ['001_first', '', 'rollback'], ['003_no_down', 'up\n']
  ])
  await symlink(join(good, '002_東京'), join(good, 'invalid-link'), process.platform === 'win32' ? 'junction' : 'dir')
  const entries = await node.loadMigrations(good)
  assert.deepEqual(entries, await files.loadMigrations(good))
  assert.deepEqual(entries.map(entry => [entry.id, entry.up, entry.down]), [
    ['001', '', 'rollback'], ['002', '\ufeffX�', ''], ['003', 'up\n', undefined]
  ])
  const unreadable = await fixture([['01_first', '']])
  await mkdir(join(unreadable, '01_first', 'down.sql'))
  for (const path of [
    await fixture([]), await fixture([['bad']]), await fixture([['001_missing']]),
    await fixture([['01_first', ''], ['01_second']]), await fixture([['01_first', ''], ['2_second']]),
    await fixture([['01_first'], ['bad']]), unreadable, join(root, 'absent')
  ]) assert.deepEqual(await capture(() => node.loadMigrations(path)), await capture(() => files.loadMigrations(path)))
  const seed = join(root, 'seed.sql')
  assert.deepEqual(await capture(() => node.loadSeed(seed)), await capture(() => files.loadSeed(seed)))
  await writeFile(seed, 'insert into labels values (42);\n')
  const callbacks = await Promise.all([node.loadSeed(seed), files.loadSeed(seed)])
  await writeFile(seed, '-- Changed after loading')
  for (const callback of callbacks) {
    const seen = [], reason = new Error('database stopped')
    await callback({ async executeScript(sql) { seen.push(sql) } })
    assert.deepEqual(seen, ['insert into labels values (42);\n'])
    await assert.rejects(callback({ async executeScript() { throw reason } }), error => error === reason)
  }
})

test('migration declarations cover the registry, journal, exclusive step and target options, seed and status types', () => {
  const files = new Map()
  for (const [name, api, node] of [
    ['local', '../src/table-migrations-api.js', '../src/table-migrations-node.js'],
    ['reference', 'remix/data-table/migrations', 'remix/data-table/migrations/node']
  ]) {
    files.set(join(import.meta.dirname, name + '-migrations.mts'), [
      "import * as m from '" + api + "'",
      "import { loadMigrations, loadSeed } from '" + node + "'",
      'const mode: m.MigrationTransactionMode = "required"',
      'const name = m.parseMigrationDirectoryName("01_create")',
      'const descriptor: m.MigrationDescriptor = {...name, up:"create table records(id integer)",transaction:mode}',
      'const list: m.MigrationDescriptor[] = await loadMigrations("migrations")',
      'const registry: m.MigrationRegistry = m.createMigrationRegistry(list)',
      'registry.register(descriptor)',
      'const direction: m.MigrationDirection = "down"',
      'const options: m.DatabaseMigrateOptions = {step:1,dryRun:true,direction}',
      'const target: m.DatabaseMigrateOptions = {to:"01"}',
      'const status: m.DatabaseMigrationStatusOptions = {journalTable:"main.history"}',
      'const seed = await loadSeed("seed.sql")',
      'const reset: m.DatabaseResetOptions = {migrations:registry,seed}',
      'const record: m.MigrationJournalRow = {...name, appliedAt:new Date(), checksum:"a", batch:1}',
      'const value: m.MigrationStatus = "missing"',
      'const row: m.MigrationStatusEntry = {...record, status:value}',
      'const result: m.MigrateResult = {applied:[row],reverted:[],sql:["select 1"]}',
      '// @ts-expect-error migration target and step are mutually exclusive',
      'const bad: m.DatabaseMigrateOptions = {to:"01",step:1}',
      '// @ts-expect-error forward SQL is required',
      'registry.register(name)',
      '// @ts-expect-error unsupported mode',
      'registry.register({...descriptor,transaction:"yes"})',
      '// @ts-expect-error pending status requires name and id',
      'const invalid: m.MigrationStatusEntry = {status:"pending"}',
      '// @ts-expect-error file names are strings',
      'loadSeed(33)',
      '// @ts-expect-error Seed belongs to data-table, not its migrations entry point',
      'type Hidden = m.Seed'
    ].join('\n'))
  }
  const options = { strict: true, noEmit: true, types: [], module: ts.ModuleKind.NodeNext, target: ts.ScriptTarget.ESNext }
  const host = ts.createCompilerHost(options)
  const { readFile, fileExists } = host
  host.readFile = file => files.get(file) ?? readFile(file)
  host.fileExists = file => files.has(file) || fileExists(file)
  const program = ts.createProgram([...files.keys()], options, host)
  assert.deepEqual(ts.getPreEmitDiagnostics(program).map(d => ts.formatDiagnostic(d, host)), [])
})
