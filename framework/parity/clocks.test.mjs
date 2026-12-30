import assert from 'node:assert/strict'
import test from 'node:test'
import * as pinned from 'remix/test'
import {runTests} from './node_modules/@remix-run/test/dist/lib/executor.js'
import {createSuiteRegistry} from '../src/test.js'
import {clockScenarios} from './clocks.mjs'
test('virtual time, refresh, interval order, expiry and automatic cleanup',async()=>{
  const expected=await clockScenarios(pinned,runTests)
  const suite=createSuiteRegistry()
  const observed=await clockScenarios(suite,suite.runTests)
  assert.deepEqual(observed,expected)
  assert.deepEqual(observed.results.map(row=>row[1]),['passed','passed','passed','passed','passed','passed','failed','failed','passed'])
  assert.deepEqual(observed.events.at(-1),['clean',true])
  assert.ok(observed.events.length>330)
  console.log(observed.events.length,'clock observations in Node')
})
