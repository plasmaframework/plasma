// Use a genuine second package at the application origin. It must never
// supply Oxc's generated imports while resolving the dependency graph.
import {createAssetServer} from 'remix/assets'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'

const rootDir=process.argv[2]
const runtime='@oxc-project/runtime'
const name='classPrivateFieldInitSpec'
const spec=runtime+'/helpers/'+name
const pkg='node_modules/'+runtime
const read='export class Card { #id=7; read(){return this.#id} }'
const user="import custom from '"+spec+"';export {custom};"
const external=process.argv.includes('--external')
const transform=process.argv.includes('--loaders')
const sources={
  'local.ts':user,
  'generated.ts':read,
  'both.ts':user+read,
  'deferred.ts':read+";export const later=()=>import('"+spec+"')",
  'barrel.ts':"export {default as custom} from '"+spec+"';"+read,
  'all.ts':"export * from '"+spec+"';"+read,
  'typed.ts':"import type {T} from '"+spec+"';export type Alias=T;"+read,
  'literal.ts':"export const text='"+spec+"';"+read,
  'unicode.ts':"export const title='🐟';"+user+read,
  'repeated.ts':user+"import {special} from '"+spec+"'; export {special};"+read,
}
let loaders=[]
if(transform||external){
  sources['package.ts']="export {default as app} from '"+runtime+"';"+read
  sources['dynamic.ts']="export const app=()=>import('"+runtime+"')"
}
if(transform){
  // Observe the exact specifier at the loader boundary. The authored side
  // can be renamed or removed without touching the generated helper.
  sources['remove.ts']=user+read
  sources['bad.ts']=user+read
  const file=join(rootDir,'loader.mjs')
  await writeFile(file,`
export function load(url,context,next){
  const out=next(url,context)
  if(!url.endsWith('.ts'))return out
  const mask='~oxc-project/runtime'
  const path=mask+'/helpers/${name}'
  if(url.endsWith('bad.ts')&&out.source.includes(path))throw Error('reject application helper')
  if(url.endsWith('remove.ts'))return {...out,source:out.source.replace(path,'./own.js')}
  return {...out,source:out.source.replaceAll(path,mask+'/alternative')}
}`)
  loaders=[(await import(pathToFileURL(file))).load]
}
await mkdir(join(rootDir,'app'))
if(transform)await writeFile(join(rootDir,'app/own.js'),'export default 12')
await mkdir(join(rootDir,pkg),{recursive:true})
await writeFile(join(rootDir,pkg,'package.json'),JSON.stringify({
  name:runtime,type:'module',exports:{'.':'./custom.js','./alternative':'./custom.js',['./helpers/'+name]:'./custom.js'}
}))
await writeFile(join(rootDir,pkg,'custom.js'),'export const special=5;export default function custom(){}')
for(const [file,code] of Object.entries(sources))await writeFile(join(rootDir,'app',file),code)
const rows=[]
for(const minify of [false,true])for(const sourceMaps of [undefined,'external','inline'])for(const denied of [false,true]){
  const options={target:{es:'2017'},basePath:'/assets',minify,fingerprint:minify,sourceMaps,
    allowFiles:['app','node_modules'],denyFiles:denied?[pkg+'/custom.js']:[]}
  if(external)options.scripts={external:[runtime,spec]}
  const server=createAssetServer({rootDir,...options,scripts:{...options.scripts,loaders},watch:false,onError(){}})
  try{
    for(const file of Object.keys(sources)){
      const key='app/'+file
      const row={options,key}
      rows.push(row)
      try{row.entry=await server.getScriptEntry(key)}
      catch(error){
        assert.ok((denied||file==='bad.ts')&&error.code,key+' '+error.message)
        row.error=error.code
        continue
      }
      if(file==='both.ts'&&!external){
        assert.equal(denied,false)
        assert.ok(row.entry.preloads.some(url=>url.includes('/npm/')))
        assert.ok(row.entry.preloads.some(url=>url.includes('/injected/')&&url.includes(name)))
      }
      const response=await server.fetch(new Request('https://assets.invalid'+row.entry.href))
      assert.equal(response.status,200)
      row.body=await response.text()
      row.etag=response.headers.get('etag')
      if(external&&file==='both.ts'){
        assert.ok(row.body.includes('~'+spec.slice(1)))
        assert.ok(row.body.includes(spec))
        assert.ok(!row.entry.preloads.some(url=>url.includes(name)))
      }
      if(transform&&file==='both.ts'){
        assert.ok(row.body.includes(runtime+'/alternative'))
        assert.ok(row.body.includes(spec))
      }
      if(sourceMaps==='external'&&!minify&&transform&&['local.ts','both.ts','deferred.ts','barrel.ts','all.ts','unicode.ts','repeated.ts','remove.ts'].includes(file)){
        assert.ok(!row.body.includes('sourceMappingURL='),file)
      }else if(sourceMaps==='external'){
        const match=row.body.match(/sourceMappingURL=(\/[^\s]+)/)
        assert.ok(match,file)
        row.url=match[1]
        const res=await server.fetch(new Request('https://assets.invalid'+row.url))
        assert.equal(res.status,200)
        row.map=await res.text()
      }
    }
  }finally{await server.close()}
}
for(const row of rows){
  const authored=!['app/typed.ts','app/literal.ts','app/generated.ts'].includes(row.key)
  if(row.key==='app/bad.ts')assert.equal(row.error,'LOADER_FAILED')
  else assert.equal(!!row.error,!external&&authored&&row.key!=='app/remove.ts'&&row.options.denyFiles.length>0,row.key)
}
console.log(JSON.stringify(rows))
