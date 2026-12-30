// The same pinned examples run in independent offline consumers. Extra
// modules supply application code omitted by the guide, never framework APIs.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync, mkdirSync, writeFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {test} from 'node:test'
import {pathToFileURL} from 'node:url'
import {buildSync} from 'esbuild'
import {chromium, firefox, webkit} from 'playwright'
import ts from 'typescript'
import {local, pinned, requireAt} from './ui-fixture.mjs'

export {local, pinned}
export const origin = process.env.PLASMA_GUIDE_ORIGIN
const base = process.env.PLASMA_GUIDE_APP
assert.equal(new URL(origin).hostname, '127.0.0.1')

export function chapter(name, digest, count, headings) {
  const source = readFileSync(new URL('node_modules/remix/guides/' + name, import.meta.url), 'utf8')
  assert.equal(createHash('sha256').update(source).digest('hex'), digest)
  assert.equal(source.match(/^#{2,3} /gm).length, headings)
  const blocks = [...source.matchAll(/^\x60{3}([^\n]*)\n([\s\S]*?)\n\x60{3}/gm)]
  assert.equal(blocks.length, count)
  return dir => {
    const root = join(dir, name.slice(0, 2))
    const pkg = dir === pinned ? 'remix' : 'plasma'
    const used = new Set()
    const load = path => requireAt(dir)(pkg + '/' + path)
    const adapt = text => dir === pinned ? text : text
      .replace(/(["'])remix\//g, '$1plasma/').replace(/(["'])@remix-run\/ui\//g, '$1plasma-ui/')
    function code(index) {
      assert.ok(blocks[index], 'missing guide block ' + index)
      used.add(index)
      return blocks[index][2]
    }
    function write(name, text, lang='tsx') {
      const file = join(root, name + '.mjs')
      mkdirSync(dirname(file), {recursive:true})
      const result = ts.transpileModule(adapt(text).replace(/(['"])(\.[./][^'"]+)\.tsx?\1/g, '$1$2.mjs$1'), {
        fileName:name + '.' + lang, reportDiagnostics:true,
        compilerOptions:{target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.ESNext,
          jsx:ts.JsxEmit.ReactJSX, jsxImportSource:pkg + '/component'},
      })
      assert.deepEqual(result.diagnostics.map(d => d.messageText), [], name)
      writeFileSync(file, result.outputText)
    }
    function entry(name, index, {before='', after=''}={}) {
      const lang = blocks[index][1].split(' ')[0]
      assert.match(lang, /^(ts|tsx|js|jsx)$/)
      write(name, [before, code(index), after].join('\n'), lang)
    }
    const read = name => import(pathToFileURL(join(root, name + '.mjs')))
    const bundle = contents => buildSync({
      absWorkingDir:root, platform:'browser', format:'esm', target:'es2022',
      supported:{'import-attributes':true, 'import-assertions':true}, bundle:true, write:false,
      stdin:{contents:adapt(contents), resolveDir:root, loader:'js'},
    }).outputFiles[0].text
    const complete = () => assert.deepEqual([...used].sort((a,b) => a-b), blocks.map((_,i) => i))
    return {dir, pkg, root, code, load, write, entry, read, bundle, complete}
  }
}

export async function response(value) {
  const res = await value
  return [res.status, Object.fromEntries(res.headers), await res.text()]
}

export async function usingPage(browser, {html, script, css='', record='', route}, exercise) {
  writeFileSync(join(base, 'guide.html'), html ?? '<!doctype html><link rel="stylesheet" href="/styles.css"><main></main>')
  writeFileSync(join(base, 'entry.js'), script)
  writeFileSync(join(base, 'styles.css'), css)
  writeFileSync(join(base, 'record.html'), record)
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(5500)
  try {
    await page.route('**/*', async r => {
      const url = new URL(r.request().url())
      if (url.origin !== origin) return r.abort()
      if (route && await route(r, url)) return
      await r.continue()
    })
    assert.equal((await page.goto(origin + '/')).status(), 200)
    await page.evaluate(async () => { window.guide = await import('/entry.js') })
    const result = await exercise(page, errors)
    assert.deepEqual(errors, [])
    return result
  } finally {
    await page.close()
  }
}

export function compareBrowsers(title, exercise) {
  for (const engine of [chromium, firefox, webkit]) {
    if (process.env.PLASMA_GUIDE_ENGINE && engine.name() !== process.env.PLASMA_GUIDE_ENGINE) continue
    test(title + ' in ' + engine.name(), async () => {
      const browser = await engine.launch()
      try {
        const expected = await exercise(browser, pinned)
        assert.deepEqual(await exercise(browser, local), expected)
      } finally {
        await browser.close()
      }
    })
  }
}
