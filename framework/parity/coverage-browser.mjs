// Compare the combined LCOV with the pinned reporter using the same V8
// observations, then start real CLI workers with a loopback Chromium suite.
import {strict as assert} from 'node:assert'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,readFileSync,writeFileSync,rmSync,mkdirSync,symlinkSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,dirname} from 'node:path'
import {pathToFileURL,fileURLToPath} from 'node:url'
import {instrument,projectCoverage} from '../src/test-coverage.mjs'
import {collectCoverageMapFromPlaywright,generateCombinedCoverageReport} from './node_modules/@remix-run/test/dist/lib/coverage.js'

const dir=mkdtempSync(join(tmpdir(),'plasma checks-'))
const old=process.cwd()
const cli=fileURLToPath(new URL('../src/test-cli.mjs',import.meta.url))
const api=new URL('../src/test.js',import.meta.url).href
const root=dirname(fileURLToPath(process.argv[2]))
const put=(file,data)=>writeFileSync(join(dir,file),data)
const read=file=>readFileSync(join(dir,file),'utf8')
function invoke(pool,threshold){
  const args=['--type','server','--type','e2e','--json','--coverage','--coverage.include','lib/*.mjs',
    '--coverage.exclude','lib/omitted.mjs','--coverage.lines',String(threshold),'--pool',pool,'.']
  const run=spawnSync(process.execPath,[cli,...args],{cwd:dir,encoding:'utf8',timeout:30000})
  assert.equal(run.status,threshold===100?1:0,run.stderr)
  const cases=JSON.parse(run.stdout)
  assert.deepEqual(cases.map(c=>c.status),['passed','passed'],JSON.stringify(cases))
  if(threshold===100)assert.match(run.stderr,/Coverage threshold not met/)
  const lcov=read('.coverage/lcov.info')
  assert.match(lcov,/SF:lib\/shared.mjs/)
  assert.doesNotMatch(lcov,/omitted|\.test\.|node_modules/)
  const summary=JSON.parse(read('.coverage/summary.json'))
  assert.equal(summary.functions.covered,2)
  assert.equal(summary.functions.total,3)
  assert.ok(summary.lines.pct>50&&summary.lines.pct<100)
  return lcov
}
try{
  mkdirSync(join(dir,'lib'))
  mkdirSync(join(dir,'node_modules'))
  symlinkSync(root,join(dir,'node_modules/playwright'),'dir')
  for(const pkg of ['esbuild','jsonc-parser','istanbul-lib-coverage','istanbul-lib-report','istanbul-reports','v8-to-istanbul']){
    symlinkSync(join(import.meta.dirname,'node_modules',pkg),join(dir,'node_modules',pkg),'dir')
  }
  const source=`export function server(){
  return 'server'
}
export function client(){
  return 'client'
}
export function missed(){
  return 'missed'
}`
  put('lib/shared.mjs',source)
  put('lib/omitted.mjs','export const value=1')
  put('server.test.mjs',`import {it} from '${api}'
    import {server} from './lib/shared.mjs'
    import {value} from './lib/omitted.mjs'
    it('server',()=>{if(server()!=='server'||!value)throw Error('server result')})`)
  put('sample.test.e2e.mjs',`import {it} from '${api}'
    import {createServer} from 'node:http'
    import {once} from 'node:events'
    import {readFileSync} from 'node:fs'
    it('page',{timeout:12000},async t=>{
      const http=createServer((req,res)=>{
        if(req.url==='/lib/shared.mjs'){
          res.setHeader('Content-Type','text/javascript')
          res.end(readFileSync('lib/shared.mjs'))
        }else{res.setHeader('Content-Type','text/html');res.end('<body>demo</body>')}
      })
      http.listen(0,'127.0.0.1')
      await once(http,'listening')
      const page=await t.serve({baseUrl:'http://127.0.0.1:'+http.address().port,
        close:()=>new Promise(done=>{http.close(done);http.closeAllConnections()})})
      await page.goto('/')
      const title=await page.evaluate(async()=>(await import('/lib/shared.mjs')).client())
      if(title!=='client')throw Error('browser result')
    })`)
  process.chdir(dir)
  const observations=[]
  for(const method of ['server','client']){
    const raw=await instrument(async()=>{
      const lib=await import(pathToFileURL(join(dir,'lib/shared.mjs')).href+'?'+method)
      assert.equal(lib[method](),method)
      return {}
    })
    const entry=raw.serverEntries.find(e=>e.url.includes('shared.mjs'))
    observations.push({...entry,url:'http://127.0.0.1/lib/shared.mjs'})
  }
  const maps=()=>Promise.all(observations.map(entry=>collectCoverageMapFromPlaywright(
    [entry],dir,new Set(),async path=>path.slice(1))))
  const reports=observations.map(entry=>({e2eBrowserCoverageEntries:[{baseUrl:'http://127.0.0.1',entries:[entry]}]}))
  for(const [index,limits] of [{lines:50,functions:60},{lines:100,functions:100,statements:100},{branches:100},{exclude:['lib/*']}].entries()){
    const upstream=join(dir,'reference'+index),local=join(dir,'local'+index)
    const oldLog=console.log,oldError=console.error
    let expected,actual
    try{
      console.log=console.error=()=>{}
      expected=await generateCombinedCoverageReport(await maps(),dir,{dir:upstream,...limits})
      actual=await projectCoverage(reports,[],{dir:local,...limits})
    }finally{console.log=oldLog;console.error=oldError}
    assert.equal(actual,expected)
    assert.equal(read('local'+index+'/lcov.info'),read('reference'+index+'/lcov.info'))
  }
  const fork=invoke('forks',50)
  const thread=invoke('threads',100)
  assert.equal(fork,thread)
  put('lib/card.ts','export const title=(count:number):string=>String(count+1)')
  put('view.test.browser.tsx',`import {test} from '${fileURLToPath(api)}'
    import {title} from './lib/card.ts'
    test('DOM',()=>{
      const button=document.createElement('button')
      document.body.append(button)
      button.onclick=()=>button.textContent=title(8)
      button.click()
      if(button.textContent!=='9'||window.innerWidth!==420)throw Error('Unexpected page size or result')
    })`)
  put('ignore.test.browser.js',"throw Error('excluded')")
  put('devices.mjs',`export default {projects:[{name:'mobile',use:{browserName:'chromium',viewport:{width:420,height:800}}},{name:'other',use:{browserName:'firefox'}}]}`)
  put('plasma.json',`{"test":{
    // A CLI run opts into the settings below.
    "exclude":["ignore.*"],
    "playwright":{"configFile":"./devices.mjs","projects":["mobile"]},
    "coverage":{"enabled":false,"dir":"reports","include":["lib/*.ts"],"lines":100},
  }}`)
  const run=(...args)=>spawnSync(process.execPath,[cli,'--json','--type','browser',...args],{encoding:'utf8',timeout:30000})
  const dom=run('--coverage','--config','plasma.json')
  assert.equal(dom.status,0,dom.stderr+dom.stdout)
  assert.deepEqual(JSON.parse(dom.stdout).map(t=>[t.name,t.status,t.project]),[['DOM','passed','mobile']])
  assert.match(read('reports/lcov.info'),/SF:lib\/card.ts/)
  assert.doesNotMatch(read('reports/lcov.info'),/view.test/)
  const invalid=run('--project','no-such-project')
  assert.equal(invalid.status,1)
  assert.match(invalid.stderr,/Unknown Playwright project/)
  console.log('Isolated browser discovery, configured viewport, source mapping, exclusions and invalid project passed')
  console.log('4 pinned combined reports and two real server/Chromium coverage runs matched, including CI threshold failure')
}finally{process.chdir(old);rmSync(dir,{recursive:true,force:true})}
