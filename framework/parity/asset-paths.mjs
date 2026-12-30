// The public compiler sees the same disposable files as the Rust server.
// Capture static and deferred modules, including source that never preloads.
import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {createAssetServer} from 'remix/assets'

const rootDir=process.argv[2]
async function put(file,source){
  const path=join(rootDir,file)
  await mkdir(dirname(path),{recursive:true})
  await writeFile(path,typeof source==='string'?source:JSON.stringify(source))
}
const cases=[]
async function entry(file,source,error){
  await put(file,source)
  cases.push({file,error})
}

// Local aliases take precedence over a real package with the same name.
await put('node_modules/catalog/package.json',{name:'catalog',type:'module',exports:'./index.js'})
await put('node_modules/catalog/index.js','export const title="From the package"')
await put('tsconfig.json',{compilerOptions:{paths:{
  '@album/*':['./app/missing/*','./app/library/*'],
  'catalog':['./app/library/value.ts'],
  '.internal':['./app/library/value.ts']
}}})
await put('app/library/value.ts','export const title: string = "茉莉花"')
await put('app/library/lazy.ts','export {title} from "@album/value.js"')
await put('app/library/data.json',{})
await put('app/library/private.ts','throw new Error("denied")')
await entry('app/nested/shadow.ts','export {title} from "catalog"')
await entry('app/entry.ts',[
  'export {title} from "@album/value.js"',
  'export {title as name} from "catalog"',
  'export const lazy = () => import(`@album/lazy`)',
].join('\n'))
await entry('app/nested/page.mts','export {title} from ".internal"')
await entry('app/nested/absent.ts','import "@album/absent"','IMPORT_RESOLUTION_FAILED')
await entry('app/nested/denied.ts','export const load = () => import("@album/private")','IMPORT_NOT_ALLOWED')
await entry('app/nested/unsupported.ts','import "@album/data.json"','IMPORT_NOT_SUPPORTED')

await put('app/section/settings.json',{compilerOptions:{baseUrl:'./lib',paths:{
  catalog:['./blue'], 'local/*':['./*']
}}})
await put('app/section/tsconfig.json',{extends:'./settings.json'})
await put('app/section/lib/blue.ts','import "local/palette"; export const title = "Azure"')
await put('app/section/lib/palette.ts','export {title} from "catalog"')
await put('app/section/lib/colour.ts','export const tone = "Blue"')
await put('app/section/panel/view.ts','export {title} from "catalog"; export const load=()=>import("colour")')
await entry('app/combined.ts','export {title} from "catalog"; export {title as local} from "./section/panel/view"')

// Alias lookup runs before safe barrel flattening and byte offsets must
// still select the right import after a non-ASCII string.
await put('app/paint/package.json',{type:'module',sideEffects:false})
await put('app/paint/tsconfig.json',{compilerOptions:{paths:{
  palette:['./index.ts'], 'palette/*':['./colours/*']
}}})
await put('app/paint/index.ts','export {red} from "palette/red"; export {blue} from "palette/blue"')
await put('app/paint/colours/red.ts','export const red = 1')
await put('app/paint/colours/blue.ts','export const blue = 2')
await entry('app/paint/example.ts','const name="灼熱"; import {red as hue} from "palette"; export const sample = [name,hue]')

// A project reference can choose a different target per importer in a
// single directory. Browser import-map scopes cannot distinguish those.
for(const kind of ['agree','missing','conflict','denied']){
  const base='app/'+kind+'/'
  const alias=target=>({paths:{'selected':[target]}})
  const target=kind==='denied'?'../library/private.ts':'./red.ts'
  await put(base+'tsconfig.json',{
    files:[],references:[{path:'./tsconfig.client.json'}],
    compilerOptions:kind==='missing'?{}:alias(kind==='agree'?target:'./blue.ts')
  })
  await put(base+'tsconfig.client.json',{include:['*.ts'],compilerOptions:alias(target)})
  await put(base+'red.ts','export const colour="red"')
  await put(base+'blue.ts','export const colour="blue"')
  await entry(base+'entry.ts','export {colour} from "selected"',kind==='agree'?undefined:
    kind==='denied'?'IMPORT_NOT_ALLOWED':'IMPORT_RESOLUTION_NOT_DIRECTORY_UNIFORM')
}
const runs=[]
for(const minify of [false,true]){
  const options={basePath:'/built',allowFiles:['app'],allowPackages:['catalog'],denyFiles:['app/library/private.ts'],minify,fingerprint:minify}
  const server=createAssetServer({...options,rootDir,watch:false,onError(){}})
  const rows=[]
  try{
    for(const {file,error} of cases){
      if(error){
        await assert.rejects(server.getScriptEntry(file),{code:error},file)
        rows.push({file,error})
        continue
      }
      const entry=await server.getScriptEntry(file)
      const modules={}
      const urls=new Set([...entry.preloads,...Object.values(entry.importMap.imports),
        ...Object.values(entry.importMap.scopes??{}).flatMap(scope=>Object.values(scope))])
      for(const href of urls){
        const response=await server.fetch(new Request('https://assets.invalid'+href))
        assert.equal(response.status,200,href)
        modules[href]={source:await response.text(),etag:response.headers.get('etag')}
      }
      rows.push({file,entry,modules})
    }
    runs.push({options,rows})
  }finally{await server.close()}
}
console.log(JSON.stringify(runs))
