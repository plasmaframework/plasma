import assert from 'node:assert/strict'
import test from 'node:test'
import {spawnSync} from 'node:child_process'
import {scenarios} from './test-runner.mjs'
import {createSuiteRegistry} from '../src/test.js'

for(const mode of ['lifecycle','failure','focus']){
  test('runner '+mode,async()=>{
    // Use a fresh registry in a separate process for the pinned executor.
    const reference=spawnSync(process.execPath,['--input-type=module','-e',`
      import * as api from 'remix/test'
      import {runTests} from './node_modules/@remix-run/test/dist/lib/executor.js'
      import {scenarios} from './test-runner.mjs'
      console.log(JSON.stringify(await scenarios(api,runTests,'${mode}')))
    `],{cwd:import.meta.dirname,encoding:'utf8'})
    assert.equal(reference.status,0,reference.stderr)
    const local=createSuiteRegistry()
    const actual=await scenarios(local,local.runTests,mode)
    assert.deepEqual(JSON.parse(JSON.stringify(actual)),JSON.parse(reference.stdout))
  })
}
