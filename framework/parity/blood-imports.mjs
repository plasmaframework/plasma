// Development index only. Never load a fixture or run a Python test.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join, relative, resolve, sep } from 'node:path'
import { init, parse } from 'es-module-lexer'

await init
const parity = import.meta.dirname
const repo = resolve(parity, '../..')
const app = existsSync(join(repo, 'blood/workspace.blood')) ? join(repo, 'blood') : repo
const weather = join(repo, 'benchmarks/weather/remix')
const read = file => readFileSync(file, 'utf8')
const json = file => JSON.parse(read(file))
const link = file => `[${basename(file)}](${relative(app, file).split(sep).join('/')})`
const code = path => '`' + path + '`'

const packages = { remix: ['3.5.0', 114], '@remix-run/ui': ['0.16.0', 17] }

export function manifestPaths(name, pkg, locked) {
  const [version, count] = packages[name]
  assert.equal(locked, version, `Check the lock for ${name}`)
  assert.equal(pkg.name, name)
  assert.equal(pkg.version, version, `Reinstall ${name}`)
  assert.ok(pkg.exports['./package.json'], `Missing ${name}/package.json export`)
  const keys = Object.keys(pkg.exports)
  assert.equal(keys.length, count, `Check ${name} public paths`)
  return keys.map(sub => sub === '.' ? name : name + sub.slice(1))
}

function publicPaths(dir) {
  const lock = json(join(dir, 'package-lock.json')).packages
  const declared = json(join(dir, 'package.json'))
  return new Set(Object.keys(packages).flatMap(name => {
    const key = 'node_modules/' + name
    const pin = declared.devDependencies?.[name] ?? declared.dependencies?.[name]
    assert.equal(pin, packages[name][0], `Check the pin for ${name}`)
    return manifestPaths(name, json(join(dir, key, 'package.json')), lock[key]?.version)
  }))
}

export function scan(source, paths) {
  const found = new Set()
  let computed = 0
  for (const { n, d, ss } of parse(source)[0]) {
    // The lexer also returns re-exports and import.meta.
    if (d === -2 || !source.startsWith('import', ss)) continue
    if (n === undefined) computed++
    else if (paths.has(n)) found.add(n)
    else if (/^(remix|@remix-run\/ui)(\/|$)/.test(n)) throw Error('Unknown public path ' + n)
  }
  return { imports: [...found].sort(), computed }
}

// Read Python string literals without counting comments or examples inside longer strings.
function references() {
  const script = `
import ast, json
from pathlib import Path
refs = {}
for test in sorted(Path('tests').glob('*.py')):
    tree = ast.parse(test.read_text(), filename=str(test))
    labels = {n.value for n in ast.walk(tree)
              if isinstance(n, ast.Constant) and isinstance(n.value, str)}
    refs[str(test)] = sorted(s for s in labels if s.endswith('.mjs'))
    if {'tools/servers.py', 'server', 'remix'} <= labels:
        refs[str(test)].append('tools/servers.py')
print(json.dumps(refs))
`
  const tests = JSON.parse(execFileSync('python3', ['-B', '-c', script], { cwd: app }))
  const files = new Map()
  for (const [test, names] of Object.entries(tests)) {
    for (const name of names) {
      let file
      if (app !== repo && name === 'tools/servers.py') {
        // The private Cirrus tests use the shared weather launcher.
        file = join(weather, 'server.mjs')
      } else if (/^(?:(?:framework\/)?parity\/[\w.-]+|blood-[\w.-]+|ui-[a-z-]+\.test|server|packages)\.mjs$/.test(name)) {
        file = join(parity, basename(name))
      } else continue
      if (!files.has(file)) files.set(file, new Set())
      files.get(file).add(join(app, test))
    }
  }
  return files
}

function report() {
  const paths = publicPaths(parity)
  const files = references()
  assert.ok(files.size, 'No Blood fixtures found')
  if (files.has(join(weather, 'server.mjs'))) {
    assert.match(read(join(weather, '../tools/servers.py')), /^\s*'remix': \['node', 'server\.mjs'\],/m)
    assert.deepEqual(publicPaths(weather), paths)
  }
  const remaining = new Set(paths)
  const rows = []
  for (const file of [...files.keys()].sort()) {
    const { imports, computed } = scan(read(file), paths)
    for (const path of imports) remaining.delete(path)
    const tests = [...files.get(file)].map(link).join(', ')
    rows.push(`| ${link(file)} | ${tests} | ${imports.map(code).join(', ') || '—'} | ${computed} |`)
  }
  return [
    '# Blood fixture imports', '',
    `The ${files.size} fixtures import **${paths.size - remaining.size} distinct public paths**. The installed manifests for \`remix@3.5.0\` and \`@remix-run/ui@0.16.0\` declare ${paths.size} paths, including types and both package manifests.`, '',
    'This is a source index. An import cannot establish that a test ran or that Plasma matches its behaviour. See [the comparison notes](PARITY.md) for the checks and their limits.', '',
    '## Direct references', '',
    'Each row links a fixture named by a Python test to its static imports and literal dynamic imports. Computed imports are counted separately. The index skips re-exports, transitive dependencies, file reads, browser aliases and code embedded in strings.', '',
    'The browser checks pass explicit UI scenario filenames to ' + link(join(parity, 'blood-ui-scenarios.mjs')) + '. It extracts the named functions without running the Node test suites.', '',
    ...(app === repo ? [] : [`The Cirrus tests use the shared [weather launcher](../benchmarks/weather/tools/servers.py) to select the Remix server.`, '']),
    '| Fixture | Test | Public imports | Computed imports |',
    '| --- | --- | --- | ---: |', ...rows, '',
    `## Paths without a direct import (${remaining.size})`, '',
    ...[...remaining].sort().map(path => '- ' + code(path)), '',
    '## Rebuild the index', '',
    `From the repository root, install the locked development dependencies and run ${link(import.meta.filename)} with Python 3.12 or later and Node 24.3 or later available. The script reads sources without executing the tests. Replace \`--check\` with \`--write\` to refresh this file after review.`, '',
    '```sh', 'npm ci --prefix framework/parity',
    ...(app === repo ? [] : ['npm ci --prefix benchmarks/weather/remix']),
    'node --test framework/parity/blood-imports.test.mjs', 'node framework/parity/blood-imports.mjs --check', '```', '',
  ].join('\n')
}

if (import.meta.main) {
  const file = join(app, 'IMPORTS.md')
  const mode = process.argv.slice(2).join(' ')
  if (mode === '--write') writeFileSync(file, report())
  else if (mode !== '--check') throw Error('Specify --check or --write')
  else if (read(file) !== report()) throw Error('Stale IMPORTS.md. Review changes and run with --write.')
}
