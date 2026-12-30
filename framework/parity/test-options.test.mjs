import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import {parseTestArgs,mergeTestOptions,resolveSettings} from '../src/test-options.mjs'
import {resolveTestCommandOptions} from './node_modules/@remix-run/cli/dist/lib/commands/test.js'
import {resolveConfig} from './node_modules/@remix-run/test/dist/lib/config.js'

const sets=[
  [],['album'],['views/*.test.ts','a.test.ts'],['--','--names'],['--glob.test','**/*.ts','match'],
  ['--glob.test','foo','--glob.test','bar','--glob.exclude','x'],['--glob.e2e=**/end.ts','--glob.browser','**/ui.ts'],
  ['-t','server','--type','browser'],['--type=server,e2e'],['--type','browser','--type','browser'],
  ['--browser.open','--no-browser.open','--browser.echo'],['--no-browser.echo','--browser.echo','--browser.open'],
  ['--project','webkit','-p','desktop,tablet'],['--playwrightConfig','playwright.ts'],
  ['-c','2','-s','hooks.ts','--pool','forks','--only','one','--only','two'],
  ['--only=foo,bar','-r','files','-q'],['-w','--no-watch','-q','--no-quiet'],
  ['--no-watch','--watch','--no-quiet','--quiet'],['--pool','threads'],
  ['--coverage'],['--coverage','--no-coverage'],['--no-coverage','--coverage'],
  ['--coverage.dir','out'],['--coverage.exclude','test','--coverage.include','app'],
  ['--coverage.branches','25','--coverage.lines','50','--coverage.functions','75','--coverage.statements','100'],
  ['--coverage.dir','out','--no-coverage'],['--coverage','--coverage.dir','reports','--coverage.lines','99.5'],
]
const configs=[{},{
  files:['test/**/*.ts'],browserFiles:['client/*.ts'],e2eFiles:['e2e/*.ts'],exclude:['**/slow.ts'],
  only:['full'],setup:'fixtures.ts',type:['server'],pool:'threads',quiet:true,watch:false,
  playwright:{echo:true,open:false,projects:['mobile'],configFile:'settings.ts'},
  concurrency:4,reporter:'tap',coverage:{enabled:true,lines:40,dir:'report',include:['src/**/*.ts']}
},{coverage:false},{coverage:true},{coverage:{enabled:false,dir:'off'}}]
const keys=['glob','type','project','playwrightConfig','browser','pool','setup','concurrency','quiet','watch','coverage','reporter','only']
function project(value){
  return Object.fromEntries(keys.map(key=>[key,value[key]]))
}
test('project CLI arguments and configured defaults select the same test settings',()=>{
  for(const conf of configs)for(const args of sets){
    const want=project(resolveConfig(resolveTestCommandOptions(args,conf,['forks','threads'])))
    const got=project(resolveSettings(mergeTestOptions(parseTestArgs(args,true),conf)))
    assert.deepEqual(got,want,JSON.stringify({conf,args}))
  }
  assert.equal(sets.length*configs.length,135)
})
test('reject malformed option tokens before running test code',()=>{
  for(const args of [['--pool'],['--only'],['--coverage.lines','x'],['--quiet=false'],['--missing'],['-s'],['--concurrency','']]){
    assert.throws(()=>resolveTestCommandOptions(args,{},['forks','threads']))
    assert.throws(()=>parseTestArgs(args,true))
  }
})


import {mkdir,mkdtemp,writeFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {loadRemixConfig} from './node_modules/@remix-run/cli/dist/lib/remix-config.js'
import {projectSettings} from '../src/test-options.mjs'

test('validate project settings and resolve nested paths before merging overrides',async()=>{
  const cwd=await mkdtemp(join(tmpdir(),'plasma-config-'))
  const file=join(cwd,'sub','config.json')
  try{
    await mkdir(join(cwd,'sub'))
    const valid=[{},{
      files:['*.ts','../shared/**'],exclude:['skip.ts'],browserFiles:['ui/*.ts'],e2eFiles:['../e2e/**'],
      setup:'../hooks.ts',pool:'threads',type:['server','browser'],only:['/abc/i','suite'],quiet:false,
      coverage:{enabled:true,include:['src/**'],exclude:['../lib'],dir:'reports',lines:88.5},
      playwright:{configFile:'devices.ts',projects:['mobile'],echo:true,open:false}
    }]
    for(const value of valid){
      await writeFile(file,JSON.stringify({test:value}))
      assert.deepEqual(projectSettings(value,file,cwd),(await loadRemixConfig(cwd,file)).test)
    }
    for(const value of [null,1,[],{extra:true},{files:'x'},{exclude:[false]},{only:['/[a/']},
      {concurrency:0},{concurrency:1.5},{type:'server'},{type:['wrong']},{pool:'x'},
      {watch:1},{quiet:'false'},{setup:[]},{reporter:'json'},{coverage:true},{coverage:{dir:1}},
      {coverage:{include:1}},{coverage:{lines:'80'}},{coverage:{extra:true}},
      {playwright:{echo:'1'}},{playwright:{projects:[1]}},{playwright:{bad:true}}]){
      await writeFile(file,JSON.stringify({test:value}))
      await assert.rejects(loadRemixConfig(cwd,file))
      assert.throws(()=>projectSettings(value,file,cwd))
    }
  }finally{await rm(cwd,{recursive:true,force:true})}
})
