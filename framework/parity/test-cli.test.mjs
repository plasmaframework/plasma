import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,mkdirSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'

test('file isolation, nested discovery, filtering and exit codes',t=>{
  const cwd=mkdtempSync(join(tmpdir(),'plasma-suites-'))
  t.after(()=>rmSync(cwd,{recursive:true,force:true}))
  const cli=fileURLToPath(new URL('../src/test-cli.mjs',import.meta.url))
  const lib=new URL('../src/test.js',import.meta.url).href
  const run=(...args)=>spawnSync(process.execPath,[cli,...args],{cwd,encoding:'utf8',timeout:15000})
  const fixture=`import {test} from '${lib}'
    test('isolated',()=>{if(globalThis.marker)throw Error('not isolated'); globalThis.marker=true})
    test.todo('later','pending')`
  mkdirSync(join(cwd,'nested'))
  writeFileSync(join(cwd,'first.test.js'),fixture)
  writeFileSync(join(cwd,'nested','second.spec.mjs'),fixture)
  writeFileSync(join(cwd,'unrelated.js'),"throw Error('not a test')")
  const clean=run('--json','.','first.test.js')
  assert.equal(clean.status,0,clean.stderr)
  assert.deepEqual(JSON.parse(clean.stdout).map(row=>row.status),['passed','todo','passed','todo'])
  writeFileSync(join(cwd,'fail.test.mjs'),`import {it} from '${lib}';it('failure',()=>{throw Error('bad')})`)
  assert.equal(run('.').status,1)
  const selected=run('--only','isolated','.')
  assert.equal(selected.status,0,selected.stderr)
  assert.match(selected.stdout,/skipped fail.test.mjs failure/)
  assert.equal(run().status,2)
})

for(const pool of ['threads','forks'])test(pool+' bounded parallel typed files and recovery',t=>{
  const cwd=mkdtempSync(join(tmpdir(),'plasma-pool-'))
  t.after(()=>rmSync(cwd,{recursive:true,force:true}))
  const cli=fileURLToPath(new URL('../src/test-cli.mjs',import.meta.url))
  const lib=new URL('../src/test.js',import.meta.url).href
  const run=(...args)=>spawnSync(process.execPath,[cli,'--json',...args,'.'],{cwd,encoding:'utf8',timeout:30000})
  const fixture=`import {it} from '${lib}'
    import {writeFileSync,existsSync} from 'node:fs'
    import {isMainThread} from 'node:worker_threads'
    const index:number=INDEX
    it('typed '+index,async t=>{
      if(isMainThread!==${pool==='forks'})throw Error('wrong pool')
      writeFileSync('start'+index,'')
      if(index<2){
        await t.waitFor(()=>{if(!existsSync('start'+(1-index)))throw Error('serial')},{timeout:7000})
        if(!existsSync('done0')&&!existsSync('done1')&&existsSync('start2'))throw Error('over limit')
      }
      writeFileSync('done'+index,'')
    })`
  for(const [i,name] of ['a.test.ts','b.spec.mts','c.test.ts'].entries()){
    writeFileSync(join(cwd,name),fixture.replace('INDEX',String(i)))
  }
  writeFileSync(join(cwd,'d.test.ts'),"throw Error('failed import')")
  writeFileSync(join(cwd,'e.test.ts'),fixture.replace('INDEX','4'))
  const result=run('--pool',pool,'--concurrency','2')
  assert.equal(result.status,1,result.stderr)
  assert.deepEqual(JSON.parse(result.stdout).map(r=>[r.name,r.status]),[
    ['typed 0','passed'],['typed 1','passed'],['typed 2','passed'],['load','failed'],['typed 4','passed']
  ])
  for(const bad of ['0','1.1','NaN'])assert.match(run('--concurrency',bad).stderr,/positive integer/)
  assert.match(run('--pool','other').stderr,/forks or threads/)
})

for(const pool of ['forks','threads'])test(pool+' JSON preserves discovery order after worker and conversion failures',t=>{
  const cwd=mkdtempSync(join(tmpdir(),'plasma-exits-'))
  t.after(()=>rmSync(cwd,{recursive:true,force:true}))
  const cli=fileURLToPath(new URL('../src/test-cli.mjs',import.meta.url))
  const lib=new URL('../src/test.js',import.meta.url).href
  writeFileSync(join(cwd,'a\u2028exit.test.mjs'),'process.exit(13)')
  writeFileSync(join(cwd,'b.test.mjs'),'throw Object.create(null)')
  writeFileSync(join(cwd,'c.test.mjs'),"throw Object.defineProperty(Error('missing'), 'stack', {get(){throw Error('cannot read stack')}})")
  writeFileSync(join(cwd,'d.test.mjs'),`import {it} from '${lib}';it('last',()=>{})`)
  const result=spawnSync(process.execPath,[cli,'--pool',pool,'--concurrency','2','--json','.'],
    {cwd,encoding:'utf8',timeout:15000})
  assert.ifError(result.error)
  assert.equal(result.status,1,result.stderr)
  const reason=(pool==='forks'?'Worker process':'Worker')+' exited with code 13'
  assert.deepEqual(JSON.parse(result.stdout).map(row=>[row.file,row.name,row.status,row.error?.message]),[
    ['a\u2028exit.test.mjs','load','failed',reason],
    ['b.test.mjs','load','failed','Unable to describe thrown value'],
    ['c.test.mjs','load','failed','missing'],
    ['d.test.mjs','last','passed',undefined]
  ])
  assert.equal(result.stderr,'a exit.test.mjs: '+reason+'\nb.test.mjs: Unable to describe thrown value\nc.test.mjs: missing\n')
})
