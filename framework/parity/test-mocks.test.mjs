import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mock as pinned} from 'remix/test'
import {mock,createMockTracker} from '../src/test-mock.js'
import {transcript} from './test-mocks.mjs'

test('method, call, accessor and property mocks agree with the locked runner',async()=>{
  const actual=await transcript(mock), expected=await transcript(pinned)
  assert.equal(actual.length,expected.length)
  for(const [i,row] of expected.entries())assert.deepEqual(actual[i],row,'row '+i)
  console.log(actual.length,'mock observations')
})
test('fixture restores mocks in reverse order after a failed operation',()=>{
  const release=[],tracker=createMockTracker(f=>release.push(f))
  const record={id:5,lookup(){return this.id}}
  const before=Object.getOwnPropertyDescriptors(record)
  try{
    tracker.property(record,'id',8)
    tracker.method(record,'lookup',()=>{throw Error('cancel')})
    assert.throws(()=>record.lookup(),/cancel/)
  }finally{for(const fn of release.reverse())fn()}
  assert.deepEqual(Object.getOwnPropertyDescriptors(record),before)
  assert.equal(record.lookup(),5)
})

test('property and method layers restore the same descriptor across module copies',async()=>{
  const {layers}=await import('./test-mocks.mjs')
  const oracle=await import('./node_modules/@remix-run/test/dist/lib/mock.js?copy')
  const other=await import('../src/test-mock.js?copy')
  assert.notEqual(other.mock,mock)
  assert.notEqual(oracle.mock,pinned)
  const expected=layers(pinned,oracle.mock)
  assert.ok(expected.some(row=>row[0]==='refused'&&row[2]==='propertyName cannot be set'))
  assert.equal(expected.filter(row=>row[0]==='copies'&&row[2].at(-1)===0).length,12)
  assert.deepEqual(expected.slice(-2),[['lookup','Map',4,1],['lookup','WeakMap',4,1]])
  const actual=layers(mock,other.mock)
  assert.deepEqual(actual,expected)
  console.log(actual.length,'mock layer observations')
})

test('mock imports leave a foreign registry or a locked global intact',()=>{
  for(const locked of [false,true]){
    execFileSync(process.execPath,['--input-type=module','-e',`
      import assert from 'node:assert/strict'
      const key=Symbol.for('plasma.test.mockLayers.v1')
      if(${locked})Object.preventExtensions(globalThis)
      else Object.defineProperty(globalThis,key,{get(){throw Error('unexpected read')}})
      const before=Object.getOwnPropertyDescriptor(globalThis,key)
      const {mock}=await import('../src/test-mock.js')
      const target={read(){return 1}}
      const changed=mock.method(target,'read',()=>2)
      assert.equal(target.read(),2)
      changed.mock.restore()
      assert.equal(target.read(),1)
      assert.deepEqual(Object.getOwnPropertyDescriptor(globalThis,key),before)
    `],{cwd:import.meta.dirname})
  }
})
