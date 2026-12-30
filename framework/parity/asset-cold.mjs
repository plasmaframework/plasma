// Raw script requests without a preceding getScriptEntry or import-map pass.
import assert from 'node:assert/strict'
import {mkdir, writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {createAssetServer} from 'remix/assets'

const rootDir = process.argv[2]
await mkdir(rootDir)
await mkdir(join(rootDir,'app'))
const files = {
  'entry.ts':'export {answer} from "./branch.ts"',
  'dynamic.ts':'export const load=()=>import("./branch.ts")',
  'branch.ts':'export {answer} from "./private.ts"',
  'private.ts':'export const answer=99',
  'ok.ts':'export const answer=42',
  'cycle.ts':'export * from "./loop.ts";export {answer} from "./ok.ts"',
  'loop.ts':'export * from "./cycle.ts"',
  'broken.ts':'export {answer} from "./syntax.ts"',
  'syntax.ts':'export const answer =',
  'missing.ts':'export {answer} from "./unresolved.ts"',
  'unresolved.ts':'export {answer} from "./absent.ts"',
}
const app = file => join(rootDir,'app',file)
async function request(server,file,method='GET'){
  const url='/assets/app/'+file
  const r=await server.fetch(new Request('https://assets.invalid'+url,{method}))
  const body=await r.text()
  assert(!body.includes(rootDir))
  return {url,method,status:r.status,body}
}
const options={basePath:'/assets',allowFiles:['app'],denyFiles:['app/private.ts'],sourceMaps:'external'}
const runs=[]
for(const hot of [false,true]){
  for(const [file,text] of Object.entries(files))await writeFile(app(file),text)
  let dispatch
  const hmr=hot?()=>({
    url:'/changes',close(){},updateWatchedFiles(){},
    onFileEvents(fn){dispatch=fn;return ()=>{}},
  }):undefined
  const watch=hot?{poll:true,pollInterval:60000}:false
  const server=createAssetServer({...options,rootDir,hmr,watch,onError(){}})
  try{
    const initial=[]
    for(const [file,method] of [
      ['entry.ts'],['dynamic.ts'],['entry.ts.map'],['entry.ts','HEAD'],
      ['broken.ts'],['missing.ts'],['cycle.ts'],['cycle.ts','HEAD'],['cycle.ts.map'],
    ]) initial.push(await request(server,file,method))
    assert.deepEqual(initial.map(r=>r.status),[500,500,500,500,500,500,200,200,200])
    const changes=[]
    if(hot){
      for(const text of [
        'export {answer} from "./ok.ts"',
        files['branch.ts'],
        'export const answer=',
        'export const answer=33',
      ]){
        const filePath=app('branch.ts')
        await writeFile(filePath,text)
        const timestamp=1700000000000+changes.length
        const now=Date.now
        try{
          Date.now=()=>timestamp
          await dispatch([{filePath,event:'change'}])
        }finally{Date.now=now}
        changes.push({text,timestamp,entry:await request(server,'entry.ts'),dynamic:await request(server,'dynamic.ts')})
      }
      for(const key of ['entry','dynamic'])assert.deepEqual(changes.map(c=>c[key].status),[200,500,500,200])
    }
    runs.push({hot,watch,initial,changes})
  }finally{await server.close()}
}
console.log(JSON.stringify({files,options,runs}))
