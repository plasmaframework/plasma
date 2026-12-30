import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { access, mkdir, mkdtempDisposable, realpath, rename, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import ts from 'typescript'
import { here, local, pinned, requireAt } from './ui-fixture.mjs'

const shared = '../../node_modules'
const library = shared + '/@fixture/library'
const request = path => new Request('https://fixture.invalid' + path)

async function fixture(t) {
  const binary = resolve(here, '..', process.env.CARGO_TARGET_DIR ?? 'target', 'debug',
    process.platform === 'win32' ? 'plasma.exe' : 'plasma')
  await access(binary)
  for (const [key, value] of Object.entries({ PLASMA_BINARY: binary, PLASMA_COMPILER_DIR: here })) {
    const previous = process.env[key]
    process.env[key] = value
    t.after(() => {
      if (previous === undefined) delete process.env[key]
      else process.env[key] = previous
    })
  }
  const temp = await mkdtempDisposable(join(tmpdir(), 'plasma-asset-workspace-'))
  t.after(() => temp.remove())
  const workspace = await realpath(temp.path)
  const rootDir = join(workspace, 'members/site')
  await mkdir(join(rootDir, 'app'), { recursive: true })
  await writeFile(join(rootDir, 'app/main.ts'), "import {colour} from '@fixture/library'; console.log(colour)")
  for (const name of ['@fixture/library', 'palette', 'unrelated']) {
    const dir = join(workspace, 'node_modules', name)
    await mkdir(dir, { recursive: true })
    const manifest = { name, type: 'module', exports: './index.js' }
    if (name === '@fixture/library') manifest.dependencies = { palette: '*' }
    await writeFile(join(dir, 'package.json'), JSON.stringify(manifest))
    await writeFile(join(dir, 'index.js'), name === '@fixture/library'
      ? "export {colour} from 'palette'" : 'export const colour = "' + name + '"')
  }
  await writeFile(join(rootDir, library, 'private.js'), 'export const secret = true')
  const options = {
    rootDir, watch: false, basePath: '/assets', mounts: { app: 'app', shared },
    allowFiles: ['app'], allowPackages: ['@fixture/library'], denyFiles: [library + '/private.js']
  }
  return { options, workspace }
}

async function exercise(api, options) {
  const server = api.createAssetServer(options)
  try {
    const entry = await server.getScriptEntry('app/main.ts')
    const href = await server.getHref(library + '/index.js')
    assert.ok(entry.preloads.includes(href))
    assert.equal(entry.preloads.length, 3)
    const response = await server.fetch(request(href))
    assert.equal(response.status, 200)
    const body = await response.text()
    assert.match(body, /palette/)
    const details = []
    for (const [path, status] of [
      [library + '/index.js', 'reachable'],
      [join(options.rootDir, shared, 'palette/index.js'), 'reachable'],
      [library + '/private.js', 'denied'],
      [shared + '/unrelated/index.js', 'not-allowed']
    ]) {
      const item = await server.getAssetDetails(path)
      assert.equal(item.status, status)
      details.push(item)
      if (status !== 'reachable') {
        await assert.rejects(server.getHref(path), { code: 'FILE_NOT_ALLOWED' })
        assert.equal(await server.fetch(request(item.url)), null)
      }
    }
    const listing = await server.getAssets()
    assert.equal(listing.filter(item => item.access.allowedBy.kind !== 'injected').length, 3)
    return { entry, href, details, listing, body, headers: Object.fromEntries(response.headers) }
  } finally { await server.close() }
}

test('installed parent package mounts keep grants, import maps and denials across the native boundary', async t => {
  const { options, workspace } = await fixture(t)
  const expected = await exercise(requireAt(pinned)('remix/assets'), options)
  const api = requireAt(local)('plasma/assets')
  assert.throws(() => api.createAssetServer(options), /inside rootDir/)
  const {watch,...settings}=options
  await writeFile(join(options.rootDir,'plasma.json'),JSON.stringify({assets:{
    ...settings,rootDir:'.',packageWorkspace:workspace
  }}))
  const {loadConfig}=requireAt(local)('plasma/cli')
  const {assets}=await loadConfig(join(options.rootDir,'app'))
  assert.deepEqual(assets,{...settings,packageWorkspace:workspace})
  const actual = await exercise(api, {...assets,watch})
  assert.deepEqual(actual, expected)
})

test('installed named packages resolve their own mounted copies only after a local package mount grant', async t => {
  const { options, workspace } = await fixture(t)
  const { rootDir } = options
  const dir = 'app/node_modules/@fixture/library'
  await mkdir(join(rootDir, dir), { recursive: true })
  await writeFile(join(rootDir, dir, 'package.json'), JSON.stringify({
    name: '@fixture/library', type: 'module', exports: './index.js', dependencies: { palette: '*' }
  }))
  await writeFile(join(rootDir, dir, 'index.js'), "export {colour} from 'palette'")
  await writeFile(join(rootDir, dir, 'private.js'), 'export const hidden = 1')
  const settings = { ...options, allowFiles: ['app/main.ts'], denyFiles: [...options.denyFiles, dir + '/private.js'] }
  const config = { ...settings, packageWorkspace: workspace }
  const { createAssetServer } = requireAt(local)('plasma/assets')
  async function inspect(server) {
    try {
      const entry = await server.getScriptEntry('app/main.ts')
      const details = []
      for (const path of [dir + '/index.js', dir + '/private.js', library + '/index.js',
        library + '/private.js', shared + '/palette/index.js', shared + '/unrelated/index.js']) {
        const item = await server.getAssetDetails(path)
        const response = await server.fetch(request(item.url))
        details.push([item, response && await response.text()])
      }
      return { entry, details }
    } finally { await server.close() }
  }
  const expected = await inspect(requireAt(pinned)('remix/assets').createAssetServer(settings))
  assert.ok(expected.entry.preloads.includes(expected.details[0][0].url), JSON.stringify(expected.entry))
  assert.deepEqual(expected.details.map(([item]) => item.status),
    ['reachable', 'denied', 'reachable', 'denied', 'reachable', 'not-allowed'])
  assert.deepEqual(expected.details.map(([, body]) => !!body), [true, false, true, false, true, false])
  const inherited = Object.assign(Object.create({ allowPackageMounts: ['app'] }), config)
  for (const input of [config, inherited, { ...config, allowPackageLinks: true }]) {
    await assert.rejects(inspect(createAssetServer(input)), { code: 'IMPORT_NOT_ALLOWED' })
  }
  const { watch, ...assets } = { ...config, allowPackageMounts: ['app'] }
  const { loadConfig } = requireAt(local)('plasma/cli')
  await writeFile(join(rootDir, 'remix.json'), JSON.stringify({
    assets: { basePath: '/assets', allowFiles: [], allowPackageMounts: ['app'] }
  }))
  await assert.rejects(loadConfig(rootDir), /Unknown property "allowPackageMounts"/)
  await writeFile(join(rootDir, 'plasma.json'), JSON.stringify({ assets }))
  const loaded = await loadConfig(rootDir)
  assert.deepEqual(loaded.assets, assets)
  const command = spawnSync(process.env.PLASMA_BINARY, ['assets', 'inspect', dir + '/index.js'],
    { cwd: rootDir, encoding: 'utf8' })
  assert.equal(command.status, 0, command.stderr)
  assert.deepEqual(JSON.parse(command.stdout), expected.details[0][0])
  const server = createAssetServer({ ...loaded.assets, watch })
  loaded.assets.allowPackageMounts.length = 0
  assert.deepEqual(await inspect(server), expected)
})

test('installed package grants report the outer package for nested dependencies in both copies', async t => {
  const { options } = await fixture(t)
  const { rootDir } = options
  const roots = ['node_modules/book', 'app/node_modules/book']
  for (const dir of roots) {
    const base = join(rootDir, dir)
    for (const name of ['theme', 'badge']) {
      const dep = join(base, 'node_modules', name)
      await mkdir(dep, { recursive: true })
      await writeFile(join(dep, 'package.json'), JSON.stringify({ name, type: 'module', exports: './index.js' }))
      await writeFile(join(dep, 'index.js'), 'export default ' + JSON.stringify(dir + '/' + name))
      await writeFile(join(dep, 'private.js'), 'export default false')
    }
    await writeFile(join(base, 'package.json'), JSON.stringify({
      name: 'book', type: 'module', exports: './index.js',
      dependencies: { theme: '*' }, optionalDependencies: { badge: '*', absent: '*' }
    }))
    await writeFile(join(base, 'index.js'), "import t from 'theme'; import b from 'badge'; export default [t, b]")
  }
  const files = ['app/main.ts', 'admin/main.ts']
  await mkdir(join(rootDir, 'admin'))
  for (const path of files) await writeFile(join(rootDir, path), "import book from 'book'; console.log(book)")
  const settings = {
    rootDir, basePath: '/assets', watch: false, mounts: { client: 'app', admin: 'admin', npm: 'node_modules' },
    allowPackages: ['book'], allowFiles: files, denyFiles: ['**/private.js']
  }
  async function inspect(api, extra) {
    const server = api.createAssetServer({ ...settings, ...extra })
    try {
      const entries = await Promise.all(files.map(path => server.getScriptEntry(path)))
      const graphs = []
      for (const order of [files, files.toReversed()]) {
        graphs.push([await server.getImportMap(order), await server.getPreloads(order)])
      }
      const checks = []
      for (const dir of roots) {
        for (const path of ['theme/index.js', 'badge/private.js', 'theme/missing.js']) {
          const item = await server.getAssetDetails(dir + '/node_modules/' + path)
          const response = await server.fetch(request(item.url))
          checks.push([item, response && await response.text()])
        }
      }
      const packages = (await server.getAssets()).filter(item => item.access.allowedBy.kind === 'package')
      return { entries, graphs, checks, packages }
    } finally { await server.close() }
  }
  const expected = await inspect(requireAt(pinned)('remix/assets'))
  assert.ok(expected.entries[0].preloads.includes('/assets/client/node_modules/book/index.js'))
  assert.ok(expected.entries[1].preloads.includes('/assets/npm/book/index.js'))
  assert.equal(expected.packages.length, 6)
  assert.ok(expected.packages.every(item => item.access.allowedBy.value === 'book'))
  assert.deepEqual(expected.checks.map(([item, body]) => [item.status, item.access.allowedBy.value, !!body]),
    roots.flatMap(() => [['reachable', 'book', true], ['denied', 'book', false], ['missing', 'book', false]]))
  assert.deepEqual(await inspect(requireAt(local)('plasma/assets'), { allowPackageMounts: ['app'] }), expected)
})

test('installed package validation fails synchronously before HMR and repeats when serving', async t => {
  const { options } = await fixture(t)
  const { rootDir, basePath } = options
  const pin = requireAt(pinned)('remix/assets')
  const plasma = requireAt(local)('plasma/assets')
  const dir = join(rootDir, 'node_modules/book')
  const manifest = join(dir, 'package.json')
  await mkdir(dir, {recursive:true})
  await writeFile(join(dir, 'index.js'), 'export default 1')
  const missing = '@fixture/not-installed'
  const base = { rootDir, basePath, allowFiles: ['app'], allowPackages: ['book'] }
  let channels = 0
  const hmr = () => { channels++ }
  for (const [name, body] of [
    [missing, {}],
    ['book', {dependencies:{[missing]:'*'}}],
    ['book', {dependencies:{'invalid/sub':'*'}}],
    ['book', {optionalDependencies:{'invalid/sub':'*'}}],
    ['book', '[bad']
  ]) {
    await writeFile(manifest, typeof body === 'string' ? body : JSON.stringify({name:'book', ...body}))
    const input = { ...base, allowPackages:[name], watch:true, hmr }
    let expected
    assert.throws(() => pin.createAssetServer(input), error => {
      expected = error
      return typeof body === 'string' ? error instanceof SyntaxError : error instanceof TypeError
    })
    assert.throws(() => plasma.createAssetServer(input), error => {
      assert.equal(error.constructor, expected.constructor)
      if (expected instanceof TypeError) assert.equal(error.message, expected.message)
      return true
    })
    assert.equal(channels, 0)
  }
  await writeFile(manifest, JSON.stringify({ name:'book', optionalDependencies:{[missing]:'*'} }))
  const config = { ...base, watch:false }
  const expected = pin.createAssetServer(config), actual = plasma.createAssetServer(config)
  try {
    assert.deepEqual(await actual.getAssetDetails('node_modules/book/index.js'),
      await expected.getAssetDetails('node_modules/book/index.js'))
  } finally { await Promise.all([expected.close(), actual.close()]) }
  const server = plasma.createAssetServer(config)
  try {
    await rename(manifest, manifest + '.old')
    await assert.rejects(server.getHref('node_modules/book/index.js'), /Package not installed: book/)
  } finally { await server.close() }
  // A hostless package can still construct and close a file-only server.
  const binary = process.env.PLASMA_BINARY
  try {
    process.env.PLASMA_BINARY = join(rootDir, 'not-an-executable')
    await plasma.createAssetServer({ ...config, allowPackages:[] }).close()
  } finally { process.env.PLASMA_BINARY = binary }
})

test('installed package mount grants require exact, independent local mounts', async t => {
  const { options, workspace } = await fixture(t)
  const { createAssetServer } = requireAt(local)('plasma/assets')
  const config = { ...options, packageWorkspace: workspace }
  for (const value of [true, null, 'app', ['app', 'app'], [shared], ['app/'], ['app/node_modules'], ['other']]) {
    assert.throws(() => createAssetServer({ ...config, allowPackageMounts: value }), /allowPackageMounts/)
  }
  for (const property of ['mounts', 'allowPackages']) {
    const inherited = Object.assign(Object.create(config), config, { allowPackageMounts: ['app'] })
    delete inherited[property]
    assert.throws(() => createAssetServer(inherited), /allowPackageMounts/)
  }
  assert.throws(() => createAssetServer({
    ...options, mounts: { app: 'app' }, allowPackages: [], allowPackageMounts: ['app']
  }), /allowPackageMounts/)
  const { loadConfig } = requireAt(local)('plasma/cli')
  const assets = { basePath: '/assets', allowFiles: [], allowPackageMounts: [1] }
  await writeFile(join(options.rootDir, 'plasma.json'), JSON.stringify({ assets }))
  await assert.rejects(loadConfig(options.rootDir), /Expected a string/)
  const command = spawnSync(process.env.PLASMA_BINARY, ['assets', 'inspect', 'app/main.ts'],
    { cwd: options.rootDir, encoding: 'utf8' })
  assert.notEqual(command.status, 0)
  assert.match(command.stderr, /Expected a string at assets\.allowPackageMounts\.0/)
})

test('installed absolute asset rules keep literal roots, original attribution and relative access boundaries', async t => {
  const { workspace } = await fixture(t)
  const rootDir = join(workspace, 'client (review)')
  for (const dir of ['app/files', 'app/a.b', 'app/aXb']) await mkdir(join(rootDir, dir), { recursive:true })
  const files = ['app/files/card.txt', 'app/files/private.txt', 'app/files/.dot.txt', 'app/a.b/one.txt', 'app/aXb/one.txt']
  for (const file of files) await writeFile(join(rootDir, file), file)
  const base = { rootDir, watch:false, basePath:'/static', files:{extensions:['.txt']} }
  const pin = requireAt(pinned)('remix/assets')
  const plasma = requireAt(local)('plasma/assets')
  async function inspect(api, settings) {
    const server = api.createAssetServer({ ...base, ...settings })
    try {
      const details = []
      for (const name of files) {
        const item = await server.getAssetDetails(name)
        const response = await server.fetch(request(item.url))
        details.push([item, response && await response.text()])
      }
      const listed = (await server.getAssets()).filter(item => item.fileRoot === 'app')
      return { details, listed }
    } finally { await server.close() }
  }
  const deny = join(rootDir, 'app/files/private.txt')
  for (const [rule, statuses] of [
    ['app/files', ['reachable','denied','reachable']],
    ['app/files/*.txt', ['reachable','denied','reachable']],
    ['app/files/card.txt', ['reachable','not-allowed','not-allowed']]
  ]) {
    const allow = join(rootDir, rule)
    const config = { allowFiles:[allow], denyFiles:[deny] }
    const expected = await inspect(pin, config)
    assert.deepEqual(expected.details.slice(0,3).map(([d])=>d.status), statuses)
    assert.equal(expected.details[0][0].access.allowedBy.value, allow)
    if (statuses[1] === 'denied') assert.equal(expected.details[1][0].access.deniedBy, deny)
    assert.deepEqual(await inspect(plasma, config), expected)
  }
  const dotted = join(rootDir, 'app/a.b/***')
  const config = { allowFiles:[dotted] }
  const strict = await inspect(plasma, config)
  assert.equal(strict.details[4][0].status, 'not-allowed')
  const expected = await inspect(pin, config)
  assert.equal(expected.details[4][0].status, 'reachable')
  assert.deepEqual(await inspect(plasma, { ...config, remixTripleStarGrants:[dotted] }), expected)
  for (const path of [workspace, join(workspace, 'other/**'), rootDir + '-copy/app/**']) {
    await assert.rejects(inspect(plasma, { allowFiles:[path] }), /Invalid asset pattern/)
  }
})

test('installed dotted triple-star grants opt in per rule without changing discovery or package access', async t => {
  const { options, workspace } = await fixture(t)
  const { rootDir } = options
  const patterns = ['app/a.b/***', 'app/c..d/***', 'app/e.f/***']
  for (const dir of ['a.b', 'aXb', 'a/b', 'a🍊b', 'c..d', 'c🍊d', 'e.f', 'eXf']) {
    await mkdir(join(rootDir, 'app', dir), { recursive: true })
    await writeFile(join(rootDir, 'app', dir, 'one.txt'), dir)
  }
  await writeFile(join(rootDir, 'app/aXb/private.txt'), 'blocked')
  const settings = { ...options, allowFiles: patterns, denyFiles: [...options.denyFiles, 'app/aXb/private.txt'],
    files: { extensions: ['.txt'] } }
  const plasma = requireAt(local)('plasma/assets')
  const config = { ...settings, packageWorkspace: workspace }
  const grants = patterns.slice(0, 2)
  async function observe(server, checkUnselected = false) {
    try {
      if (checkUnselected) await assert.rejects(server.getHref('app/eXf/one.txt'), { code: 'FILE_NOT_ALLOWED' })
      const results = []
      for (const file of [
        'app/a.b/one.txt', 'app/aXb/one.txt', 'app/a/b/one.txt', 'app/a🍊b/one.txt',
        'app/aXb/private.txt', 'app/c🍊d/one.txt', library + '/private.js', shared + '/unrelated/index.js'
      ]) {
        const item = await server.getAssetDetails(file)
        const response = await server.fetch(request(item.url))
        if (item.status === 'reachable') {
          assert.equal(await server.getHref(file), item.url)
          assert.equal(response.status, 200)
        } else {
          await assert.rejects(server.getHref(file), { code: 'FILE_NOT_ALLOWED' })
          assert.equal(response, null)
        }
        results.push([item.status, response && await response.text()])
      }
      const listed = (await server.getAssets()).map(item => item.url).filter(url => url.startsWith('/assets/app/'))
      return { results, listed }
    } finally { await server.close() }
  }
  const expected = await observe(requireAt(pinned)('remix/assets').createAssetServer(settings))
  assert.deepEqual(expected.results.map(([, body]) => body), ['a.b', 'aXb', 'a/b', null, null, 'c🍊d', null, null])
  assert.deepEqual(expected.listed, ['/assets/app/a.b/one.txt', '/assets/app/c..d/one.txt', '/assets/app/e.f/one.txt'])
  const inherited = Object.assign(Object.create({ remixTripleStarGrants: grants }), config)
  for (const input of [config, inherited]) {
    const normal = await observe(plasma.createAssetServer(input))
    assert.deepEqual(normal.listed, expected.listed)
    assert.deepEqual(normal.results.map(([, body]) => body), ['a.b', null, null, null, null, null, null, null])
  }
  const server = plasma.createAssetServer({ ...config, remixTripleStarGrants: grants })
  grants.splice(0, 2, patterns[2])
  assert.deepEqual(await observe(server, true), expected)
})

test('installed triple-star grants reject malformed lists and unreviewed patterns before serving', async t => {
  const { options, workspace } = await fixture(t)
  const { createAssetServer } = requireAt(local)('plasma/assets')
  const pattern = 'app/a.b/***'
  const config = { ...options, packageWorkspace: workspace, allowFiles: [pattern] }
  const inherited = Object.setPrototypeOf(new Array(1), [pattern])
  for (const value of [true, null, undefined, pattern, [7], [null], inherited,
    [pattern, pattern], ['./' + pattern], ['app/x.y/***']]) {
    assert.throws(() => createAssetServer({ ...config, remixTripleStarGrants: value }), TypeError)
  }
  const inheritedRules = Object.assign(Object.create({ allowFiles: [pattern] }), {
    ...options, packageWorkspace: workspace, remixTripleStarGrants: [pattern]
  })
  delete inheritedRules.allowFiles
  assert.throws(() => createAssetServer(inheritedRules), /exact allowFiles rules/)
  for (const invalid of ['app', 'app/a.b/*.js', '*/a.b/***', 'app/a.b/***/one?.js',
    'app/a.b/***/one[^a].js', 'unmounted/a.b/***']) {
    const server = createAssetServer({ ...config, allowFiles: [pattern, invalid], remixTripleStarGrants: [pattern, invalid] })
    try {
      await assert.rejects(server.getAssetDetails('app/main.ts'), /dotted triple-star grant/)
    } finally { await server.close() }
  }
  await writeFile(join(options.rootDir, 'plasma.json'), JSON.stringify({
    assets: { allowFiles: [pattern], remixTripleStarGrants: [pattern] }
  }))
  const { loadConfig } = requireAt(local)('plasma/cli')
  await assert.rejects(loadConfig(options.rootDir), /Unknown property "remixTripleStarGrants"/)
})

test('workspace opt-in rejects untrusted paths before opening and rechecks a replaced installation in Rust', async t => {
  const { options, workspace } = await fixture(t)
  const { createAssetServer } = requireAt(local)('plasma/assets')
  const config = { ...options, packageWorkspace: workspace }
  for (const value of [null, 7, '', '..', workspace + '/members/..', join(workspace, 'member'), options.rootDir]) {
    assert.throws(() => createAssetServer({ ...config, packageWorkspace: value }), TypeError)
  }
  const inherited = Object.assign(Object.create({ packageWorkspace: workspace }), options)
  assert.throws(() => createAssetServer(inherited), /inside rootDir/)
  assert.throws(() => createAssetServer({ ...config, allowPackages: [] }), /allowPackages/)
  for (const path of ['../node_modules', '../sibling', shared + '/palette', '../../../node_modules', 'app/../node_modules']) {
    assert.throws(() => createAssetServer({ ...config, mounts: { app: 'app', shared: path } }), TypeError)
  }
  const server = createAssetServer(config)
  try {
    const modules = join(workspace, 'node_modules'), moved = join(workspace, 'other')
    await rename(modules, moved)
    await symlink(moved, modules, process.platform === 'win32' ? 'junction' : 'dir')
    assert.throws(() => createAssetServer(config), /physical node_modules/)
    await assert.rejects(server.getHref(library + '/index.js'), /Invalid parent package mount/)
  } finally { await server.close() }
})

test('installed pnpm links require explicit grants and match Remix for the mounted and external stores', async t => {
  const reference = requireAt(pinned)('remix/assets')
  const api = requireAt(local)('plasma/assets')
  const { loadConfig } = requireAt(local)('plasma/cli')
  for (const layout of ['mounted', 'external']) {
    const { options, workspace } = await fixture(t)
    const modules = join(workspace, 'node_modules')
    const store = layout === 'mounted' ? join(modules, '.pnpm') : join(workspace, 'store')
    const alias = join(modules, 'unrelated')
    const target = join(store, 'unrelated@1/node_modules/unrelated')
    await mkdir(join(target, '..'), {recursive:true})
    await rename(alias, target)
    await symlink(target, alias, process.platform === 'win32' ? 'junction' : 'dir')
    await writeFile(join(modules, '.modules.yaml'), JSON.stringify({virtualStoreDir:store}))
    await writeFile(join(options.rootDir, 'app/main.ts'), "import {colour} from 'unrelated'; console.log(colour)")
    const settings = { ...options, allowPackages:['unrelated'], denyFiles:[] }
    async function compare(lib, params) {
      const server = lib.createAssetServer(params)
      try {
        const entry = await server.getScriptEntry('app/main.ts')
        const href = await server.getHref(shared + '/unrelated/index.js')
        assert.equal(await server.getHref(join(target, 'index.js')), href)
        assert.deepEqual(entry.preloads, ['/assets/app/main.ts', href])
        const response = await server.fetch(request(href))
        assert.equal(response.status, 200)
        await assert.rejects(server.getHref(shared + '/palette/index.js'), {code:'FILE_NOT_ALLOWED'})
        return {entry, href, body:await response.text(), etag:response.headers.get('etag')}
      } finally { await server.close() }
    }
    const expected = await compare(reference, settings)
    const config = { ...settings, packageWorkspace:workspace }
    await assert.rejects(compare(api, config), /linked package|package root|package directory/i)
    const enabled = { ...config, allowPackageLinks:true }
    if (layout === 'external') {
      await assert.rejects(compare(api, enabled), /linked package/i)
      const { allowPackages, ...rest } = enabled
      for (const key of ['virtualStore', 'virtualStoreRoot']) {
        const inherited = Object.assign(Object.create({ allowPackages }), rest, { [key]:store })
        assert.throws(() => api.createAssetServer(inherited), {
          name:'TypeError', message:key+' requires allowPackageLinks and allowPackages'
        })
      }
      assert.deepEqual(await compare(api, { ...enabled, virtualStore:store }), expected)
      enabled.virtualStoreRoot = store
    }
    const {watch, ...assets} = enabled
    await writeFile(join(options.rootDir, 'plasma.json'), JSON.stringify({assets}))
    const loaded = await loadConfig(options.rootDir)
    assert.deepEqual(loaded.assets, assets)
    assert.deepEqual(await compare(api, {...loaded.assets, watch}), expected)
    const inherited = Object.assign(Object.create(enabled), config)
    await assert.rejects(compare(api, inherited), /linked package|package root|package directory/i)
  }
})

test('installed package store options reject ambiguous boundaries and non-boolean opt-ins', async t => {
  const { options, workspace } = await fixture(t)
  const { createAssetServer } = requireAt(local)('plasma/assets')
  const config = { ...options, packageWorkspace: workspace, allowPackageLinks:true }
  for (const bad of [
    {allowPackageLinks:1}, {allowPackageLinks:'true'}, {virtualStoreRoot:'..'},
    {virtualStore:null}, {virtualStore:workspace}, {virtualStore:join(options.rootDir, 'app')},
    {virtualStoreRoot:join(workspace, 'store'), virtualStore:join(workspace,'store')},
    {virtualStore:join(workspace,'store'), allowPackageLinks:false},
    {virtualStoreRoot:join(workspace,'store'), allowPackages:[]}
  ]) assert.throws(() => createAssetServer({...config,...bad}), TypeError)
})

test('installed asset options type the explicit workspace boundary as a path', async () => {
  const file = join(local, 'workspace-options.mts')
  await writeFile(file, [
    "import { createAssetServer, type AssetServerOptions } from 'plasma/assets'",
    "import type { RemixAssetsConfig } from 'plasma/cli'",
    "const options: AssetServerOptions = { basePath: '/a', allowFiles: ['app'], allowPackages: ['pkg'],",
    "  rootDir: '/work/app', packageWorkspace: '/work', mounts: { app: 'app', shared: '../node_modules' } }",
    'createAssetServer(options)',
    "const config: RemixAssetsConfig = { ...options, rootDir: '/work/app', allowPackageMounts: ['app'] as const }",
    'createAssetServer({ ...options, allowPackageMounts: config.allowPackageMounts })',
    '// @ts-expect-error unrestricted package searches are not a list of reviewed mounts',
    'createAssetServer({ ...options, allowPackageMounts: true })',
    "createAssetServer({ ...options, allowFiles: ['app/a.b/***'], remixTripleStarGrants: ['app/a.b/***'] as const })",
    '// @ts-expect-error broad matching requires an explicit list of rules',
    'createAssetServer({ ...options, remixTripleStarGrants: true })',
    "createAssetServer({ ...options, allowPackageLinks: true, virtualStoreRoot: '/work/store' })",
    "createAssetServer({ ...options, allowPackageLinks: true, virtualStore: '/work/store' })",
    '// @ts-expect-error link grants require a boolean',
    "createAssetServer({ ...options, allowPackageLinks: 'true' })",
    '// @ts-expect-error the workspace must be a filesystem path',
    'createAssetServer({ ...options, packageWorkspace: true })'
  ].join('\n'))
  const program = ts.createProgram([file], {
    strict: true, noEmit: true, module: ts.ModuleKind.NodeNext, target: ts.ScriptTarget.ESNext,
    typeRoots: [join(here, 'node_modules/@types')], types: ['node']
  })
  assert.deepEqual(ts.getPreEmitDiagnostics(program).map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n')), [])
})
