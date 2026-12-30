import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import ts from 'typescript'
import {local,pinned,requireAt} from './ui-fixture.mjs'

// Use the public entry points after packing. One consumer statement per line
// lets us check each invalid call has a diagnostic without matching wording
// specific to a TS release or to upstream's internal type aliases.
const fixtures = String.raw`
const router=r.createRouter()
const user=r.createContextKey<{name:string}>()
const role=r.createContextKey<number>()
const lang=r.createContextKey("en")
type User={key:typeof user,value:{name:string},property:"user"}
type Role={key:typeof role,value:number,property:"level"}
type Admin={key:typeof role,value:42,property:"level"}
type Lang={key:typeof lang,value:"fr",property:"locale"}
const auth:r.Middleware<User>=(ctx,next)=>next()
const check:r.Middleware<Role>=(ctx,next)=>next()
const admin:r.Middleware<Admin>=(ctx,next)=>next()
const french:r.Middleware<Lang>=(ctx,next)=>next()
const authStack=r.createMiddleware(auth,check)
const extra:r.Middleware<[User,Role]>=(ctx,next)=>next()
const empty:r.Middleware=(ctx,next)=>next()
declare const choose:boolean
declare const loose:r.Middleware<User>[]
const service=r.createRouter({middleware:[auth]})
type U=r.RouterContext<typeof service>
type App=r.MiddlewareContext<typeof authStack>
const app=r.createRouter({middleware:authStack})
const number=(x:number)=>x.toFixed()
const literal=(x:42)=>x.toFixed()
const text=(x:string)=>x.toUpperCase()
const output=(x:string)=>new Response(x)
const routes={show,edit,extra:{list:show}}
declare const u:U
declare const ctx:App
const fields={id:"1"}
const routesOnly={show,edit}
interface Fields { id:string }
const localAction:r.Action<typeof show,App>=c=>output(text(c.params.id)+c.user.name+number(c.level))
const protectedAction=r.createAction<typeof show,App>(show,c=>output(text(c.params.id)+c.user.name+number(c.level)))
const mapped=r.createController(routesOnly,{middleware:[auth],actions:{show:c=>output(c.params.id+c.user.name),edit:c=>output(c.params.slug+c.user.name)}})
const matchAction=r.createAction("/post/:id",{middleware:[auth],handler:c=>output(c.params.id+c.user.name)})
declare const context:r.RequestContext
declare const arbitrary:string
declare const routeHandler:r.RequestHandler<App>
declare function expectStringRecord<T extends Record<string,string>>(value:T):void
`.trim().split('\n')

const accepted = String.raw`
ctx.level.toFixed(); ctx.user.name.toUpperCase(); ctx.get(user).name.toUpperCase(); ctx.get(role).toFixed()
u.user.name.toUpperCase(); u.get(user).name.toUpperCase(); text(u.get(lang))
u.router.get("/nested",c=>output(c.user.name))
ctx.router.get("/nested",c=>output(number(c.level)+c.user.name))
ctx.router.get("/nested/:id",c=>output(c.params.id))
ctx.router.get("/nested/:id",c=>output(c.params.missing))
ctx.router=router
const ok: r.RequestContext<Fields>=new r.RequestContext<Fields>(new Request("https://test"))
declare const params:r.ContextWithParams<unknown,Fields>;text(params.params.id)
declare const badEntry:r.ContextWithEntry<unknown,User>
declare const get:r.GetContextValue<{},typeof role>;number(get ?? 1)
const merge:r.ContextWithParams<U,{team:string}>["params"]["team"]="ok"
const tuple=r.createMiddleware(...loose,check);declare const b:r.MiddlewareContext<typeof tuple>;number(b.level)
const possibly=r.createMiddleware(...(choose?[auth]:[]),check);declare const opt:r.MiddlewareContext<typeof possibly>;number(opt.level)
const guaranteed=r.createMiddleware(auth,...(choose?[check]:[])); declare const gu:r.MiddlewareContext<typeof guaranteed>;text(gu.user.name)
const both=r.createRouter({middleware:[extra]});both.get("/",c=>output(text(c.user.name)+number(c.level)))
app.get("/show", {middleware:[admin],handler:c=>output(literal(c.level)+literal(c.get(role)))})
service.mount("/team/:team",group=>group.get("/post/:id",{middleware:[check],handler:c=>output(c.user.name+number(c.level)+text(c.params.id)+text(c.params.team))}))
router.mount("/team/:team",outer=>outer.mount("/docs/:doc",inner=>inner.get("/p/:page",c=>output(text(c.params.team)+text(c.params.doc)+text(c.params.page)))))
router.mount("/:id",outer=>outer.get("/docs(/:id)",c=>output(text(c.params.id))))
router.mount("/a(/:x)",outer=>outer.get("/docs/:x",c=>output(text(c.params.x))))
router.get("https://:tenant.test:8080/post/:id?view=:q",c=>output(text(c.params.id)+text(c.params.tenant)))
router.get("/files/*rest-suffix",c=>output(text(c.params.rest)))
router.get("/files/:$root/:__v123",c=>output(text(c.params.$root)+text(c.params.__v123)))
router.get("/:id/:id",c=>output(text(c.params.id)))
router.get(arbitrary,c=>output(c.params.key??""))
router.get("/:id",c=>{expectStringRecord(c.params);return new Response()})
router.get(show,c=>output(text(c.params.id)))
router.route("GET",show,c=>output(text(c.params.id)))
app.map(show,protectedAction)
app.get(show,localAction)
app.route("GET",show,protectedAction)
app.get(show,routeHandler)
service.get(show,{middleware:[check],handler:routeHandler})
router.get("/post/:id",matchAction)
router.map(routesOnly,mapped)
service.map(routesOnly,mapped)
router.map(routesOnly,{middleware:[auth],actions:{show:c=>output(c.user.name+c.params.id),edit:c=>output(c.user.name+c.params.slug)}})
app.map(routes,{actions:{show:c=>output(c.params.id+c.user.name+number(c.level)),edit:c=>output(c.params.slug+c.user.name)}})
r.createController(routes,{actions:{show:c=>output(c.params.id),edit:c=>output(c.params.slug)}})
r.createController(routes,{middleware:[auth],actions:{show:{middleware:[check],handler:c=>output(c.params.id+number(c.level)+c.user.name)},edit:c=>output(c.params.slug+c.user.name)}})
r.createController(routes,{actions:{show:{middleware:[auth],handler:c=>output(c.user.name)},edit:{middleware:[check],handler:c=>output(number(c.level))}}})
r.createController(routes,{middleware:[check],actions:{show:{middleware:[admin],handler:c=>output(literal(c.level))},edit:c=>output(number(c.level))}})
router.map(routes,{middleware:[auth],actions:{show:{middleware:[check],handler:c=>output(c.params.id+number(c.level)+c.user.name)},edit:c=>output(c.params.slug+c.user.name)}})
router.mount("/org/:org",group=>group.map(routes,{middleware:[auth],actions:{show:{middleware:[check],handler:c=>output(c.params.org+c.params.id+number(c.level)+c.user.name)},edit:c=>output(c.params.org+c.params.slug+c.user.name)}}))
service.map(routes,{middleware:[check],actions:{show:{middleware:[french],handler:c=>output(c.params.id+number(c.level)+c.user.name+c.locale)},edit:c=>output(c.params.slug+c.user.name)}})
const full:r.Controller<typeof routes,U,[typeof check],{show:[typeof french]}>= {middleware:[check],actions:{show:{middleware:[french],handler:c=>output(c.params.id+c.locale+number(c.level)+c.user.name)},edit:c=>output(c.params.slug+c.user.name)}}
r.createController<typeof routes,U,[typeof check],{show:[typeof french]}>(routes,{middleware:[check],actions:{show:{middleware:[french],handler:c=>output(c.params.id+c.locale+number(c.level)+c.user.name)},edit:c=>output(c.params.slug+c.user.name)}})
service.get<"/:id",U>("/:id",c=>output(c.params.id+c.user.name))
router.get<"/:id",U,[typeof auth]>("/:id",{middleware:[auth],handler:c=>output(c.params.id+c.user.name)})
app.route<"GET","/:id",App>("GET","/:id",c=>output(c.params.id+number(c.level)))
router.map<typeof routes,U,[typeof auth]>(routes,{middleware:[auth],actions:{show:c=>output(c.user.name),edit:c=>output(c.user.name)}})
service.get("/:id", (c:U)=>output(c.user.name))
const use:r.RouteInstaller<U>=b=>b.get("/",c=>output(c.user.name));service.mount("/protected",use)
declare class Tenant { ref:string }
context.set(Tenant,new Tenant())
context.get(Tenant)?.ref.toUpperCase()
const raw:r.ContextValue<typeof Tenant>=new Tenant()
const hasUser:r.GetContextValue<U,typeof user>={name:"a"}
declare const widened:r.ContextWithEntries<U,[Role,Admin]>; literal(widened.get(role));literal(widened.level)
declare const renamed:r.ContextWithEntry<App,{key:typeof user,value:string,property:"user"}>;text(renamed.user);text(renamed.get(user))
declare const mappedLevel:r.Middleware<<C extends r.RequestContext<any,any>>(c:C)=>r.ContextWithEntry<C,Role>>
router.get("/test/:id",{middleware:[mappedLevel],handler:c=>output(number(c.level)+text(c.params.id))})
router.get("/test/:id",{middleware:[empty,auth,...loose,check],handler:c=>output(number(c.level)+c.user.name)})
router.get("/track",{middleware:[admin],handler:c=>output(literal(c.get(role)))})
app.get("/track",{middleware:[check,admin],handler:c=>output(literal(c.get(role)))})
router.map(show,{middleware:[auth],handler:c=>output(c.user.name+text(c.params.id))})
router.route("POST",edit,{middleware:[check],handler:c=>output(number(c.level)+text(c.params.slug))})
router.route("GET",edit,c=>output(text(c.params.slug)))
router.mount("/t/:tenant",group=>group.map(routes,{actions:{show:c=>output(text(c.params.tenant)+text(c.params.id)),edit:c=>output(text(c.params.tenant)+text(c.params.slug))}}))
const layer=r.createController(routesOnly,{middleware:[check],actions:{show:{middleware:[auth],handler:c=>output(c.user.name+number(c.level))},edit:c=>output(number(c.level))}});router.map(routesOnly,layer)
const reqLayer=r.createController<typeof routesOnly,U>(routesOnly,{actions:{show:c=>output(c.user.name),edit:c=>output(c.user.name)}});service.map(routesOnly,reqLayer)
router.get("/s",c=>output(c.get(lang).toUpperCase()))
router.mount("/apps/:app",group=>{type G=r.RouterContext<typeof group>;const x:G["params"]["app"]="yes"})
const alias=r.createAction("/:id",{middleware:[auth],handler:c=>output(text(c.params.id)+text(c.user.name))});router.get("/:id",alias)
const unknownRoute:r.ContextWithParams<{},Fields>["params"]["id"]="ok"
declare const ux:r.ContextWithEntry<{},User>;text(ux.user.name)
const a:r.GetContextValue<unknown,typeof role>=undefined
const a2:r.GetContextValue<{},typeof role>=undefined
const a3:r.GetContextValue<{hello:1},typeof role>=undefined
declare const baseAug:r.RequestContext<{root:string},[User]>;baseAug.router.get("/",c=>output(text(c.user.name)))
r.createController(routes,{middleware:[auth],actions:{show:{middleware:[check],handler:c=>output(number(c.get(role)))},edit:c=>output(c.user.name)}})
const nested=r.createRouter({middleware:[auth,check],defaultHandler:c=>output(number(c.level)+c.user.name)})
r.createController(routes,{actions:{show:r.createAction(show,{middleware:[auth],handler:c=>output(c.user.name)}),edit:c=>output(c.params.slug)}})
router.map(routesOnly,{actions:{show:r.createAction(show,{middleware:[auth],handler:c=>output(c.user.name)}),edit:c=>output(c.params.slug)}})
const nestedMap=r.createController(routesOnly,{actions:{show:r.createAction(show,{middleware:[auth],handler:c=>output(c.user.name)}),edit:c=>output(c.params.slug)}});router.map(routesOnly,nestedMap)
declare const sub: r.RouterContext<typeof app>;text(sub.user.name)
app.map<typeof routesOnly,App,[],{show:[typeof french]}>(routesOnly,{actions:{show:{middleware:[french],handler:c=>output(c.user.name+c.locale)},edit:c=>output(number(c.level))}})
const extracted:r.MiddlewareContext<[],U> = u
const seeded=r.createRouter<App>({middleware:[auth,check]});seeded.get("/t",c=>output(text(c.user.name)))
const scoped:r.Controller<typeof routes,App>=r.createController(routes,{actions:{show:c=>output(c.params.id),edit:c=>output(c.params.slug)}})
const validAction:r.Action<"/:id",U,[typeof check]>={middleware:[check],handler:c=>output(c.user.name+number(c.level))}
const broad=r.createMiddleware((c,next)=>next(),auth,check);r.createRouter({middleware:broad}).get("/",c=>output(c.user.name+number(c.level)))
context.params={}
context.headers=new Headers()
context.url=new URL("https://example.com")
context.method="x"
const exported:r.RequestContext["get"]=context.get;exported(user)?.name
const assigned=choose?lang:role;const result=ctx.get(assigned);const asCombined:number|string=result
`.trim().split('\n')

const rejected = String.raw`
router.get("https://:tenant.test:8080/post/:id?view=:q",c=>output(text(c.params["8080"])))
router.get("/files/*rest-suffix",c=>output(text(c.params["rest-suffix"])))
router.get("/files/*",c=>output(c.params["*"]))
router.get("/a/:id-:other",c=>output(text(c.params.other)))
router.get("/a/\\:id",c=>output(text(c.params.id)))
router.get("/a(/:x(/:y))",c=>output(text(c.params.x)))
router.get(arbitrary,c=>output(text(c.params.key)))
router.post(show,c=>new Response())
router.map(show,protectedAction)
router.get(show,localAction)
router.route("GET",show,protectedAction)
router.get(show,routeHandler)
router.get("/post/:id",protectedAction)
r.createController(routes,{actions:{show:c=>output(c.params.id)}})
r.createController(routes,{actions:{show:c=>output(c.params.id),edit:c=>output(c.params.slug),other:()=>new Response()}})
r.createController(routes,{actions:{show:c=>output(c.params.id),edit:c=>output(c.params.slug),extra:()=>new Response()}})
r.createController(routes,{actions:{show:c=>output(c.params.slug),edit:c=>output(c.params.slug)}})
r.createController(routes,{actions:{show:{middleware:[auth],handler:c=>output(c.user.name)},edit:c=>output(c.user.name)}})
router.get<"/:id",U>("/:id",c=>output(c.params.id+c.user.name))
service.get("/:id", (c:App)=>output(c.user.name+number(c.level)))
router.get("/:id", (c:U)=>output(c.user.name))
service.map(routesOnly,{actions:{show:(c:App)=>output(c.user.name+number(c.level)),edit:c=>output(c.params.slug)}})
const unsafe:r.RequestHandler<App>=c=>output(c.level.toFixed());router.map(show,unsafe)
const conflict:r.RouteInstaller<U>=b=>b.get("/",c=>output(c.user.name));router.mount("/protected",conflict)
context.set(Tenant,42)
context.get(Tenant).ref.toUpperCase()
const userMissing:r.GetContextValue<U,typeof user>=undefined
context.set(role,"bad")
context.set(role,7,{property:123})
ctx.level=42
router.get("/test/:id",{middleware:[mappedLevel],handler:c=>output(number(c.unknown))})
router.get("/test/:id",{middleware:[...loose],handler:c=>output(c.user.name)})
router.get("/test/:id",{middleware:[...(choose?[auth]:[])],handler:c=>output(c.user.name)})
service.get("/track",{middleware:[check],handler:c=>output(literal(c.get(role)))})
app.get("/track",{middleware:[admin,check],handler:c=>output(literal(c.get(role)))})
router.map(edit,{middleware:[check],handler:c=>output(c.user.name+text(c.params.id))})
r.createController(routes,{middleware:[auth],actions:{show:{middleware:[check],handler:c=>output(number(c.level)+c.user.name)},edit:c=>output(number(c.level))}})
router.map(routes,{actions:{show:{middleware:[auth],handler:c=>output(c.params.id+c.user.name)},edit:c=>output(c.user.name)}})
service.map(routes,{actions:{show:{middleware:[check],handler:c=>output(number(c.level)+c.user.name)},edit:c=>output(c.user.name+text(c.params.id))}})
r.createController(routes,{actions:{show:{middleware:[french],handler:c=>output(c.locale)},edit:{middleware:[check],handler:c=>output(c.locale)}}})
router.mount("/t/:tenant",group=>group.map(routes,{actions:{show:c=>output(text(c.params.wrong)),edit:c=>output(text(c.params.tenant))}}))
const denied=r.createController<typeof routesOnly,U>(routesOnly,{actions:{show:c=>output(c.user.name),edit:c=>output(c.user.name)}});router.map(routesOnly,denied)
const mounted:r.RouteInstaller<U>=b=>b.get("/:photo",c=>output(c.user.name+c.params.photo));app.mount("/:team",mounted)
const installer:r.RouteInstaller<App>=b=>b.get("/:photo",c=>output(c.user.name+c.params.photo));service.mount("/:team",installer)
router.get("/s",c=>{c.set(lang,42);return new Response()})
r.createController(routes,{actions:{show:()=>null,edit:c=>output(c.params.slug)}})
router.map(routes,{actions:{show:()=>new Response(),edit:c=>output(c.params.slug),extra:c=>output(c.params.slug)}})
const optional=r.createAction("/v(/:id)",c=>output(text(c.params.id)))
declare const either:"/:id"|"/:slug"; router.get(either,c=>output(text(c.params.id)))
declare const prefix:string; router.get("/"+prefix+"/:id",c=>output(text(c.params.id)))
declare const ux2:r.ContextWithEntry<unknown,User>;text(ux2.user.name)
const g:r.GetContextValue<never,typeof user>=undefined
const groupKey2=choose?lang:role; const f:r.GetContextValue<App,typeof groupKey2>=undefined
declare const eitherKey:r.GetContextValue<unknown,typeof user|typeof role>; number(eitherKey??1)
const alias2=r.createAction<typeof show,App>(show,c=>output(c.user.name));service.get(show,{middleware:[check],handler:alias2})
const wrongDefault=r.createRouter({middleware:[auth],defaultHandler:c=>output(number(c.level)+c.user.name)})
router.map(show,c=>output(text(c.params.missing)))
app.get("/", c=>{type Sub=r.RouterContext<typeof c.router>;declareSub({} as Sub);return output(c.user.name)});declare function declareSub(s:App):void
const voidHook:r.Middleware=async(c,next)=>{await next()}
const leak:r.Middleware<User>=(c,next)=>output(c.user.name)
const wrongAction:r.Action<"/:id">={middleware:[auth],handler:c=>output(c.user.name)}
context.has=()=>true
context.get=()=>{throw new Error()}
context.set=()=>{}
`.trim().split('\n')

const moduleName = dir => dir===local ? 'plasma/router' : 'remix/router'

function compile(dir,name,lines){
  const file=join(dir,name+'.mts')
  writeFileSync(file,lines.join('\n'))
  const program=ts.createProgram([file],{
    strict:true,exactOptionalPropertyTypes:true,noUncheckedIndexedAccess:true,
    noEmit:true,module:ts.ModuleKind.NodeNext,
    target:ts.ScriptTarget.ESNext,types:[],skipLibCheck:dir===pinned
  })
  const errors=new Map()
  for(const d of ts.getPreEmitDiagnostics(program)){
    const message=ts.flattenDiagnosticMessageText(d.messageText,' ')
    assert.equal(d.file?.fileName,file,message)
    const line=d.file.getLineAndCharacterOfPosition(d.start).line
    if(!errors.has(line))errors.set(line,[])
    errors.get(line).push({message,code:d.code})
  }
  return {errors,tree:program.getSourceFile(file),checker:program.getTypeChecker()}
}

function fields(checker,node,params){
  if(params.flags&ts.TypeFlags.Never)return 'never'
  if(params.flags&ts.TypeFlags.Any)return 'any'
  const index=params.getStringIndexType()
  const values=params.getProperties().map(property=>{
    const type=checker.getTypeOfSymbolAtLocation(property,node)
    return property.name+'='+checker.typeToString(type)
  })
  if(index)values.push('index '+checker.typeToString(index))
  return values.sort().join(' ')
}

function actions(dir){
  const setup=[
    'import * as r from "'+moduleName(dir)+'"',
    ...dir===local ? [
      'const show={method:"GET",pattern:"/news/:id"} as const',
      'const edit={method:"POST",pattern:"/articles/:slug"} as const'
    ] : [
      'import {Route} from "remix/routes"',
      'const show=new Route("GET","/news/:id")',
      'const edit=new Route("POST","/articles/:slug")'
    ],
    ...fixtures
  ]
  // Pinned declarations treat a union of keys as if every option has the
  // default. At runtime user can be unset, or hold an installed object.
  const choices=[
    'declare const key:typeof lang|typeof user',
    'text(context.get(key))',
    'const installed:r.GetContextValue<U, typeof key>={name:"A"}',
    'const missing:r.GetContextValue<r.RequestContext, typeof key>=undefined'
  ]
  const lines=[...setup,...accepted,...rejected,...choices]
  const {errors,tree,checker}=compile(dir,'inference',lines)
  const firstInvalid=setup.length+accepted.length
  const firstChoice=firstInvalid+rejected.length
  for(let i=0;i<firstChoice;i++){
    const label=moduleName(dir)+' '+lines[i]
    if(i<firstInvalid)assert.deepEqual(errors.get(i)??[],[],label)
    else assert.ok(errors.has(i),'unexpectedly accepted '+label)
  }

  const choiceErrors=[...errors.keys()].filter(i=>i>=firstChoice).map(i=>i-firstChoice)
  assert.deepEqual(choiceErrors,dir===local?[1]:[2,3])

  // Compare the inferred types directly too. A permissive "any" could make a
  // working call compile while erasing the middleware and parameter types.
  const projections=[]
  function visit(node){
    if(ts.isArrowFunction(node)&&node.parameters[0]?.name.getText(tree)==='c'){
      const ident=node.parameters[0].name
      const line=tree.getLineAndCharacterOfPosition(ident.getStart(tree)).line
      if(line>=firstInvalid)return
      const type=checker.getTypeAtLocation(ident)
      assert.ok(!(type.flags&ts.TypeFlags.Any),lines[line])
      const properties={}
      for(const key of ['params','user','level','locale']){
        const property=type.getProperty(key)
        if(!property)continue
        const value=checker.getTypeOfSymbolAtLocation(property,ident)
        properties[key]=key==='params'?fields(checker,ident,value):checker.typeToString(value)
      }
      projections.push(properties)
    }
    ts.forEachChild(node,visit)
  }
  visit(tree)
  return projections
}

test('installed TS context keys, middleware tuples, mounts, controllers and action-local inference',()=>{
  const expected=actions(pinned)
  assert.ok(expected.some(c=>c.params==='id=string org=string'&&c.level==='number'&&c.user))
  assert.ok(expected.some(c=>c.level==='42'))
  assert.deepEqual(actions(local),expected)
})

test('context defaults belong to individual keys, including through bound accessors',()=>{
  for(const dir of [local,pinned]){
    const {RequestContext,createContextKey}=requireAt(dir)(moduleName(dir))
    const context=new RequestContext(new Request('https://app.test/'))
    const read=context.get,lang=createContextKey('en'),user=createContextKey()
    assert.equal(read(lang),'en')
    assert.equal(read(user),undefined)
    context.set(user,{name:'A'})
    assert.deepEqual(read(user),{name:'A'})
    for(const key of ['get','has','set'])assert.throws(()=>{context[key]=()=>{}},TypeError)
  }
})

const patterns=JSON.parse(readFileSync(new URL('./syntax.json',import.meta.url))).map(x=>x.source)
patterns.push('/'+'a'.repeat(63)+'/:v','/'+'x'.repeat(100)+'/:a',
  'https://:shop.test:8123/files/*rest-suffix','/files/*rest-suffix','/:id/:id?',
  '/a.b/:x(.:y)','https://:user.site.test:005/a/:n?x=:y','https:///:id',
  '/:user(:another)','/:a(.json)(/*b)','/:A(/:B)*tail')

// Compare adjacent optional scopes and flattened host/path combinations.
const scopes=['/:x','(*)','(:a)','(/*w)','(/:a)','(*w)','(.foo)','(.:fmt)','((.a))','/:v(*rest)']
for(const a of scopes)for(const b of scopes)patterns.push(a+b,a+'*suffix'+b)
for(const scheme of ['http://','://','custom://','http(s)://']){
  for(const host of ['*','*:80',':domain.test:8080',':a.:b','example.test:443','example.test:abc','[::1]:4000']){
    patterns.push(scheme+host+'/:x/:id',scheme+host+'/news(/*rest)',scheme+host+'/y:span.json?q=:value')
  }
}

function captures(dir){
  const lines=[
    'import {createRouter} from "'+moduleName(dir)+'"',
    'const app=createRouter()',
    ...patterns.map(s=>'app.get('+JSON.stringify(s)+', c=>Response.json(c.params))')
  ]
  const {errors,tree,checker}=compile(dir,'captures',lines)
  assert.deepEqual([...errors],[])
  return tree.statements.slice(2).map(statement=>{
    const params=statement.expression.arguments[1].body.arguments[0]
    return fields(checker,params,checker.getTypeAtLocation(params))
  })
}

test('installed TS route captures match pinned declarations except numeric names absent at runtime',async()=>{
  const actual=captures(local),expected=captures(pinned)
  assert.equal(actual.length,patterns.length)
  assert.ok(patterns.includes('/:1')&&patterns.includes('/*1'))
  for(const [i,source] of patterns.entries()){
    if(source==='/:1'||source==='/*1'){
      assert.equal(expected[i],'1=string')
      assert.equal(actual[i],source==='/:1'?'never':'')
    }else assert.equal(actual[i],expected[i],source)
  }
  // The pinned types promise params["1"] in both cases. Both actual routers
  // reject the first route and parse the second as an anonymous wildcard
  // followed by a literal digit. Plasma types follow the runtime contract.
  for(const dir of [local,pinned]){
    const router=requireAt(dir)(moduleName(dir)).createRouter()
    const handler=c=>Response.json(c.params)
    assert.throws(()=>router.get('/:1',handler),{name:'ParseError',type:'missing variable name'})
    router.get('/*1',handler)
    assert.deepEqual(await (await router.fetch('https://app.test/a1')).json(),{})
    assert.equal((await router.fetch('https://app.test/a')).status,404)
  }
})

// Isolate the legacy declaration choices in their own TS program. A runtime
// route option must never change the type of a different consumer's keys.
function migrationTypes(dir){
  const options = dir===local ? '{ compatibility: "remix-3.5.0" }' : '{}'
  const setup = [
    'import * as r from "'+moduleName(dir)+'"',
    ...dir===local ? [
      'import type {RouterTypes} from "plasma"',
      'declare module "plasma" { interface RouterTypes { routerDeclarations: "remix-3.5.0" } }',
    ] : [],
    'const options:r.RouterOptions='+options,
    'const router=r.createRouter(options)',
    'const user=r.createContextKey<{name:string}>()',
    'const role=r.createContextKey<number>()',
    'const lang=r.createContextKey("en")',
    'const available=r.createContextKey(false)',
    'declare const ctx:r.RequestContext',
    'declare const key:typeof lang|typeof user',
    'declare const mixed:typeof lang|typeof available',
    'declare const none:typeof user|typeof role',
    'type App=r.ContextWithEntry<typeof ctx,{key:typeof user,value:{name:string},property:"user"}>',
    'declare const app:App',
    'const expectText=(value:string)=>value',
    'const output=(value:string)=>new Response(value)',
  ]
  const cases = [
    'expectText(ctx.get(key))',
    'expectText(app.get(key))',
    'const missing:r.GetContextValue<App,typeof key>=undefined',
    'const record:r.GetContextValue<App,typeof key>={name:"A"}',
    'const yes:r.GetContextValue<App,typeof mixed>=true',
    'const absent:r.GetContextValue<r.RequestContext,typeof none>=undefined',
    'const value:r.GetContextValue<unknown,typeof key>=1',
    'router.get("/:1",c=>output(expectText(c.params["1"])))',
    'router.get("/*123",c=>output(expectText(c.params["123"])))',
    'router.get("/:1a.json",c=>output(expectText(c.params["1a"])))',
    'router.get("/:1a.json",c=>output(expectText(c.params["a"])))',
    'router.get("/files(/*42)",c=>output(expectText(c.params["42"])))',
    'router.mount("/:42",r=>r.get("/:1",c=>output(expectText(c.params["42"]+c.params["1"]))))',
    'router.get("/:name",c=>output(expectText(c.params["name"])))',
  ]
  const lines=[...setup,...cases]
  if(dir===local)lines.push('r.createRouter({compatibility:"unknown"})')
  const {errors}=compile(dir,'migration',lines)
  if(dir===local)assert.ok(errors.delete(lines.length-1),'unsupported migration version')
  for(const [i,diagnostics] of errors)assert.ok(i>=setup.length,diagnostics[0].message)
  return cases.flatMap((_,i)=>errors.has(setup.length+i)?[i]:[])
}

test('migration declarations preserve numeric names and mixed context defaults for strict consumers',()=>{
  const expected=migrationTypes(pinned)
  assert.deepEqual(expected,[2,3,6,10,11])
  assert.deepEqual(migrationTypes(local),expected)
})
