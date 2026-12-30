import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Logger, logger } from 'remix/middleware/logger'
import { RequestContext } from 'remix/router'

assert.equal(JSON.parse(readFileSync(new URL('node_modules/remix/package.json', import.meta.url))).version, '3.5.0')
const Time = Date
const output = []
for (const row of JSON.parse(readFileSync(0, 'utf8'))) {
  process.env.TZ = row.zone
  const headers = new Headers()
  if (row.referer !== null) headers.set('Referer', row.referer)
  if (row.agent !== null) headers.set('User-Agent', row.agent)
  const ctx = new RequestContext(new Request(row.origin + row.path, {headers, method: row.method}))
  const messages = []
  const log = message => {
    if (row.fail === 'write') throw Error('write')
    messages.push(message)
  }
  const responseHeaders = new Headers()
  if (row.length !== null) responseHeaders.set('Content-Length', row.length)
  if (row.media !== null) responseHeaders.set('Content-Type', row.media)
  const response = new Response(null, {status: row.status, statusText: row.reason, headers: responseHeaders})
  const run = logger({format: row.format ?? undefined, colors: row.colours, log})
  let now = row.start
  const offset = -new Time(now).getTimezoneOffset() * 60
  assert.equal(row.offset, offset || 0)
  global.Date = class extends Time {
    constructor(...args) { super(...(args.length ? args : [now])) }
  }
  let failure = ''
  try {
    const received = await run(ctx, async () => {
      assert.equal(ctx.get(Logger), log)
      assert.equal(ctx.logger, log)
      if (row.handler) ctx.logger('handler')
      if (row.fail === 'route') throw Error('route')
      now += row.duration
      return response
    })
    assert.equal(received, response)
  } catch (error) {
    assert.equal(error.message, row.fail)
    failure = error.message
  } finally {
    global.Date = Time
  }
  output.push({messages, failure})
}
console.log(JSON.stringify(output))
