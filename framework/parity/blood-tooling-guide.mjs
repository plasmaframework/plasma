import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {existsSync,mkdirSync,readFileSync,renameSync,symlinkSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {test} from 'node:test'
import {chapter,local,pinned} from './blood-workflows.mjs'

const project = chapter('14-cli-and-tooling.md',
  'cc9e5f33b43d3926d531741e7b1ef272577441d12747027b104c1cbaa79c28dc',0,10)
const modules = join(import.meta.dirname,'node_modules')
const text = file => readFileSync(file,'utf8')
function run(cwd,args,status=0) {
  const env={...process.env,PLASMA_BINARY:resolve(import.meta.dirname,'../target/debug/plasma')}
  delete env.NODE_TEST_CONTEXT
  delete env.NODE_OPTIONS
  const result=spawnSync(process.execPath,args,{cwd,env,timeout:90000,encoding:'utf8'})
  assert.ifError(result.error)
  assert.equal(result.status,status,result.stderr+result.stdout)
  return status && !result.stdout ? result.stderr : result.stdout
}

function tooling(dir) {
  const p=project(dir)
  p.complete()
  const {root,pkg}=p
  mkdirSync(root,{recursive:true})
  if(dir===local) for(const name of ['get-tsconfig','oxc-transform','jsonc-parser','typescript','@types']) {
    symlinkSync(join(modules,name),join(dir,'node_modules',name),'junction')
  }
  const app=join(root,'records'), tools=join(root,'typescript')
  mkdirSync(app)
  writeFileSync(join(app,'keep.txt'),'unchanged')
  const source=`import {runRemix} from '${pkg}/cli'
    import assert from 'node:assert/strict'
    const cwd=process.cwd(), [args,foreign]=JSON.parse(process.argv[1])
    const options={cwd,remixVersion:'3.5.0'}
    if (foreign) options.project={loadRoutes:file=>import(file.href),
      environment:()=>({version:process.version,installed:true,supported:true})}
    const previous=process.exitCode
    const code=await runRemix(['--no-color',...args],options)
    assert.equal(process.cwd(),cwd)
    assert.equal(process.exitCode,previous)
    process.exitCode=code`
  const call=(cwd,args,status=0)=>run(cwd,['--input-type=module','-e',source,JSON.stringify([args,cwd===tools])],status)
  const start=['new','records','--app-name','Record Shop']
  assert.match(call(root,start,1),/not empty/)
  const log=call(root,[...start,'--force'])
  assert.match(log,/Record Shop/)
  assert.equal(text(join(app,'keep.txt')),'unchanged')
  const entry=join(app,dir===local?'app/route_map.blood':'app/routes.ts')
  if(dir===pinned){
    symlinkSync(modules,join(app,'node_modules'),'junction')
    const manifest=JSON.parse(text(join(app,'package.json')))
    assert.equal(manifest.name,'record-shop')
    assert.equal(manifest.scripts.test,'NODE_ENV=test remix test')
    assert.ok(existsSync(join(app,'app/actions/controller.tsx')))
  }else{
    assert.equal(text(join(app,'APP_NAME')).trim(),'record-shop')
    assert.ok(existsSync(join(app,'app/main.blood')))
  }
  const before=text(entry)
  const list=JSON.parse(call(app,['routes','--json']))
  assert.equal(list.routesFile,entry)
  assert.ok(list.tree.some(row=>row.method==='GET'))
  const healthy=JSON.parse(call(app,['doctor','--strict','--json']))
  assert.deepEqual(healthy.findings,[])
  renameSync(entry,entry+'.saved')
  const plan=call(app,['doctor'])
  assert.match(plan,/missing|Missing|routes-file-missing/)
  assert.equal(existsSync(entry),false)
  const report=JSON.parse(call(app,['doctor','--strict','--json'],1))
  const repair=JSON.parse(call(app,['doctor','--fix','--json']))
  assert.ok(existsSync(entry))
  assert.equal(text(entry+'.saved'),before)
  assert.equal(text(join(app,'keep.txt')),'unchanged')
  const help=call(root,['help','routes'])
  assert.equal(help,call(root,['routes','--help']))
  assert.doesNotMatch(help,/\x1b/)
  assert.match(help,/--table/)
  for (const shell of ['bash','zsh']) assert.match(call(root,['completion',shell]),/complete|compdef/)
  const version=call(root,['version'])
  assert.equal(version,call(root,['--version']))

  // A trusted TypeScript project opts into a loader for route inspection.
  // Missing owners remain actionable, even after a metadata repair.
  mkdirSync(join(tools,'app/actions'),{recursive:true})
  if(dir===pinned) symlinkSync(modules,join(tools,'node_modules'),'junction')
  writeFileSync(join(tools,'package.json'),JSON.stringify({type:'module',private:true,
    engines:{node:'>=24'},dependencies:{[pkg]:'3.5.0'}}))
  const path=join(tools,'app/routes.ts')
  writeFileSync(path,`import {route,get} from '${pkg}/routes'
    export const routes = route({home:get('/'),albums:{show:get('/albums/:id')}})`)
  const tree=call(tools,['routes'])
  assert.match(tree,/\[missing\]/)
  const table=call(tools,['routes','--table','--verbose','--no-headers'])
  assert.match(table,/albums\.show.*\/albums\/:id.*app\/actions\/albums/)
  assert.equal(table.trim().split('\n').length,2)
  const ownership=JSON.parse(call(tools,['routes','--json'])).tree
  const warnings=JSON.parse(call(tools,['doctor','--strict','--json'],1))
  const unresolved=JSON.parse(call(tools,['doctor','--fix','--json'],1))
  assert.deepEqual(warnings.findings.map(item=>item.code),['missing-owner','missing-route-directory'])
  assert.deepEqual(unresolved.appliedFixes,[])
  assert.deepEqual(unresolved.remainingFindings,warnings.findings)
  mkdirSync(join(tools,'app/actions/albums'))
  for (const name of ['controller.tsx','albums/controller.tsx']) {
    writeFileSync(join(tools,'app/actions',name),'export default {}')
  }
  assert.deepEqual(JSON.parse(call(tools,['doctor','--json','--strict'])).findings,[])
  return {version,ownership,tree,table,issues:warnings.findings,project:report.findings.map(x=>x.code),
    repaired:repair.appliedFixes.map(x=>x.code),suites:healthy.suites.map(({name,status})=>[name,status])}
}

test('14 create, inspect, diagnose, repair and recheck using the installed dispatcher',()=>{
  const expected=tooling(pinned)
  assert.deepEqual(tooling(local),expected)
})

function transform(dir){
  const {root,pkg}=project(dir)
  const cwd=join(root,'ts-loader')
  mkdirSync(join(cwd,'app'),{recursive:true})
  if(dir===local) for(const name of ['get-tsconfig','oxc-transform','typescript','@types']) {
    if(!existsSync(join(dir,'node_modules',name)))symlinkSync(join(modules,name),join(dir,'node_modules',name),'junction')
  }
  const put=(name,body)=>writeFileSync(join(cwd,name),body)
  put('tsconfig.json',JSON.stringify({compilerOptions:{target:'ESNext',module:'NodeNext',jsx:'react-jsx',
    allowImportingTsExtensions:true,strict:true,skipLibCheck:true,noEmit:true,jsxImportSource:pkg+'/component',
    paths:{'@app/*':['./app/*']}},files:['server.ts']}))
  put('app/title.ts',"export type Title=string\nexport const title:Title='Albums'")
  put('app/page.tsx',`import {title,type Title} from './title.ts'
    export function Page(value:Title=title){return <h1>{value}</h1>}`)
  put('server.ts',`import {Page} from './app/page.tsx'
    console.log(Page().props.children)`)
  const load=['--import',pkg+'/node-tsx','server.ts']
  const tsc=[join(modules,'typescript/bin/tsc'),'--noEmit']
  assert.equal(run(cwd,load),'Albums\n')
  run(cwd,tsc)
  put('server.ts',"import {Page} from './app/page.tsx'\nconsole.log(Page(17).props.children)")
  assert.match(run(cwd,tsc,2),/TS2345/)
  assert.equal(run(cwd,load),'17\n')
  put('server.ts',"import {title} from '@app/title.ts'\nconsole.log(title)")
  run(cwd,tsc)
  assert.match(run(cwd,load,1),/ERR_MODULE_NOT_FOUND/)
  put('server.ts',"import './app/title'")
  assert.match(run(cwd,load,1),/ERR_MODULE_NOT_FOUND/)
  const {createTerminal,stripAnsi}=project(dir).load('terminal')
  const result=[]
  for(const env of [{},{NO_COLOR:'1'}]) {
    const out=[],err=[]
    const terminal=createTerminal({env,stdin:{isTTY:true},stdout:{isTTY:true,write:v=>out.push(v)},stderr:{write:v=>err.push(v)}})
    assert.equal(terminal.isInteractive,true)
    terminal.hideCursor()
    terminal.cursorTo(0,1)
    terminal.clearLine()
    terminal.writeLine(terminal.styles.bold('Albums'))
    terminal.errorLine(terminal.styles.red('Invalid option'))
    terminal.showCursor()
    assert.equal(stripAnsi(out.join('')),'Albums\n')
    assert.equal(stripAnsi(err.join('')),'Invalid option\n')
    assert.equal(err[0].includes('\x1b'),!env.NO_COLOR)
    result.push({out,err})
  }
  return result
}
test('14 execute TSX with separate type checks and injected terminal streams',()=>{
  assert.deepEqual(transform(local),transform(pinned))
})
