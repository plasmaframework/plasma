import { readFileSync } from 'node:fs'
import { Cookie, createCookie } from 'remix/cookie'
import { Session, createSession } from 'remix/session'
import { createCookieSessionStorage } from 'remix/session-storage/cookie'
import { session } from 'remix/middleware/session'

function properties({age, http, site, expires, domain, path, partitioned, secure}) {
  let props = {maxAge: age, httpOnly: http, sameSite: site, expires: expires == null ? null : new Date(expires),
    domain, path, partitioned, secure}
  return Object.fromEntries(Object.entries(props).filter(([, value]) => value != null))
}

let coders = {
  encode(value) {
    if (value === 'refuse') throw Error('encoder')
    return 'data.' + value
  },
  decode(value) {
    if (value === 'data.refuse' || !value.startsWith('data.')) throw Error('decoder')
    return value.slice(5)
  }
}

async function exercise(row) {
  let options = {...properties(row.base), secrets: row.keys, ...(row.custom && coders)}
  let cookie = row.custom ? new Cookie(row.name, options) : createCookie(row.name, options)
  let out = {
    properties: [cookie.name, cookie.path, cookie.domain, cookie.sameSite, cookie.maxAge?.toString(),
      cookie.expires?.getTime().toString()],
    flags: [cookie.signed, cookie.httpOnly, cookie.secure, cookie.partitioned], error: '',
    read: await cookie.parse(row.header), line: '', roundtrip: null, status: 0, body: '', fields: [], warning: false,
  }
  try {
    out.line = await cookie.serialize(row.value, properties(row.edit))
  } catch (e) {
    if (e.message !== 'encoder') throw e
    out.error = 'encoder'
    return out
  }
  out.roundtrip = await cookie.parse('extra=1; ' + out.line.split(';')[0] + '; more=2')
  if (row.operation === '') return out
  let storage = createCookieSessionStorage()
  let now = row.delay
  let time = Date.now, warn = console.warn
  try {
    console.warn = () => { out.warning = true }
    Date.now = () => now
    let run = session(cookie, storage)
    let context = new Map()
    context.url = new URL(row.https ? 'https://app.example/' : 'http://localhost/')
    context.headers = new Headers(row.header == null ? {} : { Cookie: row.header })
    let response = await run(context, async () => {
      if (row.operation === 'duplicate') return run(context, () => new Response())
      if (row.operation === 'swap') context.set(Session, createSession('other'))
      if (row.operation === 'throw') throw Error('throw')
      let state = context.get(Session)
      let message = state.has('visitor') ? 'known' : 'fresh'
      if (row.operation === 'change') state.set('visited', true)
      if (row.operation === 'destroy') state.destroy()
      now += 23
      return new Response(message, {status: 202, headers: {'Set-Cookie': 'other=1'}})
    })
    out.status = response.status
    out.fields = response.headers.getSetCookie()
    out.body = await response.text()
  } catch (e) {
    if (e.message === 'Session cookie must be signed') out.error = 'unsigned'
    else if (e.message.startsWith('Existing session found')) out.error = 'duplicate'
    else if (e.message.startsWith('Cannot save session')) out.error = 'swap'
    else if (e.message === 'throw') out.error = 'throw'
    else throw e
  } finally {
    Date.now = time
    console.warn = warn
  }
  return out
}

let results = []
for (let row of JSON.parse(readFileSync(0, 'utf8'))) results.push(await exercise(row))
process.stdout.write(JSON.stringify(results))
