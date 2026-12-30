import {test} from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {writeFileSync} from 'node:fs'
import ts from 'typescript'
import {local,pinned,requireAt} from './ui-fixture.mjs'

function contextLog(api){
  const {RequestContext:Context,createContextKey:key,RequestMethods:methods}=api
  const rows=[]
  const first=new Request('https://site.test/original?a=1',{method:'patch',headers:{name:'first'}})
  const other=new Request('https://other.test/replacement',{headers:{name:'second'}})
  const c=new Context(first)
  function attempt(fn){
    try{return fn()}catch(error){return [error.name,error.message]}
  }
  rows.push([c.request===first,c.method,c.params,attempt(()=>c.router),Object.keys(c)])
  c.request=other
  rows.push([c.method,c.url.href,c.headers.get('name'),c.headers===other.headers,c.url===c.url])
  c.headers.append('name','third')
  rows.push([c.headers.get('name'),other.headers.get('name')])
  const url=new URL('https://third.test/'),headers=new Headers(),router={}
  c.url=url;c.headers=headers;c.router=router
  rows.push([c.url===url,c.headers===headers,c.router===router])
  const {get,has,set}=c
  const fallback={name:'original'},user=key(fallback),guest=key(),none=key(undefined)
  const derived=Object.create(user)
  class Person{}
  const person=new Person()
  rows.push([get===c.get,set===c.set,has===c.has,has(user),get(user)===fallback,
    Object.hasOwn(guest,'defaultValue'),Object.hasOwn(none,'defaultValue'),get(derived),get(Person)])
  set(user,undefined)
  rows.push([has(user),get(user),new Context(first).has(user)])
  set(Person,person,{property:'identity'})
  set(user,'first',{property:'user'})
  const d=Object.getOwnPropertyDescriptor(c,'user')
  rows.push([d.enumerable,d.configurable,d.set,get(Person)===person,c.identity===person,c.user])
  set(user,'second',{property:'user'})
  set(user,'third')
  rows.push([c.user,get(user),Object.hasOwn(c,'user')])
  for(const property of ['','request','url','router','__proto__','toString','get','set','user',false,undefined]){
    rows.push([property,attempt(()=>set(guest,100,{property})),has(guest),get(guest)])
  }
  rows.push([attempt(()=>set(user,2,{property:'other'})),c.user,get(user)])
  const middleware=()=>new Response(), stack=api.createMiddleware(middleware,middleware)
  rows.push([methods,[...methods,'get','PROPFIND','ANY',null].map(api.isRequestMethod),
    api.createMiddleware(),stack.length,stack.every(fn=>fn===middleware)])
  return rows
}
test('installed Fetch context, lazy copies, default keys, aliases and method membership',()=>{
  const expected=contextLog(requireAt(pinned)('remix/router'))
  assert.equal(expected[1][1],'https://site.test/original?a=1')
  assert.equal(expected[1][2],'second')
  assert.equal(expected[7][0],'third')
  assert.equal(expected.filter(row=>row[1]?.[0]==='Error').length,11)
  assert.deepEqual(contextLog(requireAt(local)('plasma/router')),expected)
})

function compile(cwd){
  const name=cwd===pinned?'remix':'plasma'
  const valid=[
    `import * as r from '${name}/router'`,
    'const ctx=new r.RequestContext<{id:string}>(new Request("https://site.test"))',
    'const nameKey=r.createContextKey("anonymous"), age=r.createContextKey<number>()',
    'const valid:string=ctx.get(nameKey),missing:number|undefined=ctx.get(age)',
    'const {get,set,has}=ctx;set(age,1,{property:"age"});has(age)',
    'class Person {active=true};set(Person,new Person());get(Person)?.active',
    'type App=r.ContextWithEntry<typeof ctx,{key:typeof age,value:42,property:"years"}>',
    'declare const app:App;const years:42=app.years,also:42=app.get(age)',
    'type Extra=r.ContextWithParams<App,{id?:number,other:string}>',
    'declare const more:Extra;const id:number|string|undefined=more.params.id;more.years',
    'const size:r.GetContextValue<App,typeof age>=42',
    'const key:r.ContextKey<boolean>={};const value:r.ContextValue<typeof key>=false',
    'const wrap:r.Middleware<{key:typeof age,value:number,property:"age"}>=(c,n)=>n()',
    'const identity:r.Middleware=(c,n)=>n();const stack=r.createMiddleware(wrap,identity)',
    'declare const next:r.MiddlewareContext<typeof stack>;next.age.toFixed()',
    'const verb:string="get";if(r.isRequestMethod(verb)){const narrowed:r.RequestMethod=verb}',
    'const method:r.RequestMethod=r.RequestMethods[2];const first:"GET"=r.RequestMethods[0]'
  ]
  const invalid=[
    'ctx.set(age,"age")','ctx.get(age).toFixed()','ctx.set(Person,{active:1})',
    'ctx.set(age,1,{property:false})','app.years=42','app.params.unknown',
    'const wrong:r.GetContextValue<App,typeof age>=10','const nope:r.RequestMethod="get"',
    'r.createMiddleware(1)','r.createMiddleware(()=>true)','new r.RequestContext()',
    'r.RequestMethods.push("GET")'
  ]
  const file=join(cwd,'context.mts')
  writeFileSync(file,[...valid,...invalid].join('\n'))
  const p=ts.createProgram([file],{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.NodeNext,
    strict:true,noEmit:true,types:[],skipLibCheck:cwd===pinned})
  const diagnostics=ts.getPreEmitDiagnostics(p)
  const rejected=diagnostics.map(d=>{
    const why=ts.flattenDiagnosticMessageText(d.messageText,' ')
    assert.equal(d.file?.fileName,file,why)
    const line=d.file.getLineAndCharacterOfPosition(d.start).line
    assert.ok(line>=valid.length,valid[line]+': '+why)
    return line-valid.length
  })
  assert.deepEqual([...new Set(rejected)],invalid.map((_,i)=>i))
}
test('Fetch middleware and context declarations preserve keys, narrowing and defaults',()=>{
  compile(pinned)
  compile(local)
})
