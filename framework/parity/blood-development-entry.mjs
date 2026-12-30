// Run a complete development session in a fresh process for each installation.
// The application uses only public paths. Keep global hooks out of the test host.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import test from 'node:test'

async function application() {
  const {mkdirSync, readFileSync, writeFileSync} = await import('node:fs')
  const {default: assert} = await import('node:assert/strict')
  const {renderToString} = await import('remix/component/server')
  const {loadModule} = await import('remix/node-tsx/load-module')
  const {createMemoryFileStorage} = await import('remix/file-storage/memory')
  const storage = createMemoryFileStorage()
  const result = {storageExports: Object.keys(await import('remix/file-storage'))}

  async function unsupervised() {
    const messages = []
    for (const load of [() => import('remix/node-hmr/runtime'), () => import('remix/bun-hmr/runtime')]) {
      await assert.rejects(load, error => {
        messages.push(error.message)
        return error instanceof Error && /only available when running inside/.test(error.message)
      })
    }
    return messages
  }
  result.before = await unsupervised()
  writeFileSync('tsconfig.json', JSON.stringify({compilerOptions:{
    jsx:'react-jsx', jsxImportSource:'remix/component', target:'ESNext', module:'NodeNext',
  }}))
  writeFileSync('card.tsx', `
    import {label} from './data.ts'
    export function Card() { return () => <h1>{label}</h1> }
    export const view = <Card/>
  `)
  writeFileSync('data.ts', 'export const label: string = "First"')
  const first = await loadModule('./card.tsx', import.meta.url)
  writeFileSync('data.ts', 'export const label: string = "Second"')
  const second = await loadModule('./card.tsx', new URL(import.meta.url))
  await assert.rejects(import('./card.tsx?outside'), {code:'ERR_UNKNOWN_FILE_EXTENSION'})
  result.scoped = [await renderToString(first.view), await renderToString(second.view)]
  result.registrations = [Object.keys(await import('remix/node-tsx')),
                          Object.keys(await import('remix/component-hmr/node'))]
  const registered = await import('./card.tsx')
  const markup = await renderToString(registered.view)
  result.global = [markup, registered === await import('./card.tsx'), registered !== second]
  result.after = await unsupervised()

  const key = 'preview/card'
  const file = new File([markup], 'card.html', {lastModified:42, type:'text/html'})
  await storage.set(key, file)
  result.preview = [await storage.list({includeMetadata:true}), await (await storage.get(key)).text()]
  await storage.remove(key)
  result.removed = [await storage.has(key), await storage.list()]

  const {runRemixTest} = await import('remix/test/cli')
  const cwd = process.cwd()
  result.runs = []
  for (const name of ['pass','fail','repeat']) {
    mkdirSync(name)
    writeFileSync(name+'/card.test.ts', `
      import {test} from 'remix/test'
      import {renderToString} from 'remix/component/server'
      import {view} from '../card.tsx'
      import {writeFileSync} from 'node:fs'
      test('render a card', async () => {
        const html: string = await renderToString(view)
        writeFileSync(new URL('rendered.html', import.meta.url), html)
        if (html !== '${name==='fail' ? '<h1>First</h1>' : markup}') throw Error('Unexpected preview')
      })
    `)
    const code = await runRemixTest({cwd:name, type:['server'], concurrency:1})
    assert.equal(process.cwd(), cwd)
    result.runs.push([code, readFileSync(name+'/rendered.html', 'utf8')])
  }
  writeFileSync('result.json', JSON.stringify(result))
}

function exercise(pkg, modules) {
  const dir = mkdtempSync(join(process.env.PLASMA_TEST_PACKAGES, 'development-'))
  try {
    symlinkSync(modules, join(dir, 'node_modules'), 'junction')
    writeFileSync(join(dir, 'package.json'), '{"private":true,"type":"module"}')
    const source = application.toString().replaceAll("'remix/", "'" + pkg + "/")
    writeFileSync(join(dir, 'entry.mjs'), 'await (' + source + ')()')
    const env = {...process.env}
    for (const key of ['NODE_PATH','NODE_OPTIONS','NODE_TEST_CONTEXT','PLASMA_TEST_PACKAGES',
                       'REMIX_NODE_HMR','REMIX_BUN_HMR']) delete env[key]
    const child = spawnSync(process.execPath, ['entry.mjs'], {cwd:dir, env, encoding:'utf8', timeout:60000})
    assert.equal(child.status, 0, [child.error, child.stdout, child.stderr].filter(Boolean).join('\n'))
    return JSON.parse(readFileSync(join(dir, 'result.json'), 'utf8'))
  } finally {
    rmSync(dir, {recursive:true, force:true})
  }
}

test('an installed app can preview, recompile and run tests before and after a failed edit', () => {
  const expected = exercise('remix', join(import.meta.dirname, 'node_modules'))
  assert.deepEqual(expected.storageExports, [])
  assert.deepEqual(expected.before, expected.after)
  assert.deepEqual(expected.scoped, ['<h1>First</h1>', '<h1>Second</h1>'])
  assert.deepEqual(expected.global, [expected.scoped[1], true, true])
  assert.equal(expected.preview[1], expected.scoped[1])
  assert.equal(expected.removed[0], false)
  assert.deepEqual(expected.runs, [0,1,0].map(code => [code, expected.scoped[1]]))
  const installed = exercise('plasma', join(process.env.PLASMA_TEST_PACKAGES, 'both/node_modules'))
  assert.deepEqual(installed, expected)
})
