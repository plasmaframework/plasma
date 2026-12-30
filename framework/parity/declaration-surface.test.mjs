// Check the declarations as two independent NodeNext consumers. Comparing
// types from one shared program would confuse private classes and symbols
// belonging to separate installs. Domain-specific tests still check actual
// calls, generic inference, runtime semantics and intentional extensions.
import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {test} from 'node:test'
import ts from 'typescript'
import contracts from './export-contracts.json' with {type:'json'}
import {here,local,pinned} from './ui-fixture.mjs'

function inspect(dir){
  const imports=[],entries=[]
  for(const [path,api] of Object.entries(contracts)){
    const source=dir===pinned?path:path.replace(/^remix(?=\/|$)/,'plasma').replace('@remix-run/ui/','plasma-ui/')
    const names=Object.entries(api).map(([name,[kind]])=>{
      entries.push({name:path+'#'+name,kind})
      return (kind==='type'?'type ':'')+name+' as Export'+entries.length
    })
    imports.push('import {'+names.join(',')+'} from '+JSON.stringify(source))
  }
  const file=join(dir,'public-api.mts')
  writeFileSync(file,imports.join('\n'))
  const program=ts.createProgram([file],{
    module:ts.ModuleKind.NodeNext,target:ts.ScriptTarget.ESNext,strict:true,
    verbatimModuleSyntax:true,noUncheckedIndexedAccess:true,noEmit:true,
    types:['node'],typeRoots:[join(here,'node_modules/@types')],
    paths:{
      playwright:[join(here,'node_modules/playwright/index.d.ts')],
      'playwright/test':[join(here,'node_modules/playwright/test.d.ts')]
    }
  })
  const diagnostics=ts.getPreEmitDiagnostics(program)
  assert.deepEqual(diagnostics.map(d=>[d.file?.fileName,d.code,ts.flattenDiagnosticMessageText(d.messageText,' ')]),[])
  const checker=program.getTypeChecker(),input=program.getSourceFile(file)
  const primitives={
    undefined:checker.getUndefinedType(),null:checker.getNullType(),boolean:checker.getBooleanType(),
    string:checker.getStringType(),number:checker.getNumberType(),bigint:checker.getBigIntType()
  }
  function shape(type){
    const accepts=Object.keys(primitives).filter(k=>checker.isTypeAssignableTo(primitives[k],type))
    return {accepts,any:!!(type.flags&ts.TypeFlags.Any),never:!!(type.flags&ts.TypeFlags.Never),
      callable:!!type.getCallSignatures().length,constructable:!!type.getConstructSignatures().length}
  }
  function describe(type){
    const members=new Map()
    for(const member of type.getProperties()){
      if(member.name.startsWith('#')||member.name.startsWith('__@'))continue
      if(member.declarations?.some(d=>ts.getCombinedModifierFlags(d)&(ts.ModifierFlags.Private|ts.ModifierFlags.Protected)))continue
      const value=checker.getTypeOfSymbolAtLocation(member,input)
      members.set(member.name,{optional:!!(member.flags&ts.SymbolFlags.Optional),...shape(value)})
    }
    return {...shape(type),members}
  }
  const rows=new Map()
  let i=0
  for(const statement of input.statements){
    for(const specifier of statement.importClause.namedBindings.elements){
      const {name,kind}=entries[i++]
      const target=checker.getAliasedSymbol(checker.getSymbolAtLocation(specifier.name))
      if(kind!=='value'){
        assert.ok(target.flags&ts.SymbolFlags.Type,name)
        const params=target.declarations.find(d=>d.typeParameters)?.typeParameters??[]
        rows.set(name+' type',{...describe(checker.getDeclaredTypeOfSymbol(target)),
          required:params.filter(p=>!p.default).length,arity:params.length})
      }
      if(kind!=='type'){
        assert.ok(target.flags&ts.SymbolFlags.Value,name)
        rows.set(name+' value',describe(checker.getTypeOfSymbolAtLocation(target,input)))
      }
    }
  }
  assert.equal(i,1230)
  return rows
}

test('installed declarations preserve public members, primitive inputs and generic arities',()=>{
  const expected=inspect(pinned),actual=inspect(local)
  assert.equal(expected.size,754+590)
  assert.equal(actual.size,expected.size)
  for(const [name,{members,arity,...shape}] of expected){
    const {members:own,arity:count,...candidate}=actual.get(name)
    // Plasma requires explicit database configuration. The pinned pg
    // constructor also permits selecting a pool through the environment.
    if(name==='remix/data-table/postgres#PostgresDatabaseInput type'){
      assert.deepEqual(shape.accepts,['undefined'])
      assert.deepEqual(candidate,{...shape,accepts:[]},name)
    }else assert.deepEqual(candidate,shape,name)
    if(arity!=null)assert.ok(count>=arity,name)
    for(const [key,member] of members){
      assert.deepEqual(own.get(key),member,name+'.'+key)
    }
  }
})
