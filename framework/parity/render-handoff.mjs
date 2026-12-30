// Exercise only the locked in-process router. The child waits for middleware
// to see the pending response, making an eager first read a deadlock.
import {createRouter} from 'remix/router'
import {render} from 'remix/middleware/render'
import {Frame} from 'remix/component'
import {jsx} from 'remix/component/jsx-runtime'

async function compare(mode,bad){
  const opened=Promise.withResolvers()
  const release=Promise.withResolvers()
  const row={mode,bad,errors:[],steps:[]}
  const app=createRouter({
    middleware:[render({onError:e=>row.errors.push(e.message)}),async(ctx,next)=>{
      if(ctx.url.pathname!='/')return next()
      const response=await next()
      await opened.promise
      row.steps.push('pending')
      response.headers.set('x-seen','yes')
      if(mode==='replace'){
        await response.body.cancel()
        release.resolve()
        return new Response('replacement',{status:202})
      }
      release.resolve()
      if(mode==='read'){
        try{
          const text=await response.text()
          row.steps.push('consumed')
          return new Response(text,response)
        }catch(error){
          row.steps.push(error.message)
          return new Response('recovered',{status:503})
        }
      }
      if(mode==='wrap')return new Response(response.body,response)
      if(mode==='fresh')return new Response(response.body,{status:203,headers:{'x-seen':'fresh'}})
      return response
    }],
    async defaultHandler(ctx){
      if(ctx.url.pathname==='/'){
        return ctx.render(jsx(Frame,{src:'/child'}),{status:201})
      }
      opened.resolve()
      await release.promise
      return new Response('body',{headers:{'content-type':bad?'text/plain':'text/html'}})
    }
  })
  try{
    const response=await app.fetch(new Request('https://example.test/'))
    row.steps.push('returned')
    const body=(await response.text()).replace(/\bf[0-9a-f]{8}\b/g,'ID')
    row.result=[response.status,response.headers.get('x-seen'),body]
  }catch(error){
    row.error=error.message
  }
  return row
}
const results=[]
for(const mode of ['pass','wrap','fresh','replace','read']){
  for(const bad of [false,true]) results.push(await compare(mode,bad))
}
console.log(JSON.stringify(results))
