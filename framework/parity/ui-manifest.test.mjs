// Exercise public specifiers from consumers with and without the optional
// renderer. Local packages retain additional standalone DOM controllers.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {readFileSync,realpathSync,statSync,writeFileSync} from 'node:fs'
import {basename,join} from 'node:path'
import {test} from 'node:test'
import {pathToFileURL} from 'node:url'
import ts from 'typescript'
import contracts from './export-contracts.json' with {type:'json'}
import {local,pinned,pkg,requireAt,uiOnly} from './ui-fixture.mjs'

const prefix='@remix-run/ui/'
const entries=Object.fromEntries(Object.entries(contracts).filter(([k])=>k.startsWith(prefix))
  .map(([k,v])=>[k.slice(prefix.length),v]))
const parts=Object.keys(entries)

test('each consumer owns independent package files with the installed bytes',()=>{
  const seed=process.env.PLASMA_TEST_PACKAGES
  const installations=new Set()
  for(const cwd of [local,uiOnly]){
    const file=join(cwd,'node_modules','plasma-ui','package.json')
    const paths=[file]
    if(seed)paths.push(join(seed,basename(cwd),'node_modules','plasma-ui','package.json'))
    for(const path of paths){
      const {dev,ino}=statSync(path,{bigint:true})
      const key=dev+':'+ino
      assert.ok(!installations.has(key),'a consumer must not share a writable file')
      installations.add(key)
      assert.deepEqual(readFileSync(path),readFileSync(file))
    }
    assert.equal(realpathSync(file),join(realpathSync(cwd),'node_modules','plasma-ui','package.json'))
  }
})

const privateNames=['bindListboxKeys','listboxModel','typeahead','watchApproach','focusCandidates','SubscribeToControl']
const privatePaths=['','/index','/package.json/extra','/dist/button.js','/ui-control.js',
  '/choices.js','/choice-controllers.js','/choice-controllers.d.ts','/choice-controllers',
  ...parts.flatMap(part=>['/'+part+'.js','/'+part+'.d.ts'])]

test('portal traversal stays private to the installed UI and outside the standalone control script',async()=>{
  const read=file=>readFileSync(join(import.meta.dirname,'../src',file),'utf8')
  const script=read('standalone-controls.js')
  const raw=await import('data:text/javascript;base64,'+Buffer.from(script).toString('base64'))
  assert.equal(typeof raw.dialog,'function')
  assert.ok(!Object.hasOwn(raw,'focusCandidates'))
  for(const cwd of [local,uiOnly]){
    const load=file=>import(pathToFileURL(join(cwd,'node_modules','plasma-ui',file)))
    const internal=await load('choices.js')
    assert.equal(typeof internal.focusCandidates,'function')
    assert.deepEqual(Object.keys(internal).filter(key=>key!=='focusCandidates'),Object.keys(raw))
    for(const file of ['ui-dialog.js','ui-popover.js']){
      const api=await load(file)
      assert.equal(api.dialog,internal.dialog)
      assert.equal(api.DialogChangeEvent,internal.DialogChangeEvent)
      assert.ok(!Object.hasOwn(api,'focusCandidates'))
    }
  }
})

// Run inside the consumer. A direct import in this test file could silently
// use the development dependencies instead of the new package installation.
async function inspect(name,entries,privatePaths,privateNames,condition){
  const {default:assert}=await import('node:assert/strict')
  const {createRequire}=await import('node:module')
  const {pathToFileURL}=await import('node:url')
  const require=createRequire(import.meta.url)
  const id=name+'/package.json'
  const {default:manifest}=await import(id,{with:{type:'json'}})
  assert.equal(require(id),manifest)
  assert.equal(manifest.name,name)
  assert.equal(manifest.type,'module')
  assert.equal(manifest.sideEffects,false)
  assert.equal(manifest.exports['./package.json'],'./package.json')
  const paths=Object.keys(entries).map(key=>'./'+key)
  assert.deepEqual(Object.keys(manifest.exports).sort(),[...paths,'./package.json'].sort())
  await assert.rejects(import(id),{code:'ERR_IMPORT_ATTRIBUTE_MISSING'})
  await assert.rejects(import(id,{with:{type:'css'}}),{code:'ERR_IMPORT_ATTRIBUTE_UNSUPPORTED'})
  const seen=new Map(),values={}
  for(const path of paths){
    const target=manifest.exports[path],specifier=name+path.slice(1)
    assert.deepEqual(Object.keys(target),['types','default'])
    assert.match(target.types,/^\.\/.*\.d\.ts$/)
    assert.match(target.default,/^\.\/.*\.js$/)
    for(const file of Object.values(target))privatePaths.push(file.slice(1))
    const url=new URL(target[condition],import.meta.resolve(id)).href
    assert.equal(import.meta.resolve(specifier),url,specifier)
    assert.equal(pathToFileURL(require.resolve(specifier)).href,url,specifier)
    if(condition==='types')continue
    const namespace=await import(specifier)
    assert.equal(namespace,require(specifier),specifier)
    for(const key of privateNames)assert.ok(!Object.hasOwn(namespace,key),specifier+' exports '+key)
    await assert.rejects(import(specifier,{with:{type:'json'}}),{code:'ERR_IMPORT_ATTRIBUTE_TYPE_INCOMPATIBLE'})
    for(const [key,[role]] of Object.entries(entries[path.slice(2)])){
      const label=path+'#'+key
      assert.equal(Object.hasOwn(namespace,key),role!=='type',label)
      if(role==='type')continue
      const value=namespace[key]
      values[label]=[typeof value,seen.get(value)??null]
      seen.set(value,label)
    }
  }
  for(const path of new Set(privatePaths)){
    const id=name+path
    const error={code:'ERR_PACKAGE_PATH_NOT_EXPORTED'}
    assert.throws(()=>require.resolve(id),error,id)
    assert.throws(()=>import.meta.resolve(id),error,id)
    await assert.rejects(import(id),error,id)
  }
  console.log(JSON.stringify(values))
}

test('UI manifests distinguish type and runtime targets, protect internal files and preserve shared values',()=>{
  assert.equal(parts.length,16)
  const env={...process.env}
  delete env.NODE_PATH
  delete env.NODE_OPTIONS
  for(const condition of ['default','types']){
    function run(cwd){
      const args=JSON.stringify([pkg(cwd),entries,privatePaths,privateNames,condition])
      const source=`await (${inspect})(...${args})`
      const flags=condition==='types'?['--conditions=types']:[]
      return JSON.parse(execFileSync(process.execPath,[...flags,'--input-type=module','--eval',source],
        {cwd,env,encoding:'utf8',timeout:20000}))
    }
    const reference=run(pinned)
    if(condition==='default'){
      assert.equal(Object.keys(reference).length,116)
      assert.deepEqual(reference['./select#option'],['function','./listbox#option'])
    }
    for(const cwd of [local,uiOnly])assert.deepEqual(run(cwd),reference)
  }
})

// The installed choice modules also retain the original DOM API. Only a
// component's own entry adds the mixin overloads to a direct subscription.
const owners={
  anchor:['anchor'],popover:['popover'],listbox:['listbox'],
  select:['select','SelectChangeEvent'],combobox:['combobox','ComboboxChangeEvent'],
  dialog:['dialog','DialogChangeEvent'],tooltip:['tooltip','tooltipGroup','TooltipOpenChangeEvent'],
  menu:['menu','MenuSelectEvent'],
  autocomplete:['autocomplete','AutocompleteValueChangeEvent','AutocompleteQueryChangeEvent']
}
const shared=Object.values(owners).flat()
const events=shared.filter(key=>key.endsWith('Event'))
const subscribe=key=>'on'+key.slice(0,-5)
const controllers=[...shared,...events.map(subscribe)]
// Adding an explicit export list to a .d.ts must not hide existing types.
const legacyTypes={
  anchor:['Side','Edge','Distance'],popover:['AnchorRef','HostMixin','ControllerOptions'],
  listbox:['Selection','Commands','Select'],select:[],
  combobox:['Selection','State','Listener','Controller'],dialog:['Owner','Listener','Settings'],
  tooltip:['Handler','Group','Options'],autocomplete:['State','Listener','Subscription','ControllerOptions'],
  menu:['ItemType','Navigation','Animation','State','Updates','Registration','MenuContextValue','Mixin','Listener']
}

test('installed direct controllers share identities and release each event subscription',()=>{
  for(const cwd of [local,uiOnly]){
    const load=requireAt(cwd)
    const direct=load('plasma-ui/anchor')
    assert.deepEqual(Object.keys(direct).sort(),[...controllers].sort())
    for(const part of Object.keys(owners)){
      const api=load('plasma-ui/'+part)
      const values=Object.keys(entries[part]).filter(name=>entries[part][name][0]!=='type')
      assert.deepEqual(Object.keys(api).sort(),[...new Set([...values,...controllers])].sort(),part)
      for(const name of controllers){
        if(!values.includes(name))assert.equal(api[name],direct[name],part+'#'+name)
      }
    }
    const node=new EventTarget()
    const selection={optionId:'one',label:'Blue',value:'blue'}
    const args={
      SelectChangeEvent:[selection],ComboboxChangeEvent:[selection],
      DialogChangeEvent:[true,'trigger'],TooltipOpenChangeEvent:[true,'trigger-focus'],
      MenuSelectEvent:[{id:'one',name:'album',label:'Blue',type:'item',value:'blue'}],
      AutocompleteQueryChangeEvent:[{query:'Blu',signal:new AbortController().signal}],
      AutocompleteValueChangeEvent:[{value:'Blue',reason:'option-select'}]
    }
    for(const name of events){
      const event=new direct[name](...args[name]),calls=[]
      const stop=direct[subscribe(name)](node,(received,signal)=>calls.push([received,signal]))
      node.dispatchEvent(event)
      assert.equal(calls.length,1,name)
      assert.equal(calls[0][0],event)
      assert.equal(calls[0][1].aborted,false)
      stop()
      assert.equal(calls[0][1].aborted,true)
      node.dispatchEvent(event)
      assert.equal(calls.length,1,name)
    }
  }
})

function directPrograms(valid){
  valid.push('const element=document.createElement("button")')
  for(const part of Object.keys(owners)){
    for(const [owner,keys] of Object.entries(owners)){
      for(const key of keys){
        valid.push(`const alias_${part}_${key}:typeof ${owner}.${key}=${part}.${key}`)
        if(!key.endsWith('Event'))continue
        valid.push(`${part}.${subscribe(key)}(element,(e,signal)=>{const ev:${owner}.${key}=e;const node:HTMLButtonElement=e.currentTarget;signal.throwIfAborted()})()`)
      }
    }
  }
  valid.push('dialog.onDialogChange((e,s)=>{void e.open;s.throwIfAborted()})',
    'popover.anchor({placement:"left"})','select.popover()','menu.popover()','combobox.popover()','autocomplete.popover()')
  return ['anchor.onDialogChange(()=>{})','listbox.popover()','dialog.anchor({placement:"left"})',
    'anchor.onDialogChange(element,e=>{void e.missing})']
}

function consumer(cwd,mode){
  const file=join(cwd,'ui-roles.mts')
  const name=pkg(cwd)
  const valid=parts.map(part=>`import * as ${part} from '${name}/${part}'`)
  valid.push(`import manifest from '${name}/package.json' with {type:'json'}`)
  const invalid=privatePaths.map((path,i)=>`import * as missing${i} from '${name}${path}'`)
  invalid.push(`import * as privateRenderer from '#ui-component'`)
  const generic=new Set(['FieldBindings','FormContextValue','FormContextProps'])
  for(const [part,roles] of Object.entries(entries)){
    valid.push(`const target_${part}:string=manifest.exports['./${part}'].types`)
    for(const key of privateNames)invalid.push(`import {${key} as private_${part}_${key}} from '${name}/${part}'`)
    for(const [key,[role]] of Object.entries(roles)){
      const label=part+'_'+key
      const alias='member_'+label
      const named=`{${key} as ${alias}} from '${name}/${part}'`
      if(role==='type'){
        valid.push(`import type ${named}`)
        invalid.push(`import {${key} as value_${label}} from '${name}/${part}'`)
      }else{
        valid.push(`import ${named}`,`const value_${label}=${alias}`)
      }
      const type=`type T_${label}=${alias}${generic.has(key)?'<{}>':''}`
      if(role==='value')invalid.push(type)
      else valid.push(type)
    }
  }
  const rejected=cwd===pinned?[]:directPrograms(valid)
  writeFileSync(file,[...valid,...invalid,...rejected].join('\n'))
  const p=ts.createProgram([file],{module:mode,target:ts.ScriptTarget.ESNext,strict:true,
    noEmit:true,types:[],verbatimModuleSyntax:true,resolveJsonModule:true})
  const checker=p.getTypeChecker(),source=p.getSourceFile(file)
  const failures=ts.getPreEmitDiagnostics(p).map(error=>{
    const message=ts.flattenDiagnosticMessageText(error.messageText,' ')
    assert.equal(error.file?.fileName,file,message)
    const line=source.getLineAndCharacterOfPosition(error.start).line
    assert.ok(line>=valid.length,valid[line]+' '+message)
    return [line-valid.length,error.code]
  })
  assert.deepEqual(failures.map(([line])=>line),[...invalid,...rejected].map((_,i)=>i))
  if(cwd!==pinned){
    assert.deepEqual(failures.slice(invalid.length).map(([,code])=>code),[2554,2554,2554,2339])
    const modules=p.getSourceFiles().map(f=>f.fileName.replaceAll('\\','/'))
    const hosts=modules.filter(file=>file.endsWith('/component.d.ts'))
    assert.equal(hosts.length,1)
    assert.ok(hosts[0].endsWith('/node_modules/'+(cwd===local?'plasma':'plasma-ui')+'/component.d.ts'))
  }
  const declarations={}
  const additions={type:0,value:0,both:0}
  for(const [i,part] of parts.entries()){
    const mod=checker.getSymbolAtLocation(source.statements[i].moduleSpecifier)
    const members=new Map(checker.getExportsOfModule(mod).map(s=>[s.name,s]))
    if(cwd!==pinned){
      if(Object.hasOwn(owners,part)){
        const expected=new Set([...Object.keys(entries[part]),...controllers,...legacyTypes[part]])
        assert.deepEqual([...members.keys()].sort(),[...expected].sort(),part)
      }
      const runtime=[]
      for(const [key,symbol] of members){
        const alias=!!(symbol.flags&ts.SymbolFlags.Alias)
        const target=alias?checker.getAliasedSymbol(symbol):symbol
        const value=!!(target.flags&ts.SymbolFlags.Value)&&!(alias&&checker.getTypeOnlyAliasDeclaration(symbol))
        if(value)runtime.push(key)
        if(!Object.hasOwn(entries[part],key)){
          const role=!value?'type':target.flags&ts.SymbolFlags.Type?'both':'value'
          additions[role]++
        }
      }
      const installed=requireAt(cwd)(name+'/'+part)
      assert.deepEqual(runtime.sort(),Object.keys(installed).sort(),part)
    }
    for(const [key,[role,path,origin]] of Object.entries(entries[part])){
      const label=part+'#'+key
      let symbol=members.get(key)
      assert.ok(symbol,label)
      if(symbol.flags&ts.SymbolFlags.Alias)symbol=checker.getAliasedSymbol(symbol)
      const declaration=symbol.declarations[0]
      if(cwd===pinned){
        assert.equal(symbol.name,origin,label)
        assert.ok(declaration.getSourceFile().fileName.replaceAll('\\','/').endsWith('/'+path),label)
      }
      assert.equal(!!(symbol.flags&ts.SymbolFlags.Type),role!=='value',label)
      assert.equal(!!(symbol.flags&ts.SymbolFlags.Value),role!=='type',label)
      const shape=declarations[label]={}
      if(role!=='value'){
        const type=checker.getDeclaredTypeOfSymbol(symbol)
        assert.ok(!(type.flags&ts.TypeFlags.Any),label)
        shape.generics=declaration.typeParameters?.map(t=>!!t.default)??[]
        if(type.isUnion())shape.literals=type.types.filter(t=>t.isLiteral()).map(t=>t.value).sort()
        shape.members=checker.getPropertiesOfType(type).filter(m=>!m.name.startsWith('__@'))
          .map(m=>m.name+(m.flags&ts.SymbolFlags.Optional?'?':'')).sort()
      }
      if(role!=='type'){
        const type=checker.getTypeOfSymbolAtLocation(symbol,declaration)
        assert.ok(!(type.flags&ts.TypeFlags.Any),label)
        shape.callable=type.getCallSignatures().length>0
        shape.constructable=type.getConstructSignatures().length>0
      }
    }
  }
  if(cwd!==pinned)assert.deepEqual(additions,{type:66,value:169,both:65})
  // Compare every inherited rejection against the pin. The local-only
  // direct signatures and their exact diagnostics were checked above.
  return {declarations,failures:failures.slice(0,invalid.length)}
}
for(const mode of [ts.ModuleKind.NodeNext,ts.ModuleKind.Preserve])test(
  'UI declarations and rejection of invalid imports in '+ts.ModuleKind[mode]+' consumers',()=>{
    const reference=consumer(pinned,mode)
    assert.equal(Object.keys(reference.declarations).length,214)
    assert.equal(Object.values(reference.declarations).filter(row=>row.members).length,109)
    for(const cwd of [local,uiOnly])assert.deepEqual(consumer(cwd,mode),reference)
  })
