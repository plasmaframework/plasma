import {Vary} from './header-vary.js'

function list(values,methods = false) {
  const entries = new Map()
  for (const item of values) {
    const value = item.trim()
    if (!value) continue
    const key = methods ? value.toUpperCase() : value.toLowerCase()
    if (!entries.has(key)) entries.set(key,methods ? key : value)
  }
  return Array.from(entries.values()).join(', ')
}

async function allowed(rule,origin,context) {
  if (typeof rule === 'function') {
    const result = await rule(origin,context)
    if (result === true) return origin
    return result === false ? null : result
  }
  if (rule == null) return '*'
  if (rule === true) return origin
  for (const item of Array.isArray(rule) ? rule : [rule]) {
    if (item === '*' || item === origin) return item
    if (item instanceof RegExp && new RegExp(item.source,item.flags).test(origin)) return origin
  }
  return null
}

async function preflightHeaders(context,rule,headers,vary) {
  const dynamic = typeof rule === 'function'
  const values = dynamic ? await rule(context.request,context) : rule
  const name = 'Access-Control-Request-Headers'
  const value = values == null ? context.headers.get(name) : list(values)
  if (value?.trim()) headers.set('Access-Control-Allow-Headers',value)
  if (dynamic || (values == null && value?.trim())) vary.add(name)
}

export function cors(options = {}) {
  const option = key => Object.hasOwn(options,key) ? options[key] : undefined
  const methods = list(option('methods') ?? ['GET','HEAD','PUT','PATCH','POST','DELETE'],true)
  const exposed = list(option('exposedHeaders') ?? [])
  const credentials = option('credentials') ?? false
  const proceed = option('preflightContinue') ?? false
  const status = option('preflightStatusCode') ?? 204
  return async (context,next) => {
    const origin = context.headers.get('Origin')
    const preflight = context.method === 'OPTIONS' && context.headers.has('Access-Control-Request-Method')
    const stop = preflight && !proceed
    if (origin == null) return stop ? new Response(null,{status}) : next()
    const policy = option('origin')
    let result = await allowed(policy,origin,context)
    if (result == null) return stop ? new Response(null,{status:403}) : next()
    // Only a configured wildcard opts in to credentialed reflection.
    if (credentials && result === '*' && policy !== undefined) result = origin
    const extra = new Headers()
    const vary = new Vary()
    extra.set('Access-Control-Allow-Origin',result)
    if (result !== '*') vary.add('Origin')
    if (credentials) extra.set('Access-Control-Allow-Credentials','true')
    if (preflight) {
      extra.set('Access-Control-Allow-Methods',methods)
      vary.add('Access-Control-Request-Method')
      await preflightHeaders(context,option('allowedHeaders'),extra,vary)
      const age = option('maxAge')
      if (age != null) extra.set('Access-Control-Max-Age',String(Math.max(0,Math.floor(age))))
      if (option('allowPrivateNetwork')) {
        const key = 'Access-Control-Request-Private-Network'
        vary.add(key)
        if (context.headers.get(key)?.toLowerCase() === 'true') extra.set('Access-Control-Allow-Private-Network','true')
      }
      if (stop) {
        extra.set('Vary',vary.toString())
        return new Response(null,{status,headers:extra})
      }
    } else if (exposed) extra.set('Access-Control-Expose-Headers',exposed)

    const response = await next()
    const output = new Response(response.body,response)
    for (const [name,value] of extra) output.headers.set(name,value)
    if (vary.size) {
      const combined = Vary.from(output.headers.get('Vary'))
      for (const name of vary) combined.add(name)
      output.headers.set('Vary',combined.toString())
    }
    return output
  }
}
