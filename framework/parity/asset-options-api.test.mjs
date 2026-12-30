import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import ts from 'typescript'
import { createAssetServer } from 'remix/assets'
import { normalizeAssetOptions } from '../src/asset-options.js'

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'plasma-asset-options-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const rootDir = await realpath(dir)
  await mkdir(join(rootDir, 'app'))
  return { rootDir, basePath: '/assets', allowFiles: ['app'], watch: false }
}

function expectedFailure(input) {
  try { createAssetServer(input) }
  catch (error) { return { name: error.name, message: error.message } }
  assert.fail('The pin accepted ' + JSON.stringify(input))
}

test('synchronous validation preserves mount, source target, HMR, package and file-option error precedence', async t => {
  const base = await fixture(t)
  for (const input of [
    { basePath: undefined }, { basePath: 1 }, { basePath: '/files?query' }, { basePath: '/files/%2e%2e' },
    { fingerprint: 1 }, { fingerprint: true, watch: undefined }, { fingerprint: true, watch: {}, hmr: true },
    { hmr: null }, { hmr: true }, { hmr: {} }, { hmr: { channel: false } }, { hmr: () => undefined },
    { hmr: { channel() {}, moduleImporter: '  ' } }, { hmr: { channel() {}, moduleImporter: 42 } },
    { mounts: {} }, { mounts: {}, hmr: () => undefined }, { mounts: {}, files: { extensions: 'txt' } },
    { mounts: { scripts: '/src' } }, { mounts: { scripts: 'C:\\src' } }, { mounts: { app: '\\\\network\\files' } },
    { mounts: { app: 'app', other: 'app/public' } }, { mounts: { app: 'app', other: './app' } },
    { mounts: { app: 'app', 'app/js': 'scripts' } }, { mounts: { app: 'app', '/app/': 'src' } },
    { mounts: { '/': 'app' } }, { mounts: { '__@remix': 'app' } }, { mounts: { 'a?x': 'app' } },
    { mounts: { '#name': 'app' } }, { mounts: { 'a/%2e%2E/b': 'app' } }, { mounts: { '': 'app' } },
    { files: { extensions: ['.ts'] }, mounts: { app: '/src' }, target: { node: 2 } },
    { target: 'es2021' }, { target: [] }, { target: { es: 'es2021' } }, { target: { es: 2021 } },
    { target: { es: '2014' } }, { target: { es: '20200' } }, { target: { es: ' ' } },
    { target: { ios_saf: '14' } }, { target: { chrome: '12.0.0.1' } }, { target: { firefox: ' 14' } },
    { target: { safari: '7.1.256' } }, { target: { edge: 9 } }, { target: { samsung: '' } },
    { allowPackages: ['  '] }, { allowPackages: ['..'] }, { allowPackages: [42] },
    { allowPackages: ['pkg/internal'] }, { allowPackages: ['@scope'] }, { allowPackages: ['@scope/../app'] }
  ]) {
    const merged = { ...base, ...input }
    assert.throws(() => normalizeAssetOptions(merged), expectedFailure(merged), JSON.stringify(input))
  }
})

async function packageFixture(t) {
  const base = await fixture(t)
  const dir = join(base.rootDir, 'node_modules', '@fixture', 'lib')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'package.json'), '{"name":"@fixture/lib"}')
  await writeFile(join(dir, 'index.js'), 'export const value = 1')
  await writeFile(join(base.rootDir, 'app', 'card.ts'), 'export const value = 2')
  return base
}

test('normalised public paths, package filters and target settings preserve observable inspection results', async t => {
  const base = await packageFixture(t)
  const target = { es: ' 2020 ', chrome: '89', edge: '105.6', firefox: '89.0.0', ie: '11', ios: '13', opera: '90', safari: '15.2', samsung: '14.1' }
  const input = {
    ...base, target, basePath: 'pub//assets/', mounts: { '/site/': 'app', npm: 'node_modules' },
    allowPackages: [' @fixture/lib ', '@fixture/lib'], denyFiles: ['app/private/**'], minify: true, fingerprint: true,
    sourceMaps: 'external', sourceMapSourcePaths: 'absolute', scripts: { external: ['lib'], define: { __TEST__: 'true' } }
  }
  const { rootDir, options } = normalizeAssetOptions(input)
  assert.equal(rootDir, base.rootDir)
  assert.equal(options.basePath, '/pub/assets')
  assert.deepEqual(options.mounts, { site: 'app', npm: 'node_modules' })
  assert.deepEqual(options.allowPackages, ['@fixture/lib'])
  assert.deepEqual(options.target, { ...target, es: '2020' })
  const pin = createAssetServer(input), replay = createAssetServer({ rootDir, ...options })
  try {
    for (const file of ['app/card.ts', '/pub/assets/site/card.ts', 'node_modules/@fixture/lib/index.js', 'app/missing.js']) {
      assert.deepEqual(await replay.getAssetDetails(file), await pin.getAssetDetails(file))
    }
  } finally { await Promise.all([pin.close(), replay.close()]) }
})

test('watch defaults, hooks and transforms remain distinct from the copied native options', async t => {
  const base = await fixture(t)
  const defaults = normalizeAssetOptions({ ...base, watch: undefined, basePath: '' })
  assert.deepEqual(defaults.options.watch, {})
  assert.deepEqual(defaults.options.mounts, { app: 'app', npm: 'node_modules' })
  assert.equal(defaults.options.basePath, '/')
  assert.equal(defaults.hmr, undefined)
  const channel = () => assert.fail('a preflight must not start a channel')
  const loader = (url, _, next) => next(url), onError = error => new Response(String(error))
  const input = {
    ...base, hmr: { channel, moduleImporter: 'app/importer.js' }, watch: { ignore: ['tmp/**'], poll: true, pollInterval: 42 },
    scripts: { loaders: [loader], external: ['lit'], define: { ['__proto__']: '"safe"' } },
    files: { extensions: ['.TXT'], transforms: { upper: { transform: bytes => bytes } } },
    onError, allowPackageLinks: true, virtualStore: '/untrusted', extra: { toJSON() { assert.fail() } }
  }
  // Package stores are now recognised options. An own grant without a
  // package list must fail before the host or channel sees the input.
  assert.throws(() => normalizeAssetOptions(input), {
    name: 'TypeError', message: 'virtualStore requires allowPackageLinks and allowPackages'
  })
  const { allowPackageLinks, virtualStore, ...hooks } = input
  const inherited = Object.assign(Object.create({ allowPackageLinks, virtualStore }), hooks)
  const normal = normalizeAssetOptions(inherited)
  assert.equal(normal.hmr.channel, channel)
  assert.equal(normal.hmr.moduleImporter, 'app/importer.js')
  assert.equal(normal.onError, onError)
  assert.deepEqual(normal.loaders, [loader])
  assert.deepEqual(normal.files.extensions, ['.txt'])
  assert.ok(normal.files.transforms.has('upper'))
  for (const key of ['hmr', 'files', 'onError', 'allowPackageLinks', 'virtualStore', 'extra']) {
    assert.equal(Object.hasOwn(normal.options, key), false)
  }
  assert.equal(Object.hasOwn(normal.options.scripts, 'loaders'), false)
  assert.equal(Object.hasOwn(normal.options.scripts.define, '__proto__'), true)
  assert.deepEqual(JSON.parse(JSON.stringify(normal.options)), normal.options)
  assert.equal(normalizeAssetOptions({ ...base, watch: true, hmr: channel }).hmr.channel, channel)
  input.watch.ignore.length = input.scripts.external.length = input.scripts.loaders.length = input.allowFiles.length = 0
  assert.deepEqual(normal.options.watch, { ignore: ['tmp/**'], poll: true, pollInterval: 42 })
  assert.deepEqual(normal.options.scripts.external, ['lit'])
  assert.deepEqual(normal.options.allowFiles, ['app'])
  assert.equal(normal.loaders[0], loader)
})

test('external stores require an own package list and preserve ordinary Remix inspection', async t => {
  const base = await packageFixture(t)
  const { rootDir: store } = await fixture(t)
  const grants = { allowPackages: ['@fixture/lib'] }
  for (const key of ['virtualStore', 'virtualStoreRoot']) {
    const settings = { ...base, allowPackageLinks: true, [key]: store }
    const inherited = Object.assign(Object.create(grants), settings)
    assert.throws(() => normalizeAssetOptions(inherited), {
      name: 'TypeError', message: key + ' requires allowPackageLinks and allowPackages'
    })
    const { rootDir, options } = normalizeAssetOptions({ ...settings, ...grants })
    assert.equal(options.allowPackageLinks, true)
    assert.equal(options[key], store)
    assert.deepEqual(options.allowPackages, grants.allowPackages)
    assert.notEqual(options.allowPackages, grants.allowPackages)
    const pin = createAssetServer({ ...base, ...grants })
    const replay = createAssetServer({ rootDir, ...options })
    try {
      for (const path of ['app/card.ts', 'app/no-such-file.ts', 'node_modules/@fixture/lib/index.js']) {
        assert.deepEqual(await replay.getAssetDetails(path), await pin.getAssetDetails(path))
      }
    } finally { await Promise.all([pin.close(), replay.close()]) }
  }
})

test('reject escaping and linked mount roots, ambiguous URL components and malformed native settings', async t => {
  const base = await fixture(t)
  await symlink(join(base.rootDir, 'app'), join(base.rootDir, 'alias'), process.platform === 'win32' ? 'junction' : 'dir')
  for (const path of ['../outside', 'dir/../app', 'alias', 'alias/missing', 'c:relative', '', 'a\0b']) {
    assert.throws(() => normalizeAssetOptions({ ...base, mounts: { site: path } }), TypeError)
  }
  for (const key of ['a%2Fb', 'a%5cb', 'raw%', 'a/../b', 'a\0b', 'a?', 'a#']) {
    assert.throws(() => normalizeAssetOptions({ ...base, mounts: { [key]: 'app' } }), TypeError)
  }
  for (const options of [
    { allowFiles: undefined }, { allowFiles: ['app', false] }, { allowFiles: ['app/\ud800'] },
    { scripts: { loaders: [null] } }, { scripts: { define: { DEBUG: true } } }, { scripts: { external: 'lib' } },
    { sourceMaps: 'both' }, { sourceMapSourcePaths: 'other' }, { minify: 'false' }, { onError: 1 },
    { watch: 'true' }, { watch: { ignore: 'tmp' } }, { watch: { poll: 1 } },
    ...[0, 1.5, -1, NaN, Infinity, 2147483648].map(pollInterval => ({ watch: { pollInterval } }))
  ]) assert.throws(() => normalizeAssetOptions({ ...base, ...options }), TypeError)
})

test('strict public asset types preserve channel event data, inspection, import maps and per-server transform inference', () => {
  const files = new Map()
  for (const [name, path] of [['local', '../src/package-assets.js'], ['reference', 'remix/assets']]) {
    files.set(join(import.meta.dirname, name + '-assets-options.mts').replaceAll('\\', '/'), [
      "import * as a from '" + path + "'",
      'const channel: a.BrowserHmrChannel = {url:"/hmr",close(){},',
      '  updateWatchedFiles({add,remove}) {const pending:readonly string[] = add},',
      '  onFileEvents(handler) {',
      '    handler([{event:"change",filePath:"/app.ts"}]).then(events => {',
      '      for (const event of events) if (event.type === "update") JSON.stringify(event.data)',
      '    })',
      '    // @ts-expect-error only add/change/unlink events are supported',
      '    handler([{event:"rename",filePath:"/app.ts"}])',
      '    return () => {}',
      '  }}',
      'const opts:a.AssetServerOptions={basePath:"/assets",allowFiles:["app/**"],sourceMaps:"external",',
      '  scripts:{loaders:[(url,context,next)=>next(url,{format:context.format})]},',
      '  target:{chrome:"111.2.3",safari:"16",es:"2023"},hmr:{channel:async()=>channel,moduleImporter:"./importer.js"},',
      '  watch:{poll:true,ignore:["dist"]},onError:async error=>new Response(String(error))}',
      'const api:a.AssetServer = a.createAssetServer(opts)',
      'const response:Response|null = await api.fetch(new Request("https://example.invalid/assets"))',
      'const details:a.AssetDetails = await api.getAssetDetails("app/a.ts")',
      'const access:a.AssetAccessDetails|undefined = details.access',
      'const rule:a.AssetAccessRule|undefined = access?.allowedBy',
      'const status:a.AssetStatus = details.status, kind:a.AssetKind|undefined = details.type',
      'const items:a.AssetDetails[] = await api.getAssets()',
      'const entry:a.ScriptEntry = await api.getScriptEntry("app/a.ts")',
      'const preloads:string[] = await api.getPreloads(["app/a.ts"] as const)',
      'const map:a.ScriptImportMap = await api.getImportMap(entry.href)',
      'const scoped:string|undefined = map.scopes?.[entry.href]?.["pkg"]',
      'const resize=a.defineFileTransform<"sm"|"lg">({param:true, transform(bytes){return bytes}})',
      'const flip=a.defineFileTransform({transform(bytes){return bytes}})',
      'const server=a.createAssetServer({...opts,files:{extensions:[".jpg"],transforms:{resize,flip}}})',
      'const url:string = await server.getHref("app/picture.jpg",{transform:["flip",["resize","lg"]]})',
      'await server.close()',
      '// @ts-expect-error no transforms configured',
      'api.getHref("foo",{transform:["flip"]})',
      '// @ts-expect-error invalid argument for resize',
      'server.getHref("foo",{transform:[["resize","md"]]})',
      '// @ts-expect-error resize requires an argument',
      'server.getHref("foo",{transform:["resize"]})',
      '// @ts-expect-error missing access rules',
      'a.createAssetServer({basePath:"/assets"})',
      '// @ts-expect-error browser target versions must be strings',
      'a.createAssetServer({...opts,target:{ie:11}})',
      '// @ts-expect-error unsupported source map mode',
      'a.createAssetServer({...opts,sourceMaps:"linked"})',
      '// @ts-expect-error error handlers must return a response or nothing',
      'a.createAssetServer({...opts,onError:()=>42})',
      '// @ts-expect-error channel endpoint is read only',
      'channel.url = "other"'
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
  const exports = path => {
    const checker = program.getTypeChecker(), source = program.getSourceFiles().find(file => file.fileName.endsWith(path))
    return checker.getExportsOfModule(checker.getSymbolAtLocation(source)).map(s => s.name).sort()
  }
  assert.deepEqual(exports('/src/package-assets.d.ts'), exports('/@remix-run/assets/dist/assets.d.ts'))
})
