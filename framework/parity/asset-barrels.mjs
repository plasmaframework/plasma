import {createAssetServer} from 'remix/assets'
import {mkdtempSync,writeFileSync,mkdirSync,rmSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {tmpdir} from 'node:os'

const pkg='node_modules/palette/'
const tree={
  [pkg+'index.js']:"export {red as warm, blue} from './colour.js'; export {shade} from './shade.js';export {unused} from './unused.js'",
  [pkg+'colour.js']:'export const red=1,blue=2',
  [pkg+'shade.js']:'export const shade=7',
  [pkg+'unused.js']:'export const unused=4',
  'app/simple.ts':"import {warm} from 'palette'; export const answer=warm",
  'app/alias.ts':"import {warm as hot,blue as cold} from 'palette'; export const answer=hot+cold",
  'app/multi.js':"import {shade,warm as hot,blue} from 'palette'; export const answer=hot+shade+blue",
  'app/namespace.js':"import * as theme from 'palette'; export const answer=theme.warm",
  'app/late.js':"export async function answer(){return (await import('palette')).warm}",
  'app/bare.js':"import 'palette';export const answer=12",
  'app/unicode.js':"const label='🍵';import {blue} from 'palette';export const answer=label+blue",
}
const runs=[]
for(const sideEffects of [false,true,[],['./unused.js'],['./colour.js'],['*.css'],['index.js'],undefined]){
 const root=mkdtempSync(join(tmpdir(),'barrel-'))
 const manifest={type:'module',name:'palette',exports:'./index.js',sideEffects}
 const files={...tree,[pkg+'package.json']:JSON.stringify(manifest)}
 for(const [name,source] of Object.entries(files)){
   const dest=join(root,name)
   mkdirSync(dirname(dest),{recursive:true})
   writeFileSync(dest,source)
 }
 try{
  for(const sourceMaps of (sideEffects===false?[undefined,'inline']: [undefined]))for(const fingerprint of [false,true]){
   const options={basePath:'/client',allowFiles:['app'],allowPackages:['palette'],fingerprint,sourceMaps}
   const server=createAssetServer({...options,watch:false,rootDir:root})
   try{
    const rows=[]
    for(const file of Object.keys(files).filter(name=>name.startsWith('app/'))){
      const entry=await server.getScriptEntry(file)
      const response=await server.fetch(new Request('https://example.test'+entry.href))
      rows.push({file,entry,source:await response.text()})
    }
    runs.push({manifest,options,rows})
   }finally{await server.close()}
  }
 }finally{rmSync(root,{recursive:true,force:true})}
}
console.log(JSON.stringify({tree,runs}))
