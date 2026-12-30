// Guides 02, 09 and 10 use separate controllers for a record and its edit
// form. Exercise those ownership boundaries through the installed router.
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {local,pinned,requireAt} from './ui-fixture.mjs'

async function editAlbum(dir) {
  const load=path=>requireAt(dir)((dir===pinned?'remix':'plasma')+'/'+path)
  const {createAction,createController,createRouter}=load('router')
  const {route,get,form}=load('routes')
  const {auth,requireAuth,createBearerTokenAuthScheme}=load('middleware/auth')
  const {formData}=load('middleware/form-data')
  const {redirect}=load('response/redirect')
  const s=load('data-schema'), checks=load('data-schema/checks')
  const coerce=load('data-schema/coerce'), f=load('data-schema/form-data')
  const text=s.string().transform(value=>value.trim()).pipe(checks.minLength(1))
  const schema=f.object({
    title:f.field(text),artist:f.field(text),
    year:f.field(coerce.number().refine(year=>Number.isInteger(year)&&year>0,'Enter a positive whole year'))
  })
  const albums=route('/albums',{show:get('/:albumId'),edit:form('/:albumId/edit')})
  const params={albumId:'blue hour'}
  const show=albums.show.href(params), edit=albums.edit.index.href(params)
  assert.equal(show,'/albums/blue%20hour')
  assert.equal(edit,albums.edit.action.href(params))
  const owner={id:'ada'}
  const scheme=createBearerTokenAuthScheme({
    challenge:'Bearer realm="Albums"',
    verify:value=>value==='owner'?owner:value==='reader'?{id:'grace'}:null
  })
  const router=createRouter({middleware:[auth({schemes:[scheme]})]})
  const rows=[], calls=[]
  let stored={title:'Blue',artist:'Trio',year:1988}
  const guard=requireAuth({onFailure(context,state){
    assert.equal(context.auth,state)
    calls.push('show guard')
    if(context.headers.get('X-Remix-Frame')==='true') {
      return new Response('<p>Sign in</p>',{status:401,headers:{'Content-Type':'text/html'}})
    }
    return redirect('/sign-in',303)
  }})
  router.map(albums,createController(albums,{middleware:[guard],actions:{
    show(context){
      calls.push('show')
      assert.equal(context.params.albumId,params.albumId)
      return Response.json(stored)
    }
  }}))
  router.map(albums.edit,createController(albums.edit,{actions:{
    index(context){
      calls.push('edit page')
      return context.auth.ok?Response.json(stored):new Response('Sign in to edit')
    },
    action:createAction(albums.edit.action,{middleware:[requireAuth(),formData()],handler(context){
      calls.push('edit action')
      if(context.auth.identity.id!==owner.id)return new Response('Forbidden',{status:403})
      const parsed=s.parseSafe(schema,context.formData)
      if(!parsed.success)return Response.json({
        values:Object.fromEntries(context.formData),issues:parsed.issues.map(issue=>issue.path[0])
      },{status:400})
      calls.push('write')
      stored=parsed.value
      return redirect(albums.show.href(context.params),303)
    }})
  }}))
  async function visit(path,{token,frame,fields}={}) {
    const headers=new Headers()
    if(token)headers.set('Authorization','Bearer '+token)
    if(frame)headers.set('X-Remix-Frame','true')
    const init=fields?{method:'POST',body:new URLSearchParams(fields)}:{}
    const res=await router.fetch(new Request('https://albums.invalid'+path,{headers,...init}))
    const type=res.headers.get('Content-Type')
    const row={status:res.status,location:res.headers.get('Location'),challenge:res.headers.get('WWW-Authenticate'),
      type,body:type?.includes('application/json')?await res.json():await res.text(),calls:calls.splice(0)}
    rows.push(row)
    return row
  }
  const login=await visit(show)
  assert.equal(login.location,'/sign-in')
  const frame=await visit(show,{frame:true,token:'invalid'})
  assert.equal(frame.type,'text/html')
  assert.equal(frame.challenge,'Bearer realm="Albums"')
  assert.equal((await visit(edit)).body,'Sign in to edit')
  const before=await visit(edit,{token:'owner'})
  const fields={title:'  Night  ',artist:' Trio ',year:'2026'}
  await visit(edit,{fields})
  await visit(edit,{token:'reader',fields})
  const invalid={...fields,artist:'  ',year:'1.5'}
  const failed=await visit(edit,{token:'owner',fields:invalid})
  assert.deepEqual(failed.body,{values:invalid,issues:['artist','year']})
  assert.deepEqual((await visit(show,{token:'owner'})).body,before.body)
  const saved=await visit(edit,{token:'owner',fields})
  assert.equal(saved.location,show)
  const after=await visit(saved.location,{token:'owner'})
  assert.deepEqual(after.body,{title:'Night',artist:'Trio',year:2026})
  return rows
}

test('installed guide controllers own their guards, nested edit validation and redirect',async()=>{
  const expected=await editAlbum(pinned)
  assert.deepEqual(expected.map(row=>row.status),[303,401,200,200,401,403,400,200,303,200])
  assert.deepEqual(expected.map(row=>row.calls),[
    ['show guard'],['show guard'],['edit page'],['edit page'],[],['edit action'],
    ['edit action'],['show'],['edit action','write'],['show']
  ])
  assert.deepEqual(await editAlbum(local),expected)
})
