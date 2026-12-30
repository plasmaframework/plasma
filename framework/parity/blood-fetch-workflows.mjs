// Exercise the public packages installed by the Blood exporter. Each
// consumer gets its own router, middleware, stream and storage objects.
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {pinned,local,requireAt} from './ui-fixture.mjs'

const site = 'https://site.example', partner = 'https://news.example'
function components(dir) {
  const load = id => requireAt(dir)((dir === pinned ? 'remix/' : 'plasma/') + id)
  const {RequestContext} = load('router')
  function context(path = '/', method = 'GET', headers = [], body) {
    return new RequestContext(new Request(site+path,{method,headers,body,...(body ? {duplex:'half'} : {})}))
  }
  return Object.assign({context},...['middleware/cop','middleware/cors','middleware/csp',
    'middleware/csrf','middleware/session','middleware/form-data','session','cookie','fetch-proxy']
    .map(load))
}
async function both(scenario) {
  const expected = await scenario(components(pinned))
  const actual = await scenario(components(local))
  assert.deepEqual(actual,expected)
  return actual
}

async function observe(layer,context) {
  let reached = 0
  const result = await layer(context,async () => {
    reached++
    return new Response('endpoint',{status:202,headers:{Vary:'Accept'}})
  })
  return [result.status,reached,[...result.headers],await result.text()]
}

test('installed origin policies cover Fetch serialisation, exemptions and preflights',async () => {
  const cases = await both(async api => {
    const result = []
    for (const [options,path,origin,siteHeader] of [
      [{trustedOrigins:[partner]},'/',partner+'/path','cross-site'],
      [{},'/',site+'/',null],
      [{insecureBypassPatterns:['/a/']},'/a//b',partner,'cross-site'],
      [{trustedOrigins:['wss://host']},'/','wss://host','cross-site'],
      [{trustedOrigins:[partner]},'/',site,'cross-site'],
      [{},'/',partner,null],
    ]) {
      const headers = {origin}
      if(siteHeader) headers['sec-fetch-site'] = siteHeader
      result.push(await observe(api.cop(options),api.context(path,'POST',headers)))
    }
    for (const options of [{},{credentials:true},{origin:'*',credentials:true},
      {origin:partner,credentials:true},{origin:/\.example$/},{origin:true,allowedHeaders:['X-Mode']}]) {
      for (const method of ['GET','OPTIONS']) for (const source of [undefined,partner,'null',site,partner+'/']) {
        const headers = []
        if(source) headers.push(['Origin',source])
        if(method === 'OPTIONS') headers.push(['Access-Control-Request-Method','PUT'],
          ['Access-Control-Request-Headers','X-Mode, X-Public'])
        result.push(await observe(api.cors(options),api.context('/',method,headers)))
      }
    }
    return result
  })
  assert.equal(cases.length,66)
  assert.deepEqual(cases.slice(0,6).map(([status])=>status),[202,202,202,202,403,403])
})

test('installed document policy shares one nonce within the owning request only',async()=>{
  const cases = await both(async api => {
    const output = [], unique = new Set()
    for (const status of [200,304,409]) for (const media of ['text/html','text/plain']) {
      for (const source of ['empty','object','async','string']) {
        const context = api.context()
        const policy = source === 'empty' ? '' : source === 'object' ? {defaultSrc:["'self'"]} :
          source === 'string' ? "style-src 'self'; object-src 'none'" :
          async ({nonce,context:owner})=>{
            assert.equal(owner,context)
            return {scriptSrc:["'nonce-"+nonce+"'"]}
          }
        const run = api.csp({policy,reportingEndpoints:{logs:'/errors'}})
        const result = await run(context,async()=>{
          const nonce = api.getCspNonce(context)
          assert.match(nonce,/^[a-zA-Z0-9+/]{22}==$/)
          assert(!unique.has(nonce))
          unique.add(nonce)
          const child = api.context('/fragment')
          api.inheritCspNonce(child.request,nonce)
          assert.equal(api.getCspNonce(child),nonce)
          assert.equal(api.getCspNonce(api.context('/fragment')),undefined)
          return api.csp({reportOnlyPolicy:({nonce:other})=>{
            assert.equal(other,nonce)
            return {scriptSrc:["'nonce-"+other+"'"]}
          }})(child,async()=>new Response(null,{status,headers:{'Content-Type':media}}))
        })
        const nonce = api.getCspNonce(context)
        output.push([status,media,source,[...result.headers].map(([k,v])=>[k,v.replaceAll(nonce,'{nonce}')])])
      }
    }
    for (const options of [{},{policy:"default-src 'self'",reportingEndpoints:{Bad:'/errors'}}]) {
      assert.throws(()=>api.csp(options),TypeError)
    }
    return output
  })
  assert.equal(cases.length,24)
  assert(cases.some(row=>JSON.stringify(row).includes("nonce-{nonce}")))
})

test('installed form middleware preserves error precedence across final chunk sizes',async()=>{
  const results = await both(async api=>{
    const output = []
    for(const suffix of ['', '\r\n--xY--\r\n']) for(const width of [1,2,3,7,128]){
      for(const maxFileSize of [2,3,4]) for(const suppressErrors of [true,false]){
        const bytes = Buffer.from('--xY\r\nContent-Disposition: form-data; name="key"\r\n\r\nabc'+suffix)
        const body = new ReadableStream({start(controller){
          for(let i=0;i<bytes.length;i+=width) controller.enqueue(bytes.subarray(i,i+width))
          controller.close()
        }})
        const context = api.context('/submit','POST',{'content-type':'multipart/form-data; boundary="xY"'},body)
        try {
          await api.formData({maxFileSize,suppressErrors})(context,async()=>{
            assert.equal(context.formData,context.get(FormData))
            output.push([...context.formData])
            return new Response()
          })
        }catch(error){
          if(error.name==='AssertionError') throw error
          output.push([error.name,error.message])
        }
      }
    }
    return output
  })
  assert.equal(results.length,60)
  assert.deepEqual(results[12],[])
  assert.equal(results[13][0],'FormDataParseError')
  assert(results.some(row=>row[0]==='MaxFileSizeExceededError'))
  assert(results.some(row=>row[0]?.[1]==='abc'))
})

test('installed cookies, storage and session-bound form checks own the same context',async()=>{
  const cases = await both(async api=>{
    const outputs = []
    // Disposable interop settings only. Existing native policy checks stay separate.
    for(const key of ['short','session middleware test fixture only 42']) {
      const cookie = api.createCookie('theme',{secrets:[key]})
      const field = (await cookie.serialize('blue')).split(';')[0]
      assert.equal(await cookie.parse(field),'blue')
      for(const header of [field,'theme=; theme=',null]) for(const mode of ['unchanged','save','long']){
        const logs = []
        const ctx = api.context('/preferences','GET',header ? [['Cookie',header]] : [])
        const response = await api.session(cookie,{
          async read(value) {logs.push(['read',value]); return new api.Session('test')},
          async save(state) {
            assert.equal(state,ctx.session)
            logs.push(['save',state.get('mode')])
            if(mode!=='unchanged') return mode==='long' ? 'x'.repeat(4100) : 'blue'
          }
        })(ctx,async()=>{
          assert.equal(ctx.get(api.Session),ctx.session)
          if(mode!=='unchanged')ctx.session.set('mode',mode)
          return new Response('theme',{status:202,headers:{'Set-Cookie':'language=en'}})
        })
        const fields = response.headers.getSetCookie()
        outputs.push([response.status,logs,fields])
      }
    }
    for(const method of ['GET','POST']) for(const allowMissingOrigin of [undefined,true,false]) {
      for(const source of [{},{referer:'invalid'},{referer:site+'/form'},{origin:partner},{origin:site}]){
        const ctx = api.context('/preferences',method,source)
        const state = new api.Session('example')
        ctx.set(api.Session,state,{property:'session'})
        const token = api.getCsrfToken(ctx)
        assert.equal(token,api.getCsrfToken(ctx))
        ctx.headers.set('X-CSRF-Token',token)
        outputs.push(await observe(api.csrf({allowMissingOrigin}),ctx))
        assert.equal(token,api.getCsrfToken(ctx))
      }
    }
    return outputs
  })
  assert.equal(cases.length,48)
  assert.equal(cases.slice(18).filter(([code])=>code===403).length,5)
})

test('installed proxy passes Fetch streams and redirect options to its selected transport',async()=>{
  const cases = await both(async api=>{
    const results = []
    for(const redirect of ['manual','follow','error']) for(const xForwardedHeaders of [undefined,true,false]) {
      for(const status of [200,307,404]) {
        const body = new ReadableStream({start(controller){
          controller.enqueue(Uint8Array.of(1,2))
          controller.enqueue(Uint8Array.of(3))
          controller.close()
        }})
        const records = []
        const send = api.createFetchProxy('https://upstream.example/base',{
          compatibility:'remix-3.5.0',xForwardedHeaders,redirect,fetch:async(url,init)=>{
            records.push([url.href,init.method,init.redirect,[...init.headers],init.body instanceof ReadableStream,
              [...await new Response(init.body).bytes()]])
            return new Response('example',{status,headers:[['Location','/page'],['Set-Cookie','mode=blue; Path=/base']]})
          }
        })
        const response = await send(site+'/item?a=1',{method:'POST',body,duplex:'half',
          headers:{Cookie:'language=en','X-Forwarded-Host':'edge.example','X-Forwarded-Stage':'public'}})
        results.push([records,response.status,[...response.headers],await response.text()])
      }
    }
    return results
  })
  assert.equal(cases.length,27)
  const seen = []
  for(const options of [{},Object.create({compatibility:'remix-3.5.0'}),{compatibility:'unknown'}]){
    options.fetch = async (url,init) => {
      seen.push([...init.headers])
      return new Response()
    }
    await components(local).createFetchProxy('https://upstream.example',options)(site,
      {headers:{'X-Forwarded-Host':'edge.example','X-Forwarded-Stage':'public'}})
  }
  assert.deepEqual(seen,[[],[],[]])
  assert(cases.every(([items])=>items.length===1 && items[0][4] && items[0][5].join()==='1,2,3'))
})
