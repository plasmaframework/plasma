// Live compiler comparison. Cargo provides an empty project under a temporary directory.
import {createAssetServer} from 'remix/assets'
import {mkdir, writeFile} from 'node:fs/promises'
import {join} from 'node:path'

const rootDir=process.argv[2]
const files={
  'app/card.ts':"export const title=(card?:{name:string})=>card?.name??'Untitled'",
  'app/card.css':".card { user-select: none; color: #fc08; & a { padding-inline: 1rem } }"
}
const privateField='export class Card { #id=1; read(){ return this.#id } }'
const spec='@oxc-project/runtime/helpers/classPrivateFieldInitSpec'
const helpers={
  'app/private.ts':privateField,
  'app/rest.ts':"export const removeKey=({key,...rest})=>rest",
}
const authored={
  'app/authored.ts':`import cached from '${spec}';export {cached}`,
  'app/reexport.ts':`export { default as cached } from '${spec}'`,
  'app/mixed.ts':`import cached from '${spec}';export {cached};${privateField}`,
  'app/dynamic.ts':`export const late=()=>import('${spec}')`,
}
await mkdir(join(rootDir,'app'))
for(const [name,source] of Object.entries({...files,...helpers,...authored}))await writeFile(join(rootDir,name),source)
const valid=[
  null,{}, {es:' 2018 '}, {es:'2020'}, {chrome:'109',firefox:'115',safari:'16'},
  {ios:'11.2.1'}, {safari:'12.1'}, {edge:'79',chrome:'70',es:'2017'},
  {chrome:'80',edge:'80',firefox:'72',ie:'11',ios:'12',opera:'60',safari:'12',samsung:'11'}
]
const invalid=[
  'chrome109',[],false,{node:'24'},{es:2020},{es:'  '},{es:'es2019'},{es:'2014'},
  {es:'12345'},{safari:null},{chrome:83},{firefox:''},{ios:' 11'},{opera:'11.'},
  {samsung:'1.2.3.4'},{chrome:'1.256'},{edge:'65536'}
]
const runs=[]
for(const target of [...valid,...invalid]){
  for(const minify of [false,true]){
    const options={basePath:'/assets',target,minify,allowFiles:['app'],fingerprint:minify}
    let server
    try{server=createAssetServer({...options,rootDir,watch:false,onError:()=>{}})}
    catch(error){
      if(!invalid.includes(target))throw error
      runs.push({options,error:error.message})
      break
    }
    try{
      if(invalid.includes(target))throw Error('Invalid configuration accepted '+JSON.stringify(target))
      const responses=[]
      for(const name of Object.keys(files)){
        const url=await server.getHref(name)
        const response=await server.fetch(new Request('http://local.test'+url))
        if(!response?.ok)throw Error('Failed compiling '+name+' for '+JSON.stringify(target))
        responses.push({name,url,etag:response.headers.get('etag'),body:await response.text()})
      }
      const run={options,responses}
      if(target?.es==='2017'){
        run.entries=[]
        run.rejected=[]
        if(!minify){
          run.injected=(await server.getAssets()).filter(row=>row.access.allowedBy?.kind==='injected')
        }
        for(const name of Object.keys(helpers)){
          const entry=await server.getScriptEntry(name)
          const scripts=[]
          for(const url of entry.preloads){
            const response=await server.fetch(new Request('http://local.test'+url))
            if(!response?.ok)throw Error('Failed serving compiler helper '+url)
            scripts.push({url,etag:response.headers.get('etag'),body:await response.text()})
          }
          run.entries.push({name,entry,scripts})
        }
        for(const name of Object.keys(authored)){
          try{await server.getScriptEntry(name)}
          catch(error){run.rejected.push({name,code:error.code});continue}
          throw Error('Authored helper was unexpectedly resolved '+name)
        }
      }
      runs.push(run)
    }finally{await server.close()}
  }
}
console.log(JSON.stringify(runs))
