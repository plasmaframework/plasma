// Inspect the exact ES modules assembled and installed by the Blood exporter.
import assert from 'node:assert/strict'
import {isDeepStrictEqual} from 'node:util'
import {execFileSync} from 'node:child_process'
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import ts from 'typescript'
import remix from 'remix/package.json' with {type:'json'}
import ui from '@remix-run/ui/package.json' with {type:'json'}
import contracts from './export-contracts.json' with {type:'json'}

assert.equal(remix.version,'3.5.0')
assert.equal(ui.version,'0.16.0')
for(const pending of [import('remix'),import('remix/assets/types/hmr'),
    import('remix/node-hmr/types'),import('remix/bun-hmr/types')]){
  await assert.rejects(pending,{code:'ERR_PACKAGE_PATH_NOT_EXPORTED'})
}

// Plasma keeps its public aliases and independent DOM controllers. Require
// these exact extensions as well as every runtime name from the pin.
const choices=['anchor','popover','listbox','select','combobox','dialog','tooltip','menu','autocomplete']
const events=['SelectChange','ComboboxChange','DialogChange','MenuSelect','TooltipOpenChange',
  'AutocompleteValueChange','AutocompleteQueryChange']
const direct=[...choices,'tooltipGroup',...events.flatMap(name=>[name+'Event','on'+name])]
const widgets=['accordion','button','tabs','toggle']
const extensions=new Map([
  ['remix/test/cli',['plasmaTestPools','runPlasmaTest']],
  ['remix/test',['createSuiteRegistry','runTests']],
  ['remix/component',['readUnsafeHTML','reconcileRoots','setComponentStalenessCheck']],
  ['remix/spa',['Renderer']],
  ['@remix-run/ui/toast',['mountToasts']],
  ['@remix-run/ui/form',['bind']],
  ...choices.map(name=>['@remix-run/ui/'+name,direct]),
  ...widgets.map(name=>['@remix-run/ui/'+name,[...widgets,'mount',
     ...['Accordion','Tabs','Toggle'].flatMap(key=>[key+'ChangeEvent','on'+key+'Change'])]])
])

// Run in the offline consumer with both Node loaders, outside the reference.
async function inspect(id,condition){
  const assert=(await import('node:assert/strict')).default
  const require=(await import('node:module')).createRequire(import.meta.url)
  const {pathToFileURL}=await import('node:url')
  const spec=id+'/package.json'
  const pkg=(await import(spec,{with:{type:'json'}})).default
  assert.equal(pkg.name,id)
  assert.equal(pkg.type,'module')
  assert.equal(require(spec),pkg)
  assert.equal(pkg.exports['./package.json'],'./package.json')
  await assert.rejects(import(spec),{code:'ERR_IMPORT_ATTRIBUTE_MISSING'})
  await assert.rejects(import(spec,{with:{type:'css'}}),{code:'ERR_IMPORT_ATTRIBUTE_UNSUPPORTED'})
  const results={},privatePaths=new Set(['/private.js','/package.json/extra','/index','/dist/loader.js'])
  for(const [key,entry] of Object.entries(pkg.exports)){
    if(key==='./package.json')continue
    const name=id+key.slice(1)
    for(const file of Object.values(entry))privatePaths.add(file.slice(1))
    if(!entry[condition]){
      assert.throws(()=>require.resolve(name),{code:'ERR_PACKAGE_PATH_NOT_EXPORTED'})
      assert.throws(()=>import.meta.resolve(name),{code:'ERR_PACKAGE_PATH_NOT_EXPORTED'})
      await assert.rejects(import(name),{code:'ERR_PACKAGE_PATH_NOT_EXPORTED'})
      continue
    }
    const url=new URL(entry[condition],import.meta.resolve(spec)).href
    assert.equal(import.meta.resolve(name),url)
    assert.equal(pathToFileURL(require.resolve(name)).href,url)
    if(condition==='types')continue
    await assert.rejects(import(name,{with:{type:'json'}}),{code:'ERR_IMPORT_ATTRIBUTE_TYPE_INCOMPATIBLE'})
    if(key==='./node-hmr/runtime'||key==='./bun-hmr/runtime'){
      await assert.rejects(import(name),/only available when running inside/)
      continue
    }
    const api=await import(name),other=require(name)
    for(const symbol of Object.keys(api)){
      assert.equal(api[symbol],other[symbol])
      results[key+'#'+symbol]=typeof api[symbol]
    }
  }
  for(const path of privatePaths){
    const name=id+path
    assert.throws(()=>require.resolve(name),{code:'ERR_PACKAGE_PATH_NOT_EXPORTED'},name)
    assert.throws(()=>import.meta.resolve(name),{code:'ERR_PACKAGE_PATH_NOT_EXPORTED'},name)
  }
  console.log(JSON.stringify(results))
}

const root=process.cwd(), env={...process.env},files=[],differences=[]
assert.equal(join(env.PLASMA_TEST_PACKAGES,'both'),root)
assert.equal(join(env.PLASMA_TEST_PACKAGES,'oracle/parity'),import.meta.dirname)
delete env.NODE_PATH
delete env.NODE_OPTIONS
for(const [id,pin] of [['plasma',remix],['plasma-ui',ui]]){
  const pkg=JSON.parse(readFileSync(join(root,'node_modules',id,'package.json')))
  assert.equal(pkg.private,true)
  assert.equal(pkg.version,'0.1.0-alpha.6')
  assert.equal(pkg.dependencies,undefined)
  assert.deepEqual(Object.keys(pkg.exports).sort(),Object.keys(pin.exports).sort(),id)
  for(const condition of ['default','types']){
    const flags=condition==='types'?['--conditions=types']:[]
    const source='await ('+inspect+')(...'+JSON.stringify([id,condition])+')'
    const values=JSON.parse(execFileSync(process.execPath,[...flags,'--input-type=module','-e',source],{env,encoding:'utf8'}))
    if(condition==='types')continue
    for(const [key,entry] of Object.entries(pkg.exports)){
      if(key==='./package.json')continue
      const spec=pin.name+key.slice(1)
      assert.equal('default' in entry,'default' in pin.exports[key],spec)
      assert.match(entry.types,entry.default?.endsWith('.mjs') ? /^\.\/[\w-]+\.d\.mts$/ : /^\.\/[\w-]+\.d\.ts$/)
      files.push([id+key.slice(1),spec])
      if(!entry.default)continue
      if(key==='./node-hmr/runtime'||key==='./bun-hmr/runtime'){
        // The real namespace is checked in the supervised process.
        await assert.rejects(import(spec),/only available when running inside/)
        continue
      }
      const api=await import(spec)
      const actual=Object.keys(values).filter(keyName=>keyName.startsWith(key+'#')).map(s=>s.slice(key.length+1))
      const expected=[...new Set([...Object.keys(api),...(extensions.get(spec)??[])])]
      const extra=actual.filter(key=>!expected.includes(key)),missing=expected.filter(key=>!actual.includes(key))
      if(extra.length||missing.length)differences.push({spec,extra,missing})
      for(const [symbol,[role]] of Object.entries(contracts[spec]??{})){
        const expected=role==='type'?undefined:typeof api[symbol]
        assert.equal(values[key+'#'+symbol],expected,spec+'#'+symbol)
      }
    }
  }
  console.log(id,Object.keys(pkg.exports).length,'paths, runtime names, JSON and loader errors checked')
}

assert.deepEqual(differences,[])

function program(dir,lines,mode,skipLibCheck=false){
  const entry=join(dir,'consumer.mts')
  writeFileSync(entry,lines.join('\n'))
  const p=ts.createProgram([entry],{strict:true,noEmit:true,types:['node'],module:mode,target:ts.ScriptTarget.ESNext,
    typeRoots:[join(import.meta.dirname,'node_modules/@types')],
    skipLibCheck,verbatimModuleSyntax:true})
  const diagnostics=ts.getPreEmitDiagnostics(p).map(d=>[
    d.file?.fileName===entry?d.file.getLineAndCharacterOfPosition(d.start).line:d.file?.fileName,d.code,
    ts.flattenDiagnosticMessageText(d.messageText,'\n')])
  return {p,diagnostics}
}

// Compare calls in separate programs. Private declarations and unique
// symbols belong to their own installations. Keep the list of primitive
// observations small so a generic return type never has to be printed.
function describeType(checker){
  const seen=new WeakMap()
  const probes=Object.entries({
    undefined:checker.getUndefinedType(),null:checker.getNullType(),boolean:checker.getBooleanType(),
    number:checker.getNumberType(),string:checker.getStringType(),bigint:checker.getBigIntType(),
    void:checker.getVoidType()
  })
  return type=>{
    if(seen.has(type))return seen.get(type)
    const base=checker.getBaseConstraintOfType(type)??type
    const shape={
      accepts:probes.filter(([,p])=>checker.isTypeAssignableTo(p,base)).map(([name])=>name),
      produces:probes.filter(([,p])=>checker.isTypeAssignableTo(base,p)).map(([name])=>name),
      kind:base.flags&(ts.TypeFlags.Any|ts.TypeFlags.Unknown|ts.TypeFlags.Void|ts.TypeFlags.Never)
    }
    seen.set(type,shape)
    return shape
  }
}

function signatures(checker,signature,input,describe){
  const args=signature.getParameters().map(param=>checker.getTypeOfSymbolAtLocation(param,input))
  const types=signature.getTypeParameters()??[]
  const output=checker.getReturnTypeOfSignature(signature)
  const promised=checker.getPromisedTypeOfPromise(output)
  const range=(min,max,params=args)=>({
    min,max,required:types.filter(t=>!t.getDefault()).length,types:types.length,
    params:params.map(describe),result:describe(output),resolved:promised&&describe(promised)
  })
  const minimum=signature.minArgumentCount
  if(!(signature.flags&ts.SignatureFlags.HasRestParameter))return [range(minimum,args.length)]
  // A finite tuple like mock.property's optional replacement represents
  // individual arguments. Also preserve each branch of a tuple union.
  const fixed=args.slice(0,-1)
  const rest=args.at(-1)
  return (rest.isUnion()?rest.types:[rest]).map(branch=>{
    if(!checker.isTupleType(branch))return range(minimum,Infinity,[...fixed,branch])
    const {minLength,fixedLength,hasRestElement}=branch.target
    return range(minLength?fixed.length+minLength:minimum,hasRestElement?Infinity:fixed.length+fixedLength,
                 [...fixed,...checker.getTypeArguments(branch)])
  })
}

function describeCalls(dir,mode,reference){
  const lines=files.map(([name,spec],i)=>"import type * as M"+i+" from '"+(reference?spec:name)+"'")
  // Exercise inference and rejected operations in a real consumer alongside
  // the structural checks. A generic constraint can hide the inferred type.
  const pkg=reference?'remix':'plasma'
  lines.push(
    "import {FastResponse} from '"+pkg+"/node-fetch-server'",
    "const reply: Promise<unknown> = FastResponse.json({title:'Harbour'}).json()",
    "// @ts-expect-error narrow the decoded value before reading properties",
    "FastResponse.json({title:'Harbour'}).json().then(body => body.title)",
    "import type {AnyQuery,SingleTableColumn,AnyTable} from '"+pkg+"/data-table'",
    "const lookup: Parameters<AnyQuery['find']>[0] = {id: 1}",
    "// @ts-expect-error a generic query cannot infer a single-column key from a scalar",
    "const untyped: Parameters<AnyQuery['find']>[0] = false",
    "function columnText<T extends AnyTable>(key:SingleTableColumn<T>):string {return key.valueOf()}",
    "// @ts-expect-error only string column names are available to a query",
    "columnText(3)",
    "import {table,column,query} from '"+pkg+"/data-table'",
    "const books=table({name:'books',columns:{id:column.integer(), title:column.text()}})",
    "const volumes=table({name:'volumes',columns:{id:column.integer(), edition:column.text()},primaryKey:['id','edition']})",
    "query(books).find(12)",
    "// @ts-expect-error a single key has its declared type",
    "query(books).find('12')",
    "query(volumes).find({id:12,edition:'paperback'})",
    "// @ts-expect-error a composite key requires every part",
    "query(volumes).find({id:12})",
    "columnText<typeof books>('books.title')",
    "// @ts-expect-error unknown columns are refused",
    "columnText<typeof books>('edition')",
    "import {createRouter,type RequestContext} from '"+pkg+"/router'",
    "const router=createRouter()",
    "router.map<'/books/:book',RequestContext,[],never>('/books/:book',c=>new Response(c.params.book))",
    "// @ts-expect-error the specified middleware map cannot add a route parameter",
    "router.map<'/books/:book',RequestContext,[],{}>('/books/:book',c=>new Response(c.params.genre))",
    "router.map<'/books/:book',RequestContext,[],{}>('/books/:book',c=>new Response(c.params.book))",
    "import type {Handle} from '"+pkg+"/component'",
    "import type {RenderResult} from '"+pkg+"/component/test'",
    "declare const handle: Handle, mounted: RenderResult",
    "const signal: AbortSignal = handle.signal",
    "const element: HTMLElement = mounted.container",
    reference?"":"// @ts-expect-error both clients expose only a getter",
    "handle.signal = signal",
    reference?"":"// @ts-expect-error the container is read-only at runtime",
    "mounted.container = element",
    reference?"":"// @ts-expect-error a test root cannot be replaced",
    "mounted.root = mounted.root",
    "import {mock} from '"+pkg+"/test'",
    "const note={title:'Harbour'}",
    "mock.property(note,'title')",
    "mock.property(note,'title','Bridge')",
    "// @ts-expect-error the replacement must match the property",
    "mock.property(note,'title',42)",
    "// @ts-expect-error at most one replacement",
    "mock.property(note,'title','Bridge','Tunnel')",
    "import {detectMultipleImportMapSupport, importModule, importShim, preloadShim} from '"+pkg+"/multiple-import-maps-polyfill'",
    "const supported: Promise<boolean> = detectMultipleImportMapSupport()",
    "const hints: Promise<void> = preloadShim(['a','b'] as const, document.baseURI)",
    "const modules: Promise<Record<string,unknown>>[] = [importModule('a'),importShim('b',document.baseURI)]",
    "// @ts-expect-error parent URLs are strings",
    "importModule('a',new URL(document.baseURI))",
    "// @ts-expect-error a single import requires one specifier",
    "importShim(['a','b'])",
    "// @ts-expect-error arrays must contain only strings",
    "preloadShim(['a',false])",
    reference?"// @ts-expect-error the third argument is a Plasma extension":"",
    "preloadShim('a',undefined,{compatibility:'remix-3.5.0'})",
    "// @ts-expect-error unknown compatibility profile",
    "preloadShim('a',undefined,{compatibility:'unknown'})"
  )
  const {p,diagnostics}=program(dir,lines,mode)
  assert.deepEqual(diagnostics,[])
  const checker=p.getTypeChecker()
  const input=p.getSourceFile(join(dir,'consumer.mts'))
  const describe=describeType(checker)
  const imports=input.statements, ranges=new Map(), literals=new Map()
  function collect(label,type,member=false){
    // A field restricted to GET and HEAD has different options from
    // one that also allows DELETE. Neither accepts an arbitrary string.
    const bound=checker.getBaseConstraintOfType(type)??type
    const alternatives=bound.isUnion()?bound.types:[bound]
    const values=alternatives.filter(t=>t.isLiteral()).map(t=>t.value).sort()
    if(values.length)literals.set(label,values)
    for(const [kind,items] of [['call',type.getCallSignatures()],['new',type.getConstructSignatures()]]){
      if(items.length)ranges.set(label+' '+kind,items.flatMap(item=>signatures(checker,item,input,describe)))
    }
    if(member)return
    for(const item of type.getProperties()){
      if(item.name.startsWith('#')||item.name.startsWith('__@'))continue
      if(item.declarations?.some(d=>ts.getCombinedModifierFlags(d)&(ts.ModifierFlags.Private|ts.ModifierFlags.Protected)))continue
      const field=checker.getTypeOfSymbolAtLocation(item,input)
      collect(label+'.'+item.name,checker.getNonNullableType(field),true)
    }
  }
  let count=0
  for(const [i,[name,spec]] of files.entries()){
    const mod=checker.getSymbolAtLocation(imports[i].moduleSpecifier)
    const exports=new Map(checker.getExportsOfModule(mod).map(symbol=>[symbol.name,symbol]))
    for(const [key,[role]] of Object.entries(contracts[spec]??{})){
      const item=exports.get(key)
      assert(item,name+'#'+key)
      const target=item.flags&ts.SymbolFlags.Alias?checker.getAliasedSymbol(item):item
      const flags=target.flags
      // Resolving an alias alone loses the type-only restriction in
      // 'export {type FileUpload}' when the target is a class.
      const typeOnly=item.declarations?.length && item.declarations.every(ts.isTypeOnlyExportDeclaration)
      const value=!typeOnly && !!(flags&ts.SymbolFlags.Value),type=!!(flags&ts.SymbolFlags.Type)
      if(role==='both')assert(value&&type,name+'#'+key)
      if(role==='type')assert(type&&!value,name+'#'+key)
      if(role==='value')assert(value,name+'#'+key)
      const label=spec+'#'+key
      if(role!=='type')collect(label+' value',checker.getTypeOfSymbolAtLocation(target,input))
      if(role!=='value')collect(label+' type',checker.getDeclaredTypeOfSymbol(target))
      count++
    }
  }
  assert.equal(count,1230)
  return {ranges,literals}
}

function includesRange(have,want){
  return have.min<=want.min && have.max>=want.max &&
    have.required<=want.required && have.types>=want.types
}

// The public component helpers also accept omitted scheduler inputs or
// null to clear the staleness callback. The installed driver requires an
// explicit pool configuration, as in declaration-surface.test.mjs.
const inputChanges=new Map([
  ['remix/component#createScheduler value call',[[0,[],['undefined']],[1,[],['undefined']]]],
  ['remix/component/dev/refresh#setComponentStalenessCheck value call',[[0,[],['null']]]],
  ['remix/data-table/postgres#PostgresDatabase value new',[[0,['undefined'],[]]]],
  ['remix/data-table/postgres#createPostgresDatabase value call',[[0,['undefined'],[]]]]
])

function compareSignature(key,available,item){
  const params=item.params.slice()
  for(const [index,before,after] of inputChanges.get(key)??[]){
    assert.deepEqual(params[index].accepts,before,key)
    params[index]={...params[index],accepts:after}
  }
  const match=available.some(candidate=>includesRange(candidate,item)&&
    isDeepStrictEqual(candidate.params.slice(0,params.length),params)&&
    isDeepStrictEqual(candidate.result,item.result)&&isDeepStrictEqual(candidate.resolved,item.resolved))
  if(!match)assert.fail(JSON.stringify({key,item,available}))
}

const pinned=join(import.meta.dirname,'.declarations')
mkdirSync(pinned)
for(const mode of [ts.ModuleKind.NodeNext,ts.ModuleKind.Preserve]){
  const {ranges:expected,literals}=describeCalls(pinned,mode,true)
  const {ranges:actual,literals:provided}=describeCalls(root,mode,false)
  assert.equal(literals.size,449)
  for(const [key,values] of literals)assert.deepEqual(provided.get(key),values,key)
  let count=0
  for(const [key,items] of expected){
    const available=actual.get(key)
    assert(available,key)
    for(const item of items){
      compareSignature(key,available,item)
      count++
    }
  }
  for(const key of inputChanges.keys())assert(expected.has(key),key)
  assert.deepEqual(expected.get('remix/test#mock value.property call').map(({min,max,required,types})=>
    ({min,max,required,types})),[{min:2,max:3,required:2,types:2}])
  assert.equal(count,5368)
  assert.equal(expected.get('remix/multiple-import-maps-polyfill#preloadShim value call')[0].max,2)
  assert.equal(actual.get('remix/multiple-import-maps-polyfill#preloadShim value call')[0].max,3)
  const middleware=program(root,[
    "import type {FileUpload} from 'plasma/middleware/form-data'",
    "import {FileUpload as Value} from 'plasma/form-data-parser'",
    "const file: FileUpload = {} as InstanceType<typeof Value>",
    "// @ts-expect-error the middleware re-exports the type only",
    "import {FileUpload as Invalid} from 'plasma/middleware/form-data'",
  ],mode)
  assert.deepEqual(middleware.diagnostics,[])
  console.log(ts.ModuleKind[mode],1230,'declaration occurrences,',literals.size,'literal sets and',count,
              'signature ranges, primitive inputs and results checked')
}

const examples=readFileSync(join(import.meta.dirname,'hot-types.test.mjs'),'utf8')
const ast=ts.createSourceFile('hot.mjs',examples,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS)
const cases=ast.statements.find(s=>ts.isVariableStatement(s)&&s.declarationList.declarations[0].name.text==='inputs')
const lines=cases.declarationList.declarations[0].initializer.elements.map(line=>line.text)
assert.equal(lines.length,20)
for(const suffix of ['assets/types/hmr','node-hmr/types','bun-hmr/types']){
  function diagnostics(dir,name){
    const input=["import type {} from '"+name+"/"+suffix+"'",...lines]
    return program(dir,input,ts.ModuleKind.NodeNext,true).diagnostics.map(([at,code])=>[at,code])
  }
  const expected=diagnostics(pinned,'remix')
  assert.deepEqual([...new Set(expected.map(row=>row[0]))],Array.from({length:10},(_,i)=>i+11))
  assert.deepEqual(diagnostics(root,'plasma'),expected)
  console.log(suffix,'20 hot-context declarations checked')
}
