import {test} from 'node:test'
import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'
import ts from 'typescript'
import {local,pinned,requireAt} from './ui-fixture.mjs'

const name=dir=>dir===local?'plasma':'remix'
const valid=[
  "import * as r from 'PKG/routes'",
  "import {createController,createRouter} from 'PKG/router'",
  "import {RoutePattern} from 'PKG/route-pattern'",
  "const group=RoutePattern.parse('/store/:owner')",
  "const albums=r.resources('albums',{param:'album',only:['index','show','edit','update'],names:{edit:'revise'}})",
  "const account=r.resource('account',{exclude:['new','edit']})",
  "const form=r.form('/login',{formMethod:'PATCH',names:{action:'save'}})",
  "const all=r.route(group,{albums,form,account,home:'/',credits:r.get('credits'),item:{method:'GET',pattern:':id'}})",
  "const edit:r.Route<'GET','/store/:owner/albums/:album/edit'>=all.albums.revise",
  "const save:r.Route<'PATCH','/store/:owner/login'>=all.form.save",
  "const item:r.Route<'GET','/store/:owner/:id'>=all.item",
  "const get:r.BuildRoute<'GET',typeof group>=r.get(group)",
  "const verb:r.RequestBodyMethod=r.RequestBodyMethods[0]",
  "const input:r.RouteDef={method:'GET',pattern:group}",
  "const templates:r.RouteDefs={input,more:{get}}",
  "all.albums.revise.href({owner:'mine',album:2})",
  "const path:string=all.form.save.href({owner:'me'})",
  "const actions=createController(r.route({home:r.get('/:album')}),{actions:{home:ctx=>new Response(ctx.params.album.toUpperCase())}})",
  "createRouter().put(all.albums.update,ctx=>new Response(ctx.params.album.toUpperCase()))",
  "const methods=[r.del,r.get,r.head,r.options,r.patch,r.post,r.put].map(f=>f('/'))",
  "r.route({show:r.get('/artist/:id')}).show.href({id:1})",
  "const explicit=r.createRoutes('/v1',{page:RoutePattern.parse('show/:name')})",
  "const direct=new r.Route('GET',group)",
  "direct.href({owner:1})",
]
const invalid=[
  'all.albums.revise.href({album:2})',
  'all.albums.revise.href({owner:2})',
  'all.albums.edit',
  'all.albums.destroy',
  'all.account.edit',
  'all.form.action',
  'all.item.href()',
  "r.resource('/users',{only:['index']})",
  "r.resources('/users',{only:['index'],exclude:['edit']})",
  "r.resources('/users',{names:{missing:'admin'}})",
  "r.form('/users',{formMethod:'CONNECT'})",
  "new r.Route('TRACE','/')",
  "const wrong:r.RequestBodyMethod='HEAD'",
  "explicit.page.href({})",
  "const invalid:r.RouteDef={method:'INVALID',pattern:'/'}",
  "r.route({invalid:{method:'INVALID',pattern:'/'}}).invalid.href()",
  "r.RequestMethods.push('GET')",
  "direct.method='POST'",
]
test('installed route declarations preserve method, name, nested path and parameter types',()=>{
  for(const dir of [pinned,local]){
    const file=join(dir,'maps.mts')
    const lines=[...valid,...invalid].map(line=>line.replaceAll('PKG',name(dir)))
    writeFileSync(file,lines.join('\n'))
    const program=ts.createProgram([file],{strict:true,exactOptionalPropertyTypes:true,
      target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.NodeNext,types:[],noEmit:true,
      noUncheckedIndexedAccess:true,skipLibCheck:dir===pinned})
    const failed=new Set()
    for(const d of ts.getPreEmitDiagnostics(program)){
      const message=ts.flattenDiagnosticMessageText(d.messageText,' ')
      assert.equal(d.file?.fileName,file,message)
      const i=d.file.getLineAndCharacterOfPosition(d.start).line
      assert.ok(i>=valid.length,name(dir)+' '+lines[i]+' '+message)
      failed.add(i)
    }
    for(const [i,line] of invalid.entries())assert.ok(failed.has(valid.length+i),name(dir)+' '+line)
  }
})
async function request(dir){
  const mod=path=>requireAt(dir)(name(dir)+'/'+path)
  const r=mod('routes'),router=mod('router'),{RoutePattern}=mod('route-pattern')
  assert.equal(r.RequestMethods,router.RequestMethods)
  const map=r.route('/store/:owner',{
    albums:r.resources('albums',{only:['index','show','update'],param:'record'}),
    artist:r.resource('artist',{only:['show','edit']}),
    login:r.form('/login',{formMethod:'PATCH',names:{action:'save'}}),
  })
  assert.ok(map.albums.show instanceof r.Route)
  assert.ok(map.albums.show.pattern instanceof RoutePattern)
  const app=router.createRouter()
  app.get(map.albums.show,c=>Response.json(c.params))
  app.put(map.albums.update,c=>new Response(c.params.record))
  app.patch(map.login.save,c=>new Response(c.params.owner))
  const input={owner:'WA',record:'A/B'}
  const href=map.albums.show.href(input)
  const observations=[href,map.artist.edit.href(input)]
  for(const [method,path] of [['GET',href],['PUT',href],['POST',href],['PATCH',map.login.save.href(input)]]){
    const response=await app.fetch(new URL(path,'https://test.invalid'),{method})
    observations.push([method,response.status,response.headers.get('allow'),await response.text()])
  }
  return observations
}
test('installed route maps share the Fetch router and pattern constructors',async()=>{
  const expected=await request(pinned)
  assert.deepEqual(expected.slice(2).map(row=>row[1]),[200,200,405,200])
  assert.deepEqual(await request(local),expected)
})
