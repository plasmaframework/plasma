// Exercise the public test API from a clean installation. Only the oracle
// uses a private executor, as the reference does not export a standalone run.
import assert from 'node:assert/strict'
import {after,test} from 'node:test'
import {execNpm} from './npm-command.mjs'
import {mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import ts from 'typescript'
import {chromium,firefox,webkit} from 'playwright'
import * as pinned from 'remix/test'
import {runTests} from './node_modules/@remix-run/test/dist/lib/executor.js'
import {stagePackages} from '../src/package.mjs'

const root=mkdtempSync(join(tmpdir(),'installed test context '))
after(()=>rmSync(root,{recursive:true,force:true}))
const oracle=join(import.meta.dirname,'node_modules')
const names=JSON.parse(readFileSync(new URL('./inventory.json',import.meta.url))).entries['remix/test']
const [pkg]=stagePackages(join(root,'packages'))
const consumer=join(root,'plasma')
mkdirSync(consumer)
writeFileSync(join(consumer,'package.json'),'{"type":"module","private":true}')
execNpm(['install','--offline','--install-links','--ignore-scripts','--no-audit','--no-fund','--no-update-notifier',
  '--cache',join(root,'cache'),pkg],{cwd:consumer})
const file=join(consumer,'client.mjs')
writeFileSync(file,`
  export * from 'plasma/test'
  await import('remix/test').then(()=>{throw Error('unexpected reference installation')},
    error=>{if(error.code!=='ERR_MODULE_NOT_FOUND')throw error})
`)
const local=await import(pathToFileURL(file))
const reference=join(root,'remix')
mkdirSync(reference)
symlinkSync(oracle,join(reference,'node_modules'),'dir')
for(const dep of ['playwright','playwright-core','@types','undici-types'])
  symlinkSync(join(oracle,dep),join(consumer,'node_modules',dep),'dir')

test('registration aliases, callable signatures and defaults match in the installed module',()=>{
  const extras=['createSuiteRegistry','runTests']
  assert.equal(names.length,23)
  assert.deepEqual(Object.keys(local).filter(k=>!extras.includes(k)),Object.keys(pinned))
  for(const api of [local,pinned]){
    assert.equal(api.test,api.it)
    assert.equal(api.describe,api.suite)
    assert.equal(api.before,api.beforeAll)
    assert.equal(api.after,api.afterAll)
  }
  for(const name of Object.keys(pinned)){
    const shape=fn=>[typeof fn,fn.length,Object.keys(fn).sort().map(k=>[k,typeof fn[k],fn[k].length])]
    assert.deepEqual(shape(local[name]),shape(pinned[name]),name)
  }
})

const valid=[
  'declare const t:api.TestContext',
  'const meta:api.TestMeta={skip:false,todo:"later",only:true,signal:t.signal,timeout:0}',
  'const body:api.TestFn=async t=>{await t.waitFor<number>(async()=>3)}',
  'api.it("case",meta,body)',
  'api.test.skip("skip")',
  'api.it.skip("skip",body)',
  'api.it.skip("skip","later")',
  'api.it.skip("skip","later",body)',
  'api.describe.skip("skip",()=>{})',
  'api.suite.skip("skip","later",()=>{})',
  'const opts:api.FakeTimersOptions={now:new Date()}',
  'const timers:api.FakeTimers=t.useFakeTimers(opts)',
  'const step:Promise<void>=timers.advanceAsync(2)',
  'const mock:api.MockTracker=api.mock',
  'const slot:api.MockMethodOptions={getter:true}',
  'const book={price:1}',
  'const price:api.MockProperty<typeof book,"price">=t.mock.property(book,"price",2)',
  'const info:api.MockPropertyContext<number>=price.mock',
  'const access:api.MockPropertyAccess<number>=info.accesses[0]',
  'const pool:api.RemixTestPool="forks"',
  'const config:api.RemixTestConfig={pool,coverage:{enabled:"inherit"},concurrency:"2",only:[/title/i,"fee"],playwrightConfig:{use:{locale:"en-AU"}}}',
  'const page=await t.serve({baseUrl:"http://127.0.0.1",async close(){}})',
  'await page.getByRole("button").click()',
  'declare const reason:string|undefined',
]
const invalid=[
  'api.it.skip("skip",undefined)',
  'api.test.skip("skip",reason)',
  'api.test.skip("skip",undefined,body)',
  'api.suite.skip("suite")',
  'api.before(body)',
  'const wrong:api.TestMeta={timeout:undefined}',
  'const bad:api.RemixTestPool="children"',
  'const run:api.RemixTestConfig={coverage:{enabled:"auto"}}',
  't.useFakeTimers({now:"today"})',
  'timers.advance("1")',
  't.serve({baseUrl:"/",close(){}})',
  'info.mockImplementation("text")',
  'const invalidAccess:api.MockPropertyAccess<number>={type:"read",stack:new Error(),value:1}',
  'const invalidMethod:api.MockMethodOptions={getter:"yes"}',
]
function inspect(name,module){
  const dir=join(root,name)
  const file=join(dir,'types.mts')
  writeFileSync(file,[`import * as api from '${name}/test'`,...valid,...invalid].join('\n'))
  const program=ts.createProgram([file],{
    module,moduleResolution:module===ts.ModuleKind.NodeNext?ts.ModuleResolutionKind.NodeNext:ts.ModuleResolutionKind.Bundler,
    strict:true,exactOptionalPropertyTypes:true,noEmit:true,target:ts.ScriptTarget.ESNext,
    types:['node'],typeRoots:[join(dir,'node_modules','@types')]
  })
  const checker=program.getTypeChecker()
  const specifier=checker.getSymbolAtLocation(program.getSourceFile(file).statements[0].moduleSpecifier)
  const symbols=new Map(checker.getExportsOfModule(specifier).map(s=>[s.name,s]))
  const roles=names.map(key=>{
    let symbol=symbols.get(key)
    assert.ok(symbol,key)
    if(symbol.flags&ts.SymbolFlags.Alias)symbol=checker.getAliasedSymbol(symbol)
    return [key,Boolean(symbol.flags&ts.SymbolFlags.Value),Boolean(symbol.flags&ts.SymbolFlags.Type)]
  })
  const diagnostics=ts.getPreEmitDiagnostics(program).map(error=>{
    const reason=ts.flattenDiagnosticMessageText(error.messageText,'\n')
    assert.equal(error.file?.fileName,file,reason)
    const line=error.file.getLineAndCharacterOfPosition(error.start).line-1
    assert.ok(line>=valid.length,valid[line]+' '+reason)
    return [line-valid.length,error.code]
  })
  return {roles,diagnostics}
}
for(const mode of ['NodeNext','Preserve']){
  test(mode+' public roles and strict context, registration and option contracts',()=>{
    const expected=inspect('remix',ts.ModuleKind[mode])
    assert.deepEqual(expected.roles.filter(([,value])=>value).map(([k])=>k),Object.keys(pinned))
    assert.equal(expected.roles.filter(([,,type])=>type).length,12)
    assert.deepEqual(expected.diagnostics.map(([i])=>i),invalid.map((_,i)=>i))
    assert.deepEqual(inspect('plasma',ts.ModuleKind[mode]),expected)
  })
}

const outcomes=result=>result.tests.map(t=>[t.suiteName,t.name,t.status,t.error?.message])
async function lifecycle(api,execute){
  const log=[]
  const other={value:2}
  const record=label=>()=>log.push(label)
  api.suite('all cancelled',()=>{
    api.beforeEach(record('unreachable'),{signal:AbortSignal.abort('hook')})
    api.afterEach(record('released'))
    api.it('conflict',{signal:AbortSignal.abort('test')},record('unreachable'))
    api.it('hook only',record('unreachable'))
  })
  api.describe('lifetime',()=>{
    api.before(record('before'))
    api.beforeAll(record('beforeAll'))
    api.after(record('after'))
    api.afterAll(record('afterAll'))
    for(const mode of ['cancel','deadline','finish']){
      const ctrl=new AbortController()
      api.test(mode,{signal:ctrl.signal,timeout:mode==='deadline'?25:0},async t=>{
        const clock=t.useFakeTimers({now:new Date(1000)})
        const calls=t.mock.fn()
        setTimeout(calls,20,'ready')
        const expires=AbortSignal.timeout(20)
        await clock.advanceAsync(20)
        log.push([mode,Date.now(),performance.now(),calls.mock.calls[0].arguments,expires.reason.name])
        const during=t.waitFor(()=>{throw Error('still waiting')},{timeout:3000}).catch(error=>error)
        t.after(async()=>{
          const reason=await t.waitFor(()=>log.push('unreachable')).catch(error=>error)
          const original=await during
          log.push([mode,reason.name,original===reason,reason===t.signal.reason,Date.now()>1020])
          assert.throws(()=>t.useFakeTimers(),/already finished/)
        })
        if(mode==='cancel')ctrl.abort(new Error('cancelled by caller'))
        if(mode==='deadline')await new Promise(()=>{})
      })
    }
    api.it('observed restore',t=>{
      const proxy=new Proxy({price:1},{
        defineProperty(object,key,descriptor){
          if(descriptor.value===1)t.mock.property(other,'value',3)
          return Reflect.defineProperty(object,key,descriptor)
        }
      })
      t.mock.property(proxy,'price',4)
      log.push(['during',proxy.price,other.value])
    })
    api.it('next',()=>log.push(['restored',other.value]))
    api.it('no browser',async t=>{
      await assert.rejects(t.serve({baseUrl:'http://127.0.0.1',async close(){}}),/only available in E2E/)
    })
  })
  return {results:outcomes(await execute()),log}
}

test('cancellation priority, cleanup polling identity and reentrant mock teardown',async()=>{
  const expected=await lifecycle(pinned,runTests)
  assert.equal(expected.results[0][3],'beforeEach aborted: test')
  assert.equal(expected.results[1][3],'beforeEach aborted: hook')
  assert.equal(expected.results.filter(r=>r[2]==='failed').length,4)
  assert.ok(expected.log.some(row=>row[0]==='restored'&&row[1]===2))
  assert.ok(!expected.log.includes('unreachable'))
  const api=local.createSuiteRegistry()
  assert.deepEqual(await lifecycle(api,api.runTests),expected)
})

async function pages(api,execute,host){
  const log=[]
  const slow=Promise.withResolvers()
  const opened=new Map()
  const browser={
    browserType:()=>host.browserType(),
    async newPage(options){
      const id=new URL(options.baseURL).pathname.slice(1)
      if(id==='first')await slow.promise
      const page=await host.newPage(options)
      opened.set(id,page)
      return page
    },
  }
  const snapshot=()=>log.push([...opened].filter(([,p])=>!p.isClosed()).map(([id])=>id))
  const server=id=>({baseUrl:'http://127.0.0.1/'+id,async close(){
    log.push([id,'closed',opened.get(id).isClosed()])
  }})
  api.it('two pages',async t=>{
    const pending=t.serve(server('first'))
    t.after(snapshot)
    const second=await t.serve(server('second'))
    t.after(snapshot)
    slow.resolve()
    const first=await pending
    t.after(snapshot)
    for(const page of [first,second]){
      await page.setContent('<button>Ready</button>')
      await page.getByRole('button').click()
      assert.equal(await page.evaluate(()=>navigator.language),'en-AU')
    }
  })
  const report=await execute({browser,open:false,coverage:true,
    playwrightPageOptions:{locale:'en-AU',navigationTimeout:5000,actionTimeout:5000}})
  assert.equal(report.passed,1,JSON.stringify(report.tests))
  assert.equal(host.contexts().length,0)
  return {log,coverage:report.e2eBrowserCoverageEntries?.map(entry=>new URL(entry.baseUrl).pathname)}
}

for(const engine of [chromium,firefox,webkit]){
  test(engine.name()+' t.serve registers cleanup as each page becomes ready',async()=>{
    const browser=await engine.launch({executablePath:process.env[engine.name().toUpperCase()]||undefined})
    try{
      const expected=await pages(pinned,runTests,browser)
      assert.deepEqual(expected.log,[['second','first'],['second','closed',true],['first'],['first','closed',true],[]])
      assert.deepEqual(expected.coverage,engine===chromium?['/second','/first']:undefined)
      const api=local.createSuiteRegistry()
      assert.deepEqual(await pages(api,api.runTests,browser),expected)
    }finally{await browser.close()}
  })
}

// Plasma acquires ownership before startup, also releasing partial fixtures
// when Playwright fails. The reference only registers completed pages.
for(const stage of ['page','coverage']){
  test('failed '+stage+' startup releases every acquired resource and preserves cleanup failures',async()=>{
    const events=[]
    const api=local.createSuiteRegistry()
    const browser={
      browserType:()=>chromium,
      async newPage(){
        if(stage==='page')throw Error('page startup')
        return {
          coverage:{async startJSCoverage(){throw Error('coverage startup')}},
          async close(){events.push('page');throw Error('page close')},
        }
      },
    }
    api.it('open',t=>t.serve({
      baseUrl:'http://127.0.0.1',
      async close(){events.push('server');throw Error('server close')},
    }))
    const report=await api.runTests({browser,open:true,coverage:true,playwrightPageOptions:{}})
    assert.deepEqual(events,stage==='page'?['server']:['page','server'])
    assert.equal(report.failed,1)
    assert.equal(report.tests[0].error.message,stage==='page'?
      'page startup\ncleanup failed: server close':
      'coverage startup\ncleanup failed: page close\nserver close')
    assert.equal(report.e2eBrowserCoverageEntries,undefined)
  })
}
