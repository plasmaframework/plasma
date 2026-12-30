// Compare browser update decisions from the pinned Remix asset server.
// A private channel sends explicit watcher batches without racing a real editor.
import { createAssetServer } from 'remix/assets'
import ts from 'typescript'
import { mkdtemp, realpath, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

for (const [name, version] of [['remix', '3.5.0'], ['@remix-run/assets', '1.0.5']]) {
  const url = new URL('./node_modules/' + name + '/package.json', import.meta.url)
  assert.equal(JSON.parse(await readFile(url, 'utf8')).version, version)
}

assert.equal(ts.version, '6.0.3')

function compile(argument) {
  const input = 'export const { prefix }: { prefix: string } = await import(' + argument + ')'
  const result = ts.transpileModule(input, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    reportDiagnostics: true
  })
  assert.deepEqual(result.diagnostics, [])
  return result.outputText
}

const rootDir = await mkdtemp(join(await realpath(tmpdir()), 'plasma-remix-hot-'))
const app = join(rootDir, 'app')
const sources = {
  'board.js': "import { prefix } from './parts/label.js'\nexport const text = prefix\n" +
    'if (import.meta.hot) import.meta.hot.accept()\n',
  'parts/label.js': "export { prefix } from '../leaf.js'\n",
  'leaf.js': "export const prefix = 'first'\n",
  // A component boundary initially accepts every route to the helper.
  'plain.js': "import './board.js'\nexport const name = 'old'\n"
}
let onFiles
const channel = {
  url: '/__events',
  close() {},
  onFileEvents(callback) { onFiles = callback; return () => {} },
  updateWatchedFiles() {}
}

let server
try {
  await mkdir(join(app, 'parts'), { recursive: true })
  for (const [file, source] of Object.entries(sources)) await writeFile(join(app, file), source)
  const diagnostics = []
  server = createAssetServer({
    rootDir, mounts: { app: 'app' }, basePath: '/assets', allowFiles: ['app/**'],
    hmr: () => channel,
    onError(error) { diagnostics.push(error.code) }
  })
  const base = '/assets/app'
  const fetchFile = file => server.fetch(new Request('http://localhost' + base + '/' + file))
  const entry = await server.getScriptEntry('app/board.js')
  await server.getScriptEntry('app/plain.js')
  for (const file in sources) assert.equal((await fetchFile(file)).status, 200)

  async function edit(file, source) {
    const filePath = join(app, file)
    await writeFile(filePath, source)
    const events = await onFiles([{ event: 'change', filePath }])
    assert.equal(events.length, 1)
    const [event] = events
    if (event.type === 'reload') return 'reload'
    assert.equal(event.type, 'update')
    const { updates } = Object.values(event.data)[0]
    assert.equal(updates.length, 1)
    assert.equal(updates[0].type, 'js')
    return updates[0].path.slice(base.length)
  }
  const results = { graph: entry.preloads.map(path => path.slice(base.length)) }
  results.direct = await edit('board.js', sources['board.js'].replace('= prefix', "= prefix + '!'"))
  results.reexport = await edit('parts/label.js', sources['parts/label.js'] + 'export const id = 1\n')
  results.leaf = await edit('leaf.js', "export const prefix = 'second'\n")
  assert.equal(results.leaf, '/board.js')
  results.broken = await edit('leaf.js', 'export const prefix = ;')
  assert.equal((await fetchFile('leaf.js')).status, 500)
  assert.deepEqual(diagnostics, ['TRANSFORM_FAILED'])
  results.repaired = await edit('leaf.js', "export const prefix = 'fixed'\n")
  assert.equal((await fetchFile('leaf.js')).status, 200)
  // The ordinary entry now reaches the helper without going through the
  // accepting board. That one unclaimed branch requires a reload.
  results.plain = await edit('plain.js', "export { prefix as name } from './parts/label.js'\n")
  assert.equal(results.plain, 'reload')
  await server.getScriptEntry('app/plain.js')
  assert.equal((await fetchFile('plain.js')).status, 200)
  results.mixed = await edit('leaf.js', "export const prefix = 'mixed'\n")
  assert.equal(results.mixed, 'reload')
  // Give each emitted module its own entry. A shared lazy dependency would
  // hide the difference between a known owner and a computed expression.
  results.generated = {}
  for (const [name, argument, literal] of [
    ['template', '`../lazy.js`', true],
    ['grouped', "((/* lazy */ '../lazy.js'))", true],
    ['options', "(`../lazy.js`), {}", true],
    ['hex', String.raw`'../la\x7Ay.js'`, true],
    ['unicode', String.raw`'\u002e./lazy.\u006as'`, true],
    ['braces', String.raw`'../\u{6c}azy.js'`, true],
    ['joined', "'../la' + 'zy.js'", false],
    ['computed', "`../${'lazy'}.js`", false]
  ]) {
    const dir = join(app, name)
    const source = compile(argument)
    await mkdir(join(dir, 'parts'), { recursive: true })
    await writeFile(join(dir, 'board.js'), sources['board.js'])
    await writeFile(join(dir, 'parts/label.js'), source)
    await writeFile(join(dir, 'lazy.js'), sources['leaf.js'])
    await server.getScriptEntry('app/' + name + '/board.js')
    for (const file of ['board.js', 'parts/label.js', 'lazy.js']) {
      assert.equal((await fetchFile(name + '/' + file)).status, 200)
    }
    const target = await edit(name + '/lazy.js', "export const prefix = 'edited'\n")
    assert.equal(target, literal ? '/' + name + '/board.js' : 'reload', source)
    results.generated[name] = { source, target: target.replace('/' + name + '/', '/') }
  }
  console.log(JSON.stringify(results))
} finally {
  server?.close()
  await rm(rootDir, { recursive: true, force: true })
}
