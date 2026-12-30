// Replay exactly the bytes and import map returned by the Rust server. Each
// page uses an intercepted origin so the test cannot reach a network service.
import assert from 'node:assert/strict'
import {chromium, firefox, webkit} from 'playwright'

let input = ''
process.stdin.setEncoding('utf8')
for await (const part of process.stdin) input += part
const cases = JSON.parse(input)
assert(cases.length > 0)
const origin = 'https://assets.invalid'
for (const engine of [chromium,firefox,webkit]) {
  const browser = await engine.launch()
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(7000)
    let current, requests, errors
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/*', async route => {
      const url = new URL(route.request().url())
      if (url.origin !== origin) return route.abort()
      if (url.pathname === '/') {
        const map = JSON.stringify(current.entry.importMap).replaceAll('<','\\u003c')
        return route.fulfill({contentType:'text/html',body:
          '<!doctype html><script type="importmap">'+map+'</script>'+
          '<script type="module" src="'+current.entry.href+'"></script>'})
      }
      const path = url.pathname
      if (!Object.hasOwn(current.sources,path)) {
        errors.push('Unexpected request for '+path)
        return route.abort()
      }
      requests.push(path)
      return route.fulfill({contentType:'text/javascript',body:current.sources[path]})
    })
    for (const row of cases) {
      current = row
      errors = []
      requests = []
      const label = engine.name()+' '+row.file
      await page.goto(origin+'/')
      assert.deepEqual(errors,[],label)
      assert.deepEqual(await page.evaluate(()=>globalThis.result),row.expected,label)
      assert.deepEqual(requests.sort(),[...row.entry.preloads].sort(),label)
    }
    console.log(engine.name(),cases.length,'evaluations passed')
  } finally {
    await browser.close()
  }
}
