// Compare the public commands in disposable project trees. Keep every TAP
// field except timing values. Worker and file order are significant.
import assert from 'node:assert/strict'
import test from 'node:test'
import {spawnSync} from 'node:child_process'
import {constants,cpSync,mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,symlinkSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {createReporter} from '../src/test-reporters.mjs'

const local=fileURLToPath(new URL('../src/test-cli.mjs',import.meta.url))
const moduleURL=new URL('../src/test.js',import.meta.url).href
const normal=text=>text.replaceAll(/duration_ms \d+\.\d{5}/g,'duration_ms TIME')
  .replaceAll(/\(\d+\.\d{2}ms\)/g,'(ms)')
function fixture(t,pinned,browser=false){
  const cwd=mkdtempSync(join(tmpdir(),'runner project '))
  t.after(()=>rmSync(cwd,{recursive:true,force:true}))
  const modules=join(import.meta.dirname,'node_modules')
  // The browser server resolves packages within the project. Give it a
  // private copy, keeping all listeners on loopback for this test.
  if(browser&&pinned)cpSync(modules,join(cwd,'node_modules'),
    {recursive:true,mode:constants.COPYFILE_FICLONE,verbatimSymlinks:true})
  else symlinkSync(modules,join(cwd,'node_modules'),'dir')
  if(browser&&!pinned)symlinkSync(dirname(local),join(cwd,'src'),'dir')
  const api=pinned?'remix/test':moduleURL
  function put(file,text){
    mkdirSync(dirname(join(cwd,file)),{recursive:true})
    writeFileSync(join(cwd,file),text)
  }
  put('package.json','{"type":"module"}')
  put('test.mjs',[
    "import {runRemix} from 'remix/cli'",
    "import {Server} from 'node:http'",
    "const listen=Server.prototype.listen",
    "Server.prototype.listen=function(port,...args){",
    "  if(port===0&&typeof args[0]==='function')args.unshift('127.0.0.1')",
    "  return listen.call(this,port,...args)",
    "}",
    "process.exitCode=await runRemix(['--config','settings/config.json','test',...process.argv.slice(2)],",
    "  {cwd:process.cwd(),remixVersion:'3.5.0'})"
  ].join('\n'))
  function run(args,vars={}){
    const env={...process.env,CI:'true',TERM:'dumb'}
    for(const key of ['FORCE_COLOR','NO_COLOR','NODE_V8_COVERAGE','NODE_OPTIONS'])delete env[key]
    Object.assign(env,vars)
    const child=spawnSync(process.execPath,args,{cwd,env,encoding:'utf8',timeout:18000})
    assert.ifError(child.error)
    assert.equal(child.signal,null,child.stderr)
    return {status:child.status,stdout:normal(child.stdout),stderr:normal(child.stderr)}
  }
  function command(test,args=[],vars={}){
    put('settings/config.json','// nested project\n'+JSON.stringify({test:{
      reporter:'tap',type:['server'],pool:'threads',concurrency:1,...test,
    }}))
    const entry=pinned?['test.mjs']:[local,'--project-cli','--config','settings/config.json']
    return run([...entry,...args],vars)
  }
  function add(file,label){
    put(file,"import {it} from "+JSON.stringify(api)+"\nit("+JSON.stringify(label)+",()=>{})")
  }
  const runner=pinned?'remix/test/cli':new URL('../src/test-cli.mjs',import.meta.url).href
  return {cwd,api,runner,add,put,run,command,read:file=>readFileSync(join(cwd,file),'utf8')}
}

function scoped(t,pinned){
  const f=fixture(t,pinned)
  f.add('unrelated.test.ts','host case')
  f.add('app/ignored.test.ts','excluded case')
  f.put('app/label.ts',[
    'export function title(published:boolean){',
    "  if(published)return 'visible'",
    "  return 'draft'",
    '}',
  ].join('\n'))
  f.put('app/selected.test.ts',[
    "import {it} from "+JSON.stringify(f.api),
    "import {title} from './label.ts'",
    "it('publish',()=>{if(title(true)!=='visible')throw Error('publish')})",
    "it('edit',()=>{if(title(false)!=='draft')throw Error('edit')})",
  ].join('\n'))
  return f
}

test('a structured command hosted in a worker scopes discovery, labels and thresholds to cwd',t=>{
  const projects=[true,false].map(pinned=>{
    const f=scoped(t,pinned)
    symlinkSync(join(f.cwd,'app'),join(f.cwd,'workspace'),'dir')
    f.put('host.mjs',[
      "import {Worker} from 'node:worker_threads'",
      "const host=new Worker(new URL('./scoped.mjs',import.meta.url))",
      "host.once('message',code=>process.exitCode=code)",
    ].join('\n'))
    f.put('scoped.mjs',[
      "import {runRemixTest} from "+JSON.stringify(f.runner),
      "import {parentPort} from 'node:worker_threads'",
      "import {resolve} from 'node:path'",
      "const cwd=process.cwd(),pool=process.env.TEST_POOL",
      "const code=await runRemixTest({cwd:'workspace',pool,type:'server',reporter:'files',only:'publish',",
      "  glob:{test:'**/*.test.ts',exclude:'ignored.test.ts'},",
      "  coverage:{dir:resolve('app',pool),include:'label.ts',branches:100}})",
      "if(process.cwd()!==cwd)throw Error('host cwd changed')",
      "parentPort.postMessage(code)",
    ].join('\n'))
    return f
  })
  for(const pool of ['forks','threads']){
    // A nested thread cannot set NODE_V8_COVERAGE in the process that
    // launches it. Give only the reference collector this empty directory
    // at host startup. Plasma reads the counters from each worker directly.
    const [expected,actual]=projects.map((f,index)=>f.run(['host.mjs'],{
      TEST_POOL:pool,NO_COLOR:'1',
      ...(index===0&&pool==='threads'?{NODE_V8_COVERAGE:join(f.cwd,'app',pool)}:{}),
    }))
    assert.equal(expected.status,1,expected.stdout+expected.stderr)
    assert.match(expected.stderr,/Coverage threshold not met \(branches/)
    assert.match(expected.stdout,/app\/selected\.test\.ts/)
    assert.doesNotMatch(expected.stdout,/ignored|unrelated/)
    assert.deepEqual(actual,expected)
    const [ref,local]=projects.map(f=>f.read('app/'+pool+'/lcov.info'))
    assert.match(ref,/SF:label\.ts/)
    assert.equal(local,ref)
  }
})

test('setup cannot change the calling terminal’s colour choice',t=>{
  for(const forced of [false,true]){
    const [expected,actual]=[true,false].map(pinned=>{
      const f=fixture(t,pinned)
      f.add('colour.test.ts','colour')
      f.put('setup.mjs',forced
        ?"export function globalSetup(){delete process.env.FORCE_COLOR;process.env.NO_COLOR='1'}"
        :"export function globalSetup(){delete process.env.NO_COLOR;process.env.FORCE_COLOR='1'}")
      f.put('run.mjs',"import {runRemixTest} from "+JSON.stringify(f.runner)+
        "; process.exitCode=await runRemixTest({type:'server',reporter:'files',setup:'setup.mjs'})")
      return f.run(['run.mjs'],forced?{FORCE_COLOR:'1'}:{NO_COLOR:'1'})
    })
    assert.equal(expected.status,0,expected.stderr)
    assert.equal(expected.stdout.includes('\x1b['),forced)
    assert.deepEqual(actual,expected)
  }
})

test('scoped LCOV retention matches repeated server hits without hiding fresh threshold failures',t=>{
  const [reference,local]=[true,false].map(pinned=>{
    const f=scoped(t,pinned)
    f.put('app/runner.mjs',[
      "import {runRemixTest} from "+JSON.stringify(f.runner),
      "import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'",
      "const read=name=>readFileSync('.coverage/'+name,'utf8')",
      "const options={type:'server',reporter:'files',glob:{test:'selected.test.ts'}}",
      "const coverage={include:'label.ts',branches:100,"+(pinned?'':'retain:true')+"}",
      "const rows=[]",
      "async function run(pool,only,config=coverage){",
      "  const code=await runRemixTest({...options,pool,only,coverage:config})",
      "  rows.push({code,lcov:read('lcov.info')"+(pinned?'':",retained:read('retained-lcov.info')")+"})",
      "}",
      // A previous collector's raw files must never be loaded into Plasma.
      ...pinned?[]:[
        "mkdirSync('.coverage')",
        "writeFileSync('.coverage/coverage-other.json','not coverage data')",
      ],
      "await run('forks','publish')",
      "await run('threads','edit')",
      ...pinned?[]:[
        "writeFileSync('label.ts',readFileSync('label.ts','utf8').replaceAll('published','isPublic'))",
        "await run('forks','publish')",
        "await run('threads','edit',{...coverage})",
      ],
      "writeFileSync('results.json',JSON.stringify(rows))",
    ].join('\n'))
    f.put('run.mjs',"process.chdir('app'); await import('./app/runner.mjs')")
    const r=f.run(['run.mjs'],{NO_COLOR:'1'})
    assert.equal(r.status,0,r.stdout+r.stderr)
    return JSON.parse(f.read('app/results.json'))
  })
  assert.deepEqual(reference.map(row=>row.code),[1,0])
  assert.match(reference[1].lcov,/FNDA:2,title/)
  assert.deepEqual(local.map(row=>row.code),[1,1,1,1])
  assert.deepEqual(local.slice(0,2).map(row=>row.retained),reference.map(row=>row.lcov))
  assert.match(local[1].lcov,/FNDA:1,title/)
  // An edit or a new coverage object starts a distinct set of counters.
  for(const row of local.slice(2))assert.equal(row.retained,row.lcov)
})

test('direct retention stays inside the selected project and rejects invalid controls',t=>{
  const f=scoped(t,false)
  f.put('run.mjs',[
    "import {runPlasmaTest} from "+JSON.stringify(f.runner),
    "import assert from 'node:assert/strict'",
    "import {readFileSync,cpSync} from 'node:fs'",
    "cpSync('app','second',{recursive:true})",
    "const coverage={retain:true,include:'label.ts',branches:100}",
    "const options={paths:['selected.test.ts'],coverage,pool:'threads'}",
    "await assert.rejects(runPlasmaTest({...options,cwd:'app',coverage:{retain:'yes'}}),/coverage.retain/)",
    "for(const [cwd,only] of [['app','publish'],['second','edit']]){",
    "  assert.equal(await runPlasmaTest({...options,cwd,only}),1)",
    "  const current=readFileSync(cwd+'/.coverage/lcov.info','utf8')",
    "  assert.match(current,/FNDA:1,title/)",
    "  assert.equal(readFileSync(cwd+'/.coverage/retained-lcov.info','utf8'),current)",
    "}",
  ].join('\n'))
  const result=f.run(['run.mjs'],{NO_COLOR:'1'})
  assert.equal(result.status,0,result.stdout+result.stderr)
  assert.equal(result.stderr.match(/Coverage threshold not met/g)?.length,2)
})

const nested=`
  it('global',()=>{})
  describe('outer',()=>{
    it('first',()=>{})
    suite('inner',()=>{
      it('a > b',()=>{})
      it('',()=>{})
      describe('deep',()=>{
        it('save',()=>{})
        it.skip('publish','scheduled')
        it.todo('remove','needs undo')
      })
    })
    describe.skip('queue','unavailable',()=>{
      describe('dispatch',()=>it('send',()=>{}))
    })
    describe.todo('future','pending')
  })
`
test('real TAP names across nested suites, reasons and anchored focus filters',t=>{
  const projects=[true,false].map(pinned=>{
    const f=fixture(t,pinned)
    f.put('settings/flow.test.ts',"import {it,describe,suite} from "+JSON.stringify(f.api)+"\n"+nested)
    return f
  })
  for(const [pool,only,quiet] of [
    ['threads',[],false],
    ['forks',['/outer > inner > deep > save$/i'],true],
    ['threads',['/^outer > inner$/'],false],
    ['threads',['/^ > global$/'],false],
    ['forks',['/^global$/'],true],
    ['threads',['/^outer > inner > $/'],true],
    ['threads',['/outer > inner > deep/g','global'],false],
    ['forks',['/queue|future/'],false],
  ]){
    const [expected,local]=projects.map(f=>f.command({pool,files:['*.test.ts'],only,quiet}))
    assert.equal(expected.status,0,expected.stderr)
    assert.match(expected.stdout,/TAP version 14/)
    assert.deepEqual(local,expected,JSON.stringify({pool,only,quiet}))
  }
})

test('nested config globs select the same tests in the same order',t=>{
  const projects=[true,false].map(pinned=>{
    const f=fixture(t,pinned)
    for(const name of ['app/one','app/two','app/other/four','sub/three','top','ignored/bad']){
      f.add(name+'.test.ts',name)
    }
    f.put('settings/setup.mjs',"export function globalSetup(){console.log('before')} export function globalTeardown(){console.log('after')}")
    return f
  })
  for(const [test,args] of [
    [{files:['../app/*.test.ts','../app/one.test.ts']}],
    [{files:['../top.test.ts','../app/two.test.ts','../app/*.test.ts'],setup:'setup.mjs'}],
    [{files:['../app/**/*.test.ts','../sub/*.test.ts'],exclude:['../app/other/**']}],
    [{files:['../sub/three.test.ts','../app/**/*.test.ts'],exclude:['../app/one.test.ts']},['--glob.exclude','app/two.test.ts']],
    [{files:['../sub/three.test.ts']},['app/**/*.test.ts','top']],
    [{files:['../**/*.test.ts'],exclude:['../ignored/**','../node_modules/**']}],
    [{files:[]},['top']],
    [{files:['../app/*.test.ts'],type:[]}],
    [{files:[],setup:'setup.mjs'}],
    [{files:['../missing/*.test.ts']}],
    [{files:['../app/*.test.ts'],browserFiles:['../app/*.test.ts']}],
  ]){
    const [expected,local]=projects.map(f=>f.command(test,args))
    assert.equal(expected.stderr,'')
    assert.deepEqual(local,expected,JSON.stringify({test,args}))
  }
})

test('project filters run shared browser and E2E modules once per matching context',{timeout:90000},t=>{
  const projects=[true,false].map(pinned=>{
    const f=fixture(t,pinned,true)
    f.put('settings/devices.mjs',"export default {use:{headless:true,locale:'en-AU'},projects:[{name:'tablet'},{name:'desktop'}]}")
    f.put('editor.test.ts',[
      "import {describe,it} from "+JSON.stringify(pinned?'remix/test':'./src/test.js'),
      "describe('editor',()=>describe('preview',()=>{",
      "  const page=typeof document!=='undefined'",
      "  it(page?'component':'workflow',()=>{",
      "    if(page&&navigator.language!=='en-AU')throw Error('locale override ignored')",
      "  })",
      "}))",
    ].join('\n'))
    return f
  })
  const shared={files:['../editor.test.ts'],browserFiles:['../editor.test.ts'],e2eFiles:['../editor.test.ts']}
  for(const [type,names,args] of [
    [['browser','e2e'],['tablet'],[]],
    [['browser'],['tablet'],['--project','desktop']],
    [['e2e'],['tablet','desktop'],['--project','tablet,desktop']],
  ]){
    const test={...shared,type,playwright:{configFile:'devices.mjs',projects:names}}
    const [expected,local]=projects.map(f=>f.command(test,args))
    assert.equal(expected.status,0,expected.stdout+expected.stderr)
    if(type.includes('browser')){
      assert.match(expected.stdout,/editor > preview > component/)
      // The reference mounts HTTP modules. Plasma routes the bundle in
      // Playwright and has no external server or port to announce.
      const line=/^\[remix:test\] Test server running on http:\/\/localhost:\d+\n/m
      assert.match(expected.stdout,line)
      assert.doesNotMatch(local.stdout,line)
      expected.stdout=expected.stdout.replace(line,'')
    }
    if(type.includes('e2e'))assert.match(expected.stdout,/editor > preview > workflow/)
    assert.deepEqual(local,expected)
  }
  for(const playwright of [
    {projects:[]},{projects:['firefox']},{configFile:'devices.mjs',projects:['unknown']},
  ]){
    const [expected,local]=projects.map(f=>f.command({...shared,type:['e2e'],playwright}))
    assert.equal(expected.status,1)
    assert.equal(local.status,1,local.stdout)
    const diagnostic=/No playwright projects found with name\(s\) "[^"]*"/
    assert.match(expected.stderr,diagnostic)
    assert.equal(local.stderr.match(diagnostic)?.[0],expected.stderr.match(diagnostic)[0])
  }
})

function repeated(t,pinned){
  const f=fixture(t,pinned)
  f.put('label.ts',[
    'export function label(edit:boolean){',
    "  if(edit)return 'draft'",
    "  return 'public'",
    '}',
  ].join('\n'))
  f.put('editor.test.ts',[
    "import {it} from "+JSON.stringify(f.api),
    "import {label} from './label.ts'",
    "it('edit',()=>{if(label(true)!=='draft')throw Error('edit')})",
    "it('publish',()=>{if(label(false)!=='public')throw Error('publish')})",
  ].join('\n'))
  f.put('cycles.mjs',[
    pinned?"import {runRemixTest as run} from 'remix/test/cli'":
      "import {runPlasmaTest as run} from "+JSON.stringify(new URL('../src/test-cli.mjs',import.meta.url).href),
    "import {readFileSync,writeFileSync} from 'node:fs'",
    "const rows=[]",
    "for(const {only,env,pool} of JSON.parse(process.argv[2])){",
    "  delete process.env.FORCE_COLOR",
    "  delete process.env.NO_COLOR",
    "  Object.assign(process.env,env)",
    "  const code=await run({pool,only,reporter:'files',concurrency:1,type:['server'],",
    "    glob:{test:['editor.test.ts']},coverage:{include:['label.ts'],lines:100,branches:100}})",
    "  rows.push({code,lcov:readFileSync('.coverage/lcov.info','utf8')})",
    "}",
    "writeFileSync('rows.json',JSON.stringify(rows))"
  ].join('\n'))
  return cycles=>{
    const result=f.run(['cycles.mjs',JSON.stringify(cycles)],cycles[0].env)
    assert.equal(result.status,0,result.stdout+result.stderr)
    return {...result,rows:JSON.parse(f.read('rows.json'))}
  }
}

test('fresh LCOV and colour decisions for each run in a long-lived process',{timeout:60000},t=>{
  const plain={NO_COLOR:'1'},forced={FORCE_COLOR:'1'}
  const cycles=[
    {pool:'forks',env:plain},
    {pool:'threads',only:'edit',env:forced},
    {pool:'forks',only:'publish',env:plain},
    {pool:'threads',env:forced},
  ]
  // The pinned collector accumulates old files in a reused output directory.
  // Each reference generation gets a new tree and contributes its real LCOV.
  const references=cycles.map(cycle=>repeated(t,true)([cycle]))
  assert.deepEqual(references.map(r=>r.rows[0].code),[0,1,1,0])
  for(const [index,ref] of references.entries()){
    const [tests,coverage]=ref.stdout.split('Coverage report:')
    for(const output of [tests,coverage])assert.equal(output.includes('\x1b['),index%2===1)
  }
  const stale=repeated(t,true)(cycles.slice(0,2))
  assert.notDeepEqual(stale.rows[1],references[1].rows[0])
  const local=repeated(t,false)(cycles)
  assert.deepEqual(local.rows,references.flatMap(r=>r.rows))
  assert.equal(local.stdout,references.map(r=>r.stdout).join(''))
  assert.equal(local.stderr,references.map(r=>r.stderr).join(''))
})

test('an explicit colour opt-out covers worker summaries, thresholds and the text table',t=>{
  const cycle={pool:'threads',only:'edit'}
  const expected=repeated(t,true)([{...cycle,env:{NO_COLOR:'1'}}])
  const actual=repeated(t,false)([{...cycle,env:{NO_COLOR:'',FORCE_COLOR:'1'}}])
  assert.equal(actual.rows[0].code,1)
  assert.doesNotMatch(actual.stdout+actual.stderr,/\x1b\[/)
  assert.deepEqual(actual,expected)
})

test('TAP keeps line breaks in all user-supplied labels on one result line',t=>{
  let output=''
  t.mock.method(process.stdout,'write',chunk=>{output+=chunk;return true})
  const reporter=createReporter({reporter:'tap'})
  reporter.file([{file:'input.ts',suiteName:'editor\npreview',name:'load\r\nok 99',
    status:'skipped',reason:'offline\n1..0'}],'browser:phone\u2028not ok 12')
  reporter.finish(0)
  assert.deepEqual(output.split('\n').slice(0,3),[
    'TAP version 14','ok 1 - editor preview > load  ok 99 # browser:phone not ok 12 # SKIP offline 1..0','1..1',
  ])
})

test('ordered project discovery retains hidden tree, dependency and symlink exclusions',t=>{
  const project=fixture(t,false),other=fixture(t,false)
  other.add('outside.test.ts','outside')
  symlinkSync(other.cwd,join(project.cwd,'linked'),'dir')
  project.add('target/compiled.test.ts','compiled')
  project.add('.hidden/hidden.test.ts','hidden')
  project.add('vendor/node_modules/dep.test.ts','dependency')
  project.add('editor.test.ts','editor')
  const out=project.command({files:['../linked/*.test.ts','../**/*.test.ts','../.hidden/*.test.ts'],exclude:[]})
  assert.equal(out.status,0,out.stderr)
  assert.match(out.stdout,/ok 1 -  > editor # server\n1\.\.1/)
  assert.doesNotMatch(out.stdout,/outside|compiled|hidden|dependency/)
})

for(const pool of ['forks','threads'])test(pool+' command counts a worker failure separately from reported tests',t=>{
  const projects=[true,false].map(pinned=>{
    const f=fixture(t,pinned)
    f.put('first.test.ts','process.exit(23)')
    f.add('second.test.ts','after failure')
    return f
  })
  for(const reporter of ['spec','files','dot','tap']){
    const [expected,actual]=projects.map(f=>f.command({
      pool,reporter,files:['../first.test.ts','../second.test.ts'],
    }))
    const message=(pool==='forks'?'Worker process':'Worker')+' exited with code 23'
    for(const result of [expected,actual]){
      assert.equal(result.status,1,result.stderr)
      assert.match(result.stdout,/files 1\n.+suites 0\n.+tests 2\n.+pass 1\n.+fail 1/)
      const [heading,error]=result.stderr.split('\n')
      assert.ok(heading.startsWith('Error running ')&&heading.endsWith('/first.test.ts: '+message),heading)
      assert.equal(error,'Error: '+message)
    }
    assert.equal(actual.stdout,expected.stdout,reporter)
  }
})
