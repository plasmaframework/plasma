// Compare literal file names, file: references and Oxc-resolved requests.
// No fixture code is executed. Rust provides a private, disposable directory.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createAssetServer } from 'remix/assets'

const rootDir = process.argv[2]
const put = (name, source) => writeFile(join(rootDir, 'app', name), source)
const url = name => pathToFileURL(join(rootDir, 'app', name)).href
await mkdir(join(rootDir, 'app'))
await put('base.ts', 'export const value: number = 1')
await put('base.css', 'body { margin: 0 }')
await put('base.txt', 'plain text')
await put('deny.ts', 'export const value = "must never ship"')
await put('id#part.ts', 'export const value = 2')
await put('deny#part.ts', 'export const value = 3')
await put('package.json', JSON.stringify({ type: 'module', sideEffects: false }))
const entries = [
  ['import {value} from "./id#part.ts"; export const out = value'],
  ['export const load = () => import("./id#part")'],
  ['import "./base.ts?raw"', 'IMPORT_NOT_SUPPORTED'],
  ['import {value} from "./base.js?tag=1#view"; console.log(value)', 'IMPORT_NOT_SUPPORTED'],
  ['export * from "./base.ts#part"', 'IMPORT_NOT_SUPPORTED'],
  ['export const load = () => import("./base?rev=123")', 'IMPORT_NOT_SUPPORTED'],
  ['import "./base.ts?name=other.js"', 'IMPORT_NOT_SUPPORTED'],
  ['import "./deny.ts?x"', 'IMPORT_NOT_SUPPORTED'],
  ['import "./missing.ts?x"', 'IMPORT_RESOLUTION_FAILED'],
  ['import "./unknown.ts#part"', 'IMPORT_RESOLUTION_FAILED'],
  ['import "./deny#part.ts"', 'IMPORT_NOT_ALLOWED'],
  ['import "./deny.ts"', 'IMPORT_NOT_ALLOWED'],
  ['if (import.meta.hot) import.meta.hot.accept("./id#part.ts", () => {})'],
  ['if (import.meta.hot) import.meta.hot.accept("./base.ts?v=1", () => {})', 'IMPORT_NOT_SUPPORTED'],
  ['if (import.meta.hot) import.meta.hot.accept("./deny#part.ts", () => {})', 'IMPORT_NOT_ALLOWED']
]
const literalNames = []
if (process.platform !== 'win32') {
  // A real file with a question mark may exist on POSIX. Never replace
  // the resolver result with the differently authorised plain name.
  literalNames.push('base.ts?colour.ts', 'id?colour.ts', 'base.ts?raw', 'base.ts?file.txt',
    'base.css?file.txt', 'base.txt?script.ts')
  for (const name of literalNames) await put(name, 'export const value = 4')
  entries.push(['export {value} from "./base.ts?colour.ts"'])
}
for (const [i, [source]] of entries.entries()) await put('case' + i + '.ts', source)

async function capture(fn) {
  try { return { result: await fn() } }
  catch (error) {
    if (error instanceof TypeError && !error.code) {
      assert.match(error.message, /only supports script files/)
      return { error: 'TypeError' }
    }
    assert.ok(error.code, error.message)
    return { error: error.code }
  }
}

const runs = []
for (const fingerprint of [false, true]) {
  const options = {
    basePath: '/built', allowFiles: ['app'], denyFiles: ['app/deny.ts', 'app/deny#part.ts'],
    files: { extensions: ['.txt'] }, fingerprint
  }
  let diagnostic
  const server = createAssetServer({ ...options, rootDir, watch: false, onError(error) { diagnostic = error.code } })
  const inputs = [], graphs = [], responses = {}
  async function request(path) {
    if (path in responses) return
    diagnostic = null
    const response = await server.fetch(new Request('https://assets.invalid' + path))
    responses[path] = response && {
      status: response.status, diagnostic, body: await response.text(), etag: response.headers.get('etag')
    }
  }
  try {
    const files = literalNames.flatMap(name => ['app/' + name, url(name) + '?asset=%2F#test'])
    for (const name of ['base.ts', 'base.css', 'base.txt', 'id#part.ts', 'deny.ts']) {
      files.push('app/' + name, 'app/' + name + '?v=1#frag', 'app/' + name + '#frag',
        url(name) + '?rev=2#frag', url(name) + '#frag')
    }
    files.push(url('base.ts').replace(/\.ts$/, '%2Ets?rev=1'))
    for (const file of files) {
      const href = await capture(() => server.getHref(file))
      const preloads = await capture(() => server.getPreloads([file]))
      const entry = await capture(() => server.getScriptEntry(file))
      const map = await capture(() => server.getImportMap([file]))
      inputs.push({ file, href, preloads, entry, map })
      if (href.result) await request(href.result + '?v=3')
    }
    for (const [i, [, expected]] of entries.entries()) {
      const file = 'app/case' + i + '.ts'
      const entry = await capture(() => server.getScriptEntry(file))
      assert.equal(entry.error, expected, file)
      graphs.push({ file, entry })
      if (entry.result) {
        for (const href of entry.result.preloads) await request(href)
      } else if (!fingerprint) {
        await request('/built/' + file)
        assert.equal(responses['/built/' + file].diagnostic, expected)
      }
    }
    const encoded = ['%2F', '%2f', '/%zz'].map(part => url('base.ts').replace('/base.ts', part + 'base.ts'))
    for (const file of encoded) {
      const failure = file.includes('%zz') ? URIError : { code: 'ERR_INVALID_FILE_URL_PATH' }
      await assert.rejects(server.getHref(file), failure)
      await assert.rejects(server.getPreloads([file]), failure)
    }
    const successes = process.platform === 'win32' ? 8 : 15
    assert.equal(Object.keys(responses).length, successes + (fingerprint ? 0 : 12))
    runs.push({ options, inputs, graphs, responses, encoded })
  } finally { await server.close() }
}
process.stdout.write(JSON.stringify(runs))
