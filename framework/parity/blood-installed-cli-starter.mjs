import assert from 'node:assert/strict'
import {spawn,spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {createServer} from 'node:net'
import {cpSync,readFileSync,writeFileSync,mkdirSync,rmSync,symlinkSync,existsSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {test} from 'node:test'
import {chromium,firefox,webkit} from 'playwright'
import {pinned,local,here} from './ui-fixture.mjs'

const env={...process.env,HOST:'127.0.0.1',PORT:'0',NO_COLOR:'1'}
for(const key of ['NODE_TEST_CONTEXT','PLASMA_BINARY','PLASMA_COMPILER_DIR','NODE_OPTIONS'])delete env[key]
function execute(cwd,cmd,args,expected=0) {
  const result=spawnSync(cmd,args,{cwd,env,encoding:'utf8',timeout:60000})
  assert.equal(result.status,expected,[result.error,result.stderr,result.stdout].join('\n'))
  return result
}
const read=path=>readFileSync(path,'utf8')
const json=path=>JSON.parse(read(path))
function cli(root,cwd,args,expected=0) {
  const pkg=root===local?'plasma':'remix'
  const file=join(root,'create-app.mjs')
  writeFileSync(file,"import {runRemix} from '"+pkg+"/cli'\nprocess.exitCode=await runRemix(process.argv.slice(3),"+
    "{cwd:process.argv[2]"+(root===local?",compatibility:'remix-3.5.0'":'')+"})\n")
  return execute(root,process.execPath,[file,cwd,...args],expected)
}

function stageReference(app){
  for(const name of ['remix','@remix-run','es-module-lexer'])cpSync(join(here,'node_modules',name),join(app,'node_modules',name),{recursive:true,dereference:true})
  const file=join(app,'server.ts')
  writeFileSync(file,read(file).replace('const server = await serve({',"const server = await serve({\n  hostname: '127.0.0.1',"))
}

function create(root){
  const app=join(root,'field-notes')
  const args=['new','field-notes','--app-name','Coastal Notes']
  const run=()=>cli(root,root,args)
  assert.match(run().stdout,/Created Coastal Notes at field-notes/)
  for(const name of ['server.ts','hmr.ts','tsconfig.json','README.md','.gitignore','AGENTS.md','app/assets.ts',
    'app/router.ts','app/routes.ts','app/actions/controller.tsx','app/actions/document.tsx','app/actions/home-page.tsx',
    'app/actions/controller.test.ts','app/actions/public/entry.ts','app/actions/public/prompt-button.tsx','public/favicon.svg'])
    assert(existsSync(join(app,name)),name)
  const pkg=json(join(app,'package.json'))
  const saved=read(join(app,'app/routes.ts'))
  writeFileSync(join(app,'app/routes.ts'),'replacement')
  writeFileSync(join(app,'leave.txt'),'unrelated')
  assert.match(cli(root,root,args,1).stderr,/TARGET_DIRECTORY_NOT_EMPTY/)
  assert.equal(read(join(app,'app/routes.ts')),'replacement')
  cli(root,root,[...args,'--force'])
  assert.equal(read(join(app,'app/routes.ts')),saved)
  assert.equal(read(join(app,'leave.txt')),'unrelated')
  const uninstalled=JSON.parse(cli(root,app,['doctor','--strict','--json'],1).stdout)
  assert.deepEqual(uninstalled.suites.map(s=>s.status),['issues','skipped','skipped'])
  if(root===pinned)stageReference(app)
  else{
    mkdirSync(join(app,'node_modules'))
    symlinkSync(resolve(app,pkg.dependencies.plasma.slice(5)),join(app,'node_modules/plasma'),'dir')
  }
  const runAt=(...args)=>cli(root,join(app,'app'),args)
  const report=(...args)=>JSON.parse(runAt(...args).stdout)
  const routes=report('routes','--json').tree
  const ok=report('doctor','--strict','--json')
  assert.deepEqual(ok.suites.map(r=>r.status),['ok','ok','ok'])
  writeFileSync(join(app,'app/routes.ts'),"export const routes={cycle:{}}; routes.cycle.parent=routes")
  const cycle=cli(root,app,['routes','--json'],1)
  assert.match(cycle.stderr,/cycle/i)
  writeFileSync(join(app,'app/routes.ts'),"export default {}")
  const bad=JSON.parse(cli(root,app,['doctor','--strict','--json'],1).stdout)
  assert.deepEqual(bad.suites.map(s=>s.status),['ok','issues','skipped'])
  rmSync(join(app,'app/routes.ts'))
  const missing=JSON.parse(cli(root,app,['doctor','--strict','--json'],1).stdout)
  const repair=report('doctor','--fix','--json')
  const again=report('doctor','--fix','--json')
  assert.deepEqual(again.appliedFixes,[])
  assert.match(read(join(app,'app/routes.ts')),root===local?/plasma\/routes/:/remix\/routes/)
  writeFileSync(join(app,'app/routes.ts'),saved)
  if(root===local){
    const config=join(app,'package.json')
    const {plasma,...peers}=pkg.dependencies
    writeFileSync(config,JSON.stringify({...pkg,dependencies:peers,engines:{node:'n/a'}}))
    assert.equal(report('doctor','--fix','--json').appliedFixes.length,1)
    assert.deepEqual(json(config).dependencies,pkg.dependencies)
    assert.equal(json(config).engines.node,pkg.engines.node)
    assert.equal(resolve(app,pkg.dependencies.plasma.slice(5)),join(local,'node_modules/plasma'))
    assert(!Object.hasOwn(pkg.dependencies,'remix'))
  }
  return {name:pkg.name,engines:pkg.engines,scripts:Object.keys(pkg.scripts).sort(),private:pkg.private,type:pkg.type,
    routes,uninstalled:uninstalled.suites,suites:ok.suites,bad:bad.suites,missing:missing.suites,fixes:repair.appliedFixes}
}

test('TypeScript project creation, forced replacement, nested routes and gated repairs',()=>{
  const expected=create(pinned)
  assert.equal(expected.name,'coastal-notes')
  assert.deepEqual(create(local),expected)
})

test('a staged replacement refuses symbolic links before publishing files',()=>{
  const app=join(local,'refused')
  mkdirSync(app)
  const own=join(local,'owner.txt')
  writeFileSync(own,'owned')
  symlinkSync(own,join(app,'server.ts'))
  assert.match(cli(local,local,['new','refused','--force'],1).stderr,/Conflict/)
  assert.equal(read(own),'owned')
  assert(!existsSync(join(app,'package.json')))
})

test('typecheck and run the generated project under the private CLI',()=>{
  const app=join(local,'checks')
  cli(local,local,['new','checks'])
  execute(app,process.execPath,[join(here,'node_modules/typescript/bin/tsc'),'--noEmit'])
  const result=execute(app,'npm',['test'])
  assert.match(result.stdout+result.stderr,/2 (?:passed|pass)|pass(?:ed)?[^\d]+2/i)
})

async function live(root,checkBrowser){
  const app=join(root,'launch')
  cli(root,root,['new','launch','--app-name','South & North'])
  const pkg=root===local?'plasma':'remix'
  if(root===pinned)stageReference(app)
  const child=spawn(process.execPath,['--import',pkg+'/node-tsx','server.ts'],{
    cwd:app,env:{...env,NODE_ENV:'production'},stdio:['ignore','pipe','pipe']})
  let text=''
  const ended=once(child,'exit')
  try{
    const started=Promise.withResolvers()
    child.stderr.on('data',chunk=>text+=chunk)
    child.stdout.on('data',chunk=>{
      text+=chunk
      const port=text.match(/http:\/\/(?:localhost|127\.0\.0\.1):(\d+)/)?.[1]
      if(port)started.resolve(Number(port))
    })
    const timer=setTimeout(()=>started.reject(Error('Timed out starting application\n'+text)),12000)
    let port
    try{port=await Promise.race([started.promise,ended.then(()=>{throw Error(text)})])}
    finally{clearTimeout(timer)}
    const url='http://127.0.0.1:'+port+'/'
    const response=await fetch(url)
    const html=await response.text()
    assert.equal(response.status,200,text+html.slice(0,220))
    if(checkBrowser)for(const engine of [chromium,firefox,webkit]){
      const browser=await engine.launch()
      try{
        const page=await browser.newPage()
        const errors=[]
        page.on('pageerror',error=>errors.push(String(error)))
        await page.goto(url)
        assert.equal(await page.title(),'South & North')
        const button=page.getByRole('button')
        await button.click({timeout:5000})
        assert.equal(await button.textContent(),'Clicks: 1')
        assert.deepEqual(errors,[])
      }finally{await browser.close()}
    }
    return [response.status,response.headers.get('Content-Type').split(';')[0],
      html.includes('<html'),html.includes('South &amp; North'),(await fetch(url+'missing')).status]
  }finally{
    if(child.exitCode===null)child.kill('SIGTERM')
    const kill=setTimeout(()=>child.kill('SIGKILL'),5000)
    try{await ended}finally{clearTimeout(kill)}
  }
}

test('production starters serve the home document and handle missing pages',async()=>{
  const expected=await live(pinned,false)
  assert.deepEqual(expected,[200,'text/html',true,true,404])
  assert.deepEqual(await live(local,true),expected)
})

async function ports() {
  const servers=[]
  try{
    for(let i=0;i<3;i++){
      const listener=createServer().listen(0,'127.0.0.1')
      servers.push(listener)
      await once(listener,'listening')
    }
    return servers.map(server=>String(server.address().port))
  }finally{
    await Promise.all(servers.map(s=>new Promise(resolve=>s.close(resolve))))
  }
}
async function development(root){
  const app=join(root,'changing')
  cli(root,root,['new','changing','--app-name','Southern Ocean'])
  if(root===pinned)stageReference(app)
  const [PORT,HMR_PORT,APP_PORT]=await ports()
  const child=spawn(process.execPath,['hmr.ts'],{
    cwd:app,env:{...env,NODE_ENV:'development',PORT,HMR_PORT,APP_PORT},stdio:['ignore','pipe','pipe'],
  })
  const exited=once(child,'exit')
  const started=Promise.withResolvers()
  let output=''
  const record=chunk=>{
    output+=chunk
    if(output.includes(':'+PORT))started.resolve()
  }
  child.stdout.on('data',record)
  child.stderr.on('data',record)
  const timer=setTimeout(()=>started.reject(Error('No development server')),15000)
  let browser
  try{
    await Promise.race([started.promise,exited.then(()=>{throw Error('Supervisor stopped')})])
    clearTimeout(timer)
    const url='http://127.0.0.1:'+PORT+'/'
    browser=await chromium.launch()
    const page=await browser.newPage()
    page.on('pageerror',error=>output+=String(error))
    page.on('console',event=>{if(event.type()==='error')output+=event.text()})
    const connected=page.waitForResponse(r=>r.url()==='http://127.0.0.1:'+HMR_PORT+'/hmr',{timeout:12000})
    const [result,channel]=await Promise.all([page.goto(url),connected])
    assert.equal(channel.status(),200)
    assert.equal(result.status(),200)
    assert.equal(await page.title(),'Southern Ocean')
    const module=join(app,'app/actions',root===local?'home-page.tsx':'document.tsx')
    const before=read(module)
    const after=before.replace(/Southern(?:%20| )Ocean/,'Island')
    assert.notEqual(after,before)
    writeFileSync(module,after)
    await page.waitForFunction(()=>document.title==='Island',null,{timeout:15000})
    const refreshed=await fetch(url)
    assert.match(await refreshed.text(),/<title>Island<\/title>/)
    return [channel.headers()['content-type'].split(';')[0],refreshed.status,await page.title()]
  }catch(error){throw Error(String(error)+'\n'+output,{cause:error})}
  finally{
    clearTimeout(timer)
    await browser?.close()
    if(child.exitCode===null)child.kill('SIGTERM')
    const kill=setTimeout(()=>child.kill('SIGKILL'),5000)
    try{await exited}finally{clearTimeout(kill)}
  }
}
test('live development server, event stream, server edit and browser refresh',async()=>{
  const expected=await development(pinned)
  assert.deepEqual(expected,['text/event-stream',200,'Island'])
  assert.deepEqual(await development(local),expected)
})
