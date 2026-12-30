import assert from 'node:assert/strict'
import test from 'node:test'
import {chapter,local,pinned,response} from './blood-workflows.mjs'

const project=chapter('02-routing-and-controllers.md',
  '10ad8d1a911c0b329b3d73f624a122d2c70743aaf9a91a2c4d3412fbed4dc26f',19,6)

async function trace(dir){
  const p=project(dir)
  const {entry,write,read,load,code}=p
  const names=code(18)
  assert.equal(names.match(/controller.tsx/g).length,3)
  assert.match(names,/edit\//)
  const base='app/actions/albums/'
  entry('app/routes',0)
  for(const [index,name] of [[4,'explicit'],[5,'actions/albums/routes'],[6,'mount'],[7,'form'],[8,'restricted']]){
    entry('app/'+name,index)
  }
  // Preserve the example expressions. Return their values in place of
  // leaving the results in an interactive shell.
  const links=[1,3].flatMap(n=>code(n).split('\n').filter(l=>l.startsWith('routes.')))
  assert.equal(links.length,3)
  write('app/urls','import {routes} from "./routes.ts";export const paths=['+
    links.map(l=>l.split(';')[0]).join(',')+']')
  const {paths}=await read('app/urls')
  assert.deepEqual(paths,['/albums/thriller','/albums/thriller/edit','/albums/thriller/edit'])
  const [pattern,target]=code(2).split(';\n// matches ')
  const matcher=load('route-pattern/match').createMatcher(JSON.parse(pattern))
  const params=url=>matcher.match('https://docs.invalid'+url)?.params
  assert.deepEqual({...params(target)},{version:'2',category:'guides',slug:'routing/route-maps',format:'html'})
  assert.equal(params(target.split('?')[0]),undefined)
  assert.equal(params(target.replace('/v2','')).version,undefined)

  const summary=[]
  for(const [key,methods] of [['explicit',['GET','POST','DELETE']],['mount',['GET','GET']],['form',['GET','POST']],['restricted',['GET','GET','POST']]]){
    const {routes}=await read('app/'+key)
    const sub=key==='form'?routes.albums.edit:routes.albums
    const group=Object.entries(sub).map(([name,route])=>[name,route.method,route.href({albumId:'blue sea'})])
    assert.deepEqual(group.map(e=>e[1]).sort(),[...methods].sort())
    if(key==='mount'||key==='restricted'){
      assert.equal(sub.index.href(),'/albums')
      assert.equal(sub.show.href({albumId:'blue sea'}),'/albums/blue%20sea')
      assert.throws(()=>sub.show.href())
    }
    if(key==='restricted')assert.deepEqual(Object.keys(sub).sort(),['create','index','show'])
    summary.push(group)
  }

  write('app/actions/controller',`import {createController} from "remix/router"
    import {routes} from "../routes.ts"
    export default createController(routes,{actions:{home(){return new Response('Home')}}})`)
  entry(base+'controller',9)
  entry(base+'edit/controller',10)
  entry('app/router',16,{after:code(17)})
  const {router}=await read('app/router')
  async function exchange(router,url,status,body,method){
    const row=await response(router.fetch(new Request('https://album.invalid'+url,{
      method:method??(body?'POST':'GET'),body})))
    assert.equal(row[0],status,url)
    summary.push(row)
    return row
  }
  assert.equal((await exchange(router,'/',200))[2],'Home')
  assert.equal((await exchange(router,'/health',200))[2],'OK')
  const url='/albums/blue%20sea'
  assert.equal((await exchange(router,url,200))[2],'Album: blue sea')
  assert.equal((await exchange(router,url+'/edit',200))[2],'Edit album')
  for(const body of [new URLSearchParams(),new FormData()]){
    body.append('title','Star & Sky')
    body.append('title','Second')
    assert.equal((await exchange(router,url+'/edit',200,body))[2],'Updated Star & Sky')
  }
  await exchange(router,'/missing',404)
  await exchange(router,url+'/edit',405,undefined,'DELETE')

  // Each of the next snippets is a complete alternative response body.
  const album={title:'Sky <&>',id:'blue sea'}
  write(base+'edit/page',`export function AlbumPage(handle){
    return ()=><h1>{handle.props.album.title}</h1>
  }`)
  entry(base+'view',11,{before:'import {AlbumPage} from "./edit/page.tsx"; export function show(context,album){',after:'}'})
  entry(base+'missing',12,{before:'export function missing(){',after:'}'})
  for(const [index,name,args] of [[13,'edit/redirect','context'],[14,'html','album'],[15,'json','album']]){
    write(base+name,code(index).replace('// inside an action:', 'export function reply('+args+'){')+'\n}')
  }
  const {createRouter}=load('router')
  const {render}=load('middleware/render')
  const a=createRouter({middleware:[render()]})
  const {show}=await read(base+'view')
  const {missing}=await read(base+'missing')
  const {reply:redirect}=await read(base+'edit/redirect')
  const {reply:html}=await read(base+'html')
  const {reply:json}=await read(base+'json')
  a.get('/albums/:albumId',c=>c.params.albumId===album.id?show(c,album):missing())
  a.post('/albums/:albumId/edit',redirect)
  a.get('/html',()=>html(album))
  a.get('/json',()=>json(album))
  assert.match((await exchange(a,url,200))[2],/<h1>Sky &lt;&amp;&gt;<\/h1>/)
  assert.equal((await exchange(a,'/albums/no',404))[2],'Album not found')
  assert.equal((await exchange(a,url+'/edit',303,new URLSearchParams()))[1].location,url)
  assert.match((await exchange(a,'/html',200))[2],/<p>Sky &lt;&amp;&gt;<\/p>/)
  const [,headers,text]=await exchange(a,'/json',200)
  assert.equal(headers['cache-control'],'no-store')
  assert.deepEqual(JSON.parse(text),album)
  p.complete()
  return summary
}

test('02 route builders, controller owners, form middleware and response choices',async()=>{
  const expected=await trace(pinned)
  assert.deepEqual(await trace(local),expected)
})
