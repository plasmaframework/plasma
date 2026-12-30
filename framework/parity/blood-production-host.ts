// Supplied app for the production outline. It only accepts disposable
// loopback settings. All files are relative to the isolated project root.
import {createServer} from 'node:http'
import {once} from 'node:events'
import {createRequestListener} from 'remix/node-fetch-server'
import {createAssetServer} from 'remix/assets'
import {createSqliteDatabase} from 'remix/data-table/sqlite'
import {compression} from 'remix/middleware/compression'
import {session} from 'remix/middleware/session'
import {createCookie} from 'remix/cookie'
import {createFsSessionStorage} from 'remix/session-storage/fs'
import {createFsFileStorage} from 'remix/file-storage/fs'
import {createFileResponse} from 'remix/response/file'
import {createRouter} from 'remix/router'

function settings(env: NodeJS.ProcessEnv) {
  if (env.NODE_ENV!=='production' || Number(process.versions.node.split('.')[0])<24 ||
     env.PORT!=='0' || env.ORIGIN!=='https://records.test' || env.DATABASE_URL!=='file:records.db' ||
     !env.SESSION_KEY?.match(/^[a-f0-9]{64}$/) || !env.PROVIDER_KEY?.match(/^[a-f0-9]{32}$/)) {
    throw Error('Invalid configuration')
  }
  return {host:new URL(env.ORIGIN).host,port:Number(env.PORT),filename:env.DATABASE_URL.slice(5),
    secret:env.SESSION_KEY,proxy:env.GATEWAY==='local'}
}
const options = settings(process.env)
const send = (kind:string,data:unknown=null)=>process.send!({kind,data})
const db=createSqliteDatabase({filename:options.filename})
const applied=await db.migrate([{id:'20261229000000',name:'records',
  up:'create table records (id integer primary key, name text not null)'}])
const assets=createAssetServer({basePath:'/assets',watch:false,fingerprint:true,
  allowFiles:['app/public/**'],rootDir:process.cwd(),onError(){
    send('error','asset')
    return failure()
  }})
const entry=await assets.getScriptEntry('app/public/entry.ts')
const records=createFsFileStorage('covers')
const sessions=createFsSessionStorage('sessions')
const cookie=createCookie('session',{secrets:[options.secret],secure:true,httpOnly:true,sameSite:'lax',path:'/'})
const router=createRouter({middleware:[compression({threshold:1}),session(cookie,sessions)]})
function failure(){
  return new Response('Unable to complete request',{status:500,headers:{'Cache-Control':'no-store'}})
}
router.get('/health',async()=>{
  const {rows}=await db.exec('select count(*) as n from records')
  return Response.json({ready:true,count:rows![0].n},{headers:{'Cache-Control':'no-store'}})
})
router.post('/record',async c=>{
  await db.exec('insert into records(name) values (?)',['Blue'])
  await records.set('blue',new File(['cover-bytes'],'blue.jpg',{type:'image/jpeg',lastModified:100000}))
  c.session.set('member','editor')
  return new Response('saved',{headers:{'Cache-Control':'no-store'}})
})
router.get('/account',c=>new Response(c.session.get('member')?'editor':'guest',{
  headers:{'Content-Type':'text/html','Cache-Control':'private, no-store'}}))
router.get('/cover',async c=>{
  const cover=await records.get('blue')
  return cover ? createFileResponse(cover,c.request,{cacheControl:'public, max-age=60',etag:'strong'})
    : new Response(null,{status:404})
})
router.get('/fixed',()=>new Response('plain',{headers:{'Cache-Control':'no-transform','Content-Type':'text/plain'}}))
router.get('/already',()=>new Response('original',{headers:{'Content-Encoding':'identity','Content-Type':'text/plain'}}))
router.get('/fail',()=>{throw Error('private fixture detail')})
router.get('/events',c=>new Response(new ReadableStream({
  start(writer){
    writer.enqueue(new TextEncoder().encode('data: ready\n\n'))
    c.request.signal.addEventListener('abort',()=>{
      send('aborted')
      try{writer.close()}catch{}
    },{once:true})
  },
}),{headers:{'Content-Type':'text/event-stream','Cache-Control':'no-cache'}}))
const gate=Promise.withResolvers<void>()
router.get('/work', async()=>{
  send('working')
  await gate.promise
  await db.exec('select id from records')
  return new Response('finished')
})
let total=0
const listener=createRequestListener(async(request,client)=>{
  const url=new URL(request.url)
  const id=request.headers.get('X-Request-Id') ?? 'local'
  const sequence=++total
  let res:Response
  if(url.pathname==='/origin')res=Response.json([url.origin,client.address])
  else if(url.pathname.startsWith('/assets/'))res=await assets.fetch(request)??new Response(null,{status:404})
  else res=await router.fetch(request)
  send('request',{sequence,id,status:res.status,path:url.pathname})
  res.headers.set('X-Request-Id',id)
  return res
},{...(options.proxy ? {trustProxy:true} : {host:options.host,protocol:'https:'}),onError(error){
  if(error instanceof Error && error.message!=='private fixture detail')console.error(error)
  send('error','adapter')
  return failure()
}})
const server=createServer(listener)
server.listen(options.port,'127.0.0.1')
await once(server,'listening')
let closing=false
async function close(){
  if (closing) return
  closing=true
  const closed=once(server,'close')
  server.close()
  send('draining')
  const timeout=setTimeout(()=>server.closeAllConnections(),5000)
  await closed
  clearTimeout(timeout)
  await assets.close()
  await db.close()
  send('stopped',total)
  process.disconnect!()
}
process.on('SIGINT',close)
process.on('SIGTERM',close)
process.on('message',command=>{if(command==='finish')gate.resolve()})
const address=server.address()
if(!address || typeof address==='string')throw Error('Loopback server did not bind')
send('ready',{port:address.port,href:entry.href,migrated:applied.applied.length})
