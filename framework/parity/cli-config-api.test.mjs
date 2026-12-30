import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'
import { loadConfig as pin } from 'remix/cli'
import { loadRemixConfig as pinFrom } from './node_modules/@remix-run/cli/dist/lib/remix-config.js'
import { loadConfig, loadRemixConfig, findConfigPath } from '../src/cli-config.js'
import { normalizeAssetOptions } from '../src/asset-options.js'

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'plasma-cli-config-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dir = join(root, 'nested #42'), child = join(dir, 'src')
  await mkdir(child, { recursive: true })
  return { root, dir, child, file: join(dir, 'remix.json') }
}

async function problem(call) {
  try { await call() }
  catch (error) { return { type: error.constructor.name, name: error.name, message: error.message, ...error } }
  assert.fail('Unsupported input was accepted')
}

async function rejectsLike(file, text) {
  await writeFile(file, text)
  const error = await problem(() => loadConfig(file))
  assert.deepEqual(error, await problem(() => pin(file)), text)
  assert.equal(error.code, 'RMX_INVALID_CONFIG')
}

test('absolute, URL and nested discovery, explicit paths, missing files and nearest plasma.json preference', async t => {
  assert.equal(loadConfig.length, pin.length)
  const { root, dir, child, file } = await fixture(t)
  assert.deepEqual(await loadConfig(root), await pin(root))
  assert.equal(await findConfigPath(root), undefined)
  const missing = pathToFileURL(join(root, 'absent.json'))
  assert.deepEqual(await problem(() => loadConfig(missing)), await problem(() => pin(missing)))
  await writeFile(file, '{"doctor":{"strict":false}}')
  for (const start of [file, dir, child, pathToFileURL(file), pathToFileURL(child)]) {
    assert.deepEqual(await loadConfig(start), await pin(start))
  }
  await writeFile(join(root, 'plasma.json'), '{"doctor":{"strict":true}}')
  assert.equal(await findConfigPath(child), file)
  const plasma = join(dir, 'plasma.json')
  await writeFile(plasma, '{"test":{"quiet":true}}')
  assert.equal(await findConfigPath(child), plasma)
  assert.deepEqual(await loadConfig(child), { test: { quiet: true } })
  assert.deepEqual(await loadConfig(file), { doctor: { strict: false } })
  await writeFile(plasma, '{broken}')
  await assert.rejects(loadConfig(child), error => error.context.filePath === plasma && error.code === 'RMX_INVALID_CONFIG')
})

test('plasma.json alone supports explicit absolute package workspaces and defers physical checks to asset startup', async t => {
  const { root, dir, child, file } = await fixture(t)
  const workspace = await realpath(root), plasma = join(dir, 'plasma.json')
  const assets = {
    packageWorkspace: workspace, allowFiles: ['app'], basePath: '/static',
    rootDir: 'src', allowPackages: ['library'], mounts: { app: 'app', shared: '../../node_modules' }
  }
  const text = JSON.stringify({ assets }, null, 2)
  for (const path of [file, join(dir, 'custom.json')]) await rejectsLike(path, text)
  await writeFile(plasma, text)
  await assert.rejects(pin(plasma), /Unknown property "packageWorkspace" at assets\.packageWorkspace/)
  const expected = { assets: { ...assets, rootDir: child } }
  for (const start of [child, pathToFileURL(plasma)]) assert.deepEqual(await loadConfig(start), expected)
  assert.deepEqual(await loadRemixConfig(root, plasma), expected)
  await mkdir(join(workspace, 'node_modules'))
  assert.equal(normalizeAssetOptions((await loadConfig(plasma)).assets).options.packageWorkspace, workspace)

  // Reading the config should neither require nor create generated roots.
  await writeFile(plasma, JSON.stringify({ assets: { ...assets, rootDir: 'build' } }))
  assert.equal((await loadConfig(dir)).assets.rootDir, join(dir, 'build'))
  await writeFile(plasma, JSON.stringify({ assets: { ...assets, packageWorkspace: join(workspace, 'other') } }))
  const outside = await loadConfig(dir)
  assert.throws(() => normalizeAssetOptions(outside.assets), /ancestor of rootDir/)

  for (const packageWorkspace of [false, null, [], {}, '', '../..', workspace + '/x/..', workspace + '\0', workspace + '\ud800']) {
    await writeFile(plasma, JSON.stringify({ assets: { ...assets, packageWorkspace } }, null, 2))
    const error = await problem(() => loadConfig(plasma))
    assert.equal(error.code, 'RMX_INVALID_CONFIG')
    assert.deepEqual(error.context, { filePath: plasma, line: 3, column: '    "packageWorkspace": '.length + 1 })
    assert.match(error.message, /at assets\.packageWorkspace$/)
  }
})

test('JSONC fields retain comments inside strings, trailing commas, private names, source order and path bases', async t => {
  const { dir, file, root } = await fixture(t)
  const config = {
    $schema: 'https://example.invalid/test.json',
    assets: {
      allowFiles: ['app/**', 'css/**/*'], allowPackages: ['@example/library'], basePath: '/static',
      denyFiles: ['**/*.private'], rootDir: '../public', files: { extensions: ['.png', 'woff2'] },
      mounts: { ['__proto__']: 'safe', constructor: 'constructor', images: 'img' }
    },
    db: {
      adapter: { type: 'sqlite', filename: { env: 'PLASMA_FIXTURE_NAME', default: './db.sqlite' }, foreignKeys: false, busyTimeout: 0.5 },
      migrations: { directory: 'migrations', journalTable: 'main.log' }, seed: '../seed.sql'
    },
    doctor: { strict: false },
    test: {
      browserFiles: ['a/**/*.test.js'], e2eFiles: ['../e2e/*.ts'], files: ['**/*.test.ts'], exclude: ['temp'],
      only: ['s.u.ite', '/abc/i', '/escaped\\/slash/gu', '/literal'], concurrency: 2, quiet: false, watch: true,
      pool: 'threads', reporter: 'tap', setup: './setup.js', type: ['browser', 'server', 'e2e'],
      coverage: { branches: 0, dir: 'coverage', enabled: false, exclude: ['tmp'], functions: 4, include: ['lib'], lines: 95.5, statements: 100 },
      playwright: { projects: ['first', 'second'], open: false, echo: true, configFile: 'browser.ts' }
    }
  }
  const json = JSON.stringify(config, null, 2).replaceAll('\n  }', ', /* allowed */\n  }').replace(/\n}$/, ',\n}')
  await writeFile(file, '\ufeff // leading comment\n/* block */' + json + '\r\n// trailing')
  const value = await loadConfig(file)
  assert.deepEqual(value, await pin(file))
  assert.equal(value.db.adapter.filename.env, 'PLASMA_FIXTURE_NAME')
  assert.equal(value.db.seed, join(root, 'seed.sql'))
  assert.equal(value.assets.rootDir, join(root, 'public'))
  assert.equal(value.assets.mounts.__proto__, 'safe')
  assert.equal(Object.getPrototypeOf(value.assets.mounts), Object.prototype)
  assert.equal(value.test.setup, join(dir, 'setup.js'))
  assert.deepEqual(await loadRemixConfig(root, file), await pinFrom(root, file))
  assert.deepEqual((await loadRemixConfig(root, file)).test.files, ['nested #42/**/*.test.ts'])
  for (const text of [
    '', '\ufeff', ' /*only*/ \t//done', '{"assets":{"allowFiles":[],"basePath":"/"}}',
    '{"test":{"only":["one","two",], "coverage":{},"playwright":{}}}',
    '{"doctor":{"strict":false,"strict":true}}', '{"$schema":"quote \\" and // /*,*/"}',
    '{"db":{"adapter":{"type":"sqlite","filename":":memory:"},"migrations":{"directory":"."}}}',
    '{"db":{"adapter":{"type":"postgres","connectionString":{"env":"TEST_DSN"}}}}',
    '{"db":{"adapter":{"type":"postgres","connectionString":"local","maintenanceDatabase":"db","template":"template"}}}',
    '{"db":{"adapter":{"type":"mysql","uri":"local","characterSet":"utf8mb4","collation":"binary"}}}',
    '{"test":{"concurrency":1e1,"coverage":{"branches":-5.2E+1}}}'
  ]) {
    await writeFile(file, text)
    assert.deepEqual(await loadConfig(file), await pin(file), text)
  }
})

test('configuration validation reports the same detail, contextual path, UTF-16 location and first error', async t => {
  const { file } = await fixture(t)
  const invalid = [
    null, false, [], { $schema: 0 }, { ['__proto__']: {} }, { constructor: 'bad' }, { extra: '🚆' },
    { assets: null }, { assets: {} }, { assets: { basePath: '', allowFiles: [1] } },
    { assets: { allowFiles: [] } }, { assets: { allowFiles: [], basePath: '', files: {} } },
    { assets: { basePath: '', allowFiles: [], mounts: { 'a.b': false } } },
    { db: [] }, { db: {} }, { db: { adapter: [] } }, { db: { adapter: {} } },
    ...[
      { type: 'custom' }, { type: 'sqlite', extra: '' }, { type: 'sqlite', busyTimeout: -1 },
      { type: 'sqlite', filename: {} }, { type: 'sqlite', filename: 'db', foreignKeys: 1 },
      { type: 'mysql', uri: { env: 'TEST', default: false } }, { type: 'postgres', connectionString: { key: 'VALUE' } }
    ].map(adapter => ({ db: { adapter } })),
    { db: { adapter: { type: 'mysql', uri: '' }, migrations: {} } },
    { db: { adapter: { type: 'mysql', uri: '' }, seed: [] } }, { doctor: { strict: 0 } },
    ...[
      null, [], { unknown: true }, { quiet: 1 }, { setup: true }, { concurrency: 0 }, { concurrency: 1.2 },
      { coverage: false }, { coverage: { include: [true] } }, { coverage: { functions: '80' } },
      { playwright: { echo: 1 } }, { playwright: { projects: false } }, { type: 'browser' },
      { type: ['server', 'unknown'] }, { pool: 'server' }, { reporter: 'json' }, { files: 'a' },
      { only: ['ok', '/[a/'] }, { only: ['/one/ii'] }, { only: ['a', false] },
      { setup: [], concurrency: 0, only: ['['] }
    ].map(test => ({ test }))
  ]
  for (const value of invalid) await rejectsLike(file, '\ufeff// comment\r\n' + JSON.stringify(value, null, 2))
  for (const text of [
    ' /*🚆*/ {"doctor": {"strict":null}}', '{"test":{"concurrency":1e999}}',
    '{"doctor":{"strict":true, "strict":1}}', '{"a\\u002eb":"x"}'
  ]) await rejectsLike(file, text)
})

test('JSONC syntax failures preserve token offsets and fail closed on malformed roots and excessive nesting', async t => {
  const { file } = await fixture(t)
  for (const text of [
    '{', '[', '/*', '/*/', '{,}', '{"test":}', '{"test":1,', '{"test":1,,}', '{test:1}', '{true:1}', '{"test" 3}',
    '{"test":', '[1,', '[1,,]', '{"test":1 "doctor":2}', 'null false', 'falsex', '01', '0.', '1e', '-.1',
    '{\n// hello\n  "db": { "adapter": ] } }', '"\\u1"', '"\\x"', '"x\ny"', '"x\t"', '/x/',
    '{"test": {"only": [ "🚆",\n  "unfinished]}}'
  ]) await rejectsLike(file, text)
  for (const text of [']', '}', ',{}', ':']) {
    await writeFile(file, text)
    assert.deepEqual(await pin(file), {})
    await assert.rejects(loadConfig(file), /ValueExpected/)
  }
  await writeFile(file, '['.repeat(10000) + ']'.repeat(10000))
  await assert.rejects(loadConfig(file), /nesting limit exceeded/)
})

test('strict configuration types cover every section and exclude unsupported values', () => {
  const files = new Map()
  for (const [name, path] of [['local', '../src/cli-config.js'], ['reference', 'remix/cli']]) {
    files.set(join(import.meta.dirname, name + '-cli-config.mts'), [
      "import * as c from '" + path + "'",
      'const input: c.RemixDbString = {env:"TEST", default:"fallback"}',
      'const sqlite: c.RemixDbAdapterConfig = {type:"sqlite", filename:input, foreignKeys:true, busyTimeout:0}',
      'const pg: c.RemixDbAdapterConfig = {type:"postgres",connectionString:input,template:"template"}',
      'const mysql: c.RemixDbAdapterConfig = {type:"mysql",uri:input,characterSet:"utf8mb4"}',
      'const db: c.RemixDbCommandConfig = {adapter:pg,seed:"seed.sql",migrations:{directory:"db"}}',
      'const assets: c.RemixAssetsConfig = {basePath:"/assets",rootDir:".",allowFiles:["app/**"],files:{extensions:[".png"]}}',
      ...(name === 'local' ? [] : ['// @ts-expect-error the reference has no workspace extension']),
      'const extended: c.RemixAssetsConfig = {...assets,packageWorkspace:"/directory"}',
      '// @ts-expect-error a boolean cannot opt into a workspace',
      'const unsafe: c.RemixAssetsConfig = {...assets,packageWorkspace:true}',
      'const doctor: c.RemixDoctorCommandConfig = {strict:true}',
      'const test: c.RemixTestCommandConfig = {pool:"threads", reporter:"spec", type:["browser"],coverage:{branches:90},playwright:{projects:["test"]}}',
      'const expected: c.RemixConfig = {db,assets,doctor,test}',
      'const loaded: c.RemixConfig = await c.loadConfig(new URL("file:///project"))',
      'const same: Promise<c.RemixConfig> = c.loadConfig()',
      '// @ts-expect-error server globs are read only',
      'assets.allowFiles.push("other")',
      '// @ts-expect-error unsupported reporter',
      'test.reporter = "json"',
      '// @ts-expect-error adapter-specific connection property',
      'const bad: c.RemixDbAdapterConfig = {type:"mysql",filename:"bad"}',
      '// @ts-expect-error database references require env',
      'const missing: c.RemixDbString = {default:"a"}',
      '// @ts-expect-error unresolved roots do not match the loaded config',
      'const incomplete: c.RemixAssetsConfig = {allowFiles:[],basePath:"/"}',
      '// @ts-expect-error only paths or file URLs are accepted',
      'c.loadConfig(1)'
    ].join('\n'))
  }
  const options = {
    strict: true, noEmit: true, module: ts.ModuleKind.NodeNext, target: ts.ScriptTarget.ESNext,
    types: ['node'], typeRoots: [join(import.meta.dirname, 'node_modules/@types')]
  }
  const host = ts.createCompilerHost(options)
  const { readFile, fileExists } = host
  host.readFile = file => files.get(file) ?? readFile(file)
  host.fileExists = file => files.has(file) || fileExists(file)
  const program = ts.createProgram([...files.keys()], options, host)
  assert.deepEqual(ts.getPreEmitDiagnostics(program).map(d => ts.formatDiagnostic(d, host)), [])
})
