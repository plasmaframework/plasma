import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {existsSync,mkdirSync,readFileSync,readdirSync,symlinkSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import test from 'node:test'
import {local,here} from './ui-fixture.mjs'

const binary=resolve(here,'../target/debug/plasma')
function run(cwd,args,expected=0,path=binary){
  const program="import {runRemix} from 'plasma/cli';"+
    'process.exitCode=await runRemix(JSON.parse(process.argv[1]),{cwd:process.argv[2]})'
  const env={...process.env,PLASMA_BINARY:path}
  delete env.NODE_TEST_CONTEXT
  const {status,stdout,stderr}=spawnSync(process.execPath,['--input-type=module','-e',program,JSON.stringify(args),cwd],
    {env,encoding:'utf8',cwd:local,timeout:30000})
  assert.equal(status,expected,stderr+stdout)
  return expected?stderr:stdout
}

test('private CLI selects a trusted Blood executable and preserves unrelated files',()=>{
  const root=join(local,'new project'),target=join(root,'example')
  mkdirSync(target,{recursive:true})
  writeFileSync(join(target,'kept.txt'),'keep')
  const command=['new','example','--force']
  assert.match(run(root,command,1,'plasma'),/absolute/)
  assert.match(run(root,command,1,''),/PLASMA_BINARY/)
  assert.deepEqual(readdirSync(target),['kept.txt'])
  assert.match(run(root,command),/Created Example at example/)
  assert.equal(readFileSync(join(target,'kept.txt'),'utf8'),'keep')
  const workspace=join(target,'workspace.blood')
  writeFileSync(workspace,'// owner edits')
  assert.match(run(root,command,1),/Conflict/)
  assert.equal(readFileSync(workspace,'utf8'),'// owner edits')
  assert.deepEqual(readdirSync(root),['example'])
})

test('private CLI checks every destination before copying a generated file',()=>{
  const root=join(local,'new conflict'),target=join(root,'demo'),other=join(root,'unrelated')
  mkdirSync(target,{recursive:true})
  mkdirSync(other)
  symlinkSync(other,join(target,'runtime'),'junction')
  assert.match(run(root,['new','demo','--force'],1),/directory/)
  assert.deepEqual(readdirSync(other),[])
  assert.deepEqual(readdirSync(target),['runtime'])
  assert.equal(existsSync(join(target,'APP_NAME')),false)
  assert.deepEqual(readdirSync(root).sort(),['demo','unrelated'])
})

test('native project inspection does not guess a TypeScript loader or accept an invalid child project',()=>{
  const root=join(local,'inspect project')
  mkdirSync(root)
  run(root,['new','app'])
  const app=join(root,'app'),tools=join(app,'tools')
  mkdirSync(join(tools,'app'),{recursive:true})
  writeFileSync(join(tools,'package.json'),'{"type":"module"}')
  writeFileSync(join(tools,'app/routes.ts'),"throw Error('do not load tool routes')")
  assert.equal(JSON.parse(run(tools,['routes','--json'])).routesFile,join(app,'app/route_map.blood'))
  assert.equal(JSON.parse(run(tools,['doctor','--json','--fix'])).appRoot,app)
  writeFileSync(join(tools,'plasma.json'),'{')
  assert.match(run(tools,['doctor','--json','--fix'],1),/plasma\.json/)
  assert.equal(readFileSync(join(tools,'plasma.json'),'utf8'),'{')
  assert.equal(existsSync(join(tools,'app/route_map.blood')),false)
})
