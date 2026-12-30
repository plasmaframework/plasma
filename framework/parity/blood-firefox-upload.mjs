import assert from 'node:assert/strict'
import {test} from 'node:test'
import {buildSync} from 'esbuild'
import {firefox} from 'playwright'
import {pinned,local} from './ui-fixture.mjs'

test('Firefox with upload streaming disabled reports a missing reader for both multipart APIs',async()=>{
  const browser = await firefox.launch({firefoxUserPrefs:{'dom.fetch.streaming_upload':false}})
  try {
    for (const [dir,base] of [[pinned,'remix'],[local,'plasma']]) {
      const page = await browser.newPage()
      const code = `import * as current from '${base}/form-data-parser'
        import * as future from '${base}/form-data-parser/future'
        globalThis.forms = [current,future]`
      const built = buildSync({stdin:{resolveDir:dir,contents:code},platform:'browser',write:false,bundle:true})
      await page.addScriptTag({content:built.outputFiles[0].text})
      const result = await page.evaluate(async()=>{
        const output = []
        for (const api of forms) {
          const body = new FormData()
          body.set('notes','Café 🌏')
          const req = new Request('https://site.test/notes',{method:'POST',body})
          try {
            await api.parseFormData(req)
            output.push('unexpected success')
          } catch (error) {
            output.push([typeof req.body,error instanceof api.FormDataParseError,
              error.message,error.cause?.message,(await req.text()).includes('Café 🌏')])
          }
        }
        return output
      })
      assert.deepEqual(result,Array(2).fill(['undefined',true,'Cannot parse form data','Request body is empty',true]),base)
      await page.close()
    }
  } finally { await browser.close() }
})
