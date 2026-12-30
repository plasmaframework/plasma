// No network, stored credentials or real accounts are involved.
import { readFileSync } from 'node:fs'
import { createCredentialsAuthProvider, verifyCredentials, completeAuth } from 'remix/auth'
import { auth, requireAuth, createAPIAuthScheme, createBearerTokenAuthScheme,
  createSessionAuthScheme } from 'remix/middleware/auth'
import { Session } from 'remix/session'
import { RequestContext } from 'remix/router'

async function exercise({order, bearer, api, user, mode, denial}) {
  const ctx = new RequestContext(new Request('https://app.invalid/private'))
  const data = user == null ? {other:'keep'} : {other:'keep',user}
  const session = new Session('fixture', [data, {}])
  ctx.set(Session, session, {property:'session'})
  if (bearer != null) ctx.headers.set('X-Token',bearer)
  if (api != null) ctx.headers.set('X-Key',api)
  const identity = subject => ({subject,scope:''})
  const verify = value => {
    if (value === 'error') throw Error('verifier failed')
    return value === 'yes' ? identity('reader') : null
  }
  const providers = {
    custom:{name:'custom',authenticate() {
      if (mode === 'yes') return {status:'success',identity:identity('staff')}
      if (mode === 'no') return {status:'failure',message:'Denied',challenge:'Custom'}
      if (mode === 'error') throw Error('custom failed')
    }},
    token:createBearerTokenAuthScheme({name:'token',headerName:'X-Token',scheme:'Token',
      challenge:'Token realm="Test"',verify}),
    key:createAPIAuthScheme({name:'key',headerName:'X-Key',verify}),
    account:createSessionAuthScheme({name:'account',code:'missing_credentials',message:'Session ended',
      read(s) {
        if (mode === 'read') throw Error('reader failed')
        return s.get('user')
      },verify,async invalidate(s) {
        if (mode === 'forget') throw Error('invalidation failed')
        s.unset('user')
      }}),
  }
  let error = '', response
  try {
    if (mode.startsWith('fields-')) {
      const credentials = createCredentialsAuthProvider({parse(context) {
        if (mode === 'fields-error') throw Error('parser failed')
        return context.headers.get('X-Key') ?? ''
      }, verify})
      const user = await verifyCredentials(credentials,ctx)
      if (user) completeAuth(ctx)
      response = user ? new Response('signed in') : new Response('unknown',{status:401})
    } else {
      const guard = requireAuth({onFailure() {
        if (denial === 'error') throw Error('denial failed')
        if (denial === 'login') return new Response(null,{status:303,headers:{Location:'/login'}})
        return new Response('declined',{status:403,headers:denial === 'own'?{'WWW-Authenticate':'Local'}:{}})
      }})
      response = await auth({schemes:order.map(name=>providers[name])})(ctx,()=>guard(ctx,()=>new Response('accepted')))
    }
  } catch (e) { error = e.message }
  const authState = ctx.auth
  const failure = authState?.error
  return {error, state:authState ? {method:authState.method ?? failure?.method ?? '',identity:authState.identity ?? null,
    failure:failure ? {code:failure.code,message:failure.message,challenge:failure.challenge ?? ''} : null} : null,
    hasUser:session.has('user'), hasOther:session.has('other'), rotated:session.id !== 'fixture' && session.deleteId === 'fixture',
    status:response?.status ?? 0, body:response ? await response.text() : '',
    location:response?.headers.get('Location') ?? '', challenge:response?.headers.get('WWW-Authenticate') ?? ''}
}

const result = []
for (const row of JSON.parse(readFileSync(0,'utf8'))) result.push(await exercise(row))
process.stdout.write(JSON.stringify(result))
