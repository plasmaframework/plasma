import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {csrf, getCsrfToken} from 'remix/middleware/csrf'
import {RequestContext} from 'remix/router'
import {Session} from 'remix/session'

const out = []
for (const row of JSON.parse(readFileSync(0,'utf8'))) {
  const context = new RequestContext(new Request('https://app.test'+row.path,{method:row.method}))
  for (const [key,value] of row.headers) context.headers.set(key,value)
  const session = new Session('known',[row.stored ? {[row.key]:row.stored} : {},{}])
  context.set(Session,session,{property:'session'})
  const data = new FormData()
  for (const [key,value] of row.form) data.append(key,value)
  context.set(FormData,data)
  const options = {
    tokenKey:row.key, headerNames:row.names, fieldName:row.field, safeMethods:row.safe,
    allowMissingOrigin:row.missing, origin:row.origins ?? undefined,
  }
  if (row.origin_hook) options.origin = async (origin,c) =>
    origin==='https://client.test' && c.url.pathname==='/edit'
  if (row.value_hook) options.value = async c => c.headers.get('X-Local-Token')
  if (row.error_hook) options.onError = async (reason,c) => new Response(reason+' '+c.url.pathname,{status:422})
  const res = await csrf(options)(context,async()=>new Response('accepted',{status:202}))
  const token = getCsrfToken(context,row.key)
  assert.match(token,/^[a-f0-9]{64}$/)
  assert.equal(token,session.get(row.key))
  assert.equal(token,getCsrfToken(context,row.key))
  out.push({status:res.status,body:await res.text(),existing:token===row.stored})
}
process.stdout.write(JSON.stringify(out))
