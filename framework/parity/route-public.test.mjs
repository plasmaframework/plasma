// Installed consumers use both Node loaders. Keep the registry and all
// constructors shared with dispatch in the same process.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {test} from 'node:test'
import ts from 'typescript'
import {local,pinned,requireAt} from './ui-fixture.mjs'

const name=dir=>dir===pinned?'remix':'plasma'
const modules=['','/join','/href','/match','/specificity']
function identity(cwd,requireFirst){
  const source=`
    import {createRequire} from 'node:module'
    import {fileURLToPath} from 'node:url'
    import assert from 'node:assert/strict'
    const require=createRequire(import.meta.url)
    const root='${name(cwd)}'
    const list=${JSON.stringify(modules)}.map(s=>root+'/route-pattern'+s)
    const loaded=[],names=[]
    for(const id of list){
      assert.equal(require.resolve(id),fileURLToPath(import.meta.resolve(id)))
      const first=${requireFirst} ? require(id) : await import(id)
      const next=${requireFirst} ? await import(id) : require(id)
      const exports=Object.keys(first).sort()
      for(const key of exports)assert.equal(first[key],next[key])
      loaded.push(first)
      names.push(exports.map(key=>[key,first[key].name,first[key].length]))
    }
    const [{RoutePattern,ParseError,getRoutePatternCaptures},{joinPatterns},
      {createHref,CreateHrefError},{createMatcher,MatcherResourceError},rank]=loaded
    const pattern=joinPatterns(RoutePattern.parse('/artists/:id'), 'tracks(/:track)')
    assert.ok(pattern instanceof RoutePattern)
    const href=createHref(pattern,{id:4,track:'abc'})
    const found=createMatcher(pattern).match(href,{baseURL:'https://demo.test'})
    assert.equal(found.pattern,pattern)
    assert.equal(rank.compare(found,found),0)
    assert.throws(()=>joinPatterns(pattern,'/:'),ParseError)
    assert.throws(()=>createHref(pattern,{}),CreateHrefError)
    assert.throws(()=>createMatcher(pattern,{limits:{maxPatternSize:1}}),MatcherResourceError)
    const router=require(root+'/router').createRouter()
    router.get(pattern,ctx=>Response.json(ctx.params))
    const response=await router.fetch('https://demo.test'+href)
    console.log(JSON.stringify({names,href,params:found.params,fields:getRoutePatternCaptures(pattern),
      status:response.status,body:await response.json()}))`
  return JSON.parse(execFileSync(process.execPath,['--input-type=module','-e',source],{
    cwd,encoding:'utf8',timeout:15000
  }))
}
test('packed patterns retain constructor identity and work as router inputs in both load orders',()=>{
  const expected=identity(pinned,true)
  assert.deepEqual(expected.body,{id:'4',track:'abc'})
  assert.equal(expected.status,200)
  assert.deepEqual(expected,identity(pinned,false))
  for(const order of [false,true])assert.deepEqual(identity(local,order),expected)
})

function rankings(cwd){
  const api=path=>requireAt(cwd)(name(cwd)+'/route-pattern/'+path)
  const {createMultiMatcher}=api('match'),rank=api('specificity')
  const routes=createMultiMatcher()
  const patterns=['/*','/*all','/songs/*','/songs/:id','/songs/a','/songs/a?live',
    '/songs/a?live=yes','/songs/:id?live=yes&lang','/songs/:key',
    'https://*site.test/songs/a','http(s)://:artist.test/songs/a',
    'https://:artist.test:8443/songs/:id','https://münchen.test/songs/a',
    'https://*sub.test/songs/*tail','/songs(/:id)','/songs/:file(.:ext)']
  for(const p of patterns)routes.add(p,p)
  const rows=[]
  let previous
  for(const url of ['https://münchen.test:8443/songs/a?lang=en&live=yes',
      'http://a.b.test/songs/a?live=no','https://demo.test/songs/u.mp3']){
    const hits=routes.matchAll(url)
    assert.ok(hits.length>4)
    if(previous)for(const fn of Object.values(rank)){
      assert.throws(()=>fn(previous,hits[0]),e=>{
        rows.push([fn.name,e.name,e.message])
        return /different URLs/.test(e.message)
      })
    }
    previous=hits[0]
    // Preserve signed zero and distinguish comparison from subtraction.
    for(const a of hits)for(const b of hits){
      rows.push([a.data,b.data,rank.compare(a,b),rank.ascending(a,b),rank.descending(a,b),
        rank.lessThan(a,b),rank.equal(a,b),rank.greaterThan(a,b)])
    }
    for(const order of [rank.ascending,rank.descending])rows.push(hits.toSorted(order).map(x=>x.data))
  }
  return rows
}
test('specificity comparisons, ties, stable sorting and URL rejection match on real captures',()=>{
  const expected=rankings(pinned)
  assert.deepEqual(rankings(local),expected)
  console.log(expected.length,'public ranking comparisons and sorts')
})

const valid=[
  "import {RoutePattern,ParseError,getRoutePatternCaptures,type RoutePatternCapture,type RoutePatternJSON} from 'PKG/route-pattern'",
  "import {joinPatterns,type JoinPatterns} from 'PKG/route-pattern/join'",
  "import {createHref,CreateHrefError,type CreateHrefArgs,type CreateHrefOptions} from 'PKG/route-pattern/href'",
  "import {createMatcher,createMultiMatcher,MatcherResourceError,type MatchParams,type MatcherLimits} from 'PKG/route-pattern/match'",
  "import {compare,descending} from 'PKG/route-pattern/specificity'",
  "import {createRouter} from 'PKG/router'",
  "const host=RoutePattern.parse('https://:shop.test:8443/albums/:album')",
  "const path=joinPatterns(host,'tracks(/:id)')",
  "const value:RoutePattern<'https://:shop.test:8443/albums/:album/tracks(/:id)'>=path",
  "const meta:readonly RoutePatternCapture[]=getRoutePatternCaptures(value)",
  "const json:RoutePatternJSON=path.toJSON()",
  "const copy=new RoutePattern(path._parts)",
  "const query:CreateHrefOptions={baseURL:new URL('https://test/'),searchParams:{q:['a',null,2]}}",
  "const href:string=createHref(path,{shop:'uk',album:4,id:null},query)",
  "const args:CreateHrefArgs<'/a(/:id)'>=[null,{searchParams:new URLSearchParams()}]",
  "createHref('/a(/:id)',...args)",
  "createHref('/a(/*)')",
  "const u=createMatcher(path,{limits:{maxMatchWork:1024}}).match(href)!",
  "const id:string|undefined=u.params.id",
  "const album:string=u.params.album",
  "const params:MatchParams<'/:id(/:extra)'>={id:'a',extra:undefined}",
  "const table=createMultiMatcher<{handler:string}>({ignoreCase:true})",
  "table.add(value,{handler:'artist'})",
  "const all=table.matchAll(new URL(href)).sort(descending)",
  "const order:-1|0|1=compare(u,all[0]!)",
  "const key:keyof MatcherLimits=new MatcherResourceError({limit:'maxMatcherSize',maximum:1,actual:3}).details.limit",
  "new ParseError('empty optional','/()',1)",
  "new CreateHrefError({type:'missing-params',pattern:path,missingParams:['id'],params:{}})",
  "createRouter().get(path,c=>new Response(c.params.album.toUpperCase()))",
  "const joined:JoinPatterns<'/a/?x=1','/b?y=2'>='/a/b?x=1&y=2'",
  "const inherited:JoinPatterns<'https://a:8443/','://other/b'>='https://other:8443/b'",
  "const optional:JoinPatterns<'albums','(/:id)'>='/albums(/:id)'",
  "const generic:JoinPatterns<string,'child'>='any'",
]
const invalid=[
  "RoutePattern.parse(2)",
  "const wrong:RoutePattern<'/wrong'>=path",
  "meta.push(meta[0]!)",
  "getRoutePatternCaptures('/a')",
  "new ParseError('unknown','bad',-1)",
  "createHref(path)",
  "createHref(path,{shop:'x'})",
  "createHref(path,{album:2,shop:false})",
  "createHref('/a/*')",
  "createHref('https:///a')",
  "createHref('/',{}, {searchParams:{q:false}})",
  "const required:string=u.params.id",
  "u.params.unknown",
  "u.paramsMeta.hostname.push()",
  "table.add(path,3)",
  "table.ignoreCase=false",
  "createMatcher('/x',{limits:{maxDepth:1}})",
  "const bad:JoinPatterns<'/base','/child'>='/other'",
  "const broken:JoinPatterns<'ftp://host','/a'>='ftp://host/a'",
  "new CreateHrefError({type:'missing-params',pattern:path})",
]
function checkTypes(dir){
  const file=join(dir,'patterns.mts')
  const lines=[...valid,...invalid].map(line=>line.replaceAll('PKG',name(dir)))
  writeFileSync(file,lines.join('\n'))
  const program=ts.createProgram([file],{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.NodeNext,
    types:[],noEmit:true,strict:true,noUncheckedIndexedAccess:true,exactOptionalPropertyTypes:true,skipLibCheck:dir===pinned})
  const failures=new Set()
  for(const issue of ts.getPreEmitDiagnostics(program)){
    const message=ts.flattenDiagnosticMessageText(issue.messageText,' ')
    assert.equal(issue.file?.fileName,file,message)
    const index=issue.file.getLineAndCharacterOfPosition(issue.start).line
    assert.ok(index>=valid.length,lines[index]+' '+message)
    failures.add(index)
  }
  for(const [i,line] of invalid.entries())assert.ok(failures.has(valid.length+i),line)
}
test('typed consumers preserve joined literal names, required parameters and optional fields',()=>{
  checkTypes(pinned)
  checkTypes(local)
})

test('documented pattern example runs from the installed package',async()=>{
  const code=readFileSync(new URL('pattern_example.mjs',import.meta.url),'utf8')
  async function run(dir){
    const file=join(dir,'example.mjs')
    writeFileSync(file,code.replaceAll("from 'plasma/","from '"+name(dir)+"/"))
    const {fields,lookup}=await import(pathToFileURL(file))
    assert.throws(()=>lookup('..',2),{name:'CreateHrefError'})
    return [fields,lookup('a/b',2),lookup('Blue'),lookup('été',0)]
  }
  const expected=await run(pinned)
  assert.equal(expected[1].href,'/albums/a%2Fb/tracks/2')
  assert.equal(expected[1].page,'track')
  assert.deepEqual(await run(local),expected)
})

const pairs=JSON.parse(readFileSync(new URL('ranking.json',import.meta.url))).joined
function inferred(dir){
  const file=join(dir,'joined.mts')
  const lines=["import type {JoinPatterns} from '"+name(dir)+"/route-pattern/join'",
    ...pairs.map(({a,b},i)=>'type J'+i+'=JoinPatterns<'+JSON.stringify(a)+','+JSON.stringify(b)+'>')]
  writeFileSync(file,lines.join('\n'))
  const program=ts.createProgram([file],{strict:true,target:ts.ScriptTarget.ESNext,
    types:[],noEmit:true,module:ts.ModuleKind.NodeNext,skipLibCheck:true})
  const errors=ts.getPreEmitDiagnostics(program)
  assert.deepEqual(errors.map(e=>ts.flattenDiagnosticMessageText(e.messageText,' ')),[])
  const checker=program.getTypeChecker()
  return program.getSourceFile(file).statements.slice(1).map(row=>{
    const t=checker.getTypeAtLocation(row)
    assert.ok(t.isStringLiteral() || (t.flags&ts.TypeFlags.Never))
    return checker.typeToString(t)
  })
}
test('inferred pattern composition across the native join corpus',()=>{
  const expected=inferred(pinned),actual=inferred(local)
  assert.equal(expected.length,131)
  assert.deepEqual(pairs.flatMap(({a,b},i)=>actual[i]===expected[i]?[]:[{a,b,local:actual[i],expected:expected[i]}]),[])
})
