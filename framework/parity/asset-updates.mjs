// Drive the real pinned file-event handler. The only controlled clock value
// is the timestamp attached to each change, so source map columns are stable.
import assert from 'node:assert/strict'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createAssetServer} from 'remix/assets'

const version = number => 'export const value:number='+number
const bridge = "export { value } from './leaf.ts'"
const direct = "import {value} from './leaf.ts';export const read=()=>value"
const self = 'if(import.meta.hot) import.meta.hot.accept()'
const accepts = name => "if(import.meta.hot) import.meta.hot.accept('./"+name+"', next=>console.log(next))"
const leaf = version(1)
const edit = ['leaf.ts',version(2)]
const cases = [
  {
    name:'transitive',
    tree:{
      'main.ts':"import {value} from './bridge.ts';globalThis.states=[value];if(import.meta.hot) import.meta.hot.accept('./bridge.ts',next=>globalThis.states.push(next.value))",
      'bridge.ts':bridge,'leaf.ts':leaf,
    },
    edits:[edit,['leaf.ts',version(3)]],
  },
  {
    name:'self',
    tree:{'main.ts':direct,'leaf.ts':leaf+';'+self},
    edits:[['leaf.ts',version(2)+';'+self],['leaf.ts',version(3)]],
  },
  {
    name:'direct',
    tree:{'main.ts':direct+';'+accepts('leaf.ts'),'leaf.ts':leaf},
    edits:[edit,['main.ts',direct+';'+self],['leaf.ts',version(9)]],
  },
  {
    name:'alias',
    tree:{
      'main.ts':"import {value} from './bridge';export const read=()=>value;"+accepts('bridge'),
      'bridge.ts':"export {value} from './leaf.js'",'leaf.ts':leaf,
    },
    edits:[edit,['bridge.ts',"export {value} from './leaf'"]],
  },
  {
    name:'diamond',
    tree:{
      'main.ts':"import './a.ts';import './b.ts';"+self,
      'a.ts':direct,'b.ts':direct,'leaf.ts':leaf,
    },
    edits:[edit],
  },
  {
    name:'siblings',
    tree:{
      'main.ts':"import './a.ts';import './b.ts';import.meta.hot.accept(['./a.ts','./b.ts'],()=>{})",
      'a.ts':direct,'b.ts':direct,'leaf.ts':leaf,
    },
    edits:[edit],
  },
  {
    name:'mixed boundaries',
    tree:{
      'main.ts':"import './a.ts';import './b.ts'",
      'a.ts':direct+';'+self,'b.ts':direct+';'+accepts('leaf.ts'),'leaf.ts':leaf,
    },
    edits:[edit],
  },
  {
    name:'root rejects',
    tree:{
      'main.ts':"import './a.ts';import './b.ts'",
      'a.ts':direct+';'+self,'b.ts':direct,'leaf.ts':leaf,
    },
    edits:[edit],
  },
  {
    name:'dynamic',
    tree:{'main.ts':"export const example='🌏';export const run=()=>import('./leaf.ts');"+self,'leaf.ts':leaf},
    edits:[edit],
  },
  {
    name:'cyclic',
    tree:{
      'main.ts':"import './a.ts';"+self,
      'a.ts':"import './b.ts';"+direct,'b.ts':"import './a.ts'",'leaf.ts':leaf,
    },
    edits:[edit],
  },
  {
    name:'untracked',
    tree:{'main.ts':direct+';'+accepts('leaf.ts'),'leaf.ts':leaf},
    edits:[['unused.ts',leaf],['tsconfig.json','{}'],['package.json','{"type":"module"}']],
  },
  {
    name:'syntax recovery',
    tree:{'main.ts':direct+';'+accepts('leaf.ts'),'leaf.ts':leaf},
    edits:[['leaf.ts','export const broken = ('],edit],
  },
  {
    name:'imports change',
    tree:{'main.ts':direct+';'+self,'leaf.ts':leaf,'other.ts':version(8)},
    edits:[['main.ts',direct.replace('leaf.ts','other.ts')+';'+self],['other.ts',version(9)],edit],
  },
  {
    name:'new dependency',
    tree:{'main.ts':direct+';'+accepts('leaf.ts'),'leaf.ts':leaf,'other.ts':version(8)},
    edits:[['leaf.ts',"export {value} from './other'"],['other.ts',version(9)]],
  },
]
// An edge can take part in a cycle on one walk and lead to a boundary
// on another. Reverse the file names to vary deterministic visit order.
function cycles(){
  const scenarios=[]
  for(const [entry,peer] of [['a','b'],['b','a']]){
    for(const kind of ['single','shared','self','branch','closed','rejected']){
      const boundary=kind==='self'?self:kind==='rejected'?'':accepts(entry+'.ts')
      const fromPeer="import './"+peer+".ts';"
      scenarios.push({
        name:'cycle '+entry+' '+kind,
        tree:{
          'main.ts':"import './"+entry+".ts';"+boundary,
          [entry+'.ts']:fromPeer+direct,
          [peer+'.ts']:"import './"+entry+".ts';"+
            (kind==='single'?'':kind==='branch'?"import './side.ts'":direct),
          'side.ts':direct,
          'leaf.ts':kind==='closed'?fromPeer+leaf:leaf,
        },
        edits:kind==='closed'?[['leaf.ts',fromPeer+version(2)],edit]:[edit,['leaf.ts',version(3)]]
      })
    }
  }
  return scenarios
}
const options={basePath:'/client',allowFiles:['app']}
const request = path => new Request('https://example.invalid'+path)

async function capture(scenario,sourceMaps){
  const root=mkdtempSync(fileURLToPath(new URL('./.asset-update-',import.meta.url)))
  const {tree,name,edits}=scenario
  const write=(file,code)=>writeFileSync(join(root,'app',file),code)
  let dispatch
  const channel=()=>({
    url:'/changes', close(){}, updateWatchedFiles(){},
    onFileEvents(fn){dispatch=fn;return ()=>{}},
  })
  let server
  try {
    mkdirSync(join(root,'app'))
    for(const [file,code] of Object.entries(tree))write(file,code)
    const config={...options,...(sourceMaps?{sourceMaps}:{})}
    server=createAssetServer({...config,rootDir:root,watch:true,hmr:channel,onError(){}})
    const initial=await server.getScriptEntry('app/main.ts')
    const active=Object.keys(tree).filter(file=>initial.preloads.includes('/client/app/'+file)||file==='leaf.ts')
    const rows=async()=>{
      const out={}
      for(const file of active){
        const href=await server.getHref('app/'+file)
        const res=await server.fetch(request(href))
        assert.equal(res.status,200)
        const code=await res.text()
        const url=/\/\/# sourceMappingURL=(\/[^\n]+)$/.exec(code)?.[1]
        const map=url?await (await server.fetch(request(url))).text():undefined
        out[file]={href,code,...(map?{map}:{})}
      }
      return out
    }
    const first=name==='transitive'&&!sourceMaps?await rows():undefined
    const changes=[]
    for(const [index,[file,source]] of edits.entries()){
      write(file,source)
      const timestamp=1700000000000+index
      const original=Date.now
      let events
      try{
        Date.now=()=>timestamp
        events=await dispatch([{filePath:join(root,'app',file),event:'change'}])
      }finally{Date.now=original}
      assert.ok(events.length<=1)
      const [msg]=events
      // Independent imports resolve concurrently in the pinned worker. Compare
      // every notification in deterministic order, including duplicate owners.
      const updates=msg?.data?.['remix/assets@1:/client']?.updates
      updates?.sort((a,b)=>a.path.localeCompare(b.path)||(a.acceptedPath??'').localeCompare(b.acceptedPath??''))
      const event=msg?{type:'browser:'+msg.type,...(msg.data?{data:msg.data}:{})}:null
      const change={file,source,timestamp,event}
      try{change.entry=await server.getScriptEntry('app/main.ts')}
      catch(error){
        assert.equal(name,'syntax recovery')
        assert.equal(error.code,'TRANSFORM_FAILED')
        change.error=error.code
      }
      if(!change.error)change.rows=await rows()
      changes.push(change)
    }
    return {name,options:config,tree,initial,...(first?{first}:{}),changes}
  }finally{
    await server?.close()
    rmSync(root,{recursive:true,force:true})
  }
}
const runs=[]
if(process.argv.includes('--cycles')){
  for(const scenario of cycles())runs.push(await capture(scenario,'external'))
  console.log(JSON.stringify(runs))
}else{
  for(const sourceMaps of [null,'external'])for(const test of cases)runs.push(await capture(test,sourceMaps))
  const path=new URL('./asset-updates.json',import.meta.url)
  if(process.argv.includes('--write'))writeFileSync(path,JSON.stringify(runs)+'\n')
  assert.deepEqual(JSON.parse(readFileSync(path)),runs)
  console.log(runs.length,'HMR scenarios and',runs.flatMap(run=>run.changes).length,'changes')
}
