import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { manifestPaths, scan } from './blood-imports.mjs'

const read = file => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'))
const lock = read('package-lock.json').packages
const paths = new Set()

for (const name of ['remix', '@remix-run/ui']) {
  const pkg = read('node_modules/' + name + '/package.json')
  const version = lock['node_modules/' + name].version
  const keys = manifestPaths(name, pkg, version)
  for (const path of keys) paths.add(path)
  test(name + ' includes metadata and rejects stale installs, locks and missing exports', () => {
    assert.ok(keys.includes(name + '/package.json'))
    assert.throws(() => manifestPaths(name, { ...pkg, version: '0.0.0' }, version), /Reinstall/)
    assert.throws(() => manifestPaths(name, pkg, '0.0.0'), /Check the lock/)
    const partial = structuredClone(pkg)
    delete partial.exports['./package.json']
    assert.throws(() => manifestPaths(name, partial, version), /Missing/)
    delete partial.exports[Object.keys(partial.exports)[0]]
    partial.exports['./package.json'] = './package.json'
    assert.throws(() => manifestPaths(name, partial, version), /public paths/)
  })
}

test('includes static and literal dynamic imports once, including JSON', () => {
  assert.equal(paths.size, 131)
  const source = `
    import { createRouter } from 'remix/router'
    await import("remix/router")
    await import(\`@remix-run/ui/button\`)
    import pkg from 'remix/package.json' with { type: 'json' }
    import('@remix-run/ui/package.json', { with: { type: 'json' } })
  `
  assert.deepEqual(scan(source, paths), {
    imports: ['@remix-run/ui/button', '@remix-run/ui/package.json', 'remix/package.json', 'remix/router'],
    computed: 0,
  })
})

test('skips comments, quoted examples, re-exports, metadata reads, aliases and expressions', () => {
  const source = `
    /* import 'remix/assets' */
    // await import('remix/router')
    const example = "import 'remix/component'"
    export * from "remix/routes"
    readFileSync(new URL('./node_modules/remix/package.json', import.meta.url))
    import('/reference/index.js')
    import('@remix-run/component')
    import('remix/' + name)
    import(\`@remix-run/ui/\${name}\`)
    import(pathToFileURL(file))
  `
  assert.deepEqual(scan(source, paths), { imports: [], computed: 3 })
  assert.throws(() => scan("import 'remix/unknown-path'", paths), /Unknown public path/)
})

test('indexes the UI scenario source without executing it and refuses an incomplete checkout', () => {
  const repo = mkdtempSync(join(tmpdir(), 'plasma-fixtures-'))
  try {
    const parity = join(repo, 'framework/parity')
    mkdirSync(parity, { recursive: true })
    for (const file of ['blood-imports.mjs', 'package.json', 'package-lock.json']) {
      copyFileSync(join(import.meta.dirname, file), join(parity, file))
    }
    symlinkSync(join(import.meta.dirname, 'node_modules'), join(parity, 'node_modules'), 'junction')
    mkdirSync(join(repo, 'tests'))
    writeFileSync(join(repo, 'tests/page.py'), "spec = ('ui-dialog.test.mjs', 'fixture')\n")
    const run = mode => spawnSync(process.execPath, [join(parity, 'blood-imports.mjs'), mode], {
      cwd: repo, encoding: 'utf8',
    })
    const missing = run('--write')
    assert.equal(missing.status, 1)
    assert.match(missing.stderr, /ENOENT.*ui-dialog\.test\.mjs/)
    writeFileSync(join(parity, 'ui-dialog.test.mjs'), "throw Error('source only')\n")
    const result = run('--write')
    assert.equal(result.status, 0, result.stderr)
    const index = readFileSync(join(repo, 'IMPORTS.md'), 'utf8')
    assert.match(index, /framework\/parity\/ui-dialog\.test\.mjs.*tests\/page\.py/)
    assert.equal(run('--check').status, 0)
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})
