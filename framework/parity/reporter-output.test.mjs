// Replay completed workers with fixed timings. Compare every stdout byte,
// including colour, padding and when each file becomes visible.
import assert from 'node:assert/strict'
import test from 'node:test'
import {spawnSync} from 'node:child_process'
import {join} from 'node:path'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {createSuiteRegistry} from '../src/test.js'

function replay(createReporter,pinned){
  const rows=[
    ['pending.test.ts','server',[
      ['queued','unavailable','skipped',0,'requires a service'],
    ]],
    ['module.test.ts','server',[
      ['empty','','todo',0,'no fixture'],
      ['studio > song','play','passed',3.875],
      ['studio > song','pause','skipped',0],
      ['studio > list','filter','failed',5.0625,null,{
        message:'filter did not match\nsecond line',
        stack:'Error: filter did not match\nsecond line\n    at search (file:///app/studio.ts:3:6)\n    at outer\n    at main\n    at entry\n\nError: cause\n    at nested\n    at inner\n    at one\n    at two\n    at three',
      }],
      ['studio > list','sort','failed',0.12345,null,{message:'no stack'}],
      ['studio > list','remove','failed',0.01],
      ['backlog > a','replace','todo',0,'waiting'],
      ['backlog > b','undo','todo',0,'waiting'],
      ['quarantine > a','remove','skipped',0,'fixed later'],
      ['quarantine > a','insert','skipped',0,'not supported'],
      ['','build','passed',1.25],
    ]],
    ['view.test.browser.ts','browser:chromium',[
      ['controls','submit','failed',2.0625,null,{
        message:'validation\x1b[39m failed\x1b[0m!',
        stack:'Error: validation\n    at DOM (http://localhost:3412/scripts/@test/view.test.browser.ts:5:22)\n    at view (https://localhost:8533/scripts/@pkg/player/component.js:22:5)\n    at render (http://localhost:3412/scripts/source.js:10:6)',
      }],
      ['hover > state','in focus','todo',0,'waiting'],
    ]],
    ['edit.test.e2e.ts','e2e:chromium',[
      ['editor','save','passed',11.1],
      ['editor','delete','skipped',0,'missing account'],
    ]],
    ['view.test.browser.ts','browser:webkit',[
      ['controls','submit','passed',0.5],
      ['hover > state','in focus','skipped',0,'waiting'],
    ]],
  ]
  const output=[]
  const original=process.stdout.write
  process.stdout.write=value=>{output.push(String(value));return true}
  const checkpoints=[]
  try{
    for(const quiet of [false,true]){
      for(const reporter of ['dot','tap','files','spec']){
        const printer=pinned?createReporter(reporter,{quiet}):createReporter({reporter,quiet})
        const counts={passed:0,failed:0,skipped:0,todo:0}
        let previous
        for(const [file,env,rowsInFile] of rows){
          const project=env.split(':')[1]
          if(previous!==(project??'server')){
            if(pinned)printer.onSectionStart(project?'\nRunning tests for project `'+project+'`:':'\nRunning server tests:')
            else printer.section(project)
            previous=project??'server'
            checkpoints.push(output.splice(0).join(''))
          }
          const tests=rowsInFile.map(([suiteName,name,status,duration,reason,error])=>{
            counts[status]++
            return {suiteName,name,status,duration,reason,error,...(pinned?{filePath:join(process.cwd(),file)}:{file})}
          })
          if(pinned)printer.onResult({tests},env)
          else printer.file(tests,env)
          checkpoints.push(output.splice(0).join(''))
        }
        if(pinned)printer.onSummary(counts,123.45678)
        else printer.finish(123.45678)
        checkpoints.push(output.splice(0).join(''))
      }
    }
    return checkpoints
  }finally{process.stdout.write=original}
}

function run(pinned,colour){
  const env={...process.env,CI:'true',TERM:'dumb'}
  delete env.NO_COLOR
  delete env.FORCE_COLOR
  Object.assign(env,colour)
  const path=pinned?'./node_modules/@remix-run/test/dist/lib/reporters/index.js':'../src/test-reporters.mjs'
  const child=spawnSync(process.execPath,['--input-type=module','-e',`
    import {createReporter} from '${path}'
    import {join} from 'node:path'
    process.stdout.write(JSON.stringify((${replay})(createReporter,${pinned})))
  `],{cwd:import.meta.dirname,encoding:'utf8',env,timeout:10000})
  assert.ifError(child.error)
  assert.equal(child.status,0,child.stderr)
  return JSON.parse(child.stdout)
}

for(const env of [{},{FORCE_COLOR:'1'},{FORCE_COLOR:'false'},{FORCE_COLOR:'1',NO_COLOR:''}]){
  test('four streaming reporters, quiet and full, CI=true TERM=dumb '+JSON.stringify(env),()=>{
    const expected=run(true,env)
    assert.equal(expected.length,72)
    assert.equal(expected.some(text=>text.includes('\x1b[32m')),env.FORCE_COLOR==='1'&&env.NO_COLOR==null)
    assert.deepEqual(run(false,env),expected)
  })
}

async function failures(api){
  const failure=name=>{
    const error=Error(name)
    error.stack='Error: '+name+'\n    at '+name
    return error
  }
  api.describe('operations',()=>{
    api.it('multiple failures',t=>{
      t.after(()=>{throw failure('first')})
      t.after(()=>{throw failure('second')})
      const inner=failure('inner')
      const root=new AggregateError([inner,inner],'outer',{cause:inner})
      root.stack='AggregateError: outer\n    at outer'
      inner.cause=root
      throw root
    })
    api.afterEach(()=>{throw failure('teardown')})
    api.after(()=>{throw failure('release')})
  })
  api.describe('additional',()=>{
    api.before(()=>{throw failure('initialise')})
    api.it('never',()=>{})
  })
  const {tests}=await api.runTests()
  return tests.map(({error})=>[error.message,error.stack.split('\n\n').map(stack=>stack.split('\n')[0])])
}

test('test, nested cause, cleanup and hook stacks survive exactly once and in order',async()=>{
  const pinned=await import('remix/test')
  const {runTests}=await import('./node_modules/@remix-run/test/dist/lib/executor.js')
  const expected=await failures({...pinned,runTests})
  assert.equal(expected.length,3)
  assert.equal(expected[0][1].filter(name=>name==='Error: inner').length,1)
  assert.ok(expected[0][1].includes('Error: second'))
  assert.deepEqual(await failures(createSuiteRegistry()),expected)
})

function exercise(t,pinned,options){
  const cwd=mkdtempSync(join(import.meta.dirname,'.reporter-'))
  t.after(()=>rmSync(cwd,{recursive:true,force:true}))
  const put=(file,text)=>writeFileSync(join(cwd,file),text)
  const entry=pinned?'remix/test/cli':new URL('../src/test-cli.mjs',import.meta.url).href
  const api=pinned?'remix/test':new URL('../src/test.js',import.meta.url).href
  put('package.json','{"type":"module"}')
  put('setup.mjs',`
    export function globalSetup(){
      const error=Error('setup failed')
      error.stack='Error: setup failed\\n    at initialise (setup.mjs:5:6)'
      throw error
    }
  `)
  if(options.pool==='threads'){
    // The pinned thread calls process.exit immediately after posting its
    // result. Let another active worker verify that progress was delivered.
    put('stream.test.ts',`
      import {it} from '${api}'
      it('publish before shutdown',()=>{})
    `)
    put('wait.test.ts',`
      import {it} from '${api}'
      import {existsSync,writeFileSync} from 'node:fs'
      import {setTimeout as delay} from 'node:timers/promises'
      it('release sibling',{timeout:3000},async t=>{
        while(!existsSync('published'))await delay(10,undefined,{signal:t.signal})
        writeFileSync('released','')
      })
    `)
  }else put('stream.test.ts',`
    import {it} from '${api}'
    import {existsSync,writeFileSync} from 'node:fs'
    it('publish before shutdown',()=>{
      // The handle can close only once the parent sees the result.
      const timer=setInterval(()=>{
        if(!existsSync('published'))return
        writeFileSync('released','')
        clearInterval(timer)
      },10)
    })
  `)
  const opts={reporter:'spec',concurrency:1,glob:{test:'*.test.ts'},...options}
  put('run.mjs',`
    import {${pinned?'runRemixTest':'runPlasmaTest'} as run} from '${entry}'
    import {writeFileSync,existsSync} from 'node:fs'
    const write=process.stdout.write.bind(process.stdout)
    process.stdout.write=function(text,...args){
      if(String(text).includes('publish before shutdown'))writeFileSync('published','')
      return write(text,...args)
    }
    process.exitCode=await run(${JSON.stringify(opts)})
    if(!process.exitCode&&!existsSync('released'))throw Error('Worker was killed before the report was delivered')
  `)
  const env={...process.env,NO_COLOR:'1'}
  delete env.FORCE_COLOR
  const child=spawnSync(process.execPath,['run.mjs'],{env,cwd,encoding:'utf8',timeout:18000})
  assert.ifError(child.error)
  const stdout=child.stdout.replaceAll(/\(\d+\.\d{2}ms\)/g,'(ms)').replaceAll(/duration_ms \d+\.\d{5}/g,'duration_ms TIME')
  return {code:child.status,stdout,stderr:child.stderr}
}
for(const [description,options,expectedCode] of [
  ['fork progress before worker shutdown',{pool:'forks'},0],
  ['thread progress while a sibling is running',{pool:'threads',concurrency:2},0],
  ['no matching pattern',{glob:{test:['missing.test.ts','*.absent.ts']}},1],
  ['empty type filter',{type:['browser','e2e']},1],
  ['setup failure',{setup:'setup.mjs'},1],
]){
  test(description,t=>{
    const expected=exercise(t,true,options)
    assert.equal(expected.code,expectedCode,expected.stderr)
    assert.deepEqual(exercise(t,false,options),expected)
  })
}
