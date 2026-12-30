import './cli-comparison.mjs'
import assert from 'node:assert/strict'
import {before,after,test} from 'node:test'
import {join,resolve} from 'node:path'
import {cpSync,existsSync,mkdirSync,writeFileSync,readFileSync,realpathSync,symlinkSync,renameSync} from 'node:fs'
import {stripVTControlCharacters} from 'node:util'
import {pathToFileURL} from 'node:url'
import {pinned,local,here,requireAt} from './ui-fixture.mjs'
import {execFileSync} from 'node:child_process'
import ts from 'typescript'

const original = process.env.PLASMA_BINARY
const native = resolve(here,'..',process.env.CARGO_TARGET_DIR??'target','debug',process.platform==='win32'?'plasma.exe':'plasma')
const load = dir=>requireAt(dir)(dir===pinned?'remix/cli':'plasma/cli')
function configure(value) {
  if (value==null) delete process.env.PLASMA_BINARY
  else process.env.PLASMA_BINARY=value
}
before(()=>{
  assert.ok(existsSync(native),'Build the local CLI with cargo build --locked --bin plasma')
  configure(native)
})
after(()=>configure(original))
// Keep Node's test reporter streams separate from CLI output capture.
function batch(api,cwd,commands,{comparison=true,compilerDir,foreign}={}) {
  const dir = api===load(local)?local:pinned
  const name = dir===local?'plasma':'remix'
  const script = `
    import assert from 'node:assert/strict'
    import {readFileSync} from 'node:fs'
    import {createRequire} from 'node:module'
    import {fileURLToPath} from 'node:url'
    import * as api from '${name}/cli'
    ${invoke.toString()}
    ${projectCallbacks.toString()}
    const {cwd,commands,foreign} = JSON.parse(readFileSync(0,'utf8'))
    const semver=foreign?.environment ? (await import(${JSON.stringify(import.meta.resolve('semver'))})).default : null
    const responses=[]
    for(const [args,version] of commands) {
      const calls=[]
      const project=foreign && projectCallbacks(foreign,calls,semver)
      const response=await invoke(api,cwd,args,version,project)
      if(foreign)response.calls=calls
      responses.push(response)
    }
    console.log(JSON.stringify(responses))
  `
  // Both providers must see the same physical Oxc runtime and injected files.
  const env = {...process.env}
  if (comparison) env.PLASMA_COMPILER_DIR=here
  else for (const key of Object.keys(env)) {
    if (key.startsWith('PLASMA_') && key!=='PLASMA_BINARY') delete env[key]
  }
  if (compilerDir!==undefined) env.PLASMA_COMPILER_DIR=compilerDir
  delete env.NODE_TEST_CONTEXT
  // File workers inherit execArgv. Give them a file-based entry point so
  // --input-type does not break the pinned runner's child processes.
  const entry=join(dir,'.cli-batch.mjs')
  writeFileSync(entry,script)
  return JSON.parse(execFileSync(process.execPath,[entry],{
    cwd:dir,input:JSON.stringify({cwd,commands,foreign}),encoding:'utf8',timeout:30000,env
  }))
}
function run(api,cwd,args,version=' 2.3.4-local ') {
  return batch(api,cwd,[[args,version]])[0]
}
async function invoke(api,cwd,argv,version=' 2.3.4-local ',project) {
  const before = process.cwd()
  const compiler = process.env.PLASMA_COMPILER_DIR
  const out=process.stdout.write,err=process.stderr.write
  let stdout='',stderr='',code
  const args = Object.freeze([...argv])
  try {
    process.stdout.write=chunk=>{stdout+=chunk;return true}
    process.stderr.write=chunk=>{stderr+=chunk;return true}
    code=await api.runRemix(args,{cwd,remixVersion:version,...project && {project}})
  } finally {
    process.stdout.write=out
    process.stderr.write=err
  }
  assert.equal(process.cwd(),before)
  assert.equal(process.env.PLASMA_COMPILER_DIR,compiler)
  return {code,stdout,stderr}
}

test('installed cli dispatch preserves the host process, output routes, global flags and failure codes',async()=>{
  const api = load(local)
  const {rows}=JSON.parse(execFileSync(process.execPath,[join(here,'cli-interface.mjs')],{encoding:'utf8'}))
  const responses=batch(api,local,rows.map(row=>[row.argv]))
  for(const [i,row] of rows.entries()) {
    const {code,stdout,stderr}=responses[i]
    assert.deepEqual({argv:row.argv,code,stdout:Boolean(stdout),stderr:Boolean(stderr),version:stdout.trim()==='2.3.4-local',
      colour:stripVTControlCharacters(stdout+stderr)!==stdout+stderr},row,JSON.stringify(row.argv)+' '+stderr)
  }
  assert.deepEqual(Object.keys(api).sort(),['loadConfig','runRemix'])
  assert.equal((await run(api,local,['--version'],'  ')).stdout.trim(),requireAt(local)('plasma/package.json').version)
})

test('installed cli resolves nested settings, repeated global options and asset paths in a private project',async()=>{
  const projects = []
  for (const dir of [pinned,local]) {
    const api=load(dir)
    const root=join(dir,'app with spaces')
    const cwd=join(root,'app')
    mkdirSync(cwd,{recursive:true})
    writeFileSync(join(cwd,'song.txt'),'A')
    writeFileSync(join(cwd,'draft.txt'),'B')
    const name=dir===pinned?'remix.json':'plasma.json'
    const asset={rootDir:'.',basePath:'/build',allowFiles:['app/**'],denyFiles:['app/draft.txt'],files:{extensions:['.txt']}}
    writeFileSync(join(root,name),JSON.stringify({assets:asset,doctor:{strict:false}}))
    assert.deepEqual(await api.loadConfig(pathToFileURL(cwd)),await api.loadConfig(join(root,name)))
    const results=[]
    for(const args of [['assets'],['assets','inspect','/build/app/song.txt'],['assets','inspect','/build/app/draft.txt'],
      ['--config','wrong','assets','--config=../'+name],['--','--no-color','--','-v']]) {
      const response=await run(api,cwd,args)
      assert.equal(response.code,0,response.stderr)
      results.push(response)
    }
    projects.push(results)
    asset.files.extensions = ['txt']
    writeFileSync(join(root,name),JSON.stringify({assets:asset}))
    assert.equal((await run(api,cwd,['assets'])).code,1)
    writeFileSync(join(root,name),'{"unknown":1}')
    assert.equal((await run(api,cwd,['version'])).code,0)
    assert.equal((await run(api,cwd,['--config','../'+name,'version'])).code,1)
  }
  assert.match(projects[0][0].stdout,/song\.txt/)
  assert.deepEqual(projects[1],projects[0])
})

test('installed assets honours native transforms in discovered and explicitly selected plasma.json only',()=>{
  const root=join(local,'native transforms'), settings=join(root,'site settings')
  const cwd=join(settings,'site/app'), other=join(root,'other')
  mkdirSync(cwd,{recursive:true})
  mkdirSync(other)
  writeFileSync(join(cwd,'main.ts'),'export const mode: string = process.env.NODE_ENV')
  writeFileSync(join(other,'plasma.json'),'{broken}')
  const save=(name,assets)=>writeFileSync(join(settings,name),JSON.stringify({assets}))
  const common={rootDir:'site',basePath:'/build',allowFiles:['app']}
  const transforms={...common,scripts:{define:{'process.env.NODE_ENV':'"production"'}},fingerprint:true,minify:true}
  save('reference.json',common)
  for(const name of ['plasma.json','remix.json','custom.json'])save(name,transforms)
  const inspect=['assets','inspect','/build/app/main.ts']
  const flag=name=>'--config=../site settings/'+name
  const expected=run(load(pinned),other,[flag('reference.json'),...inspect])
  assert.equal(expected.code,0,expected.stderr)
  assert.match(expected.stdout,/Status: reachable/)
  const api=load(local)
  assert.deepEqual(run(api,cwd,inspect),expected)
  assert.deepEqual(run(api,cwd,['--config','../../plasma.json',...inspect]),expected)
  assert.deepEqual(run(api,other,[...inspect,flag('plasma.json')]),expected)

  // A native transform is a Plasma extension. Other paths and commands
  // retain Remix's configuration checks, even when no native task runs.
  const strict=[
    [[flag('remix.json'),...inspect]], [[flag('custom.json'),...inspect]],
    [[flag('plasma.json'),'version']], [[flag('plasma.json'),'assets','--help']]
  ]
  const errors=batch(load(pinned),other,strict)
  for(const result of errors) {
    assert.equal(result.code,1)
    assert.match(result.stderr,/Unknown property "scripts" at assets\.scripts/)
  }
  assert.deepEqual(batch(api,other,strict),errors)
  save('plasma.json',{...transforms,minify:'yes'})
  const invalid=run(api,cwd,inspect)
  assert.equal(invalid.code,1)
  assert.equal(invalid.stdout,'')
  assert.match(invalid.stderr,/Invalid assets settings: .*expected a boolean/)
  assert.deepEqual(run(api,other,[flag('plasma.json'),...inspect]),invalid)
})

test('installed cli preserves config selection, source diagnostics and option precedence before dispatch',()=>{
  const root=join(local,'cli diagnostics'),cwd=join(root,'app')
  mkdirSync(cwd,{recursive:true})
  writeFileSync(join(root,'remix.json'),'{\n  "doctor": { "strict": "yes" }\n}')
  writeFileSync(join(root,'selected.json'),'{"doctor":{"strict":false}}')
  writeFileSync(join(root,'broken.json'),'{"doctor": }')
  const commands=[
    ['version'],['--config=../missing.json','version','--config','../selected.json'],
    ['--config=../missing.json','--help'],['version','--config=../broken.json'],
    ['--config=../remix.json','version'],['doctor','--unknown'],['test','--json'],
    ['--config=','version'],['version','--config','--help'],
    ['new','--app-name'],['db','rollback','--step'],
    ['--config=../selected.json','doctor','--unknown'],['routes','song'],
    ['routes','--json','--table'],['routes','--verbose','--json'],['routes','--no-headers'],
    ['routes','--json','--table','--unknown']
  ]
  function capture(dir) {
    return batch(load(dir),cwd,commands.map(args=>[['--no-color',...args]])).map(({code,stdout,stderr})=>{
      // Prose and examples are specific to each CLI. Compare the complete
      // diagnostic, including source positions and the applicable usage.
      const [diagnostic,help]=stderr.split('\n\nUsage:\n')
      const usage=help?.split('\n\n')[0].replace(/^  (?:remix|plasma) /gm,'')
      return {code,stdout,diagnostic,usage}
    })
  }
  const expected=capture(pinned)
  assert.ok(expected.slice(0,2).every(result=>result.code===0&&result.stdout==='2.3.4-local\n'))
  assert.ok(expected.slice(2).every(result=>result.code===1&&!result.stdout&&result.diagnostic.startsWith('Error [RMX_')))
  assert.match(expected[4].diagnostic,/remix\.json:2:\d+: Expected a boolean at doctor\.strict/)
  assert.deepEqual(expected.slice(5,7),[expected[4],expected[4]])
  configure('relative')
  try {
    const actual=capture(local)
    for (const [i,args] of commands.entries()) assert.deepEqual(actual[i],expected[i],args.join(' '))
  } finally { configure(native) }
})

test('installed asset argument diagnostics retain configuration and option precedence',()=>{
  const root=join(local,'asset errors'),cwd=join(root,'app')
  mkdirSync(cwd,{recursive:true})
  writeFileSync(join(cwd,'remix.json'),'{}')
  writeFileSync(join(cwd,'main.ts'),'export const answer = 42')
  writeFileSync(join(root,'plasma.json'),JSON.stringify({assets:{basePath:'/build',allowFiles:['app']}}))
  writeFileSync(join(root,'broken.json'),'{?}')
  writeFileSync(join(root,'settings.json'),'{"doctor":{"strict":true}}')
  const explicit='--config=../plasma.json'
  const cases=[
    ['INVALID_OPTION_VALUE','assets','inspect'],
    ['UNKNOWN_COMMAND','assets','other'],
    ['UNKNOWN_ARGUMENT','assets','--text'],
    ['UNKNOWN_ARGUMENT','assets','inspect','--oops'],
    ['UNKNOWN_ARGUMENT','assets','--','--config=../plasma.json'],
    ['UNKNOWN_ARGUMENT','assets','other','--option=value'],
    ['UNEXPECTED_ARGUMENT','assets','inspect','app/main.ts','extra','--late'],
    ['CONFIG_NOT_FOUND','--config=missing/plasma.json','assets','inspect'],
    ['CONFIG_NOT_FOUND','assets','inspect','file://nonlocal/path','--config=missing/plasma.json'],
    ['INVALID_CONFIG','--config=../broken.json','assets','--unknown'],
    ['ASSETS_CONFIG_REQUIRED','assets'],
    ['ASSETS_CONFIG_REQUIRED','assets','inspect','app/main.ts'],
    ['ASSETS_CONFIG_REQUIRED','--config=../settings.json','assets','inspect','file://nonlocal/path'],
    ['INVALID_OPTION_VALUE',explicit,'assets','inspect'],
    [null,explicit,'assets','inspect','/build/app/main.ts'],
  ]
  function capture(dir){
    const commands=cases.map(([, ...args])=>[['--no-color',...args]])
    return batch(load(dir),cwd,commands).map(({code,stdout,stderr})=>{
      // The program name differs in the fix and in the usage examples.
      const [diagnostic,help]=stderr.split('\n\nUsage:\n')
      return {code,stdout,diagnostic:diagnostic.replaceAll('`plasma ','`remix '),
        usage:help?.split('\n\n')[0].replace(/^  plasma /gm,'  remix ')}
    })
  }
  const expected=capture(pinned),actual=capture(local)
  for(const [i,[error,...args]] of cases.entries()){
    if(error){
      assert.equal(expected[i].code,1)
      assert.equal(expected[i].stdout,'')
      assert.ok(expected[i].diagnostic.startsWith('Error [RMX_'+error+']'),args.join(' '))
    }else{
      assert.equal(expected[i].code,0)
      assert.match(expected[i].stdout,/Status: reachable/)
    }
    assert.deepEqual(actual[i],expected[i],args.join(' '))
  }
})

test('installed assets inspect returns the same URL diagnostics and exit codes',()=>{
  const inputs=['https://app.invalid/build/app/song.txt?x=1','/build/app/temp/../song.txt',
    'https://','https://app.invalid:bad/build/app/song.txt','file:///build/app%2Fsong.txt','file:///build/%ZZ']
  if(process.platform!=='win32')inputs.push('file://remote.invalid/build/app/song.txt')
  const inspect=dir=>{
    const cwd=join(dir,'asset inspection')
    mkdirSync(join(cwd,'app'),{recursive:true})
    writeFileSync(join(cwd,'app/song.txt'),'title')
    const assets={rootDir:'.',basePath:'/build',allowFiles:['app/**'],files:{extensions:['.txt']}}
    writeFileSync(join(cwd,dir===pinned?'remix.json':'plasma.json'),JSON.stringify({assets}))
    return batch(load(dir),cwd,inputs.map(input=>[['assets','inspect',input]]))
  }
  const expected=inspect(pinned)
  for(const response of expected.slice(0,2)){
    assert.equal(response.code,0)
    assert.match(response.stdout,/Status: reachable/)
  }
  for(const response of expected.slice(2)){
    assert.equal(response.code,1)
    assert.equal(response.stdout,'')
    assert.match(response.stderr,/URL|URI/)
  }
  assert.deepEqual(inspect(local),expected)
})

test('installed assets select the peer helper directory independently of the inspected project',t=>{
  const cwd=join(local,'helper selection')
  const helpers='node_modules/@oxc-project/runtime'
  const helper='/assets/__@remix/injected/@oxc-project/runtime/src/helpers/esm/extends.js'
  const source=join(here,helpers), peer=join(local,helpers)
  const commands=[[['assets']],[['assets','inspect',helper]]]
  const cli=(api,compilerDir)=>batch(api,cwd,commands,{comparison:false,compilerDir})
  mkdirSync(join(cwd,'app'),{recursive:true})
  writeFileSync(join(cwd,'app/main.ts'),'export const title = "hello"')
  writeFileSync(join(cwd,'remix.json'),JSON.stringify({assets:{basePath:'/assets',allowFiles:['app']}}))
  // An unrelated installation in the inspected project cannot opt itself in.
  cpSync(source,join(cwd,helpers),{recursive:true})
  assert.ok(!existsSync(peer))
  const api=load(local)
  const absent=cli(api)
  assert.deepEqual(absent.map(row=>row.code),[0,0])
  assert.equal(absent[0].stdout.trim(),'/assets/app/main.ts -> app/main.ts')
  assert.equal(absent[1].stdout.trim(),'Status: unmapped')
  const expected=cli(load(pinned))
  assert.ok(expected[0].stdout.includes(helper+' -> '))
  assert.match(expected[1].stdout,/Status: reachable/)
  cpSync(source,peer,{recursive:true})
  t.after(()=>renameSync(peer,join(cwd,'copied runtime')))
  const installed=expected.map(row=>({...row,stdout:row.stdout.replaceAll(realpathSync(source),realpathSync(peer))}))
  assert.deepEqual(cli(api),installed)
  assert.deepEqual(cli(api,here),expected)
  const invalid=batch(api,cwd,[[['assets']],[['completion','--','2','remix','test','--re']]],{comparison:false,compilerDir:'relative'})
  assert.equal(invalid[0].code,1)
  assert.match(invalid[0].stderr,/PLASMA_COMPILER_DIR must be an absolute path/)
  assert.equal(invalid[1].code,0)
})

test('installed cli protects the application from implicit execution and unconfirmed destructive commands',async()=>{
  const api=load(local)
  const sentinel=join(local,'preserve.sqlite')
  writeFileSync(sentinel,'unchanged')
  for (const command of ['wipe','reset']) {
    const result=await run(api,local,['db','--file',sentinel,command])
    assert.equal(result.code,1)
    assert.match(result.stderr,/--force/)
    assert.equal(readFileSync(sentinel,'utf8'),'unchanged')
  }
  configure('relative')
  try {
    const refused=await run(api,local,['doctor'])
    assert.equal(refused.code,1)
    assert.match(refused.stderr,/absolute/)
    configure()
    const missing=await run(api,local,['routes'])
    assert.equal(missing.code,1)
    assert.match(missing.stderr,/--with-cli/)
  } finally { configure(native) }
})

test('installed cli forwards native Node test files without changing caller globals',async()=>{
  const root=join(local,'test consumer')
  mkdirSync(root)
  const file=join(root,'feature.test.mjs')
  for(const ok of [true,false]) {
    writeFileSync(file,"import {test} from 'plasma/test'\ntest('consumer assertion',()=>{"+
      (ok?'':"throw Error('consumer failure')")+"})")
    const result=await run(load(local),root,['test','**/*.test.mjs','--type','server','--reporter','tap'])
    assert.equal(result.code,ok?0:1,JSON.stringify(result))
    assert.match(result.stdout,/consumer assertion/)
    if(!ok) assert.match(result.stdout+result.stderr,/consumer failure/)
  }
})

test('portable test selection treats help-looking words after -- as patterns and honours repeated flags',()=>{
  // An invalid native host must never be consulted to run the JS tests.
  configure('relative')
  try {
    for (const dir of [pinned,local]) {
      const cwd=join(dir,'literal selection')
      mkdirSync(cwd)
      const name=dir===pinned?'remix':'plasma'
      writeFileSync(join(cwd,'literal--help.test.ts'),
        "import {it} from '"+name+"/test'\nit('selected as a file',()=>{})")
      writeFileSync(join(cwd,'other.test.ts'),"throw Error('unexpected file')")
      writeFileSync(join(cwd,'settings.json'),'{"test":{"type":["server"],"quiet":true}}')
      const flags=['--config','missing','test','--config=settings.json','--quiet','--no-quiet',
        '--concurrency=0','-c','1','--reporter=dot','-r','tap','--']
      const results=batch(load(dir),cwd,[[[...flags,'--help']],[[...flags,'-h']],[[...flags,'--config=missing']]])
      assert.deepEqual(results.map(r=>r.code),[0,0,1],JSON.stringify(results))
      for (const {stdout} of results.slice(0,2)) assert.match(stdout,/selected as a file/)
      assert.doesNotMatch(results[2].stderr,/configuration file|PLASMA_BINARY/)
    }
  } finally { configure(native) }
})

test('installed new creates a named project that routes and doctor can inspect from a child directory',()=>{
  function observe(dir) {
    const api=load(dir), cwd=join(dir,'create and inspect')
    mkdirSync(cwd)
    mkdirSync(join(cwd,'app'))
    writeFileSync(join(cwd,'app/routes.ts'),"throw Error('must not inspect the parent workspace')")
    writeFileSync(join(cwd,'package.json'),'{"private":true,"type":"module"}')
    const created=run(api,cwd,['new','My_album-API','--no-color'],'3.5.0')
    assert.equal(created.code,0,created.stderr)
    const project=realpathSync(join(cwd,'My_album-API'))
    if(dir===pinned)symlinkSync(join(here,'node_modules'),join(project,'node_modules'),'junction')
    const name=dir===pinned?JSON.parse(readFileSync(join(project,'package.json'),'utf8')).name:
      readFileSync(join(project,'Cargo.toml'),'utf8').match(/^name = "(.+?)"/m)[1]
    const nested=join(project,'tools')
    mkdirSync(nested,{recursive:true})
    const [routes,doctor,table,conflict]=batch(api,nested,[
      [['routes','--json']],[['doctor','--json','--strict']],[['routes','--table']],[['routes','--table','--json']]
    ])
    assert.equal(routes.code,0,routes.stderr)
    const listing=JSON.parse(routes.stdout)
    const report=JSON.parse(doctor.stdout)
    const file=join(project,dir===pinned?'app/routes.ts':'src/studio.rs')
    for(const data of [listing,report]){
      assert.equal(data.appRoot,project)
      assert.equal(data.routesFile,file)
    }
    assert.ok(listing.tree.length)
    assert.equal(readFileSync(join(cwd,'package.json'),'utf8'),'{"private":true,"type":"module"}')
    assert.match(table.stdout,/GET/)
    assert.equal(conflict.code,1)
    renameSync(file,file+'.saved')
    const [missing,repair,repaired]=batch(api,nested,[
      [['doctor','--json','--strict']],[['doctor','--json','--fix']],[['routes','--json']]
    ])
    assert.equal(missing.code,1)
    assert.equal(JSON.parse(missing.stdout).findings[0].code,'routes-file-missing')
    assert.equal(JSON.parse(repair.stdout).appliedFixes[0].code,'routes-file-missing')
    assert.ok(existsSync(file))
    assert.equal(JSON.parse(repaired.stdout).routesFile,file)
    assert.equal(readFileSync(join(cwd,'package.json'),'utf8'),'{"private":true,"type":"module"}')
    return {name,title:created.stdout,codes:[routes.code,doctor.code,table.code,conflict.code,missing.code,repair.code,repaired.code],
      suites:report.suites.map(({name,status})=>[name,status])}
  }
  const expected=observe(pinned)
  assert.equal(expected.name,'my-album-api')
  assert.equal(expected.codes[1],0,JSON.stringify(expected))
  assert.deepEqual(observe(local),expected)
})

// Serialised into the installed consumer. Only this caller imports trusted
// TypeScript. The CLI chooses the URL and the stage at which it is needed.
function projectCallbacks({sync,environment,omitLoader},calls,semver) {
  assert.deepEqual(Object.keys(process.env).filter(key=>key.startsWith('PLASMA_')),['PLASMA_BINARY'])
  const project={
    loadRoutes(file) {
      assert.ok(file instanceof URL)
      calls.push(['routes',file.href])
      return sync ? createRequire(file)(fileURLToPath(file)) : import(file.href)
    }
  }
  if(omitLoader)delete project.loadRoutes
  if(environment)project.environment=(file,range)=>{
    assert.ok(file instanceof URL)
    calls.push(['environment',file.href,range])
    let installed=true
    try { createRequire(file).resolve('remix/package.json') }
    catch(error) {
      if(error.code!=='MODULE_NOT_FOUND')throw error
      installed=false
    }
    const supported=range.trim() && semver.validRange(range) ? semver.satisfies(process.version,range) : null
    const result={version:process.version,installed,supported}
    return sync ? result : Promise.resolve(result)
  }
  return project
}

function foreignFixture(name,{installed=true,range='>=24'}={}) {
  const root=join(realpathSync(local),'foreign '+name)
  const cwd=join(root,'tools'),file=join(root,'app/routes.ts'),pkg=join(root,'package.json')
  mkdirSync(cwd,{recursive:true})
  mkdirSync(join(root,'app'))
  if(installed)symlinkSync(join(here,'node_modules'),join(root,'node_modules'),'junction')
  writeFileSync(pkg,JSON.stringify({type:'module',engines:{node:range},dependencies:{remix:'3.5.0'}}))
  const run=(dir,args,foreign)=>batch(load(dir),cwd,[[['--no-color',...args],'3.5.0']],{comparison:false,foreign})[0]
  return {
    file,pkg,load:['routes',pathToFileURL(file).href],
    check:range=>['environment',pathToFileURL(pkg).href,range],
    reference:args=>run(pinned,args),
    inspect:(args,foreign={})=>run(local,args,foreign)
  }
}

function matchForeign({calls,...actual},expected,order) {
  assert.equal(actual.code,expected.code,actual.stderr)
  assert.equal(actual.stderr,expected.stderr)
  if(expected.stdout)assert.deepEqual(JSON.parse(actual.stdout),JSON.parse(expected.stdout))
  else assert.equal(actual.stdout,'')
  assert.deepEqual(calls,order)
}

test('installed foreign routes preserve typed getters and shared branches through caller-supplied imports',()=>{
  const {file,load,inspect,reference}=foreignFixture('shared')
  writeFileSync(file,`
    const paths: string[] = ['news']
    let visits = 0
    const branch = Object.fromEntries(paths.map(name=>[name,{
      get method() { return ++visits === 1 ? 'GET' : 'HEAD' },
      pattern:{ toString(){return '/'+name}, [Symbol.toPrimitive](){return '/wrong'} }
    }]))
    export const routes = {first:branch, second:branch}
  `)
  const args=['routes','--json']
  const expected=reference(args)
  assert.equal(expected.code,0,expected.stderr)
  assert.deepEqual(JSON.parse(expected.stdout).tree.map(group=>{
    const {name,method,pattern}=group.children[0]
    return [name,method,pattern]
  }),[['first.news','GET','/news'],['second.news','HEAD','/news']])
  for(const sync of [false,true])matchForeign(inspect(args,{sync}),expected,[load])
})

test('installed foreign routes retain loader diagnoses for cycles, getters, failed imports and missing exports',()=>{
  const {file,load,inspect,reference}=foreignFixture('failures')
  const args=['routes','--json']
  const cases=[
    ['export const routes: Record<string,unknown> = {}\nroutes.loop=routes',/cycle at "loop" via "routes"/],
    ['export const routes={get home(){throw Error("bad getter")}}',/bad getter/],
    ['throw Error("unavailable routes")\nexport const routes={}',/unavailable routes/],
    ['throw Error();export const routes={}',/Route-map loader failed\./],
    ['throw Error("   route unavailable    ");export const routes={}',/\nroute unavailable\n/],
    ['export const other={}',/must export a named "routes" value/]
  ]
  for(const [source,detail] of cases) {
    writeFileSync(file,source)
    const expected=reference(args)
    assert.equal(expected.code,1)
    assert.match(expected.stderr,/RMX_ROUTE_MAP_LOADER_FAILED/)
    assert.match(expected.stderr,detail)
    matchForeign(inspect(args),expected,[load])
  }
})

test('installed foreign doctor checks engine support and installation before requesting routes',()=>{
  const args=['doctor','--json','--strict']
  const cases=[
    ['owner','>=24',true,['missing-owner'],true],
    ['blocked','>=24',false,['remix-install-missing'],false],
    ['unsupported','<24',true,['node-version-unsupported'],false],
    ['malformed','unknown',true,['node-engine-unparseable','missing-owner'],true]
  ]
  for(const [name,range,installed,findings,loads] of cases) {
    const {file,inspect,reference,check,load}=foreignFixture(name,{installed,range})
    writeFileSync(file,'export const routes={home:{method:"GET",pattern:{toString(){return "/"}}}}')
    const expected=reference(args)
    assert.equal(expected.code,1)
    assert.deepEqual(JSON.parse(expected.stdout).findings.map(f=>f.code),findings)
    matchForeign(inspect(args,{environment:true,sync:true}),expected,loads?[check(range),load]:[check(range)])
  }
})

test('installed foreign doctor rechecks a repaired manifest before loading the new routes file',()=>{
  const {file,pkg,inspect,reference,check,load}=foreignFixture('repair')
  const original=JSON.stringify({type:'module',name:'repair'})
  writeFileSync(pkg,original)
  const args=['doctor','--json','--fix']
  const expected=reference(args)
  const report=JSON.parse(expected.stdout)
  assert.deepEqual(report.appliedFixes.map(f=>f.code),['node-engine-missing','routes-file-missing'])
  const repaired=JSON.parse(readFileSync(pkg,'utf8'))
  const created=readFileSync(file,'utf8')
  renameSync(file,file+'.pinned')
  writeFileSync(pkg,original)
  matchForeign(inspect(args,{environment:true}),expected,[check(''),check('>=24.3.0'),load])
  assert.deepEqual(JSON.parse(readFileSync(pkg,'utf8')),repaired)
  assert.equal(readFileSync(file,'utf8'),created)
})

test('installed foreign doctor refuses repairs without a caller environment',()=>{
  const {pkg,file,inspect}=foreignFixture('no environment')
  const original=JSON.stringify({type:'module'})
  writeFileSync(pkg,original)
  const refused=inspect(['doctor','--json','--fix'])
  assert.equal(refused.code,1)
  assert.match(refused.stderr,/project\.environment/)
  assert.deepEqual(refused.calls,[])
  assert.equal(readFileSync(pkg,'utf8'),original)
  assert.equal(existsSync(file),false)
})

test('installed foreign doctor requires the route callback before making any repair',()=>{
  const {pkg,file,inspect}=foreignFixture('no loader')
  const original=JSON.stringify({type:'module'})
  writeFileSync(pkg,original)
  const refused=inspect(['doctor','--json','--fix'],{environment:true,omitLoader:true})
  assert.equal(refused.code,1)
  assert.match(refused.stderr,/project\.loadRoutes/)
  assert.deepEqual(refused.calls,[])
  assert.equal(readFileSync(pkg,'utf8'),original)
  assert.equal(existsSync(file),false)
})

test('installed foreign callbacks stay idle for native Studio, help and rejected flags',()=>{
  const {api,tools,file}=installedStarter(local,'CallbackStudio')
  const commands=[['routes','--json'],['doctor','--json'],['routes','--help'],['routes','--table','--json']]
  const results=batch(api,tools,commands.map(args=>[args,'3.5.0']),{comparison:false,foreign:{environment:true}})
  for(const result of results)assert.deepEqual(result.calls,[])
  assert.deepEqual(results.map(result=>result.code),[0,0,0,1])
  assert.equal(JSON.parse(results[0].stdout).routesFile,file)
  assert.equal(JSON.parse(results[1].stdout).routesFile,file)
  assert.match(results[3].stderr,/Cannot combine --json with --table/)
})

// Use the supported PLASMA_BINARY host selection alone. No comparison
// interpreter, project helper or compiler directory may assist these calls.
function installedStarter(dir,name) {
  const api=load(dir), root=realpathSync(dir), project=join(root,name)
  const tools=join(project,'tools'), file=join(project,dir===pinned?'app/routes.ts':'src/studio.rs')
  const cli=(...commands)=>batch(api,tools,commands.map(args=>[args,'3.5.0']),{comparison:false})
  const [created]=batch(api,root,[[['new',name],'3.5.0']],{comparison:false})
  assert.equal(created.code,0,created.stderr)
  if(dir===pinned)symlinkSync(join(here,'node_modules'),join(project,'node_modules'),'junction')
  mkdirSync(tools,{recursive:true})
  return {api,project,tools,file,cli}
}

test('installed routes cross tool packages while doctor and repairs stay in the nearest project',()=>{
  function observe(dir) {
    const {api,tools,file,cli}=installedStarter(dir,'Album')
    const original=readFileSync(file,'utf8')
    mkdirSync(join(tools,'src'),{recursive:true})
    const pkg=JSON.stringify({type:'module',engines:{node:'>=24'},dependencies:{remix:'3.5.0'}})
    writeFileSync(join(tools,'package.json'),pkg)
    // A library alongside the tooling package is not a Studio project.
    writeFileSync(join(tools,'Cargo.toml'),'[package]\nname="tools"\nversion="0.1.0"\n')
    writeFileSync(join(tools,'src/lib.rs'),'pub fn tool() {}\n')
    const [routes,table]=cli(['routes','--json'],['routes','--table','--no-headers','--verbose'])
    assert.equal(routes.code,0,routes.stderr)
    assert.equal(JSON.parse(routes.stdout).routesFile,file)
    assert.equal(table.code,0,table.stderr)
    assert.match(table.stdout,/GET/)

    // Only this nested JS project uses the opt-in comparison host.
    symlinkSync(join(here,'node_modules'),join(tools,'node_modules'),'junction')
    mkdirSync(join(tools,'app/actions'),{recursive:true})
    writeFileSync(join(tools,'app/actions/controller.ts'),'export default {}')
    const [missing,repair,child]=batch(api,tools,[
      [['doctor','--json','--strict']],[['doctor','--json','--fix']],[['routes','--json']]
    ])
    assert.equal(missing.code,1,missing.stderr)
    assert.equal(JSON.parse(missing.stdout).findings[0].code,'routes-file-missing')
    assert.equal(repair.code,0,repair.stderr+repair.stdout)
    assert.equal(child.code,0,child.stderr)
    const report=JSON.parse(repair.stdout), listing=JSON.parse(child.stdout)
    assert.equal(report.appRoot,tools)
    assert.equal(listing.routesFile,join(tools,'app/routes.ts'))
    assert.equal(readFileSync(join(tools,'package.json'),'utf8'),pkg)
    assert.equal(readFileSync(file,'utf8'),original)
    assert.equal(existsSync(join(tools,'src/studio.rs')),false)
    return {fixes:report.appliedFixes.map(fix=>fix.code),tree:listing.tree}
  }
  const expected=observe(pinned)
  assert.deepEqual(expected.fixes,['routes-file-missing'])
  assert.deepEqual(observe(local),expected)
})

test('installed doctor still diagnoses a customised starter and respects stale settings before fixes',()=>{
  function observe(dir) {
    const {project,tools,file,cli}=installedStarter(dir,'Records')
    const settings=join(project,dir===pinned?'remix.json':'plasma.json')
    writeFileSync(settings,'{"doctor":{"strict":"stale"}}')
    const [listing,blocked]=cli(['routes','--json'],['doctor','--json','--fix'])
    assert.equal(JSON.parse(listing.stdout).routesFile,file)
    assert.equal(blocked.code,1)
    assert.match(blocked.stderr,/doctor\.strict/)

    const manifest=join(project,dir===pinned?'package.json':'Cargo.toml')
    const contents=readFileSync(manifest,'utf8')
    const changed=dir===pinned?JSON.stringify({...JSON.parse(contents),description:'Albums'}):
      contents+'\n[package.metadata]\ndescription = "Albums"\n'
    writeFileSync(manifest,changed)
    renameSync(file,file+'.saved')
    const [stale]=cli(['doctor','--json','--fix'])
    assert.equal(stale.code,1)
    assert.equal(existsSync(file),false)
    writeFileSync(settings,'{"doctor":{"strict":true}}')
    writeFileSync(join(tools,'selected.json'),'{"doctor":{"strict":false}}')
    const [absent,...reports]=cli(['routes','--json'],['doctor','--json'],
      ['doctor','--json','--strict','--no-strict'],['doctor','--json','--no-strict','--strict'],
      ['doctor','--config=selected.json','--json'])
    assert.equal(absent.code,1)
    assert.match(absent.stderr,/RMX_ROUTES_FILE_NOT_FOUND/)
    assert.match(absent.stderr,dir===pinned?/app\/routes\.ts/:/src\/studio\.rs/)
    assert.equal(readFileSync(manifest,'utf8'),changed)
    if(dir===local) {
      // The native repair policy only restores the unmodified starter template.
      const [refused]=cli(['doctor','--json','--fix'])
      assert.equal(refused.code,1)
      assert.deepEqual(JSON.parse(refused.stdout).appliedFixes,[])
      assert.equal(existsSync(file),false)
      assert.equal(readFileSync(manifest,'utf8'),changed)
    }
    return reports.map(({code,stdout,stderr})=>{
      assert.equal(stderr,'')
      const report=JSON.parse(stdout)
      assert.equal(report.appRoot,project)
      assert.equal(report.routesFile,file)
      assert.deepEqual(report.findings.map(finding=>finding.code),['routes-file-missing'])
      return [code,report.suites.map(suite=>suite.status)]
    })
  }
  const expected=observe(pinned)
  assert.deepEqual(expected.map(([code])=>code),[1,0,1,0])
  assert.deepEqual(observe(local),expected)
})

test('installed new resolves the target before naming the starter and refuses occupied destinations',()=>{
  function observe(dir) {
    const cwd=join(dir,'target selection','Album_Studio')
    mkdirSync(cwd,{recursive:true})
    const api=load(dir)
    const created=batch(api,cwd,[
      [['new','scratch/..','--no-color']],
      [['new','pending/../Live_Album','--no-color']]
    ])
    const nested=join(cwd,'Live_Album')
    const names=[cwd,nested].map((path,i)=>{
      assert.equal(created[i].code,0,created[i].stderr)
      assert.equal(existsSync(join(path,'node_modules')),false)
      return dir===pinned ? JSON.parse(readFileSync(join(path,'package.json'),'utf8')).name :
        readFileSync(join(path,'Cargo.toml'),'utf8').match(/^name = "(.+?)"/m)[1]
    })
    // Protect a file that both starters generate, including when '..' hides
    // the existing destination behind a missing intermediate directory.
    const notes=join(nested,'README.md')
    writeFileSync(notes,'keep my changes')
    const failed=batch(api,cwd,[
      [['new','unused/../Live_Album']], [['new','Live_Album/README.md','--force']],
      [['new','--app-name=Music']], [['new','invalid','--app-name=---']],
      [['new','ignored','--template=music']]
    ])
    assert.ok(failed.every(row=>row.code===1 && !row.stdout && row.stderr.trim()))
    assert.equal(readFileSync(notes,'utf8'),'keep my changes')
    for (const name of ['scratch','pending','unused','invalid','ignored']) {
      assert.equal(existsSync(join(cwd,name)),false,name)
    }
    const collisions=failed.slice(0,2).map(result=>{
      // Product names and examples differ. Compare the complete operation
      // trace, diagnostic, fix and usage signature with project-relative paths.
      const [diagnostic,usage]=result.stderr.replaceAll(cwd,'<project>').split('\n\nUsage:\n')
      assert.ok(usage)
      return [diagnostic,usage.split('\n')[0].trim().replace(/^(remix|plasma) /,'')]
    })
    return {names,output:created.map(result=>result.stdout),collisions,
      errors:failed.slice(2).map(result=>result.stderr.split('\n\n')[0])}
  }
  const expected=observe(pinned)
  assert.deepEqual(expected.names,['album-studio','live-album'])
  assert.match(expected.collisions[0][0],/RMX_TARGET_DIRECTORY_NOT_EMPTY/)
  assert.match(expected.collisions[1][0],/RMX_TARGET_PATH_NOT_DIRECTORY/)
  assert.match(expected.errors[0],/RMX_MISSING_TARGET_DIRECTORY/)
  assert.match(expected.errors[1],/RMX_INVALID_PACKAGE_NAME/)
  assert.match(expected.errors[2],/RMX_UNKNOWN_ARGUMENT/)
  assert.deepEqual(observe(local),expected)
})

test('installed new honours the final display name, repeated confirmation and help before mutation',()=>{
  for (const dir of [pinned,local]) {
    const cwd=join(dir,'project creation'), created=join(cwd,'demo')
    mkdirSync(created,{recursive:true})
    writeFileSync(join(created,'preserve.txt'),'untouched')
    const results=batch(load(dir),cwd,[
      [['new','--app-name','Early','demo','--force','--app-name=Late Title','--force']],
      [['new','bad-value','--app-name=','--app-name=Other']],
      [['new','bad-flag','--force=false','--force']],
      [['new','ignored','--bad','--help']],
      [['new','--','--another']]
    ])
    assert.deepEqual(results.map(r=>r.code),[0,1,1,0,1],JSON.stringify(results))
    assert.match(results[0].stdout,/Late Title/)
    assert.equal(readFileSync(join(created,'preserve.txt'),'utf8'),'untouched')
    const slug=dir===pinned?JSON.parse(readFileSync(join(created,'package.json'),'utf8')).name:
      readFileSync(join(created,'Cargo.toml'),'utf8').match(/^name = "(.+?)"/m)[1]
    assert.equal(slug,'late-title')
    for(const path of ['bad-value','bad-flag','ignored','--another']) assert.equal(existsSync(join(cwd,path)),false)
  }
})

test('installed help lists only public commands, usage and accepted flags without a native executable',()=>{
  const topics=['assets','completion','help','new','db','doctor','routes','test','version']
  const commands=[[],['-h'],['help'],...topics.flatMap(name=>[['help',name],[name,'--help']]),
    ['db','migrate','-h'],['assets','inspect','--help'],['new'],['db'],['completion'],
    ['help','unknown'],['help','db','status'],['help','serve'],['--config=missing.json','help'],
    ['serve'],['version','unexpected'],['version','--bad'],['version','--']]
  function observe(dir) {
    const responses=batch(load(dir),dir,commands.map(args=>[['--no-color',...args]]))
    return responses.map(({code,stdout,stderr},index)=>{
      const label=commands[index].join(' ')
      assert.equal(stripVTControlCharacters(stdout+stderr),stdout+stderr)
      if (code) {
        assert.equal(stdout,'',label)
        assert.ok(stderr.trim(),label)
        return {code,diagnostic:label.includes('missing.json')?undefined:stderr.match(/\[(RMX_\w+)\]/)?.[1]}
      }
      assert.equal(stderr,'',label)
      const groups={}
      for (const section of stdout.trim().split(/\n\n/)) {
        const [header,...lines]=section.split('\n')
        if (header==='Usage:') groups.usage=lines.map(line=>line.trim().replace(/^(remix|plasma) /,''))
        if (header==='Examples:') groups.examples=lines.length>0
        if (header==='Commands:'||header==='Options:') {
          groups[header]=lines.map(line=>{
            const [name,...description]=line.trim().split(/\s{2,}/)
            assert.ok(description.join('').length,label+' '+name)
            return [name,line.includes('(repeatable)'),line.match(/\(default: (.+)\)$/)?.[1]]
          })
        }
      }
      assert.ok(groups.usage?.length,label)
      assert.ok(groups.examples,label)
      return {code,...groups}
    })
  }
  const expected=observe(pinned)
  assert.ok(expected.slice(-8).every(row=>row.code===1))
  assert.ok(expected.slice(0,-8).every(row=>row.code===0))
  configure()
  try { assert.deepEqual(observe(local),expected) }
  finally { configure(native) }
})

test('installed completion returns the public command and option lists in order',()=>{
  const commands = [
    '', '--', '--config=settings.json --', '--no-color ', 'help ', 'help test ',
    'routes ', 'routes --table --', 'routes --compiled ', 'doctor --', 'build ',
    'assets ', 'assets inspect --', 'assets inspect ', 'new --app-name ',
    'db ', 'db reset --', 'db reset --seed ', 'db status --journal-table ',
    'test --re', 'test --', 'test --reporter files --r', 'test --setup ',
    'test --bogus ', 'test --json ', 'test -- --', 'completion '
  ].map(input=>{
    const words = ['remix',...input.split(' ')]
    return [['completion','--',String(words.length-1),...words]]
  })
  commands.push([['completion','--','1','test','--re','unused']])
  const expected = batch(load(pinned),pinned,commands)
  const actual = batch(load(local),local,commands)
  assert.equal(expected.at(-1).stdout,'mode:values\n--reporter\n')
  for (const [i,[args]] of commands.entries()) {
    assert.equal(expected[i].code,0)
    assert.deepEqual(actual[i],expected[i],JSON.stringify(args))
  }
})

test('installed command boundaries prevent native reinterpretation and defer implicit config for help',()=>{
  for (const dir of [pinned,local]) {
    const cwd=join(dir,'command boundaries')
    mkdirSync(cwd)
    writeFileSync(join(cwd,'remix.json'),'{"assets":{"allowFiles":[]}}')
    writeFileSync(join(cwd,'db.json'),'{"db":{"adapter":{"type":"sqlite","filename":"preserve.sqlite"}}}')
    writeFileSync(join(cwd,'preserve.sqlite'),'unaltered')
    const results=batch(load(dir),cwd,[
      [['--no-color','--','db','wipe','--force','--config=db.json']],
      [['--config=db.json','--','new','unwanted','--no-color']],
      [['assets']],
      [['db']],
      [['db','--unexpected','--help']],
      [['--config=remix.json','db','--help']],
      [['help','test']],
      [['completion','--','2','remix','test','--help']]
    ])
    assert.deepEqual(results.map(r=>r.code),[1,1,1,0,0,1,0,0])
    assert.match(results[2].stderr,/assets\.basePath/)
    assert.match(results[6].stdout,/--only/)
    assert.match(results[7].stdout,/^mode:/)
    assert.equal(readFileSync(join(cwd,'preserve.sqlite'),'utf8'),'unaltered')
    assert.equal(existsSync(join(cwd,'unwanted')),false)
  }
})

test('installed cli rejects native-only names, invalid database options and misplaced terminators before launch',()=>{
  configure('relative')
  try {
    for (const dir of [pinned,local]) {
      const cwd=join(dir,'invalid commands')
      mkdirSync(cwd)
      writeFileSync(join(cwd,'remix.json'),'{"db":{"adapter":{"type":"sqlite","filename":"never.sqlite"}}}')
      const invalid=[
        ['migrate'],['serve'],['build'],['dev'],['__plasma_asset_host'],['help','serve'],
        ['doctor','--node'],['routes','--compiled'],['assets','--text'],
        ['test','--json'],['test','--glob=*.ts'],['test','--exclude','*.test.ts'],['test','--worker-shutdown-timeout=50'],
        ['routes','--'],['version','--'],['doctor','--'],['assets','--'],
        ['--no-color','--','--config=remix.json','db','wipe','--force'],
        ['db','--file','never.sqlite','wipe','--force'],['db','status','--seed','path.sql'],
        ['db','wipe'],['db','wipe','--force=true'],['db','wipe','--force','--'],
        ['db','wipe','--','--force'],['db','reset','--seed=','--seed=present.sql','--force'],
        ['db','rollback','--step','0'],['db','rollback','--step=1','--to','01'],
        ['db','rollback','--step','1','--step=bad'],['db','seed','path.sql'],
        ['db','migrate','--dry-run'],['db','migrate','--connection-env','--to','01']
      ]
      const results=batch(load(dir),cwd,invalid.map(argv=>[argv]))
      for(const [i,{code,stderr}] of results.entries()) {
        assert.equal(code,1,JSON.stringify(invalid[i]))
        assert.ok(stderr.trim())
        assert.doesNotMatch(stderr,/PLASMA_BINARY|absolute executable/)
      }
      assert.equal(existsSync(join(cwd,'never.sqlite')),false)
    }
  } finally { configure(native) }
})

test('installed database commands retain the last repeated values and explicitly confirmed resets',()=>{
  const runs=[]
  for (const dir of [pinned,local]) {
    const cwd=join(dir,'valid database'), migration=join(cwd,'history','01_notes')
    mkdirSync(migration,{recursive:true})
    writeFileSync(join(migration,'up.sql'),'create table notes(id integer primary key)')
    writeFileSync(join(migration,'down.sql'),'drop table notes')
    writeFileSync(join(cwd,'remix.json'),JSON.stringify({db:{
      adapter:{type:'sqlite',filename:'notes.sqlite'},migrations:{directory:'history',journalTable:'journal'}
    }}))
    const results=batch(load(dir),cwd,[
      [['db','migrate','--migrations=missing','--migrations','history','--to=bad','--to','01']],
      [['db','rollback','--step=bad','--step','0x1','--dry-run','--dry-run']],
      [['db','reset','--force','--force']],
      [['db','status','--journal-table=missing','--journal-table','journal']]
    ])
    for (const result of results) assert.equal(result.code,0,result.stderr)
    assert.match(results[1].stdout,/would revert 01_notes/)
    assert.match(results[3].stdout,/01 notes applied/)
    runs.push(results.map(result=>result.stdout))
  }
  assert.deepEqual(runs[0],runs[1])
})

test('installed launch errors release host signal listeners before returning to the caller',async()=>{
  const cwd=join(local,'missing native')
  mkdirSync(cwd)
  configure(join(cwd,'absent'))
  const signals=()=>['SIGINT','SIGTERM'].map(signal=>process.listeners(signal))
  const initial=signals()
  try {
    const result=await invoke(load(local),cwd,['routes'])
    assert.equal(result.code,1)
    assert.match(result.stderr,/ENOENT/)
    assert.deepEqual(signals(),initial)
  } finally { configure(native) }
})

test('installed cli declarations preserve adapter unions and reject invalid commands and settings',()=>{
  const projectOptions=`
options.project={
  async loadRoutes(file) {
    const url:URL=file
    return {routes:{home:{method:'GET',pattern:new URL('/',url)}}}
  },
  environment(file,range) {
    const url:URL=file
    return {installed:url.protocol==='file:',version:process.version,supported:range.trim() ? true : null}
  }
}
await runRemix(['doctor'],options)
await runRemix(['routes'],{project:{loadRoutes:()=>({routes:{}})}})
// @ts-expect-error the loader must return a named routes export
options.project={loadRoutes:async()=>({default:{}})}
// @ts-expect-error callbacks receive a URL object
options.project={loadRoutes:(file:string)=>({routes:{}})}
// @ts-expect-error an engine check must include an installation result
options.project={loadRoutes:()=>({routes:{}}),environment:()=>({version:'v24.0.0',supported:true})}
`
  for(const dir of [local,pinned]){
    const path=join(dir,'cli-consumer.mts')
    writeFileSync(path,`import {loadConfig,runRemix,type RemixConfig,type RunRemixOptions} from 'pkg/cli'
const options:RunRemixOptions={cwd:'.',remixVersion:'custom'}
const code:number=await runRemix(['version'],options)
const config:RemixConfig=await loadConfig(new URL('file:///project/'))
config.db={adapter:{type:'postgres',connectionString:{env:'DATABASE_URL'}}}
config.test={reporter:'dot',pool:'forks',type:['server']}
config.assets={rootDir:'.',allowFiles:['app/**'],basePath:'/build'}
// @ts-expect-error wrong command shape
runRemix('version')
// @ts-expect-error wrong adapter setting
config.db={adapter:{type:'sqlite',uri:'x'}}
// @ts-expect-error invalid reporter
config.test={reporter:'json'}
${dir===local?projectOptions:''}
`.replaceAll("'pkg/",dir===local?"'plasma/":"'remix/"))
    const program=ts.createProgram([path],{module:ts.ModuleKind.NodeNext,target:ts.ScriptTarget.ESNext,
      strict:true,noEmit:true,skipLibCheck:dir===pinned,typeRoots:[join(here,'node_modules/@types')],types:['node']})
    assert.deepEqual(ts.getPreEmitDiagnostics(program).map(e=>ts.flattenDiagnosticMessageText(e.messageText,' ')),[])
  }
})
