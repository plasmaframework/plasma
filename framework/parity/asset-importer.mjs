// Public contracts for the HMR module importer. The importer contributes
// import-map roots independently from the entry's static preload graph.
import {createAssetServer} from 'remix/assets'
import {mkdir,writeFile} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import assert from 'node:assert/strict'

const rootDir=process.argv[2]
const files={
  'package.json':'{"type":"module"}',
  'tsconfig.json':JSON.stringify({compilerOptions:{paths:{
    '@client/*':['./missing/*','./app/*'],
    'app-bridge':['./app/importer.ts']
  }}}),
  'app/main.ts':'export const app=1;import.meta.hot.accept()',
  'app/importer.ts':`import {log} from "tools"
    export function importModule(name:string,base:string){
      log(name,base)
      if(window.rejectImport){window.rejectImport=false;throw Error("rejected test import")}
      return import(name)
    }`,
  'app/hidden.ts':'export const version=1',
  'app/bad.ts':'import "./hidden.ts";export const importModule=0',
  'app/invalid.ts':'export function importModule(',
  'app/style.css':'body{color:green}',
  'node_modules/tools/package.json':'{"name":"tools","type":"module","exports":"./index.js"}',
  'node_modules/tools/index.js':'export const log=(name,base)=>window.calls.push([name,new URL(base).pathname])',
  'node_modules/bridge/package.json':'{"name":"bridge","type":"module","exports":{"browser":"./client.js","default":"./index.js"}}',
  'node_modules/bridge/client.js':'export {importModule} from "../../app/importer.ts"',
  'node_modules/bridge/index.js':'throw Error("not the browser")'
}
for(const [name,source] of Object.entries(files)){
  const path=join(rootDir,name)
  await mkdir(dirname(path),{recursive:true})
  await writeFile(path,source)
}
const channel=()=>({url:'/stream',onFileEvents(){return ()=>{}},close(){},updateWatchedFiles(){}})
const options={basePath:'/assets',allowFiles:['app'],denyFiles:['app/hidden.ts'],allowPackages:['tools','bridge']}
async function result(fn){
  try{return await fn()}
  catch(error){
    assert.equal(typeof error.code,'string',String(error))
    return {error:error.code}
  }
}
const runs=[]
let browser
for(const moduleImporter of [' ','./app/importer.ts','./app/importer','./app/importer.js','app/importer.ts',
  'bridge','missing','./app/hidden.ts','./app/bad.ts','./app/invalid.ts','./app/style.css','https://example.invalid/importer.js',
  'app-bridge','@client/importer.js','@client/hidden','@client/bad','@client/missing']){
  let server
  try{server=createAssetServer({...options,rootDir,hmr:{channel,moduleImporter},onError(){}})}
  catch(error){runs.push({moduleImporter,invalid:error.message});continue}
  try{
    async function client(method){
      const response=await server.fetch(new Request('https://app.invalid/assets/__remix_hmr/client.js',{method}))
      const body=await response.text()
      const href=body.match(/import \{ importModule as \w+ \} from "([^"]+)"/)?.[1]
      if(method==='GET')assert.ok(href,body.slice(0,140))
      else assert.equal(body,'')
      return [response.status,response.headers.get('content-type'),response.headers.get('cache-control'),href??null]
    }
    const main='app/main.ts'
    const entry=await result(()=>server.getScriptEntry(main))
    const map=await result(()=>server.getImportMap(main))
    const preloads=await result(()=>server.getPreloads(main))
    const get=await result(()=>client('GET')),head=await result(()=>client('HEAD'))
    runs.push({moduleImporter,entry,map,preloads,get,head})
    if(moduleImporter==='./app/importer.ts'){
      const files={}
      for(const path of ['/assets/__remix_hmr/client.js',get[3],map.scopes['/assets/app/'].tools]){
        const res=await server.fetch(new Request('https://app.invalid'+path))
        assert.equal(res.status,200)
        files[path]=await res.text()
      }
      browser={files,map}
    }
  }finally{await server.close()}
}
const byName=name=>runs.find(row=>row.moduleImporter===name)
for(const [alias,original] of [['app-bridge','./app/importer.ts'],['@client/importer.js','./app/importer.ts'],
  ['@client/hidden','./app/hidden.ts'],['@client/bad','./app/bad.ts'],['@client/missing','missing']]){
  assert.deepEqual(byName(alias),{...byName(original),moduleImporter:alias})
}
console.log(JSON.stringify({options,runs,browser}))
