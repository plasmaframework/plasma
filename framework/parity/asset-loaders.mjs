// Loader and hot-module output contracts, based on the pinned compiler.
import assert from 'node:assert/strict'
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {createAssetServer} from 'remix/assets'
import {componentHmr} from 'remix/component-hmr/assets'

const plugins = {
  'inner.mjs':String.raw`
import MagicString from 'magic-string'
export function load(url,context,next){
  const file = new URL(url).pathname.split('/').at(-1)
  if(file==='short.ts')throw Error('outer loader should have stopped')
  const loaded=next(url,context)
  const code=loaded.source
  if(file==='context.ts'){
    if(code.includes(': number')||!url.startsWith('file:'))throw Error('expected compiled ESM')
    return {...loaded,source:'export const context = '+JSON.stringify(context)+';\n'+code}
  }
  if(file==='ordered.ts')return {...loaded,source:code.replace('before','inside')}
  if(file==='bytes.ts'){
    const view=Buffer.from('#'+code.replace('before','café 🪐')+'#')
    return {...loaded,source:view.subarray(1,-1)}
  }
  if(file==='buffer.ts')return {...loaded,source:new TextEncoder().encode(code.replace('before','buffer')).buffer}
  if(file==='mapped.ts'||file==='block.ts'){
    const s=new MagicString(code.split('\n//# sourceMappingURL=')[0])
    s.prepend("export const planet='🌏';\n")
    const map=s.generateMap({source:'compiled.js',hires:true}).toString()
    const data='sourceMappingURL=data:application/json;base64,'+Buffer.from(map).toString('base64')
    return {...loaded,source:String(s)+(file==='block.ts'?'\n/*# '+data+' */':'\n//# '+data)}
  }
  if(file==='injected.ts')return {...loaded,source:'import {tone} from "./tone.ts";\n'+code.replace('42','tone')}
  if(file==='forbidden.ts')return {...loaded,source:'import "./secret.ts";\n'+code}
  if(file==='missing.ts')return {...loaded,source:'import "./absent.ts";\n'+code}
  if(file==='badformat.ts')return {...loaded,format:'commonjs'}
  if(file==='nosource.ts')return {format:'module'}
  if(file==='thrown.ts')throw Error('private loader error')
  return loaded
}`,
  'outer.mjs':String.raw`
export default function(url,context,next){
  const file=new URL(url).pathname.split('/').at(-1)
  if(file==='short.ts')return {format:'module',shortCircuit:true,source:'export const short=1'}
  if(file==='bypass.ts')return {format:'module',source:'export const x=1'}
  if(file==='redirect.ts')return next(url+'?different')
  if(file==='async.ts')return Promise.resolve(next(url))
  if(file==='context.ts')return next(url,{importAttributes:{kind:'custom'}})
  const value=next(url)
  if(file==='ordered.ts')value.source=value.source.replace('inside','after')
  return value
}`
}

const tree = {}
for(const name of ['plain','ordered','bytes','buffer','short','badformat','nosource','thrown','bypass','redirect','async','missing','forbidden','secret']){
  tree['app/'+name+'.ts']='export const word:string="before"'
}
for(const name of ['context','mapped','block','injected'])tree['app/'+name+'.ts']='export const answer: number = 42'
Object.assign(tree,{
  'app/tone.ts':'export const tone=7',
  'app/other.ts':'export const other=8',
  'app/hot.ts':"export const name:string='🌏'; if(import.meta.hot)import.meta.hot.accept('./tone.js', next=>console.log(next))",
  'app/hot-list.ts':"import.meta.hot?.accept(['./other','./tone.ts'], changes=>console.log(changes))",
  'app/hot-import.ts':"import { tone } from './tone'; export const name='🌏'+tone; import.meta.hot.accept('./tone', () => {})",
  'app/hot-missing.ts':"import.meta.hot.accept('./not-here')",
  'app/hot-hidden.ts':"import.meta.hot.accept('./secret.ts')",
  'app/hot-http.ts':"import.meta.hot.accept('https://cdn.invalid/main.js')",
  'app/literal.ts':"export const text='import.meta.hot.accept()'",
  'app/theme.css':'body { color: red }',
})
const options={basePath:'/client',allowFiles:['app'],denyFiles:['app/secret.ts']}
const channel=()=>({url:'/changes',close(){},onFileEvents(){return ()=>{}},updateWatchedFiles(){}})
const request=(path,init)=>new Request('https://app.invalid'+path,init)
export const changes=[['A',1],['B',1],['C',20],['D',20]].map(([label,start])=>
  'export function Clock(handle: unknown){let count: number='+start+';return ()=>"'+label+':"+count++}')

async function emitComponents(root,target){
  let dispatch
  const file='app/clock.ts'
  const hmr=()=>({...channel(),onFileEvents(fn){dispatch=fn;return ()=>{}}})
  const server=createAssetServer({...options,sourceMaps:'inline',rootDir:root,watch:true,hmr,
    scripts:{loaders:[componentHmr()],external:['remix/component-hmr/runtime/browser','remix/component/dev/refresh']}})
  try {
    const events=[]
    for(const [index,code] of changes.entries()){
      writeFileSync(join(root,file),code)
      if(index>0){
        const now=Date.now
        try{
          Date.now=()=>index
          const result=await dispatch([{filePath:join(root,file),event:'change'}])
          assert.equal(result.length,1)
          assert.equal(result[0].type,'update')
          events.push({type:'browser:update',data:result[0].data})
        }finally{Date.now=now}
      }
      const entry=await server.getScriptEntry(file)
      const source=await (await server.fetch(request(entry.href))).text()
      assert.match(source,/import\.meta\.hot = /)
      writeFileSync(join(target,'reference-'+index+'.js'),source)
    }
    writeFileSync(join(target,'reference-clock.json'),JSON.stringify(events))
    const client=await (await server.fetch(request('/client/__remix_hmr/client.js'))).text()
    writeFileSync(join(target,'reference-client.js'),client)
  } finally {await server.close()}
}

async function capture(root,loaders,extra,hot){
  const config={...options,...extra}
  const server=createAssetServer({...config,rootDir:root,watch:hot,hmr:hot?channel:undefined,scripts:{loaders}})
  const rows=[]
  try {
    for(const file of Object.keys(tree)) {
      if(file==='app/secret.ts'||file.endsWith('.css'))continue
      let entry
      try {entry=await server.getScriptEntry(file)}
      catch(error){
        assert.ok(['LOADER_FAILED','IMPORT_NOT_ALLOWED','IMPORT_RESOLUTION_FAILED'].includes(error.code),String(error))
        rows.push({file,error:error.code})
        continue
      }
      const res=await server.fetch(request(entry.href))
      assert.equal(res.status,200)
      const source=await res.text()
      assert.ok(!source.includes(root))
      const row={file,entry,source,vary:res.headers.get('vary')}
      const url=/\/\/# sourceMappingURL=(\/[^\n]+)$/.exec(source)?.[1]
      if(url) {
        const map=await server.fetch(request(url))
        assert.equal(map.status,200)
        assert.equal(map.headers.get('vary'),null)
        row.map=await map.text()
      }
      if(hot){
        const conditional=await server.fetch(request(entry.href,{method:'HEAD',headers:{
          'If-None-Match':res.headers.get('etag'),'User-Agent':'AppleWebKit/605.1.15 Safari/605.1'
        }}))
        assert.equal(conditional.status,304)
        row.webkit=conditional.headers.get('vary')
      }
      rows.push(row)
    }
  } finally {await server.close()}
  return {options:config,hot,rows}
}

if(import.meta.main){
  const root=mkdtempSync(fileURLToPath(new URL('./.asset-load-',import.meta.url)))
  try{
    mkdirSync(join(root,'app'))
    for(const [name,code] of Object.entries({...tree,...plugins}))writeFileSync(join(root,name),code)
    const out=process.argv.indexOf('--browser')
    if(out!==-1){
      await emitComponents(root, process.argv[out+1])
    }else{
      const first=await import(pathToFileURL(join(root,'inner.mjs')))
      const second=await import(pathToFileURL(join(root,'outer.mjs')))
      const runs=[]
      for(const [config,hot] of [[{},false],[{sourceMaps:'inline',fingerprint:true},false],
        [{sourceMaps:'external',minify:true,fingerprint:true},false],[{sourceMaps:'external'},true]]) {
        runs.push(await capture(root,[first.load,second.default],config,hot))
      }
      const data={plugins,tree,changes,runs}
      const path=new URL('./asset-loaders.json',import.meta.url)
      if(process.argv.includes('--write'))writeFileSync(path,JSON.stringify(data)+'\n')
      assert.deepEqual(JSON.parse(readFileSync(path)),data)
      console.log(runs.flatMap(run=>run.rows).length,'loader and HMR module comparisons')
    }
  }finally{rmSync(root,{recursive:true,force:true})}
}
