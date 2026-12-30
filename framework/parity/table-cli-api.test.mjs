import {test} from 'node:test'
import assert from 'node:assert/strict'
import {runRemixDb as reference} from 'remix/data-table/cli'
import {runRemixDb} from '../src/table-cli.js'

const migrations = [{id:'001',name:'create',up:'create table albums(id integer)'},
  {id:'002',name:'rename',up:'alter table albums rename to collection'}]

async function trace(run,input,mode) {
  const trace = []
  const journal = mode==='empty'?[]:migrations.map(({id,name})=>({id,name,status:'applied'}))
  function record(method,data) {
    trace.push([method,data])
    if (mode==='reject') throw Error(method+' stopped')
  }
  const db = {
    async migrate(list,options) {
      record('migrate',[list===migrations,options])
      return {applied:journal,reverted:[...journal].reverse()}
    },
    async reset({migrations:list,seed:callback,...rest}){record('reset',[list===migrations,callback===seed,rest])},
    async wipe() { record('wipe') },
    async migrationStatus(list,options) {record('status',[list===migrations,options]);return journal}
  }
  async function seed(client){ record('seed',client===db) }
  const saved = console.log
  try {
    console.log = (...args)=>trace.push(['log',...args])
    const code = await run({db,migrations,seed,...input})
    trace.push(['exit',code])
  } catch(error) { trace.push(['error',error.name,error.message]) }
  finally { console.log=saved }
  return trace
}

test('installed command API preserves target defaults, command output and callback failures',async()=>{
  const cases = ['migrate','reset','status','seed','wipe','rollback','other','constructor'].map(command=>({command}))
  cases.push({command:'migrate',to:'002'},{command:'rollback',dryRun:true},
    {command:'rollback',to:'001_create',dryRun:false},{command:'rollback',step:2},
    {command:'rollback',step:1,to:'001'})
  for(const options of cases) for(const mode of ['normal','empty','reject']) for(const journalTable of [undefined,'review']){
    const input = {...options,journalTable}
    const expected = await trace(reference,input,mode)
    assert.deepEqual(await trace(runRemixDb,input,mode),expected,JSON.stringify([input,mode]))
    if(['other','constructor'].includes(input.command)||input.step&&input.to) {
      assert.equal(expected.length,1)
      assert.equal(expected[0][0],'error')
    }
  }
})

test('a changing command selector cannot redirect an unknown action to a destructive command',async()=>{
  let reads = 0
  const operations = []
  await assert.rejects(runRemixDb({
    get command(){return ++reads===1?'unknown':'wipe'},
    db:{wipe(){operations.push('wipe')}}
  }),/Unknown database command: unknown/)
  assert.equal(reads,1)
  assert.deepEqual(operations,[])
})
