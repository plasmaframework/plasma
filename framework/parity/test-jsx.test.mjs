import {test} from 'node:test'
import {spawnSync} from 'node:child_process'
import {mkdirSync,mkdtempSync,rmSync,readFileSync,writeFileSync,copyFileSync} from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'

function scenario(t,pinned,pool,mode){
  const cwd=mkdtempSync(join(import.meta.dirname,'.test-jsx-'))
  t.after(()=>rmSync(cwd,{force:true,recursive:true}))
  const put=(file,text)=>writeFileSync(join(cwd,file),text)
  mkdirSync(join(cwd,'src'))
  for(const name of ['test.js','test-clock.js','test-mock.js','test-cli.mjs','test-options.mjs','test-reporters.mjs','node-tsx.mjs','load-module.mjs','jsx-runtime.js']){
    copyFileSync(new URL('../src/'+name,import.meta.url),join(cwd,'src',name))
  }
  const lib=pinned?'remix/test':'./src/test.js'
  const classic=mode==='classic'
  put('trace','')
  put('package.json',JSON.stringify({type:'module',name:'fixture',
    exports:{'./jsx-runtime':'./src/jsx-runtime.js'}}))
  put('tsconfig.json',JSON.stringify({compilerOptions:classic?
    {jsx:'react',jsxFactory:'build'}:{jsx:'react-jsx',jsxImportSource:'fixture'}}))
  const factory=classic?'function build(type,props,...children){return {type,props:{...props,children:children[0]}}}':''
  const log=`import {appendFileSync} from 'node:fs'
    const write=data=>appendFileSync('trace',JSON.stringify(data)+'\\n')
    ${factory}`
  put('setup.tsx',log+`
    export function globalSetup(){const node=<i title="Before" />;write(node.props.title)}
    export function globalTeardown(){write('after')}`)
  put('model.ts','export enum Phase { Draft=4, Public };export class Stock {constructor(public count:number){}}')
  put('view.jsx',factory+`\nexport const view=n=><li id="song">{n}</li>`)
  for(const ext of ['tsx','jsx']){
    const typed=ext==='tsx'
    put('row.test.'+ext,log+`
      import {it} from '${lib}'
      import {view} from './view.jsx'
      ${typed?"import {Stock,Phase} from './model.ts'":''}
      it('renders ${ext}',async()=>{
        const count${typed?':number':''}=${typed?'new Stock(Phase.Public).count':6}
        const row=<ul title="Rows">{view(count)}</ul>
        const child=row.props.children
        write([row.type,row.props.title,child.type,child.props.id,child.props.children])
        if((await import('./view.jsx')).view!==view)throw Error('duplicate graph')
      })`)
  }
  put('ignored.test.browser.tsx',"throw Error('browser case ran on server')")
  put('ignored.test.e2e.tsx',"throw Error('E2E case ran on server')")
  put('mixed.test.js',log+`
    import {it} from '${lib}'
    import {view} from './view.jsx'
    it('loads a view through js',async()=>{
      const {Stock,Phase}=await import('./model.ts')
      const row=view(new Stock(Phase.Public).count)
      write(['via js',row.type,row.props.children])
    })`)
  put('mixed.test.ts',log+`
    import {it} from '${lib}'
    import {Stock} from './model.ts'
    enum Count { One=1, Two }
    it('loads a view through ts',async()=>{
      const {view}=await import('./view.jsx')
      const row=view(new Stock(Count.Two).count)
      write(['via ts',row.type,row.props.children])
    })`)
  const setup=pool==='threads'?'setup.tsx':classic?'hooks.ts':'hooks.js'
  put('hooks.ts',"export {globalSetup,globalTeardown} from './setup.tsx'")
  put('hooks.js',"export {globalSetup,globalTeardown} from './setup.tsx'")
  const config={cwd,setup,type:['server'],pool,concurrency:1,glob:{test:'**/*.test{,.browser,.e2e}.{tsx,jsx,js,ts}'}}
  put('run.mjs',`import {runRemixTest} from 'remix/test/cli'
    process.exitCode=await runRemixTest(${JSON.stringify(config)})`)
  function run(){
    return spawnSync(process.execPath,pinned?['run.mjs']:['src/test-cli.mjs','--pool',pool,'--json','--setup',setup,'.'],
      {cwd,timeout:25000,encoding:'utf8'})
  }
  const result=run()
  assert.equal(result.status,0,result.stdout+result.stderr)
  if(!pinned)assert.deepEqual(JSON.parse(result.stdout).map(r=>r.status),['passed','passed','passed','passed'])
  const events=readFileSync(join(cwd,'trace'),'utf8').trim().split('\n').map(line=>JSON.parse(line))
  assert.equal(events.length,6)
  assert.equal(events.shift(),'Before')
  assert.equal(events.pop(),'after')
  put('bad.test.tsx','export const broken=<li>')
  const bad=run()
  assert.equal(bad.status,1,bad.stdout+bad.stderr)
  if(!pinned)assert.deepEqual(JSON.parse(bad.stdout).map(r=>r.status),['failed','passed','passed','passed','passed'])
  return events.sort()
}
for(const pool of ['threads','forks'])for(const mode of ['automatic','classic']){
  test(pool+' executes '+mode+' JSX, TSX setup and nested typed imports',t=>{
    const expected=scenario(t,true,pool,mode)
    assert.deepEqual(expected,[['ul','Rows','li','song',5],['ul','Rows','li','song',6],['via js','li',5],['via ts','li',2]])
    assert.deepEqual(scenario(t,false,pool,mode),expected)
  })
}
