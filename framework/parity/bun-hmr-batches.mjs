// Run with Bun. Both supervisors work in fresh projects beneath the pinned
// dependencies. The only coordination is via each application's event log.
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as pinned from 'remix/bun-hmr'
import * as plasma from '../src/bun-hmr.mjs'

async function waitFor(test, what) {
  const deadline = performance.now() + 12000
  while (!test()) {
    if (performance.now() > deadline) throw Error('Timed out waiting for ' + what)
    await Bun.sleep(20)
  }
}
async function ready(runner) {
  let timer
  try {
    await Promise.race([runner.ready(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('Bun supervisor did not become ready')), 12000)
    })])
  } finally { clearTimeout(timer) }
}

async function trace(api, poll) {
  const cwd = mkdtempSync(join(import.meta.dir, '.bun-batch-'))
  const runtime = api === pinned ? 'remix/bun-hmr/runtime' :
    new URL('../src/bun-hmr-runtime.mjs', import.meta.url).href
  const path = file => join(cwd, file)
  const put = (name, source) => writeFileSync(path(name + '.mjs'), source)
  const log = "import {appendFileSync} from 'node:fs'; const log=s=>appendFileSync('events',s+'\\n')"
  const data = () => existsSync(path('events')) ? readFileSync(path('events'), 'utf8').split('\n').slice(0, -1) : []
  const pair = (name, first, second, self) => put(name, [
    log,
    "import {value as x} from './" + first + ".mjs'",
    "import {value as y} from './" + second + ".mjs'",
    'export const sum=x+y',
    "log('load " + name + " '+sum)",
    "import.meta.hot.dispose(()=>log('dispose " + name + " '+sum))",
    self ? "import.meta.hot.accept(next=>log('accept " + name + " '+next.sum))" : '',
  ].join('\n'))
  const entry = revision => put('entry', [
    log,
    "import {existsSync} from 'node:fs'",
    "import {emitServerReady} from '" + runtime + "'",
    "import {sum as self} from './self.mjs'",
    "import {sum as dep} from './dep.mjs'",
    "import {sum as diamond} from './diamond.mjs'",
    'export const revision=' + revision,
    "log('boot '+revision+' '+self+' '+dep+' '+diamond)",
    "import.meta.hot.accept('./dep.mjs', next=>log('accept dep '+next.sum))",
    "import.meta.hot.accept(next=>log('accept entry '+next.revision))",
    'if(revision===1)emitServerReady()',
    'else {',
    "  const timer=setInterval(()=>{if(existsSync('release')){",
    "    clearInterval(timer);log('announced');emitServerReady()",
    '  }},20)',
    '}',
    'setInterval(()=>{},10000)',
  ].join('\n'))
  const leaves = i => {
    put('a', 'export const value=' + i)
    put('b', 'export const value=' + (10 * i))
  }
  let runner
  try {
    leaves(1)
    put('shared', 'export const value=100')
    for (const branch of ['left', 'right']) put(branch, "export {value} from './shared.mjs'")
    pair('self', 'a', 'b', true)
    pair('dep', 'a', 'b', false)
    pair('diamond', 'left', 'right', true)
    entry(1)
    // Drain initial file creation notifications on macOS before watching.
    if (!poll) await Bun.sleep(400)
    runner = api.run('./entry.mjs', { cwd, browserHmrChannel: false,
      watch: { poll, pollInterval: 25, ignore: ['events', 'release'] } })
    await ready(runner)
    await waitFor(() => data().includes('boot 1 11 11 200'), 'first evaluation')
    await Bun.sleep(150)
    const generations = [runner.generation]
    async function updated(message) {
      await waitFor(() => data().includes(message), message)
      await ready(runner)
      generations.push(runner.generation)
    }
    // Two independent edits reach a self-accepting module and an importer
    // accepting a dependency. Each module is re-evaluated only once.
    leaves(2)
    await updated('accept self 22')
    // The same source reaches one accepting importer along two paths.
    put('shared', 'export const value=300')
    await updated('accept diamond 600')
    // A replaced entry can still be opening its server after its callback.
    const before = runner.generation
    entry(2)
    await waitFor(() => data().includes('accept entry 2') && runner.generation > before, 'entry acceptance')
    const early = await Promise.race([runner.ready().then(() => true), Bun.sleep(125).then(() => false)])
    writeFileSync(path('release'), '')
    await updated('announced')
    const events = data()
    // Different handlers may run concurrently. Preserve each module's order.
    const histories = Object.fromEntries(['self', 'dep', 'diamond'].map(name =>
      [name, events.filter(line => line.split(' ')[1] === name)]))
    return { generations, early, histories, entry: events.filter(line => /^(boot|accept entry|announced)/.test(line)) }
  } finally {
    await runner?.close()
    rmSync(cwd, { recursive: true, force: true })
  }
}

async function nativeImports(api, poll) {
  const cwd = mkdtempSync(join(import.meta.dir, '.bun-require-'))
  const runtime = api === pinned ? 'remix/bun-hmr/runtime' :
    new URL('../src/bun-hmr-runtime.mjs', import.meta.url).href
  const put = (file, source) => writeFileSync(join(cwd, file), source)
  const events = () => readFileSync(join(cwd, 'events'), 'utf8').split('\n').slice(0, -1).map(JSON.parse)
  let runner
  try {
    put('events', '')
    put('direct.cjs', 'module.exports=1')
    put('leaf.cjs', 'module.exports=10')
    put('bridge.cjs', "module.exports=require('./leaf.cjs')")
    put('both.mjs', 'export const value=100')
    put('live.mjs', 'export const value=1000')
    put('entry.mjs', `
      import {appendFileSync} from 'node:fs'
      import {createRequire} from 'node:module'
      import {emitServerReady} from '${runtime}'
      import {value} from './both.mjs'
      import {value as live} from './live.mjs'
      const log = (...values) => appendFileSync('events', JSON.stringify(values)+'\\n')
      const direct = import.meta.require('./direct.cjs')
      const require = createRequire(import.meta.url)
      const nested = require('./bridge.cjs')
      const cached = require('./bridge.cjs')
      const native = import.meta.require('./both.mjs')
      log('boot', direct, nested, cached, value, native.value, live)
      import.meta.hot.accept('./both.mjs', next => log('mixed', next.value, native.value))
      // Resolving a managed file must not opt it into native evaluation.
      import.meta.resolve('./live.mjs')
      import.meta.hot.accept('./live.mjs', next => log('live', next.value))
      emitServerReady()
      setInterval(()=>{}, 10000)
    `)
    if (!poll) await Bun.sleep(400)
    runner = api.run('./entry.mjs', { cwd, browserHmrChannel: false,
      watch: { poll, pollInterval: 25, ignore: ['events'] } })
    await ready(runner)
    const generations = [runner.generation]
    for (const [file, source] of [
      ['direct.cjs', 'module.exports=2'],
      ['leaf.cjs', 'module.exports=20'],
      ['both.mjs', 'export const value=200'],
      ['live.mjs', 'export const value=2000'],
    ]) {
      // A fresh worker can announce readiness before the platform
      // delivers events for the newly installed directory watcher.
      if (!poll) await Bun.sleep(150)
      const count = events().length
      put(file, source)
      await waitFor(() => events().length > count, (api === pinned ? 'pinned' : 'Plasma') + ' update to ' + file)
      await ready(runner)
      generations.push(runner.generation)
    }
    return { generations, events: events() }
  } finally {
    await runner?.close()
    rmSync(cwd, { recursive: true, force: true })
  }
}

for (const poll of process.argv.includes('--native-only') ? [false] : [true, false]) {
  const reference = await nativeImports(pinned, poll)
  assert.deepEqual(reference, { generations: [0, 1, 2, 3, 4], events: [
    ['boot', 1, 10, 10, 100, 100, 1000],
    ['boot', 2, 10, 10, 100, 100, 1000],
    ['boot', 2, 20, 20, 100, 100, 1000],
    ['boot', 2, 20, 20, 200, 200, 1000],
    ['live', 2000],
  ] })
  assert.deepEqual(await nativeImports(plasma, poll), reference)
  console.log('Bun', Bun.version, poll ? 'polling' : 'native',
    'direct, transitive, cached and mixed require updates passed')
  if (process.argv.includes('--require-only')) continue
  const expected = await trace(pinned, poll)
  assert.deepEqual(expected.generations, [0, 4, 5, 6])
  assert.equal(expected.early, false)
  assert.equal(expected.histories.diamond.filter(s => s === 'accept diamond 600').length, 1)
  for (const name of ['self', 'dep']) {
    assert.deepEqual(expected.histories[name], ['load ' + name + ' 11', 'dispose ' + name + ' 11',
      'load ' + name + ' 22', 'accept ' + name + ' 22', 'accept ' + name + ' 22'])
  }
  const actual = await trace(plasma, poll)
  assert.deepEqual(actual, expected)
  console.log('Bun', Bun.version, poll ? 'polling' : 'native',
    'converging edits, diamond propagation and delayed entry readiness passed')
}
