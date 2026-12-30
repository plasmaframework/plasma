// Pinned development oracle for the Rust fetch_host example.
import {createRouter, createContextKey} from 'remix/router'
import {route, get, post, patch} from 'remix/routes'
import {formData, FormDataParseError} from 'remix/middleware/form-data'
import {methodOverride} from 'remix/middleware/method-override'
import {render} from 'remix/middleware/render'
import {jsx} from 'remix/component/jsx-runtime'

const Id = createContextKey()
const Trace = createContextKey('')
async function requestId(ctx, next) {
  const id = crypto.randomUUID()
  ctx.set(Id, id)
  const response = await next()
  response.headers.set('x-request-id', id)
  return response
}

function scope(name) {
  return async (ctx, next) => {
    ctx.set(Trace, ctx.get(Trace)+'+'+name)
    const response = await next()
    ctx.set(Trace, ctx.get(Trace)+'-'+name)
    if (name==='router') response.headers.set('x-trace', ctx.get(Trace))
    return response
  }
}

function requireJson(ctx, next) {
  const media = ctx.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (media!=='application/json') return new Response('Expected JSON', {status:415})
  return next()
}

async function rejectInvalidForm(ctx, next) {
  try {return await next()}
  catch (error) {
    if (error instanceof FormDataParseError) return new Response(null,{status:400})
    throw error
  }
}

function album(ctx) {
  ctx.set(Trace, ctx.get(Trace)+'album')
  const children = [
    ctx.request.method, ctx.method, ctx.params.id, ctx.formData.get('title') ?? '', ctx.get(Id)
  ].join(' ')
  return ctx.render(jsx('p',{children}))
}

export function reference(middleware=[]) {
  const router = createRouter({middleware:[
    ...middleware, rejectInvalidForm, formData(), methodOverride(), requestId, scope('router'), render()
  ]})
  const albums = route({
    show:get('/albums/:id'), update:patch('/albums/:id'), echo:post('/json')
  })
  const view = {handler:album, middleware:[scope('action')]}
  router.map(albums,{middleware:[scope('controller')],actions:{
    show:view, update:view,
    echo:{
      middleware:[requireJson],
      handler:ctx=>new Response(ctx.request.body,{headers:{'content-type':'application/json'}})
    }
  }})
  // Local workerd keeps promises scoped to the originating request. Share
  // only the test gate's state, never a pending promise or stream controller.
  let waiting = false
  router.map(get('/stream'),()=>new Response(new ReadableStream({
    async start(controller) {
      waiting = true
      const encoder = new TextEncoder()
      controller.enqueue(encoder.encode('start\n'))
      for(let attempt=0;waiting;attempt++) {
        if(attempt>=1000) throw Error('Missing stream release')
        await new Promise(resolve=>setTimeout(resolve,5))
      }
      controller.enqueue(encoder.encode('end\n'))
      controller.close()
    }
  })))
  router.map(post('/release'),()=>{
    waiting = false
    return new Response(null,{status:204})
  })
  router.map(get('/redirect'),()=>new Response(null,{status:303,headers:[
    ['Location','/albums/1'],['Set-Cookie','preview=; Max-Age=0; Path=/; HttpOnly'],
    ['Set-Cookie','theme=; Max-Age=0; Path=/; Secure']
  ]}))
  router.map(get('/fail'),()=>{throw Error('private failure')})
  return router
}
