// Compile the same application against a fresh package and the pinned test
// declarations. Only Playwright and the host types are visible to Plasma.
import assert from 'node:assert/strict'
import {after,test} from 'node:test'
import {mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import ts from 'typescript'
import {stagePackages} from '../src/package.mjs'

const root=mkdtempSync(join(tmpdir(),'test API types '))
after(()=>rmSync(root,{recursive:true,force:true}))
const oracle=join(import.meta.dirname,'node_modules')
for(const name of ['remix','plasma']){
  const dir=join(root,name)
  mkdirSync(dir)
  const modules=join(dir,'node_modules')
  if(name==='remix')symlinkSync(oracle,modules,'dir')
  else {
    stagePackages(modules)
    for(const dependency of ['playwright','playwright-core','@types','undici-types'])
      symlinkSync(join(oracle,dependency),join(modules,dependency),'dir')
  }
}

const accepted=[
  'declare const t: TestContext',
  'const loaded:number=await t.waitFor<number>(async()=>7)',
  'const promise:Promise<string>=t.waitFor(()=>Promise.resolve("ok"))',
  'declare const thenable:PromiseLike<{ready:true}>',
  'const ready:true=(await t.waitFor<{ready:true}>(()=>thenable)).ready',
  'const log:string[]=[]',
  't.after(()=>log.push("closed"))',
  't.after(async()=>log.push("saved"))',
  't.signal=new AbortController().signal',
  't.mock=mock',
  'const tracker:MockTracker=t.mock',
  'const echo=tracker.fn(<T,>(item:T)=>item)',
  'const typed:{id:number}=echo({id:2})',
  'const bare:boolean=mock.fn()()',
  'declare const store:{load?:(id:number)=>string,count:number,read(id:number):number}',
  'mock.method(store,"load",()=> "result")',
  'mock.method(store,"count",()=>2)',
  'const method=mock.method(store,"read",id=>id.toFixed())',
  'method.mock.mockImplementation(id=>id+1)',
  'method.mock.mockImplementationOnce(id=>id+2,4)',
  'method("query")',
  'const args:string=method.mock.calls[0].arguments[0]',
  'mock.method(store,"read",()=>undefined)',
  'declare const api:{overloaded(id:number):string;overloaded(name:string):number}',
  'mock.method(api,"overloaded",(id:number)=>id.toString())',
  'const read=mock.getter(store,"count")',
  'const value:number=read()',
  'const write=mock.method(store,"count",v=>Promise.resolve(v),{setter:true})',
  'write(1)',
  'const property=mock.property(store,"count",undefined)',
  'const accessed:number=property.mock.accesses[0].value',
  'it.skip("later")',
  'it("body",async context=>{await context.waitFor(()=>0)})',
]
const rejected=[
  't.waitFor<number>(async()=>"wrong")',
  't.waitFor(()=>true,{interval:"now"})',
  't.after((count:number)=>count)',
  't.signal=true',
  't.mock={}',
  'echo.mock.mockImplementation((id:number)=>id)',
  'method.mock.mockImplementation((id:number)=>id.toString())',
  'method.mock.mockImplementationOnce((id:string)=>1)',
  'mock.method(store,"not-a-key")',
  'mock.method(store,"count",()=>1,{getter:true,setter:true})',
  'read.mock.mockImplementation(()=>"wrong")',
  'write("bad")',
  'property.mock.mockImplementation("bad")',
  'property.mock.accesses=[]',
  'it("nothing",()=>3)',
]
function diagnostics(name,module){
  const rootDir=join(root,name)
  const source=join(rootDir,'test.mts')
  writeFileSync(source,[
    `import {it,mock,type TestContext,type MockTracker} from '${name}/test'`,
    ...accepted,...rejected
  ].join('\n'))
  const program=ts.createProgram([source],{
    module, moduleResolution:module===ts.ModuleKind.NodeNext?ts.ModuleResolutionKind.NodeNext:ts.ModuleResolutionKind.Bundler,
    target:ts.ScriptTarget.ESNext,strict:true,noEmit:true,
    types:['node'],typeRoots:[join(rootDir,'node_modules','@types')]
  })
  return ts.getPreEmitDiagnostics(program).map(error=>{
    const reason=ts.flattenDiagnosticMessageText(error.messageText,'\n')
    assert.equal(error.file?.fileName,source,reason)
    const line=error.file.getLineAndCharacterOfPosition(error.start).line-1
    assert.ok(line>=accepted.length,accepted[line]+' '+reason)
    return [line-accepted.length,error.code]
  })
}
for(const mode of ['NodeNext','Preserve']){
  test(mode+' test callbacks, generic mocks, accessors and replacement overloads',()=>{
    const expected=diagnostics('remix',ts.ModuleKind[mode])
    assert.deepEqual([...new Set(expected.map(([i])=>i))],rejected.map((_,i)=>i))
    assert.deepEqual(diagnostics('plasma',ts.ModuleKind[mode]),expected)
  })
}

// Force two worker contexts to overlap. One body rejects while the other
// succeeds. Both must restore their methods before the next test runs.
function concurrent(name,pool){
  const cwd=join(root,name,pool)
  mkdirSync(cwd)
  writeFileSync(join(cwd,'package.json'),'{"type":"module"}')
  writeFileSync(join(cwd,'run.mjs'),`
    import {runRemixTest} from '${name}/test/cli'
    process.exitCode=await runRemixTest({pool:'${pool}',concurrency:2,reporter:'tap'})
  `)
  for(const i of [0,1]){
    writeFileSync(join(cwd,i+'.test.ts'),`
      import {it} from '${name}/test'
      import {existsSync,writeFileSync} from 'node:fs'
      const data={read(){return 'plain'}}
      const log=[]
      it('use ${i}',async t=>{
        const state=t.mock.property(data,'read',()=> 'property ${i}')
        t.mock.method(data,'read',()=> 'spy ${i}')
        t.after(()=>{
          log.push(data.read())
          log.push(state.mock.accesses.map(entry=>entry.type))
        })
        writeFileSync('${i}.ready','')
        await t.waitFor(()=>{
          if(!existsSync('${1-i}.ready'))throw Error('other worker has not started')
        },{interval:5,timeout:5000})
        log.push(data.read())
        if(${i}===1)throw Error('expected body failure')
      })
      it('restored ${i}',()=>{
        log.push(data.read())
        writeFileSync('${i}.json',JSON.stringify(log))
      })
    `)
  }
  const result=spawnSync(process.execPath,['run.mjs'],{
    cwd,encoding:'utf8',timeout:15000,env:{...process.env,NO_COLOR:'1'}
  })
  assert.ifError(result.error)
  assert.equal(result.status,1,result.stdout+result.stderr)
  assert.match(result.stdout,/expected body failure/)
  assert.match(result.stdout,/1\.\.4/)
  return [0,1].map(i=>JSON.parse(readFileSync(join(cwd,i+'.json'),'utf8')))
}
for(const pool of ['forks','threads']){
  test(pool+' concurrent installed contexts restore observers after success and failure',()=>{
    const expected=concurrent('remix',pool)
    for(const i of [0,1])assert.deepEqual(expected[i],[
      'spy '+i,'property '+i,['get','set','get','set','get'],'plain'
    ])
    assert.deepEqual(concurrent('plasma',pool),expected)
  })
}
