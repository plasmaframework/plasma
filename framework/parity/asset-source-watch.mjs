// A production optimisation can remove an entire directory from the
// browser graph. The development server must still see its source inputs.
import assert from 'node:assert/strict'
import {mkdir, realpath, writeFile} from 'node:fs/promises'
import {dirname, join, relative, sep} from 'node:path'
import {createAssetServer} from 'remix/assets'

// Refuse to write a fixture into an existing directory. Node's public paths
// use regular drive names and forward slashes, even for Rust verbatim roots.
await mkdir(process.argv[2])
const rootDir = await realpath(process.argv[2])
const normal = file => relative(rootDir, file).split(sep).join('/')
const path = 'app/view.ts'
const alias = 'import {type Shape, x as count} from "@values"; export {count as renamed}'
const settings = name => JSON.stringify({compilerOptions:{paths:{'@values':['../../'+name+'.ts']}}})
const files = {
  'package.json':'{"sideEffects":false}',
  'app/view.ts':[
    'import {type Shape, value} from "./hub/index.ts"',
    'export const read=(): Shape => value',
    'import.meta.hot.accept("./hub/index.ts", next=>console.log(next))',
  ].join('\n'),
  'app/hub/index.ts':[
    'export type {Missing} from "./missing-types.ts"',
    'export {type Shape, renamed as value} from "./alias.ts"',
    'export * from "./cycle.ts"',
  ].join('\n'),
  'app/hub/cycle.ts':'export * from "./index.ts"; export {unused} from "./unused.ts"',
  'app/hub/alias.ts':alias,
  'app/hub/unused.ts':'export const unused=3',
  'app/hub/package.json':'{"sideEffects":false}',
  'app/hub/tsconfig.json':'{"extends":"./settings/tsconfig.base.json"}',
  'app/hub/settings/tsconfig.base.json':settings('data'),
  'app/data.ts':'export type Shape=number;export const x=1',
  'app/new-data.ts':'export type Shape=number;export const x=22',
  'app/private.ts':'export const x=99',
  'other/tsconfig.extra.json':'{}',
}
const changes = [
  ['app/data.ts','export type Shape=number;export const x=100'],
  ['app/hub/unused.ts','export const unused=333'],
  ['app/hub/alias.ts','export {x as renamed} from "@values"'],
  ['app/hub/settings/tsconfig.base.json',settings('new-data')],
  ['app/hub/package.json','{"sideEffects":true}'],
  ['app/hub/package.json','{"sideEffects":false}'],
  ['app/hub/index.ts','export {unused as value} from "./unused.ts"'],
  ['app/hub/index.ts',files['app/hub/index.ts']],
  ['app/hub/alias.ts','export {x as renamed} from "../private.ts"'],
  ['app/hub/alias.ts',alias],
  ['app/hub/unused.ts','export {x as unused} from "../private.ts"'],
  ['app/hub/unused.ts','export const unused='],
  ['app/hub/unused.ts',files['app/hub/unused.ts']],
  // This asset root also receives explicit events from the host outside
  // the known watch list. The poller does not scan unrelated directories.
  ['other/tsconfig.extra.json','{"compilerOptions":{}}'],
]
for(const [file,text] of Object.entries(files)){
  await mkdir(dirname(join(rootDir,file)),{recursive:true})
  await writeFile(join(rootDir,file),text)
}
const watched=new Set()
let dispatch
const hmr=()=>({
  url:'/changes',close(){},
  onFileEvents(fn){dispatch=fn;return ()=>{}},
  updateWatchedFiles({add,remove}){
    for(const file of remove)watched.delete(normal(file))
    for(const file of add)watched.add(normal(file))
  },
})
const options={basePath:'/assets',allowFiles:['app'],denyFiles:['app/private.ts'],
  sourceMaps:'external',watch:{poll:true,pollInterval:20}}
const server=createAssetServer({...options,rootDir,hmr,onError(){}})
async function fetchText(url){
  const response=await server.fetch(new Request('https://assets.invalid'+url))
  assert.equal(response.status,200,url)
  return await response.text()
}
async function snapshot(){
  let entry
  try{entry=await server.getScriptEntry(path)}
  catch(error){
    return {error:error.code}
  }
  const output={}
  for(const url of entry.preloads){
    const js=await fetchText(url)
    const map=js.split('//# sourceMappingURL=')[1].trim()
    output[url]=[js,await fetchText(map)]
  }
  return {entry,output,watched:[...watched].sort()}
}
try{
  const initial=await snapshot(),steps=[]
  assert.ok(initial.entry, JSON.stringify(initial))
  assert.equal(initial.entry.preloads.length,2)
  assert(initial.watched.includes('app/hub/unused.ts'))
  assert(initial.watched.includes('app/hub/package.json'))
  for(const [index,[file,text]] of changes.entries()){
    const filePath=join(rootDir,file)
    await writeFile(filePath,text)
    const timestamp=1700000000000+index
    const now=Date.now
    let notifications
    try{
      Date.now=()=>timestamp
      notifications=await dispatch([{filePath,event:'change'}])
    }finally{Date.now=now}
    const events=notifications.map(({type,data})=>({type:'browser:'+type,data}))
    const state=await snapshot()
    let accepted
    if(events[0]?.data){
      const [update]=events[0].data['remix/assets@1:/assets'].updates
      assert.equal(update.acceptedPath,'/assets/app/hub/index.ts')
      const url=update.acceptedPath+'?t='+timestamp
      const response=await server.fetch(new Request('https://assets.invalid'+url))
      const source=await response.text()
      assert.equal(response.status,state.error?500:200)
      accepted={url,status:response.status,source}
    }
    steps.push({file,text,timestamp,events,state,accepted})
  }
  assert.deepEqual(steps.map(step=>step.state.error).filter(Boolean),[
    'IMPORT_NOT_ALLOWED','IMPORT_NOT_ALLOWED','TRANSFORM_FAILED',
  ])
  console.log(JSON.stringify({initial,options,steps,path,files}))
}finally{await server.close()}
