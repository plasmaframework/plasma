// Observe the pinned channel's active files, dependency discovery and CSS events.
import assert from 'node:assert/strict'
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {join,relative,sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createAssetServer} from 'remix/assets'

const red='body{color:rgb(201,10,11)}'
const blue='body{color:rgb(10,20,211)}'
const green='body{color:rgb(1,152,2)}'
const single='@import "./palette.css";'
const main="import {value} from './value';export const read=()=>value;import.meta.hot.accept('./value', next=>console.log(next))"
const value='export const value=1'
const cases=[
  {
    name:'nested sheets',
    entries:['main.css'],
    tree:{'main.css':'@import "./theme.css";','theme.css':single,'palette.css':red},
    actions:[['change','palette.css',blue],['change','palette.css',green]],
  },
  {
    name:'shared roots',
    entries:['main.css','blog.css'],
    tree:{'main.css':'@import "./a.css"; @import "./b.css";','blog.css':single,
      'a.css':single,'b.css':'@import "./palette.css?scope=blue#colours";','palette.css':red},
    actions:[['change','palette.css',blue],['change','b.css','@import "./palette.css";body {margin:1px}'],
      ['change','main.css','body{color:red}'],['change','palette.css',green]],
  },
  {
    name:'file references',
    entries:['main.css'],
    tree:{'main.css':'body {background:url("./cover.svg")}','cover.svg':'<svg/>'},
    actions:[['change','cover.svg','<svg></svg>'],['change','main.css',red],
      ['change','cover.svg','<svg viewBox="0 0 1 1"/>']],
  },
  {
    name:'missing stylesheet',
    entries:['main.css'],
    tree:{'main.css':single,'palette.css':red},
    actions:[['unlink','palette.css'],['add','palette.css',green],['change','palette.css',blue]],
  },
  {
    name:'new imports',
    entries:['main.css'],
    tree:{'main.css':red},
    actions:[['add','palette.css',green],['change','main.css',single],['change','palette.css',blue]],
  },
  {
    name:'script alias',
    entries:['main.ts'],
    tree:{'main.ts':main,'value.js':value},
    actions:[['add','value.ts','export const value:number=2'],['change','value.ts','export const value:number=3'],
      ['unlink','value.ts'],['change','value.js','export const value=4']],
  },
  {
    name:'script recovery',
    entries:['main.ts'],
    tree:{'main.ts':main,'value.ts':value},
    actions:[['unlink','value.ts'],['add','value.ts',value],['change','value.ts',value+'0'],
      ['add','tsconfig.json','{}'],['unlink','tsconfig.json']],
  },
]

async function capture(test,mapped){
  const {name,entries,tree,actions}=test
  const paths=entries.map(file=>'app/'+file)
  const root=mkdtempSync(fileURLToPath(new URL('./.asset-watch-',import.meta.url)))
  const watched=new Set()
  let server,dispatch
  const channel=()=>({
    url:'/changes',close(){},
    onFileEvents(fn){dispatch=fn;return ()=>{}},
    updateWatchedFiles({add,remove}){
      for(const path of remove)watched.delete(relative(root,path))
      for(const path of add)watched.add(relative(root,path))
    },
  })
  try{
    mkdirSync(join(root,'app'))
    writeFileSync(join(root,'package.json'),'{}')
    writeFileSync(join(root,'tsconfig.json'),'{}')
    for(const [file,code] of Object.entries(tree))writeFileSync(join(root,'app',file),code)
    const options={basePath:'/client',allowFiles:['app'],files:{extensions:['.svg']},...(mapped?{sourceMaps:'external'}:{})}
    server=createAssetServer({...options,rootDir:root,watch:true,hmr:channel,onError(){}})
    const snapshot=async()=>{
      let preloads
      try{
        preloads=await server.getPreloads(paths)
      }catch(error){
        assert.ok(['missing stylesheet','script recovery'].includes(name),String(error))
        return {error:error.code}
      }
      const files={}
      for(const href of preloads){
        const response=await server.fetch(new Request('https://app.invalid'+href))
        assert.equal(response.status,200)
        const code=await response.text()
        const url=/sourceMappingURL=(\/[^\s]+)/.exec(code)?.[1]
        if(url){
          const map=await server.fetch(new Request('https://app.invalid'+url))
          assert.equal(map.status,200)
          files[url]=await map.text()
        }
        files[href]=code
      }
      // Rust serialises the same project-relative names with URL separators.
      return {preloads,files,watched:Array.from(watched,path=>path.split(sep).join('/')).sort()}
    }
    const first=await snapshot()
    const changes=[]
    for(const [i,[event,file,input,replace]] of actions.entries()){
      const filePath=join(root,'app',file)
      if(event==='unlink')rmSync(filePath)
      else {
        // Removal and recreation can land in a single filesystem sample.
        if(replace)rmSync(filePath)
        writeFileSync(filePath,input)
      }
      const timestamp=1720000000000+i
      const now=Date.now
      let notifications
      try{
        Date.now=()=>timestamp
        notifications=await dispatch([{event,filePath}])
      }finally{Date.now=now}
      const messages=notifications.map(msg=>({type:'browser:'+msg.type,...(msg.data?{data:msg.data}:{})}))
      messages.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))
      changes.push({event,file,...(input===undefined?{}:{input}),timestamp,messages,...await snapshot()})
    }
    return {name,options,paths,tree,first,changes}
  }finally{
    await server?.close()
    rmSync(root,{recursive:true,force:true})
  }
}
// Compare the supervisor's browser stream separately from the raw channel.
// One rejected save can supersede several other changes from the same scan.
async function devBatches(){
  const {run}=await import('remix/node-hmr')
  const cwd=mkdtempSync(join(import.meta.dirname,'.asset-dev-'))
  const poll={poll:true,pollInterval:20}
  const accept=';if(import.meta.hot) import.meta.hot.accept()'
  const edit=n=>'export const value='+n
  const tree={'a.css':red,'leaf.ts':value,'live.ts':value+accept,'main.ts':value,'other.ts':value}
  const saves=[
    {'a.css':blue+'\n','live.ts':edit(12)+accept,'main.ts':edit(13),'other.ts':edit(14)},
    {'a.css':green,'live.ts':"export {value} from './leaf'"+accept},
  ]
  const options={basePath:'/assets',allowFiles:['app'],watch:poll}
  const paths=Object.keys(tree).map(file=>'app/'+file)
  function save(files){
    for(const [file,source] of Object.entries(files))writeFileSync(join(cwd,'app',file),source)
  }
  let runner
  try{
    mkdirSync(join(cwd,'app'))
    save(tree)
    writeFileSync(join(cwd,'entry.mjs'),[
      'import {createAssetServer} from "remix/assets"',
      'import {createBrowserHmrChannel,emitServerReady} from "remix/node-hmr/runtime"',
      'const server=createAssetServer({...'+JSON.stringify(options)+',hmr:createBrowserHmrChannel})',
      'await server.getPreloads('+JSON.stringify(paths)+')',
      'emitServerReady();setInterval(()=>{},10000)'
    ].join('\n'))
    runner=run('./entry.mjs',{cwd,browserHmrChannel:'fetch',watch:poll})
    const deadline=AbortSignal.timeout(7500)
    const timeout=new Promise((_,reject)=>deadline.addEventListener('abort',()=>reject(deadline.reason)))
    await Promise.race([runner.ready(),timeout])
    const feed=runner.fetch(new Request('http://app.invalid/__remix_hmr'))
    const reader=feed.body.pipeThrough(new TextDecoderStream()).getReader()
    const read=async()=>(await Promise.race([reader.read(),timeout])).value
    assert.equal(await read(),': connected\n\n')
    const event=async()=>JSON.parse((await read()).replace(/^data: /,''))
    save(saves[0])
    const reload=await event()
    assert.deepEqual(reload,{type:'browser:reload'})
    save(saves[1])
    const updates=[await event(),await event()]
    for(const message of updates){
      assert.equal(message.type,'browser:update')
      const data=message.data['remix/assets@1:/assets']
      assert.ok(data.timestamp>0)
      delete data.timestamp
    }
    const replacements=updates.flatMap(message=>message.data['remix/assets@1:/assets'].updates)
    assert.deepEqual(replacements.map(change=>change.type).sort(),['css','js'])
    assert.equal(replacements.find(change=>change.type==='js').importMap.imports['/assets/app/leaf'],'/assets/app/leaf.ts')
    return {tree,paths,options,saves,reload,updates}
  }finally{
    try{await runner?.close()}finally{rmSync(cwd,{recursive:true,force:true})}
  }
}

// Keep clients connected without fetching the graph after every notification.
// As in the pinned runner, only send events for paths the channel still owns.
async function devRestored(){
  const rootDir=mkdtempSync(join(import.meta.dirname,'.asset-restored-'))
  const options={basePath:'/assets',allowFiles:['app'],watch:{poll:true,pollInterval:20}}
  const tree={
    'alias.ts':main,'value.ts':value,'main.css':single,'palette.css':red,
    'owner.ts':main.replaceAll('./value','./exact.ts'),'exact.ts':value,
    'alone.css':red,'plain.ts':value,'z.css':red,
  }
  const paths=['alias.ts','main.css','owner.ts','alone.css','plain.ts','z.css'].map(file=>'app/'+file)
  const changed=['alone.css','exact.ts','palette.css','plain.ts','value.ts']
  const watched=new Set(),steps=[]
  const path=file=>join(rootDir,'app',file)
  let dispatch,server
  try{
    mkdirSync(join(rootDir,'app'))
    for(const [file,source] of Object.entries(tree))writeFileSync(path(file),source)
    server=createAssetServer({...options,rootDir,hmr:()=>({
      url:'/changes',close(){},onFileEvents(fn){dispatch=fn;return ()=>{}},
      updateWatchedFiles({add,remove}){
        for(const file of remove)watched.delete(file)
        for(const file of add)watched.add(file)
      },
    })})
    await server.getPreloads(paths)
    async function save(event,files,read=[]){
      // The last stylesheet marks a complete poll even on silent changes.
      const edits={},events=[],responses={}
      for(const file of event==='change'?files:[...files,'z.css']){
        const filePath=path(file)
        const kind=file==='z.css'?'change':event
        const revision='1'+'0'.repeat(steps.length+1)
        const source=kind==='unlink'?null:file.endsWith('.ts')
          ? 'export const value='+revision : 'body{width:'+revision+'px}'
        edits[file]=source
        if(source===null)rmSync(filePath)
        else writeFileSync(filePath,source)
        if(watched.has(filePath))events.push({filePath,event:kind})
      }
      const messages=(await dispatch(events)).map(({type,data})=>{
        if(data)delete data['remix/assets@1:/assets'].timestamp
        return {type:'browser:'+type,...(data?{data}:{})}
      })
      for(const file of read){
        const response=await server.fetch(new Request('http://app.invalid/assets/app/'+file))
        assert.equal(response.status,200)
        responses[file]=await response.text()
      }
      steps.push({edits,messages,responses,active:changed.filter(file=>watched.has(path(file)))})
    }
    await save('unlink',changed)
    assert.deepEqual(steps[0].active,['palette.css','value.ts'])
    await save('add',changed)
    await save('change',changed,['alone.css','exact.ts','plain.ts'])
    await save('change',['alone.css','exact.ts'])
    await save('change',['plain.ts'])
    assert.deepEqual(steps.map(step=>step.messages.length),[1,1,2,2,1])
    assert.equal(steps.at(-1).messages[0].type,'browser:reload')
    return {tree,paths,options,changed,steps}
  }finally{
    await server?.close()
    rmSync(rootDir,{recursive:true,force:true})
  }
}

if(process.argv.includes('--coalesced-css')){
  const before=cases.find(c=>c.name==='missing stylesheet')
  const test={...before,actions:[['change','palette.css',green,true]]}
  const observations=[await capture(test,false),await capture(test,true)]
  for(const {changes:[after]} of observations){
    const data=after.messages[0].data['remix/assets@1:/client']
    assert.deepEqual(data.updates,[{type:'css',path:'/client/app/main.css'}])
  }
  console.log(JSON.stringify(observations))
}else if(process.argv.includes('--dev-restored')){
  console.log(JSON.stringify(await devRestored()))
}else if(process.argv.includes('--dev-batches')){
  console.log(JSON.stringify(await devBatches()))
}else{
  const runs=[]
  for(const mapped of [false,true])for(const test of cases)runs.push(await capture(test,mapped))
  const file=new URL('./asset-watch.json',import.meta.url)
  if(process.argv.includes('--write'))writeFileSync(file,JSON.stringify(runs)+'\n')
  assert.deepEqual(JSON.parse(readFileSync(file)),runs)
  console.log(runs.length,'watch scenarios and',runs.flatMap(r=>r.changes).length,'file events')
}
