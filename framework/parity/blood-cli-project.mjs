// Compare the public workflow with the packages pinned in this checkout.
import assert from 'node:assert/strict'
import {mkdirSync,renameSync,symlinkSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {runRemix} from 'remix/cli'

const cwd=process.argv[2],app=join(cwd,'project'),deep=join(app,'tools','nested')
async function call(...command){
  const stdout=process.stdout.write,stderr=process.stderr.write
  let out='',err=''
  process.stdout.write=data=>{out+=data;return true}
  process.stderr.write=data=>{err+=data;return true}
  try{
    const status=await runRemix([...command,'--no-color'],{cwd:command[0]==='new'?cwd:deep,remixVersion:'3.5.0'})
    return {status,out,err}
  }finally{
    process.stdout.write=stdout
    process.stderr.write=stderr
  }
}

const started=await call('new','project')
assert.equal(started.status,0,started.err)
symlinkSync(join(import.meta.dirname,'node_modules'),join(app,'node_modules'),'dir')
mkdirSync(deep,{recursive:true})
const source=join(app,'app/routes.ts')
const facts=async(...args)=>{
  const {status,out,err}=await call(...args,'--json')
  assert.ok(out,err)
  const result=JSON.parse(out)
  assert.equal(result.appRoot,app,err)
  assert.equal(result.routesFile,source)
  return [status,result]
}
const [healthy,report]=await facts('doctor','--strict')
const [initial,listing]=await facts('routes')
assert.ok(listing.tree.length)
const table=await call('routes','--table')
assert.match(table.out,/GET/)
const options=[]
for(const flags of [['--table','--json'],['--verbose','--json'],['--no-headers'],['--unknown']]){
  const {status,err}=await call('routes',...flags)
  assert.ok(err)
  options.push(status)
}
renameSync(source,source+'.saved')
const [missing,diagnosis]=await facts('doctor','--strict')
const [repair,fixed]=await facts('doctor','--fix')
const [restored]=await facts('routes')
writeFileSync(source,`import {get,route} from 'remix/routes'
export const routes=route({home:get('/'),greeting:get('/hello/:name')})`)
const [updated,result]=await facts('routes')
console.log(JSON.stringify({
  statuses:[started.status,healthy,initial,table.status,...options,missing,repair,restored,updated],
  suites:report.suites.map(({name,status})=>[name,status]),
  issue:diagnosis.findings[0].code,
  repair:fixed.appliedFixes[0].code,
  routes:result.tree.map(({key,name,kind,method,pattern,children})=>({key,name,kind,method,pattern,children})),
}))
