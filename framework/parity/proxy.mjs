import {createFetchProxy} from 'remix/fetch-proxy'
import assert from 'node:assert/strict'
const hop=['keep-alive','proxy-authenticate','proxy-authorization','proxy-connection','te','trailer','transfer-encoding','upgrade'].map(k=>[k,'remove'])
const requestHeaders=[...hop,['connection',' x-hide, ,Bad Name, X-Remove'],['connection','x-extra'],['x-extra','secret'],['x-hide','secret'],['x-remove','secret'],['host','other.test'],['content-length','888'],['accept-encoding','gzip'],['forwarded','for=old'],['x-forwarded-for','old'],['x-forwarded-host','old'],['x-forwarded-proto','old'],['x-forwarded-port','81'],['x-user','ok'],['cookie','a=2'],['authorization','Bearer fixture']]
const cookies=[
 'sid=one; Path=/api; Domain=internal.test; HttpOnly; SameSite=lax',
 'theme=blue; Domain=.internal.test; Path=/api/app; Secure',
 'a=b; Path=/api2/keep; Partitioned',
 'd=e; Path=/; Max-Age=60',
 'host=only',
]
const scenarios=[
 {target:'http://origin.test/api///?lang=en#fragment',path:'/',method:'GET'},
 {target:'https://origin.test/api',path:'/data/%2F%C3%A9?a=1&a=2',method:'POST',redirect:'error'},
 {target:'https://origin.test/api/',path:'/item?x=1',method:'HEAD',input:'error'},
 {target:'https://origin.test',path:'//alt.test/a',method:'GET',input:'follow'},
 {target:'https://origin.test/api',path:'/post',method:'PUT',input:'error',redirect:'follow',override:'manual'},
 {target:'https://origin.test/api',path:'/item',method:'PATCH',input:'manual',override:'follow'},
 {target:'https://origin.test/api?q=default',path:'/?q=changed',method:'DELETE',override:'error'}
]
export const exchanges=[]
for (const origin of ['https://shop.test','http://localhost:3000','https://[::1]:444','http://127.0.0.1','https://xn--caf-dma.test:8100']){
 for (const [scenarioId,s] of scenarios.entries()){
  for (const flags of [0,1,2,3]){
    const options={redirect:s.redirect}
    if(flags!==0)Object.assign(options,{xForwardedHeaders:true,rewriteCookieDomain:flags!==1,rewriteCookiePath:flags!==2})
    const responseHeaders=[['x-response','keep'],['connection','X-Drop, bad name'],['x-drop','secret'],['content-length','7'],...cookies.map(v=>['set-cookie',v])]
    if(flags&1)responseHeaders.push(...hop)
    if(flags&2)responseHeaders.push(['content-encoding','gzip'])
    const empty=scenarioId===4||s.method==='HEAD'
    const status=scenarioId===4?204:scenarioId===3?302:200
    if(status===302)responseHeaders.push(['Location','/new'])
    const body=['GET','HEAD'].includes(s.method)?null:'request bytes 🌊'
    const upstreamBody=empty?null:'decoded'
    let sent
    const proxy=createFetchProxy(s.target,{...options,fetch:async (url,init)=>{
      sent={url:url.href,method:init.method,redirect:init.redirect,headers:Object.fromEntries(init.headers),body:init.body?await new Response(init.body).text():null}
      return new Response(upstreamBody,{status,statusText:'Fixture',headers:responseHeaders})
    }})
    const req=new Request(origin+s.path,{method:s.method,headers:requestHeaders,redirect:s.input,body})
    const res=await proxy(req,s.override?{redirect:s.override}:undefined)
    const headers=Object.fromEntries(res.headers)
    delete headers['set-cookie']
    assert(sent)
    exchanges.push({origin,...s,options,body,requestHeaders,responseHeaders,status,upstreamBody,sent,
      received:{status:res.status,reason:res.statusText,headers,cookies:res.headers.getSetCookie(),body:await res.text()}})
  }
 }
}
export const proxyCases={requestHeaders,exchanges:exchanges.map(({requestHeaders,...sample})=>sample)}

// Exercise real Fetch too. Passing a Request through the proxy makes even
// an originally buffered payload a one-shot stream.
async function redirects(){
  const {createServer}=await import('node:http')
  const server=createServer((req,res)=>{
    req.resume()
    if(req.url!=='/next')res.writeHead(Number(req.url.slice(1)),{location:'/next'})
    res.end(req.method)
  })
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve))
  try{
    const rows=[]
    const proxy=createFetchProxy('http://127.0.0.1:'+server.address().port)
    for(const status of [301,302,303,307,308]){
      for(const redirect of ['manual','follow','error']){
        for(const [method,body] of [['GET',null],['POST',null],['POST','payload'],['PUT',null],['PUT','payload']]){
          let result
          try{
            const res=await proxy('https://site.test/'+status,{method,body,redirect})
            result=[res.status,await res.text()]
          }catch(err){
            assert(err instanceof TypeError)
            result=null
          }
          if(redirect==='manual')assert.deepEqual(result,[status,method])
          if(redirect==='follow' && method==='GET')assert.deepEqual(result,[200,'GET'])
          rows.push({status,redirect,method,body,result})
        }
      }
    }
    return rows
  }finally{
    await new Promise(resolve=>server.close(resolve))
  }
}
proxyCases.redirects=await redirects()
