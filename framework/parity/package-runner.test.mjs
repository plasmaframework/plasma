// Exercise the packed ESM entry from a consumer outside the reference tree.
import {after, before, test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync, spawn, spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {pathToFileURL} from 'node:url'
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import ts from 'typescript'
import {execNpm} from './npm-command.mjs'
import {stagePackages} from '../src/package.mjs'

const root = mkdtempSync(join(tmpdir(), 'plasma test consumer '))
const pinned = mkdtempSync(join(import.meta.dirname, '.runner-reference-'))
const local = join(root, 'consumer')
const packages = join(root, 'packages')
const modules = join(local, 'node_modules')
const oracleModules = join(import.meta.dirname, 'node_modules')
const put = (cwd, file, source) => writeFileSync(join(cwd, file), source)
const read = path => readFileSync(path, 'utf8')
const env = {...process.env, NO_COLOR: '1', CI: 'false'}
for (const name of ['NODE_ENV', 'NODE_PATH', 'FORCE_COLOR', 'NODE_OPTIONS']) delete env[name]
after(() => {
  rmSync(root, {recursive:true, force:true})
  rmSync(pinned, {recursive:true, force:true})
})
before(() => {
  mkdirSync(local)
  for (const cwd of [local, pinned]) {
    put(cwd, 'package.json', '{"type":"module","private":true}')
    mkdirSync(join(cwd, 'suite'))
  }
  const [pkg] = stagePackages(packages)
  execNpm(['install', '--offline', '--ignore-scripts', '--install-links',
    '--no-audit', '--no-fund', '--no-update-notifier', '--cache', join(root,'cache'), pkg], {cwd:local})
  assert.ok(!existsSync(join(modules, 'remix')))
  assert.ok(!existsSync(join(modules, '@remix-run')))
  for (const cwd of [local, pinned]) {
    const api = (cwd===local ? 'plasma' : 'remix') + '/test'
    const dir = join(cwd, 'suite')
    // Only the project CLI should attempt to read this.
    put(dir, 'plasma.json', 'invalid configuration')
    put(dir, 'setup.mjs', `
      import {appendFileSync} from 'node:fs'
      export function globalSetup() {
        appendFileSync('trace', 'setup:'+arguments.length+':'+process.env.NODE_ENV+'\\n')
        process.env.SET_UP = 'ready'
      }
      export function globalTeardown(){appendFileSync('trace', 'teardown\\n')}
    `)
    put(dir, 'album.test.ts', `
      import {it, describe} from '${api}'
      import {appendFileSync} from 'node:fs'
      import {isMainThread} from 'node:worker_threads'
      if ((await import('${api}')).it !== it) throw Error('registry mismatch')
      describe('Album', () => {
        it('reads', () => {
          const pool: string = isMainThread ? 'forks' : 'threads'
          appendFileSync('trace', [pool, process.env.NODE_ENV, process.env.SET_UP].join(':')+'\\n')
        })
        it('edits', () => appendFileSync('trace', 'edit\\n'))
        it.skip('later', 'not released')
      })
    `)
    put(dir, 'negative.case.mjs', `
      import {it} from '${api}'
      it('broken', () => {throw Object.assign(Error('bad album'), {stack:'Error: bad album\\n    at fixed (album.js:4:9)'})})
    `)
    put(dir, 'extra.test.mjs', "throw Error('unexpected JS default')")
    put(dir, 'failed-setup.mjs', `
      export function globalSetup(){throw Object.assign(Error('setup failed'),{stack:'Error: setup failed'})}
    `)
  }
})

function exercise(cwd, options, environment = {}, worker = false) {
  const api = cwd === local ? 'plasma/test/cli' :
    existsSync(join(cwd,'suite/driver.mjs'))?'./suite/driver.mjs':'remix/test/cli'
  put(cwd, 'suite/trace', '')
  put(cwd, 'run.mjs', `
    import {Server} from 'node:http'
    import {runRemixTest, remixTestPools} from '${api}'
    const listen=Server.prototype.listen
    Server.prototype.listen=function(port,...args){
      if(port===0&&typeof args[0]==='function')args.unshift('127.0.0.1')
      return listen.call(this,port,...args)
    }
    const initial = process.cwd()
    const listeners = () => ['SIGINT','SIGTERM'].map(s=>process.listenerCount(s)).join(':')
    const count = listeners()
    let result
    try {
      result = {code:await runRemixTest({cwd:'suite', ${options}})}
    } catch (error) {
      result = {error:error.message}
    }
    if(initial!==process.cwd()||listeners()!==count)throw Error('host state leaked')
    console.log('END '+JSON.stringify({result, pools:remixTestPools}))
  `)
  if(worker)put(cwd,'host.mjs',`
    import {Worker} from 'node:worker_threads'
    new Worker(new URL('./run.mjs',import.meta.url))
  `)
  const child = spawnSync(process.execPath, [worker?'host.mjs':'run.mjs'], {
    cwd, encoding:'utf8', timeout:15000, env:{...env,...environment}
  })
  assert.ifError(child.error)
  assert.equal(child.status, 0, child.stderr)
  const index = child.stdout.lastIndexOf('END ')
  assert.ok(index>=0, child.stdout)
  const {result,pools} = JSON.parse(child.stdout.slice(index+4))
  assert.deepEqual(pools, ['forks','threads'])
  return {
    result, trace:read(join(cwd,'suite/trace')),
    stdout:child.stdout.slice(0,index).replaceAll(/\(\d+\.\d{2}ms\)/g,'(ms)').replaceAll(/duration_ms \d+\.\d+/g,'duration_ms TIME'),
    stderr:child.stderr
  }
}

for (const pool of ['forks','threads']) {
  test(pool+' abandoned waitFor is cancelled without failing the next test',()=>{
    for(const cwd of [local,pinned]){
      const api=(cwd===local?'plasma':'remix')+'/test'
      put(cwd,'suite/poll.mjs',`
        import {it} from '${api}'
        import {appendFileSync} from 'node:fs'
        const record=value=>appendFileSync('trace',value+'\\n')
        it('abandons a wait',t=>{
          void t.waitFor(()=>{throw Error('still pending')})
          t.after(()=>{void t.waitFor(()=>record('too late'))})
        })
        it('preserves the last failure only when one was thrown',async t=>{
          for(const condition of [()=>new Promise(()=>{}),()=>{throw undefined},()=>{throw Error('busy')}]){
            try{await t.waitFor(condition,{timeout:12})}
            catch(error){record([error.message,Object.hasOwn(error,'cause'),error.cause?.message].join('/'))}
          }
        })
      `)
    }
    const opts=`pool:'${pool}',glob:{test:'poll.mjs'},reporter:'dot'`
    const expected=exercise(pinned,opts)
    assert.deepEqual(expected.result,{code:0})
    assert.equal(expected.trace,'waitFor() timed out/false/\nwaitFor() timed out/true/\nwaitFor() timed out/true/busy\n')
    assert.deepEqual(exercise(local,opts),expected)
  })
  test(pool+' installed server registry, setup, regular expressions and discovery defaults', () => {
    const opts = `pool:'${pool}', setup:'setup.mjs', only:[/reads$/i], concurrency:'1', quiet:true`
    const expected = exercise(pinned,opts)
    assert.deepEqual(expected.result,{code:0})
    assert.equal(expected.trace,'setup:0:test\n'+pool+':test:ready\nteardown\n')
    assert.deepEqual(exercise(local,opts),expected)
  })
}
for (const [label,options,status] of [
  ['default selection', '', 0],
  ['CI reporter', 'coverage:{enabled:"inherit", lines:"ignored"}', 0],
  ['comma-separated types', 'type:"server, browser", only:"edits", reporter:"dot"', 0],
  ['unknown reporter uses spec', 'reporter:"other"', 0],
  ['failed case', 'glob:{test:"*.case.mjs"}, reporter:"tap"', 1],
  ['missing pattern', 'glob:{test:["none.ts","never.ts"]},setup:"setup.mjs"', 1],
  ['empty union', 'glob:{test:[]}', 1],
  ['empty selection in watch mode', 'watch:true,glob:{test:"missing*.ts"}', 1],
  ['excluded file', 'glob:{exclude:"**/album.test.ts"}', 1],
  ['no types', 'type:[]', 1],
  ['unknown type', 'type:"other"', 1],
  ['no page runner', 'type:"browser, e2e"', 1],
  ['failed setup', 'setup:"failed-setup.mjs"', 1],
  ['invalid pool', 'pool:"other"'],
  ['invalid concurrency', 'concurrency:"1.1"'],
  ['invalid filter', 'only:"/missing[/"'],
  ['invalid coverage threshold', 'coverage:{lines:"always"}'],
]) {
  test('structured options match the installed reference for '+label, () => {
    const environment = label==='CI reporter' ? {CI:'true',NODE_ENV:'custom'} : {}
    const expected = exercise(pinned,options,environment)
    if(status==null)assert.ok(expected.result.error)
    else assert.deepEqual(expected.result,{code:status})
    assert.deepEqual(exercise(local,options,environment),expected)
  })
}


// Only link named, locked development tools. The package under test is a
// real installed copy and no Remix package is visible to the consumer.
function tools(t, names) {
  for(const name of names){
    const path = join(modules,name)
    if(name.startsWith('@'))mkdirSync(join(modules,name.split('/')[0]),{recursive:true})
    symlinkSync(join(oracleModules,name),path,'dir')
    t.after(()=>rmSync(path,{force:true}))
  }
}

test('optional peers are explicit and helpers stay private', () => {
  const pkg = JSON.parse(read(join(modules,'plasma/package.json')))
  assert.equal(pkg.dependencies,undefined)
  for(const name of ['oxc-transform','get-tsconfig','playwright','esbuild','jsonc-parser',
    'istanbul-lib-coverage','istanbul-lib-report','istanbul-reports','v8-to-istanbul']){
    assert.ok(pkg.peerDependencies[name],name)
    assert.equal(pkg.peerDependenciesMeta[name].optional,true,name)
    assert.equal(existsSync(join(modules,name)),false,name)
  }
  execFileSync(process.execPath,['--input-type=module','-e',`
    import assert from 'node:assert/strict'
    for(const key of ['test-cli.mjs','test-coverage.mjs','load-module.mjs','test.js']){
      await assert.rejects(import('plasma/'+key),{code:'ERR_PACKAGE_PATH_NOT_EXPORTED'})
    }
    await assert.rejects(import('remix/test'),{code:'ERR_MODULE_NOT_FOUND'})
    const {runPlasmaTest,plasmaTestPools,remixTestPools} = await import('plasma/test/cli')
    assert.equal(plasmaTestPools,remixTestPools)
    assert.equal(await runPlasmaTest({paths:['suite/album.test.ts'],json:true}),0)
    for(const lines of [-1,125.5]){
      await assert.rejects(runPlasmaTest({coverage:{lines},paths:['suite/album.test.ts']}),
        {message:'Expected coverage.lines between 0 and 100'})
    }
  `],{cwd:local,env})
})

function diagnostics(cwd) {
  const api = cwd === local ? 'plasma/test' : 'remix/test'
  const file = join(cwd,'check.mts')
  const lines = [
    `import type {RemixTestConfig as Config,RemixTestPool as Pool} from '${api}'`,
    `import {runRemixTest,remixTestPools,type RunRemixTestOptions,type RemixTestConfig,type RemixTestPool} from '${api}/cli'`,
    "const pool:Pool=remixTestPools[0]",
    "const other:RemixTestPool='parallel'",
    "const value:Config={only:[/title/i,'save'],type:'server, browser',concurrency:'2',pool}",
    "const config:RemixTestConfig={...value,coverage:{enabled:'inherit',lines:'93.2',branches:20,exclude:['vendor']}}",
    "const options:RunRemixTestOptions={...config,cwd:'.',playwrightConfig:{projects:[{name:'tiny',use:{browserName:'firefox',viewport:{width:10,height:12}}}]}}",
    "const number:Promise<number>=runRemixTest(options)",
    "runRemixTest({glob:{browser:['a','b'],test:'*.test.ts'},project:'a,b',reporter:'custom'})",
    "runRemixTest({coverage:{enabled:'other'}})",
    "runRemixTest({glob:{exclude:[true]}})",
    "runRemixTest({browser:{open:'yes'}})",
    "runRemixTest({only:[1]})",
    "runRemixTest({cwd:42})",
    "runRemixTest({playwrightConfig:{use:{browserName:'other'}}})",
    "remixTestPools[0]='threads'",
    "runRemixTest({paths:['a']})",
    "runRemixTest({coverage:true,setup:'./test.ts',type:[],pool:'forks',quiet:true,watch:false})",
    ...(cwd===local?[
      "const session:RunRemixTestOptions={coverage:{retain:true,branches:100}}",
      "runRemixTest(session)",
      "// @ts-expect-error opt-in retention requires a boolean",
      "runRemixTest({coverage:{retain:'yes'}})",
    ]:[]),
  ]
  put(cwd,'check.mts',lines.join('\n'))
  const opts = {module:ts.ModuleKind.NodeNext,target:ts.ScriptTarget.ESNext,strict:true,
    noEmit:true,skipLibCheck:cwd===pinned,types:['node'],
    typeRoots:[join(cwd===pinned?oracleModules:modules,'@types')]}
  const program = ts.createProgram([file],opts)
  return ts.getPreEmitDiagnostics(program).map(d=>{
    if(d.file?.fileName!==file)throw Error(ts.flattenDiagnosticMessageText(d.messageText,'\n'))
    return [d.file.getLineAndCharacterOfPosition(d.start).line,d.code]
  })
}
test('installed declarations preserve type-only exports, valid values and diagnostics', t => {
  tools(t,['playwright','playwright-core','@types/node','undici-types'])
  const expected = diagnostics(pinned)
  assert.deepEqual(expected.map(([line])=>line),[3,9,10,11,12,13,14,15,16])
  assert.deepEqual(diagnostics(local),expected)
})

for(const pool of ['forks','threads']){
  test(pool+' optional TSX entry, setup, static and dynamic imports share one installed registry', t => {
    tools(t,['oxc-transform','get-tsconfig'])
    for(const cwd of [local,pinned]) {
      const api=cwd===local?'plasma/test':'remix/test'
      const dir=join(cwd,'suite')
      put(dir,'tsconfig.json','{"compilerOptions":{"jsx":"react","jsxFactory":"tag"}}')
      put(dir,'view.tsx',`
        import {it} from '${api}'
        export {it}
        export enum Count {One = 1}
        const tag=(name:string,attrs:unknown,body:string)=>name+':'+body
        export const value=<h2>Album</h2>
      `)
      put(dir,'hooks.ts',`
        export function globalSetup(){process.env.MARK = 'ready'}
        export function globalTeardown(){delete process.env.MARK}
      `)
      put(dir,'row.case.tsx',`
        import {it} from '${api}'
        import {it as other, value, Count} from './view.tsx'
        import {appendFileSync} from 'node:fs'
        import assert from 'node:assert/strict'
        it('single registry', async () => {
          assert.equal(other,it)
          assert.equal(other,(await import('./view.tsx')).it)
          appendFileSync('trace',[value,Count.One,process.env.MARK].join('/'))
        })
      `)
    }
    const opts=`pool:'${pool}',glob:{test:'row.case.tsx'},setup:'hooks.ts'`
    const expected=exercise(pinned,opts)
    assert.deepEqual(expected.result,{code:0},expected.stdout)
    assert.equal(expected.trace,'h2:Album/1/ready')
    assert.deepEqual(exercise(local,opts),expected)
  })
}


test('explicit structured discovery includes CommonJS and named hidden directories inside the project',()=>{
  for(const cwd of [local,pinned]){
    const api=(cwd===local?'plasma':'remix')+'/test'
    mkdirSync(join(cwd,'suite','.checks'))
    for(const file of ['explicit.cjs','explicit.cts','.checks/one.case.ts']){
      const imports=file.endsWith('.ts')?
        "import {it} from '"+api+"';import {appendFileSync} from 'node:fs'":
        "const {it}=require('"+api+"'),{appendFileSync}=require('node:fs')"
      put(cwd,'suite/'+file,imports+";it('file',()=>appendFileSync('trace','"+file+"\\n'))")
    }
  }
  for(const pool of ['threads','forks']){
    const opts=`pool:'${pool}',concurrency:1,glob:{test:['explicit.cjs','explicit.cts','.checks/one.case.ts']},reporter:'dot'`
    const expected=exercise(pinned,opts)
    assert.deepEqual(expected.result,{code:0},expected.stderr+expected.stdout)
    assert.equal(expected.trace,'explicit.cjs\nexplicit.cts\n.checks/one.case.ts\n')
    assert.deepEqual(exercise(local,opts),expected)
  }
})

test('structured coverage scopes server input to TypeScript and keeps observations before load failures', t=>{
  tools(t,['esbuild','get-tsconfig','istanbul-lib-coverage','istanbul-lib-report','istanbul-reports','v8-to-istanbul'])
  for(const cwd of [local,pinned]){
    const api=(cwd===local?'plasma':'remix')+'/test'
    for(const ext of ['js','ts']){
      put(cwd,'suite/category.'+ext,"export function title(yes){\n  if(yes)return 'selected'\n  return 'other'\n}\n")
    }
    put(cwd,'suite/js-only.ts',`
      import {it} from '${api}'
      import {title} from './category.js'
      it('works',()=>{if(title(true)!=='selected')throw Error('wrong')})
    `)
    put(cwd,'suite/broken-load.ts',`
      import {title} from './category.ts'
      throw Object.assign(Error(title(true)),{stack:'Error: selected\\n    at fixed (library.ts:4:9)'})
    `)
    put(cwd,'suite/thrown-value.ts',`
      import {title} from './category.ts'
      const selected=title(true)
      throw {message:3n,stack:{},toString(){return selected}}
    `)
  }
  for(const pool of ['forks','threads']){
    for(const entry of ['js-only','broken-load','thrown-value']){
      const dir='scope-'+pool+'-'+entry
      const opts=`pool:'${pool}',glob:{test:'${entry}.ts'},reporter:'files',coverage:{dir:'${dir}',branches:100}`
      const expected=exercise(pinned,opts)
      const actual=exercise(local,opts)
      assert.deepEqual(expected.result,{code:Number(entry!=='js-only')},expected.stdout+expected.stderr)
      if(entry==='js-only'){
        assert.match(expected.stdout+expected.stderr,/No coverage data collected/)
        assert.deepEqual(actual,expected)
      }else{
        for(const run of [expected,actual]){
          assert.equal(run.result.code,1)
          assert.match(run.stdout+run.stderr,/selected/)
          assert.match(run.stdout+run.stderr,/Coverage threshold not met/)
        }
        const data=cwd=>read(join(cwd,'suite',dir,'lcov.info'))
        assert.match(data(pinned),/FNDA:1,title/)
        assert.equal(data(local),data(pinned))
      }
    }
  }
})

test('coverage-enabled installed workers share the installed registry and report actual branch failures', t=>{
  tools(t,['esbuild','get-tsconfig','istanbul-lib-coverage','istanbul-lib-report','istanbul-reports','v8-to-istanbul'])
  for (const cwd of [local,pinned]){
    put(cwd,'suite/labels.ts',`export function label(yes:boolean){
  if (yes) {
    return 'Featured'
  }
  return 'Unlisted'
}
`)
    put(cwd,'suite/labels.case.ts',`
      import {it} from '${cwd===local?'plasma':'remix'}/test'
      import {label} from './labels.ts'
      it('selects a label',()=>{if (label(true)!=='Featured') throw Error('wrong label')})
    `)
  }
  for (const [pool,threshold] of [['forks',0],['threads',100],['threads',-1],['forks',125.5]]){
    const dir=pool+'-'+threshold
    const opts=`pool:'${pool}',glob:{test:'labels.case.ts'},reporter:'files',coverage:{dir:'${dir}',include:'labels.ts',branches:'${threshold}'}`
    const expected=exercise(pinned,opts)
    assert.deepEqual(expected.result,{code:Number(threshold>0)},expected.stdout+expected.stderr)
    assert.deepEqual(exercise(local,opts),expected)
    if(threshold>0)assert.ok(expected.stderr.includes('Coverage threshold not met (branches ')&&expected.stderr.includes('< '+threshold+'%)'))
    else assert.equal(expected.stderr,'')
    const data=cwd=>read(join(cwd,'suite',dir,'lcov.info'))
    assert.match(data(pinned),/FNDA:1,label/)
    assert.equal(data(local),data(pinned))
  }
})


test('missing optional dependencies fail explicitly before executing a suite', () => {
  put(local,'suite/missing.case.tsx',"throw Error('should not execute')")
  const tsx=exercise(local,"glob:{test:'missing.case.tsx'}")
  assert.deepEqual(tsx.result,{code:1})
  assert.match(tsx.stdout,/JSX and TSX require get-tsconfig and oxc-transform/)
  const browser=exercise(local,"type:'e2e',glob:{test:'missing.case.tsx',e2e:'missing.case.tsx'}")
  assert.deepEqual(browser.result,{code:1})
  assert.match(browser.stderr,/Playwright is required to run browser and E2E tests/)
  assert.equal(browser.trace,'')
})

function browserTools(t){
  tools(t,['playwright','esbuild'])
  // The published harness resolves browser scripts below its own cwd.
  const root=join(pinned,'suite')
  const deps=join(root,'node_modules')
  for(const pkg of ['remix','@remix-run/test']){
    cpSync(join(oracleModules,pkg),join(deps,pkg),{recursive:true})
  }
  put(root,'driver.mjs',"export * from 'remix/test/cli'")
  t.after(()=>{
    rmSync(join(root,'driver.mjs'),{force:true})
    rmSync(deps,{recursive:true,force:true})
  })
}
for(const [pool,engine] of [['forks','chromium'],['threads','firefox'],['threads','webkit']]){
  test(engine+' publishes browser files and styled console output in execution order',t=>{
    browserTools(t)
    for(const cwd of [local,pinned]){
      const api=cwd===local?'plasma/test':'remix/test'
      put(cwd,'suite/before.ts',`
        import {it} from '${api}'
        it('ready',()=>console.log('first page'))
      `)
      put(cwd,'suite/after.ts',`
        import {it} from '${api}'
        it('finishes',()=>{
          console.log('second page')
          const error=Error('missing title')
          error.stack='Error: missing title\\n    at render ('+import.meta.url+':3:6)'
          throw error
        })
      `)
    }
    const opts=`type:'browser',pool:'${pool}',reporter:'tap',browser:{echo:true},
      glob:{test:['before.ts','after.ts'],browser:'*.ts'},
      playwrightConfig:{use:{browserName:'${engine}',headless:true}}`
    const colour=engine!=='webkit'
    const run=cwd=>exercise(cwd,opts,colour?{NO_COLOR:undefined,FORCE_COLOR:'1'}:{})
    const expected=run(pinned)
    assert.deepEqual(expected.result,{code:1},expected.stdout+expected.stderr)
    const prefix=colour?'\x1b[2m[browser console]\x1b[22m':'[browser console]'
    assert.ok(expected.stdout.includes(prefix+' first page\nTAP version 14\nok 1 -  > ready # browser:chromium\n'+
      prefix+' second page\nnot ok 2 -  > finishes # browser:chromium'),expected.stdout)
    assert.match(expected.stdout,/at render \(after\.ts:3:6:3:6\)/)
    assert.match(expected.stdout,/# tests 2\n# pass 1\n# fail 1/)
    const actual=run(local)
    assert.deepEqual(actual,{...expected,stdout:expected.stdout.replace(/^\[remix:test\] Test server running on http:\/\/localhost:\d+\n/m,'')})
  })
}

test('a browser startup failure counts one project without manufacturing a TAP assertion',t=>{
  browserTools(t)
  t.after(()=>rmSync(join(local,'suite/node_modules'),{recursive:true,force:true}))
  for(const cwd of [local,pinned]){
    const driver=join(cwd,'suite/node_modules/playwright')
    mkdirSync(driver,{recursive:true})
    put(driver,'package.json','{"type":"module","main":"index.mjs"}')
    put(driver,'index.mjs',`
      export const firefox={},webkit={},chromium={async launch(){
        throw Object.assign(Error('startup failed'),{stack:'Error: startup failed'})
      }}
    `)
    put(cwd,'suite/startup.ts',"throw Error('unreachable')")
  }
  const options="type:'browser',pool:'threads',reporter:'tap',glob:{test:'startup.ts',browser:'startup.ts'}"
  const expected=exercise(pinned,options)
  assert.deepEqual(expected.result,{code:1},expected.stdout+expected.stderr)
  assert.match(expected.stdout,/1\.\.0\n# files 0\n# suites 0\n# tests 1\n# pass 0\n# fail 1/)
  assert.equal(expected.stderr,'Browser tests failed to run: [Error: startup failed]\n')
  assert.deepEqual(exercise(local,options),{...expected,stdout:expected.stdout.replace(/^\[remix:test\] Test server running on http:\/\/localhost:\d+\n/m,'')})
})

test('browser release failure preserves published files and tears down before another project',t=>{
  browserTools(t)
  t.after(()=>rmSync(join(local,'suite/node_modules'),{recursive:true,force:true}))
  for(const cwd of [local,pinned]){
    const driver=join(cwd,'suite/node_modules/playwright')
    mkdirSync(driver,{recursive:true})
    put(driver,'package.json','{"type":"module","main":"index.mjs"}')
    put(driver,'index.mjs',`
      import * as real from '${pathToFileURL(join(oracleModules,'playwright/index.mjs'))}'
      import {appendFileSync} from 'node:fs'
      export const firefox=real.firefox,webkit=real.webkit
      export const chromium={async launch(){
        const browser=await real.chromium.launch({headless:true})
        const release=browser.close.bind(browser)
        browser.close=async()=>{
          await release()
          appendFileSync('trace','released\\n')
          throw Object.assign(Error('release failed'),{stack:'Error: release failed\\n    at close (driver.mjs:4:5)'})
        }
        return browser
      }}
    `)
    put(cwd,'suite/release.ts',`import {it} from '${cwd===local?'plasma':'remix'}/test'
      it('already published',()=>{})`)
  }
  const options=`type:'browser',pool:'forks',reporter:'tap',setup:'setup.mjs',
    glob:{test:'release.ts',browser:'release.ts'},playwrightConfig:{projects:[{name:'first'},{name:'second'}]}`
  const expected=exercise(pinned,options)
  assert.deepEqual(expected.result,{code:1},expected.stdout+expected.stderr)
  assert.match(expected.stdout,/ok 1 -  > already published # browser:first/)
  assert.doesNotMatch(expected.stdout,/browser:second|# tests/)
  assert.match(expected.stderr,/Error running tests: Error: release failed/)
  assert.equal(expected.trace,'setup:0:test\nreleased\nteardown\n')
  assert.deepEqual(exercise(local,options),{...expected,stdout:expected.stdout.replace(/^\[remix:test\] Test server running on http:\/\/localhost:\d+\n/m,'')})
})

test('a stalled browser project reports prior progress and discards unfinished counts',t=>{
  browserTools(t)
  t.after(()=>rmSync(join(local,'suite/node_modules'),{recursive:true,force:true}))
  for(const cwd of [local,pinned]){
    const driver=join(cwd,'suite/node_modules/playwright')
    mkdirSync(driver,{recursive:true})
    put(driver,'package.json','{"type":"module","main":"index.mjs"}')
    put(driver,'index.mjs',`
      import * as real from '${pathToFileURL(join(oracleModules,'playwright/index.mjs'))}'
      export const firefox=real.firefox,webkit=real.webkit
      export const chromium={async launch(){
        const browser=await real.chromium.launch({headless:true})
        // Shorten the host progress watchdog only. The browser's clock
        // and the test's own timeout remain untouched.
        const schedule=globalThis.setTimeout
        globalThis.setTimeout=(fn,ms,...args)=>schedule(fn,ms===90000?2000:ms,...args)
        return browser
      }}
    `)
    const api=cwd===local?'plasma/test':'remix/test'
    put(cwd,'suite/done.ts',`import {it} from '${api}';it('done',()=>{})`)
    put(cwd,'suite/stall.ts',`import {it} from '${api}'
      it('waiting',{timeout:30000},()=>new Promise(()=>{}))`)
  }
  const options=`type:'browser',pool:'threads',reporter:'tap',setup:'setup.mjs',
    glob:{test:['done.ts','stall.ts'],browser:'*.ts'}`
  const expected=exercise(pinned,options)
  assert.deepEqual(expected.result,{code:1},expected.stdout+expected.stderr)
  assert.match(expected.stdout,/ok 1 -  > done # browser:chromium\n1\.\.1/)
  assert.match(expected.stdout,/# tests 1\n# pass 0\n# fail 1/)
  assert.equal(expected.trace,'setup:0:test\nteardown\n')
  const diagnostic='Browser tests failed to run: Error: Timed out waiting 90000ms for browser test progress (1/2 files completed)'
  assert.equal(expected.stderr.split('\n')[0],diagnostic)
  const actual=exercise(local,options)
  assert.deepEqual(actual.result,expected.result)
  assert.equal(actual.trace,expected.trace)
  assert.equal(actual.stderr.split('\n')[0],diagnostic)
  assert.equal(actual.stdout,expected.stdout.replace(/^\[remix:test\] Test server running on http:\/\/localhost:\d+\n/m,''))
})

test('a worker host keeps browser source paths and coverage inside the selected directory',t=>{
  browserTools(t)
  tools(t,['istanbul-lib-coverage','istanbul-lib-report','istanbul-reports','v8-to-istanbul'])
  for(const cwd of [local,pinned]){
    put(cwd,'price.ts',"throw Error('read host instead of selected project')")
    put(cwd,'suite/price.ts',`export function price(express:boolean){
      if(express)return 8
      return 4
    }`)
    put(cwd,'suite/selected.ts',`
      import {it} from '${cwd===local?'plasma':'remix'}/test'
      it('selects project code',async()=>{
        if(new URL(import.meta.url).pathname!=='/scripts/selected.ts')throw Error('wrong script root')
        const target='/scripts/price.ts'
        if((await import(target)).price(true)!==8)throw Error('wrong source')
      })
    `)
  }
  const options=`type:'browser',reporter:'tap',glob:{test:'selected.ts',browser:'selected.ts'},
    coverage:{dir:'nested-coverage',include:'price.ts',branches:100}`
  // Compare a nested Plasma host against the normal pinned command run
  // within the project. A Node worker cannot change its own process cwd.
  const expected=exercise(pinned,options)
  assert.deepEqual(expected.result,{code:1},expected.stdout+expected.stderr)
  assert.match(expected.stdout,/# pass 1\n# fail 0/)
  assert.match(expected.stderr,/Coverage threshold not met \(branches/)
  const lcov=cwd=>read(join(cwd,'suite/nested-coverage/lcov.info'))
  assert.match(lcov(pinned),/SF:price\.ts/)
  for(const pool of ['threads','forks']){
    const actual=exercise(local,options+",pool:'"+pool+"'",{},true)
    assert.deepEqual(actual,{...expected,stdout:expected.stdout.replace(/^\[remix:test\] Test server running on http:\/\/localhost:\d+\n/m,'')})
    assert.equal(lcov(local),lcov(pinned))
    assert.ok(!existsSync(join(local,'nested-coverage')))
  }
})

for(const engine of ['chromium','firefox','webkit']){
  test(engine+' preserves project storage and module URLs with isolated document globals',t=>{
    browserTools(t)
    for(const cwd of [local,pinned]){
      const api=(cwd===local?'plasma':'remix')+'/test'
      put(cwd,'suite/first.browser.ts',`
        import {it} from '${api}'
        it('writes storage',()=>{
          if(localStorage.getItem('saved'))throw Error('previous run leaked')
          localStorage.setItem('saved','Sydney')
          globalThis.fixtureProperty=true
          document.body.append(document.createElement('output'))
          console.log('saved city')
        })
        it('secure page',async()=>{
          if(!isSecureContext||!crypto.subtle)throw Error('insecure origin')
          if((await crypto.subtle.digest('SHA-256',new Uint8Array())).byteLength!==32)throw Error('digest')
        })
        it('has a module URL',()=>{
          const url=new URL(import.meta.url)
          if(url.pathname!=='/scripts/first.browser.ts')throw Error('wrong path '+url.pathname)
        })
        it('can import a computed sibling',async()=>{
          const path=new URL('./local-helper.ts',import.meta.url).href
          const module=await import(path)
          if(module.label(24)!=='route 24'||module!==await import(path))throw Error('wrong module')
        })
      `)
      put(cwd,'suite/local-helper.ts',"export const label=(n:number)=>'route '+n")
      put(cwd,'suite/next.browser.ts',`
        import {it} from '${api}'
        it('reads storage in a clean document',()=>{
          if(globalThis.fixtureProperty||document.querySelector('output'))throw Error('dirty document')
          if(localStorage.getItem('saved')!=='Sydney')throw Error('missing state')
        })
      `)
    }
    for(const pool of ['forks','threads']){
      const opts=`type:'browser',pool:'${pool}',concurrency:1,reporter:'files',browser:{echo:true},
        glob:{test:['first.browser.ts','next.browser.ts'],browser:'*.browser.ts'},
        playwrightConfig:{use:{browserName:'${engine}',headless:true}}`
      const expected=exercise(pinned,opts)
      assert.deepEqual(expected.result,{code:0},expected.stdout+expected.stderr)
      assert.match(expected.stdout,/pass 5/)
      assert.match(expected.stdout,/\[browser console\] saved city/)
      const actual=exercise(local,opts)
      assert.deepEqual(actual.result,expected.result,actual.stdout+actual.stderr)
      // The reference binds a random listener. The local runner intercepts
      // requests inside the test page and must not announce a public server.
      const banner=/^\[remix:test\] Test server running on http:\/\/localhost:\d+\n/m
      assert.match(expected.stdout,banner)
      assert.doesNotMatch(actual.stdout,/Test server running/)
      assert.deepEqual(actual,{...expected,stdout:expected.stdout.replace(banner,'')})
    }
  })
}

test('automatic Playwright configuration tries JavaScript after a failed TypeScript import',t=>{
  tools(t,['playwright'])
  for(const cwd of [local,pinned]){
    const dir=join(cwd,'suite')
    const api=(cwd===local?'plasma':'remix')+'/test'
    put(dir,'playwright.config.ts',"throw Error('invalid user settings')")
    put(dir,'playwright.config.js',"export default {projects:[{name:'fallback',use:{headless:true}}]}")
    put(dir,'devices.case.ts',`import {it} from '${api}';it('configured',()=>{})`)
    t.after(()=>{
      for(const name of ['playwright.config.ts','playwright.config.js','devices.case.ts'])rmSync(join(dir,name))
    })
  }
  const opts="type:'e2e',glob:{test:'devices.case.ts',e2e:'devices.case.ts'},reporter:'files'"
  const expected=exercise(pinned,opts)
  assert.deepEqual(expected.result,{code:0},expected.stderr)
  assert.match(expected.stdout,/e2e:fallback/)
  assert.deepEqual(exercise(local,opts),expected)
  for(const cwd of [local,pinned]){
    const failed=exercise(cwd,opts+",playwrightConfig:'playwright.config.ts'")
    assert.deepEqual(failed.result,{code:1})
    assert.match(failed.stderr,/invalid user settings/)
  }
})

test('installed browser and E2E workers select one inline project and share their registry', t => {
  tools(t,['playwright','esbuild'])
  const config=`glob:{test:'events.case.ts',browser:'events.case.ts',e2e:'events.case.ts'},
    pool:'threads',project:'tablet',reporter:'tap',playwrightConfig:{
      use:{locale:'en-AU',headless:true},projects:[{name:'other'},{name:'tablet'}]
    }`
  for(const cwd of [local,pinned]){
    put(cwd,'suite/events.case.ts',`
      import {it} from '${cwd===local?'plasma':'remix'}/test'
      const page = typeof document!=='undefined'
      it(page?'handles click':'handles server',()=>{
        if (page) {
          const button=document.createElement('button')
          let clicked=false
          button.onclick=()=>{clicked=true}
          button.click()
          if(!clicked||navigator.language!=='en-AU')throw Error('browser state')
        }
      })
    `)
  }
  // E2E runs use server workers in both packages. Plasma's browser worker
  // loads a bundle via Playwright request interception without binding a port.
  const e2e="type:'e2e',"+config
  const expected=exercise(pinned,e2e)
  assert.deepEqual(expected.result,{code:0},expected.stdout+expected.stderr)
  assert.match(expected.stdout,/handles server/)
  assert.deepEqual(exercise(local,e2e),expected)
  const result=exercise(local,config)
  assert.deepEqual(result.result,{code:0},result.stdout+result.stderr)
  assert.match(result.stdout,/handles click/)
  assert.match(result.stdout,/handles server/)
  assert.match(result.stdout,/1\.\.2/)
  assert.doesNotMatch(result.stdout,/other/)
})


function scopedFiles(){
  for(const cwd of [local,pinned]){
    const dir=join(cwd,'suite','scope')
    mkdirSync(join(dir,'.checks'),{recursive:true})
    for(const file of ['host','page','service','.checks/payment']){
      put(dir,file+'.ts',`import {it} from '${cwd===local?'plasma':'remix'}/test'
        it('${file}',()=>{})`)
    }
    put(dir,'ignored.ts',"throw Error('excluded module')")
  }
}

test('structured category globs distinguish absolute paths, dot segments and named hidden files',()=>{
  scopedFiles()
  const absolute=file=>"process.cwd()+'/suite/scope/"+file+"'"
  for(const [pool,test,browser,e2e,status] of [
    ['forks',"'scope/*.ts'",absolute('page.ts'),absolute('service.ts'),0],
    ['threads',absolute('*.ts'),"'././scope/page.ts'","'{./scope,./unused}/service.ts'",0],
    ['forks',"'scope/.checks/*.ts'",absolute('.checks/*.ts'),'[]',1],
    ['threads',"['scope/page.ts','scope/service.ts']",absolute('page.ts'),"'././scope/service.ts'",1],
  ]){
    const options=`type:'server',pool:'${pool}',concurrency:1,reporter:'tap',
      glob:{test:${test},browser:${browser},e2e:${e2e},exclude:'scope/ignored.ts'}`
    const expected=exercise(pinned,options)
    assert.deepEqual(expected.result,{code:status},expected.stdout+expected.stderr)
    if(status)assert.match(expected.stdout,/No test files remain after filtering for type server/)
    else{
      assert.match(expected.stdout,/ok 1 -  > host # server/)
      assert.match(expected.stdout,/# tests 1/)
    }
    assert.deepEqual(exercise(local,options),expected,options)
  }
})

test('overlapping absolute category globs run one browser and two E2E instances in discovery order',t=>{
  browserTools(t)
  scopedFiles()
  const opts=`type:['browser','e2e'],pool:'threads',concurrency:1,reporter:'tap',
    glob:{test:['scope/service.ts','scope/page.ts','scope/page.ts'],
      browser:[process.cwd()+'/suite/scope/page.ts','./scope/page.ts'],
      e2e:[process.cwd()+'/suite/scope/*.ts','./scope/page.ts']},
    playwrightConfig:{use:{browserName:'chromium',headless:true}}`
  const expected=exercise(pinned,opts)
  assert.deepEqual(expected.result,{code:0},expected.stdout+expected.stderr)
  assert.match(expected.stdout,/0 server, 1 browser, 2 e2e/)
  assert.match(expected.stdout,/ok 1 -  > page # browser:chromium\nok 2 -  > service # e2e:chromium\nok 3 -  > page # e2e:chromium/)
  assert.deepEqual(exercise(local,opts),{...expected,stdout:expected.stdout.replace(/^\[remix:test\] Test server running on http:\/\/localhost:\d+\n/m,'')})
})

test('structured project discovery confines absolute patterns, build outputs and linked scripts',()=>{
  scopedFiles()
  put(local,'untrusted.ts',"throw Error('outside project')")
  const dir=join(local,'suite','scope')
  symlinkSync(join(local,'untrusted.ts'),join(dir,'link.ts'))
  for(const name of ['target','node_modules']){
    mkdirSync(join(dir,name),{recursive:true})
    put(dir,name+'/bad.ts',"throw Error('unexpected generated file')")
  }
  const result=exercise(local,`type:'server',reporter:'tap',
    glob:{test:[process.cwd()+'/untrusted.ts','../untrusted.ts','scope/link.ts',
      'scope/target/*.ts','scope/node_modules/*.ts',process.cwd()+'/suite/scope/host.ts']}`)
  assert.deepEqual(result.result,{code:0},result.stdout+result.stderr)
  assert.match(result.stdout,/ok 1 -  > host # server/)
  assert.match(result.stdout,/# tests 1/)
})

test('structured watch reports the changed file once and releases both signal handlers', () => {
  function transcript(cwd) {
    put(cwd,'suite/watch.case.ts',`
      import {it} from '${cwd===local?'plasma':'remix'}/test'
      import {appendFileSync} from 'node:fs'
      it('watches one file',()=>appendFileSync('trace','run\\n'))
    `)
    put(cwd,'suite/watch-setup.mjs',`
      import {appendFileSync,readFileSync} from 'node:fs'
      export function globalTeardown(){
        const trace=readFileSync('trace','utf8')
        if(trace==='run\\n'){
          setTimeout(()=>appendFileSync('watch.case.ts','\\n// edited\\n'),150)
        }else process.kill(process.pid,'SIGTERM')
      }
    `)
    const result=exercise(cwd,"watch:true,setup:'watch-setup.mjs',glob:{test:'watch.case.ts'},reporter:'tap'")
    assert.deepEqual(result.result,{code:0},result.stdout+result.stderr)
    assert.equal(result.trace,'run\nrun\n')
    assert.equal(result.stdout.match(/Watching for changes/g)?.length,1)
    assert.equal(result.stdout.match(/Change detected/g)?.length,1)
    result.stdout=result.stdout.replace(/Change detected \(.*watch\.case\.ts\)/,'Change detected (watch.case.ts)')
    return result
  }
  assert.deepEqual(transcript(local),transcript(pinned))
})


for(const [i,engine] of ['chromium','firefox','webkit'].entries()){
  test(engine+' loads nested browser modules once across static and computed imports',t=>{
    browserTools(t)
    for(const cwd of [local,pinned]){
      const api=(cwd===local?'plasma':'remix')+'/test'
      const dir=join(cwd,'suite','nested')
      mkdirSync(join(dir,'lib'),{recursive:true})
      const pkg=join(cwd,'suite','node_modules','test-catalogue')
      mkdirSync(pkg,{recursive:true})
      put(pkg,'package.json',JSON.stringify({type:'module',exports:{'.':'./index.js','./token':'./token.js'}}))
      put(pkg,'index.js',"export {token} from './token.js';export const id={}")
      put(pkg,'token.js',"export const token=Symbol('token')")
      put(dir,'lib/tsconfig.json','{"compilerOptions":{"jsx":"react","jsxFactory":"tag"}}')
      put(dir,'lib/view.tsx',`
        const tag=(name:string,attrs:unknown,body:string)=>name+':'+body
        export const view=<h2>Catalogue</h2>
      `)
      put(dir,'lib/catalogue.ts',`
        import {it} from '${api}'
        export {it}
        export {id} from 'test-catalogue'
        export {token} from 'test-catalogue/token'
        export {view} from './view.tsx'
        export const url=import.meta.url
        export const state={count:0}
        export async function sibling(){
          const href=new URL('./track.ts',import.meta.url).href
          return import(href)
        }
        globalThis.loaded=(globalThis.loaded??0)+1
      `)
      put(dir,'lib/track.ts',`
        import {it} from '${api}'
        export {it}
        export {state} from './catalogue.ts'
        export const track:number=5
      `)
      put(dir,'lib/fault.ts',`
        globalThis.faults=(globalThis.faults??0)+1
        throw Error('broken record')
      `)
      put(dir,'barrel.ts',"export * as catalogue from './lib/catalogue.ts'")
      put(dir,'entry.ts',`
        import {it} from '${api}'
        import {catalogue} from './barrel.ts'
        import * as direct from './lib/catalogue.ts'
        import {id,token} from 'test-catalogue'
        const href=new URL('./lib/catalogue.ts',import.meta.url).href
        it('nested TSX reads its nearest configuration',()=>{
          if(catalogue.view!=='h2:Catalogue')throw Error('wrong TSX settings')
        })
        it('package entries share one export',()=>{
          if(id!==catalogue.id||token!==catalogue.token)throw Error('duplicate dependency')
        })
        it('module URL',()=>{
          if(catalogue.url!==href)throw Error('catalogue has entry URL')
        })
        it('same live namespace',async()=>{
          catalogue.state.count++
          const mod=await import(href)
          if(mod!==direct||mod!==catalogue||mod.state.count!==1||globalThis.loaded!==1)
            throw Error('catalogue evaluated twice')
        })
        it('computed sibling and cyclic dependency',async()=>{
          const other=await catalogue.sibling()
          if(other.track!==5||other.it!==it||other.state!==direct.state)
            throw Error('separate registry or missing live binding')
        })
        it('computed test registration identity',async()=>{
          const mod=await import(new URL('./lib/track.ts',import.meta.url).href)
          if(mod.it!==it)throw Error('different runner')
        })
        it('URL queries retain distinct state',async()=>{
          const other=await import(href+'?generation=2')
          if(other===direct||other.state.count!==0||other.url!==href+'?generation=2')
            throw Error('query lost')
        })
        it('failed evaluations are cached',async()=>{
          const target=new URL('./lib/fault.ts',import.meta.url).href
          const first=await import(target).catch(error=>error)
          const second=await import(target).catch(error=>error)
          if(first!==second||first.message!=='broken record'||globalThis.faults!==1)
            throw Error('wrong failure lifecycle')
        })
      `)
    }
    const opts=`type:'browser',pool:'${i%2?'threads':'forks'}',reporter:'files',
      glob:{test:'nested/entry.ts',browser:'nested/entry.ts'},
      playwrightConfig:{use:{browserName:'${engine}',headless:true}}`
    const expected=exercise(pinned,opts)
    assert.deepEqual(expected.result,{code:0},expected.stdout+expected.stderr)
    assert.match(expected.stdout,/pass 8/)
    const actual=exercise(local,opts)
    assert.deepEqual(actual.result,expected.result,actual.stdout+actual.stderr)
    assert.deepEqual(actual,{...expected,stdout:expected.stdout.replace(/^\[remix:test\] Test server running on http:\/\/localhost:\d+\n/m,'')})
  })
}


test('Chromium browser coverage counts one evaluation of a nested module and reports an uncovered branch',t=>{
  browserTools(t)
  tools(t,['istanbul-lib-coverage','istanbul-lib-report','istanbul-reports','v8-to-istanbul'])
  for(const cwd of [local,pinned]){
    const root=join(cwd,'suite','report')
    mkdirSync(join(root,'lib'),{recursive:true})
    put(root,'lib/price.ts',`export function price(expedited:boolean) {
  if (expedited) {
    return 8
  }
  return 4
}
export const opening=price(true)
`)
    put(root,'entry.ts',`
      import {it} from '${cwd===local?'plasma':'remix'}/test'
      import {price} from './lib/price.ts'
      it('quotes',async()=>{
        const href=new URL('./lib/price.ts',import.meta.url).href
        const mod=await import(href)
        if(mod.opening!==8||mod.price!==price)throw Error('duplicate quote')
      })
    `)
  }
  const opts=`type:'browser',pool:'threads',reporter:'files',
    glob:{test:'report/entry.ts',browser:'report/entry.ts'},
    coverage:{dir:'browser-coverage',include:'report/lib/*.ts',lines:100},
    playwrightConfig:{use:{browserName:'chromium',headless:true}}`
  const expected=exercise(pinned,opts)
  assert.deepEqual(expected.result,{code:1},expected.stdout+expected.stderr)
  assert.match(expected.stdout,/pass 1/)
  assert.match(expected.stderr,/Coverage threshold not met/)
  const actual=exercise(local,opts)
  assert.deepEqual(actual.result,expected.result,actual.stdout+actual.stderr)
  assert.match(actual.stdout,/pass 1/)
  assert.match(actual.stderr,/Coverage threshold not met/)
  const lcov=cwd=>read(join(cwd,'suite','browser-coverage','lcov.info'))
  assert.match(lcov(pinned),/FNDA:1,price/)
  assert.equal(lcov(local),lcov(pinned))
})

test('a computed browser module cannot import a linked script outside the project',t=>{
  tools(t,['playwright','esbuild'])
  put(local,'outside.ts',"throw Error('outside executed')")
  symlinkSync(join(local,'outside.ts'),join(local,'suite','linked.ts'))
  put(local,'suite/indirect.ts',"import './linked.ts'")
  put(local,'suite/guard.ts',`
    import {it} from 'plasma/test'
    it('checks dynamic and nested script access',async()=>{
      for(const path of ['/scripts/node_modules/plasma/test.js','/__plasma_imports__/private.mjs']){
        if((await fetch(path)).status!==404)throw Error('arbitrary package file served')
      }
      for(const name of ['linked.ts','indirect.ts']){
        const href=new URL('./'+name,import.meta.url).href
        const result=await import(href).catch(error=>error)
        if(!(result instanceof TypeError))throw Error(name+' was served')
      }
    })
  `)
  const result=exercise(local,"type:'browser',glob:{test:'guard.ts',browser:'guard.ts'},reporter:'files'")
  assert.deepEqual(result.result,{code:0},result.stdout+result.stderr)
  assert.match(result.stdout,/pass 1/)
})


test('a failed static browser dependency is reported before the next file runs',t=>{
  browserTools(t)
  for(const cwd of [local,pinned]){
    const dir=join(cwd,'suite','broken')
    mkdirSync(dir,{recursive:true})
    put(dir,'failed.ts',`throw Object.assign(Error('catalogue unavailable'),{stack:'Error: catalogue unavailable\\n    at lookup (catalogue.ts:2:3)'})`)
    put(dir,'first.ts',"import './failed.ts'")
    put(dir,'second.ts',`import {it} from '${cwd===local?'plasma':'remix'}/test'
      it('continues',()=>{})`)
  }
  const opts=`type:'browser',pool:'threads',reporter:'tap',
    glob:{test:['broken/first.ts','broken/second.ts'],browser:'broken/*.ts'},
    playwrightConfig:{use:{browserName:'chromium',headless:true}}`
  const expected=exercise(pinned,opts)
  assert.deepEqual(expected.result,{code:1},expected.stdout+expected.stderr)
  assert.match(expected.stdout,/message: catalogue unavailable/)
  assert.match(expected.stdout,/ok 2 .*continues/)
  const actual=exercise(local,opts)
  assert.deepEqual(actual,{...expected,stdout:expected.stdout.replace(/^\[remix:test\] Test server running on http:\/\/localhost:\d+\n/m,'')})
})

for(const [engine,label,source,target] of [
  ...['chromium','firefox','webkit'].map(engine=>[engine,'caught import',`
    it('missing module',async()=>{
      const href=new URL('./absent.ts',import.meta.url).href
      try{await import(href)}catch{return}
      throw Error('unexpected import')
    })`,'absent.ts']),
  ['chromium','static import',"import './absent.ts'",'absent.ts'],
  ['chromium','missing fetch',"it('missing',async()=>{await fetch('/scripts/transport/absent.ts')})",'absent.ts'],
  ['chromium','malformed module','export const wrong: = 3','failed.ts'],
]){
  test(engine+' handles a browser script request failure for '+label,t=>{
    browserTools(t)
    for(const cwd of [local,pinned]){
      const dir=join(cwd,'suite','transport')
      mkdirSync(dir,{recursive:true})
      const header=`import {it} from '${cwd===local?'plasma':'remix'}/test'\n`
      for(const file of ['server','first','last'])put(dir,file+'.ts',header+`it('${file}',()=>{})`)
      put(dir,'failed.ts',header+source)
    }
    const opts=`type:['server','browser'],pool:'threads',concurrency:1,reporter:'tap',
      glob:{test:['transport/server.ts','transport/first.ts','transport/failed.ts','transport/last.ts'],
        browser:'transport/{first,failed,last}.ts'},
      playwrightConfig:{projects:[{name:'${engine}',use:{browserName:'${engine}',headless:true}}]}`
    const expected=exercise(pinned,opts)
    const actual=exercise(local,opts)
    for(const result of [expected,actual]){
      assert.deepEqual(result.result,{code:1},result.stdout+result.stderr)
      assert.match(result.stdout,/ok 1 -  > server # server\nok 2 -  > first # browser:/)
      const message='Failed to load script: '
      const error=engine==='webkit'?result.stdout:result.stderr
      const line=error.split('\n').find(line=>line.includes(message))
      assert.ok(line?.endsWith('/scripts/transport/'+target),error)
      if(engine==='webkit'){
        assert.match(result.stdout,/not ok 3 - \/scripts\/transport\/failed\.ts/)
        assert.match(result.stdout,/ok 4 -  > last # browser:webkit/)
        assert.match(result.stdout,/# tests 4\n# pass 3\n# fail 1/)
      }else{
        assert.doesNotMatch(result.stdout,/ > last /)
        assert.match(result.stdout,/# tests 2\n# pass 1\n# fail 1/)
        assert.match(result.stderr,/Browser tests failed to run/)
      }
      if(label==='malformed module')assert.match(result.stderr,/Unexpected "="/)
    }
    // The reference binds an ephemeral server. Implementation stacks
    // originate in the respective transport handlers.
    const normal=text=>text.replace(/^\[remix:test\] Test server running on http:\/\/localhost:\d+\n/m,'')
      .replaceAll(/https:\/\/plasma\.test|http:\/\/localhost:\d+/g,'ORIGIN')
      .replaceAll(/^    at .+\n/gm,'')
    assert.equal(normal(actual.stdout),normal(expected.stdout))
  })
}

for(const pool of ['forks','threads']){
  test(pool+' replaces an exited worker while a sibling waits for the next report',()=>{
    const dir='queue-'+pool
    for(const cwd of [local,pinned]){
      const root=join(cwd,'suite',dir)
      mkdirSync(root)
      const api=(cwd===local?'plasma':'remix')+'/test'
      put(root,'setup.mjs',`
        import {appendFileSync,writeFileSync} from 'node:fs'
        export function globalSetup(){
          const output=process.stdout.write.bind(process.stdout)
          process.stdout.write=function(text,...args){
            if(String(text).includes('queued # server'))writeFileSync('${dir}/published','')
            return output(text,...args)
          }
        }
        export function globalTeardown(){appendFileSync('trace','closed\\n')}
      `)
      put(root,'held.mjs',`
        import {it} from '${api}'
        import {existsSync,writeFileSync,appendFileSync} from 'node:fs'
        it('held',{timeout:6000},async t=>{
          writeFileSync('${dir}/entered','')
          await t.waitFor(()=>{if(!existsSync('${dir}/published'))throw Error('missing report')},{timeout:5000})
          appendFileSync('trace','held\\n')
        })
      `)
      put(root,'crash.mjs','process.exit(23)')
      put(root,'queued.mjs',`
        import {it} from '${api}'
        import {existsSync,appendFileSync} from 'node:fs'
        it('queued',async t=>{
          await t.waitFor(()=>{if(!existsSync('${dir}/entered'))throw Error('no sibling')},{timeout:3000})
          appendFileSync('trace','queued\\n')
        })
      `)
      put(root,'excluded.mjs',"throw Error('excluded')")
    }
    const opts=`pool:'${pool}',concurrency:2,reporter:'tap',setup:'${dir}/setup.mjs',
      glob:{test:['${dir}/held.mjs','${dir}/crash.mjs','${dir}/*.mjs','${dir}/queued.mjs'],
        exclude:['${dir}/excluded.mjs','${dir}/setup.mjs']}`
    const expected=exercise(pinned,opts)
    const actual=exercise(local,opts)
    const message=(pool==='forks'?'Worker process':'Worker')+' exited with code 23'
    for(const result of [expected,actual]){
      assert.deepEqual(result.result,{code:1},result.stdout+result.stderr)
      assert.equal(result.trace,'queued\nheld\nclosed\n')
      assert.match(result.stdout,/^Found 3 test file\(s\) \(3 server, 0 browser, 0 e2e\)/)
      assert.match(result.stdout,/ok 1 -  > queued # server\nok 2 -  > held # server\n1\.\.2\n# files 2\n# suites 0\n# tests 3\n# pass 2\n# fail 1/)
      const [heading,error,frame]=result.stderr.split('\n')
      assert.ok(heading.startsWith('Error running ')&&heading.endsWith('/'+dir+'/crash.mjs: '+message),heading)
      assert.equal(error,'Error: '+message)
      assert.match(frame,/^\s+at /)
    }
    assert.equal(actual.stdout,expected.stdout)
  })

  test(pool+' reports thrown module values safely and continues across every terminal reporter',()=>{
    for(const cwd of [local,pinned]){
      put(cwd,'suite/problem.mjs',"throw {message:3n,stack:{}}")
      put(cwd,'suite/reject.mjs',`
        throw {get message(){throw Error('unexpected getter')},toString(){return 'missing catalogue'}}
      `)
      put(cwd,'suite/survive.mjs',`
        import {it} from '${cwd===local?'plasma':'remix'}/test'
        import {appendFileSync} from 'node:fs'
        it('survived',()=>appendFileSync('trace','survived'))
      `)
    }
    for(const reporter of ['tap','files','dot','spec']){
      const opts=`pool:'${pool}',concurrency:1,reporter:'${reporter}',
        glob:{test:['problem.mjs','reject.mjs','survive.mjs']}`
      const expected=exercise(pinned,opts)
      assert.deepEqual(expected.result,{code:1})
      assert.equal(expected.trace,'survived')
      assert.equal(expected.stderr,'')
      assert.match(expected.stdout,/\[object Object\]/)
      assert.match(expected.stdout,/missing catalogue/)
      assert.match(expected.stdout,/tests 3\n.+pass 1\n.+fail 2/)
      assert.deepEqual(exercise(local,opts),expected,reporter)
    }
  })

  test(pool+' rejects a successful exit that never sent a result',()=>{
    for(const cwd of [local,pinned])put(cwd,'suite/silent.mjs','process.exit(0)')
    const opts=`pool:'${pool}',reporter:'tap',glob:{test:'silent.mjs'}`
    const expected=exercise(pinned,opts)
    assert.deepEqual(expected.result,{code:0})
    assert.match(expected.stdout,/# tests 0\n# pass 0\n# fail 0/)
    const actual=exercise(local,opts)
    assert.deepEqual(actual.result,{code:1})
    assert.match(actual.stderr,/silent\.mjs: Test file exited without results/)
    assert.match(actual.stdout,/1\.\.0\n# files 0\n# suites 0\n# tests 1\n# pass 0\n# fail 1/)
  })
}

test('uncaught thread failures keep their original values and release the next file',()=>{
  const opts=`pool:'threads',concurrency:1,reporter:'tap',
    glob:{test:['uncaught.mjs','after.mjs']}`
  for(const value of ['broken queue',0,null]){
    for(const cwd of [local,pinned]){
      put(cwd,'suite/uncaught.mjs',`await new Promise(()=>queueMicrotask(()=>{throw ${JSON.stringify(value)}}))`)
      put(cwd,'suite/after.mjs',`import {it} from '${cwd===local?'plasma':'remix'}/test';it('next',()=>{})`)
    }
    const expected=exercise(pinned,opts)
    const actual=exercise(local,opts)
    for(const result of [expected,actual]){
      assert.deepEqual(result.result,{code:1})
      assert.match(result.stdout,/ok 1 -  > next # server\n1\.\.1\n# files 1\n# suites 0\n# tests 2\n# pass 1\n# fail 1/)
      assert.ok(result.stderr.endsWith('/uncaught.mjs: '+value+'\n'+value+'\n'),result.stderr)
    }
    assert.equal(actual.stdout,expected.stdout)
  }
})

// The launcher delegates to a real headless browser. Inspect only after
// the runner has produced its report, then emulate closing the window.
async function retained(cwd,kind,pool,interrupt,failClose=false){
  const dir=join(cwd,'suite')
  const driver=join(dir,'node_modules/playwright')
  const explicit=kind==='browser'||pool==='forks'
  const projects=[{name:'desktop'}]
  if(kind==='browser'&&!interrupt&&!failClose)projects.push({name:'compact',use:{viewport:{width:376,height:500},locale:'fr-FR'}})
  mkdirSync(driver,{recursive:true})
  put(driver,'package.json','{"type":"module","main":"index.mjs"}')
  put(driver,'index.mjs',`
    import * as real from '${pathToFileURL(join(oracleModules,'playwright/index.mjs'))}'
    import {existsSync,appendFileSync,readFileSync} from 'node:fs'
    import {setTimeout as delay} from 'node:timers/promises'
    export const firefox=real.firefox,webkit=real.webkit
    export const chromium={async launch(options){
      if(options.headless!==${explicit})throw Error('Unexpected headless option')
      // Inspect the requested launch, then stay headless in CI. Let the
      // runner handle the interrupt instead of Playwright's launcher.
      const browser=await real.chromium.launch({...options,headless:true,handleSIGINT:false})
      const record=event=>appendFileSync('events',event+'\\n')
      const close=browser.close.bind(browser)
      if(${failClose})browser.close=async()=>{await close();throw Error('release failed')}
      const deadline=setTimeout(close,15000)
      const timer=setInterval(async()=>{
        if(!existsSync('inspect'))return
        const page=browser.contexts()[0]?.pages()[0]
        if(!page||page.url()==='about:blank'&&${kind==='browser'})return
        clearInterval(timer)
        try{
          const state=await page.evaluate(()=>[navigator.language,innerWidth])
          record('retained '+state.join('/'))
          // Inspect all projects before closing any. The runner may
          // release older projects when the final one disconnects.
          const peers=Number(readFileSync('inspect','utf8'))
          const inspected=()=>readFileSync('events','utf8').match(/^retained /gm)?.length??0
          while(browser.isConnected()&&inspected()<peers)await delay(10)
          if(${interrupt})console.log('inspected')
        }finally{if(!${interrupt})await close()}
      },20)
      browser.once('disconnected',()=>{clearInterval(timer);clearTimeout(deadline);record('closed')})
      return browser
    }}
  `)
  const api=cwd===local?'plasma/test':'remix/test'
  put(dir,'events','')
  rmSync(join(dir,'inspect'),{force:true})
  put(dir,'hold.ts',kind==='browser'?`
    import {it} from '${api}'
    it('opens',()=>{
      console.log('retained fixture')
      if(navigator.language==='fr-FR')throw Error('compact failure')
    })
  `:`
    import {it} from '${api}'
    import {appendFileSync} from 'node:fs'
    it('opens',async t=>{
      const record=value=>appendFileSync('events',value+'\\n')
      const page=await t.serve({baseUrl:'http://127.0.0.1',async close(){record('server closed')}})
      await page.setContent('<p>Ready</p>')
      await page.evaluate(()=>console.log('retained fixture'))
      t.after(()=>record('page '+(page.isClosed()?'closed':'open')))
    })
  `)
  put(dir,'hold.mjs',`
    import {Server} from 'node:http'
    import {runRemixTest} from '${api}/cli'
    const listen=Server.prototype.listen
    Server.prototype.listen=function(port,...args){
      if(port===0&&typeof args[0]==='function')args.unshift('127.0.0.1')
      return listen.call(this,port,...args)
    }
    const listeners=()=>['SIGINT','SIGTERM'].map(s=>process.listenerCount(s)).join(':')
    const initial=listeners()
    const code=await runRemixTest({type:'${kind}',pool:'${pool}',reporter:'tap',
      glob:{test:'hold.ts',${kind}:'hold.ts'},browser:{open:true,echo:true},
      playwrightConfig:{use:{browserName:'chromium',headless:${explicit?'true':'undefined'},locale:'en-AU',viewport:{width:812,height:600}},
        projects:${JSON.stringify(projects)}}})
    if(${cwd===local}&&listeners()!==initial)throw Error('leaked signal handler')
    console.log('END '+code)
  `)
  const child=spawn(process.execPath,['hold.mjs'],{cwd:dir,env,stdio:['ignore','pipe','pipe']})
  let stdout='',stderr='',ready,timer,signalled=false
  function inspect(){
    if(ready!==undefined)return
    ready=stdout
    put(dir,'inspect',String(ready.match(/^(?:not )?ok \d+ - /gm)?.length??0))
  }
  function progress(){
    if(!timer&&(stdout+stderr).includes('Browser is open'))timer=setTimeout(inspect,1200)
    if(timer&&stdout.includes('# '+kind+':'+projects.at(-1).name))inspect()
    if(interrupt&&!signalled&&stdout.includes('inspected')){
      signalled=true
      child.kill('SIGINT')
    }
  }
  child.stdout.on('data',b=>{stdout+=b;progress()})
  child.stderr.on('data',b=>{stderr+=b;progress()})
  const timeout=setTimeout(()=>child.kill('SIGTERM'),20000)
  try{
    const [code,signal]=await once(child,'close')
    assert.equal(signal,null,stderr+stdout)
    assert.equal(code,0,stderr+stdout)
    assert.ok(ready,stderr+stdout)
    assert.doesNotMatch(ready,/^# tests /m)
    const select=s=>{
      const lines=s.match(/^(?:(?:not )?ok \d+ - .+|Browser is open\..+|# (?:tests|pass|fail) \d+|END \d+)$/gm)??[]
      // E2E prompts and results travel on independent worker streams.
      if(kind==='e2e'&&lines[0]?.startsWith('Browser is open')&&lines[1]?.startsWith('ok '))lines.unshift(lines.splice(1,1)[0])
      return lines
    }
    return {ready:select(ready),complete:select(stdout),warnings:stderr.trim().split('\n').filter(Boolean),
      echo:stdout.split('\n').filter(line=>line.endsWith('retained fixture')),
      events:read(join(dir,'events')).trim().split('\n')}
  }finally{clearTimeout(timeout);clearTimeout(timer)}
}

for(const pool of ['forks','threads'])for(const kind of ['browser','e2e']){
  test(pool+' retained '+kind+' results arrive before disconnect',async t=>{
    browserTools(t)
    t.after(()=>rmSync(join(local,'suite/node_modules'),{recursive:true,force:true}))
    const run=cwd=>retained(cwd,kind,pool,kind==='browser'&&pool==='threads')
    const expected=await run(pinned)
    const count=expected.ready?.filter(row=>row.startsWith('not ok')).length
    assert.equal(count,kind==='browser'&&pool==='forks'?1:0,JSON.stringify(expected))
    assert.ok(expected.ready.includes('Browser is open. Press Ctrl+C to close.'))
    assert.ok(expected.ready.includes('ok 1 -  > opens # '+kind+':desktop'))
    assert.equal(expected.complete.at(-1),'END '+count)
    if(kind==='browser'||pool==='forks')assert.match(expected.warnings[0],/headless is explicitly true \(project "desktop"\)/)
    else assert.deepEqual(expected.warnings,[])
    if(kind==='e2e')assert.deepEqual(expected.events.slice(0,2),['server closed','page open'])
    assert.deepEqual(expected.echo,kind==='e2e'?[]:Array(count+1).fill('[browser console] retained fixture'))
    assert.ok(expected.events.includes('retained en-AU/812'))
    if(count)assert.ok(expected.events.includes('retained fr-FR/376'))
    const actual=await run(local)
    // The operating system may close independent projects in either order.
    if(kind==='browser'){
      actual.events.sort()
      expected.events.sort()
    }
    assert.deepEqual(actual,expected)
  })
}

test('a retained browser cleanup failure fails the run after a passing result',async t=>{
  browserTools(t)
  t.after(()=>rmSync(join(local,'suite/node_modules'),{recursive:true,force:true}))
  for(const interrupt of [false,true])for(const cwd of [pinned,local]){
    const result=await retained(cwd,'browser','threads',interrupt,true)
    assert.ok(result.ready.includes('ok 1 -  > opens # browser:desktop'))
    assert.match(result.warnings.join('\n'),/Error running tests: Error: release failed/)
    // Remix resolves with the previous exit code on SIGINT, even when
    // closing the browser then fails. Plasma waits for the release.
    assert.equal(result.complete.at(-1),interrupt&&cwd===pinned?'END 0':'END 1')
    assert.deepEqual(result.events,['retained en-AU/812','closed'])
  }
})
