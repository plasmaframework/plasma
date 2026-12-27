import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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
