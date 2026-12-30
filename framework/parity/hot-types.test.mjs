import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import ts from 'typescript'

const inputs=[
  'import.meta.hot?.accept()',
  'import.meta.hot?.accept(async mod=>{const tag:"Module"=mod[Symbol.toStringTag]})',
  'import.meta.hot?.accept("./a",mod=>{const n:unknown=mod.view})',
  'import.meta.hot?.accept(["./a","./b"] as const,mods=>{mods[1]?.view})',
  'import.meta.hot?.dispose(data=>{data.counter=1})',
  'import.meta.hot?.invalidate("declined")',
  'import.meta.hot?.on("change",async value=>{if(typeof value==="number")value.toFixed()})',
  'import.meta.hot?.data.local',
  'import.meta.hot?.accept("./a")',
  'import.meta.hot?.accept([])',
  'import.meta.hot.accept()',
  'import.meta.hot=undefined',
  'import.meta.hot!.data={}',
  'import.meta.hot?.accept(mod=>{mod.value=2})',
  'import.meta.hot?.accept(50)',
  'import.meta.hot?.accept(["x",5])',
  'import.meta.hot?.invalidate(false)',
  'import.meta.hot?.dispose((data:string)=>{})',
  'import.meta.hot?.on("event",e=>{e.x})',
  'import.meta.hot?.accept(["a"],items=>{items[0].id})'
]
function diagnostics(path){
  const entry=fileURLToPath(new URL('./example.mts',import.meta.url))
  const code=inputs.join(';\n')
  const opts={noEmit:true,skipLibCheck:true,strict:true,types:[],target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.NodeNext}
  const host=ts.createCompilerHost(opts)
  const load=host.getSourceFile.bind(host)
  host.getSourceFile=(source,...args)=>source===entry?ts.createSourceFile(source,code,{languageVersion:opts.target,impliedNodeFormat:ts.ModuleKind.ESNext},true):load(source,...args)
  const declarations=fileURLToPath(new URL(path,import.meta.url))
  const program=ts.createProgram([entry,declarations],opts,host)
  assert.ok(program.getSourceFile(declarations))
  return program.getSemanticDiagnostics().map(d=>[d.file.getLineAndCharacterOfPosition(d.start).line,d.code])
}
test('the supervised import.meta.hot contract narrows callback values and protects module exports',()=>{
  const expected=diagnostics('./node_modules/@remix-run/node-hmr/dist/types.d.ts')
  assert.deepEqual([...new Set(expected.map(row=>row[0]))],Array.from({length:10},(_,i)=>i+10))
  assert.deepEqual(diagnostics('../src/node-hmr.d.ts'),expected)
  const assets=diagnostics('./node_modules/@remix-run/assets/dist/types/hmr.d.ts')
  assert.deepEqual(assets,expected)
  assert.deepEqual(diagnostics('../src/asset-hot.d.ts'),assets)
})
