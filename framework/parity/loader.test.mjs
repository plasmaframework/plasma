// Full Node processes keep global hooks, package caches and source maps isolated.
import {test,after} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,copyFileSync,writeFileSync,mkdirSync,rmSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {join,dirname} from 'node:path'

const fixture=mkdtempSync(fileURLToPath(new URL('./.transpile-',import.meta.url)))
after(()=>rmSync(fixture,{recursive:true,force:true}))
function file(path,body){
  const dest=join(fixture,path)
  mkdirSync(dirname(dest),{recursive:true})
  writeFileSync(dest,typeof body==='string'?body:JSON.stringify(body))
}
for(const name of ['load-module.mjs','node-tsx.mjs']){
  copyFileSync(new URL('../src/'+name,import.meta.url),join(fixture,name))
}
file('package.json',{type:'module'})
file('config.json',{compilerOptions:{jsx:'react',jsxFactory:'make',jsxFragmentFactory:'group'}})
file('tsconfig.json',{extends:'./config.json'})
file('types.ts',`export enum State{ Idle=4, Running }
export namespace Data {export const number=42}
export class Row{ constructor(public value:number,private name:string){} show(){return this.name+':'+this.value} }
export const row=new Row(State.Running+Data.number,'test')`)
file('mod.jsx',`const make=(tag,props,...children)=>[tag,props,children],group='fragment'
export const view=<><p title="A &amp; B">Hello</p><i>World</i></>`)
file('entry space.tsx',`import {row} from './types.ts'
import {view} from './mod.jsx'
import {basename} from 'node:path'
import {stamp} from './state.js'
const make=(tag:string,props:object,...children:unknown[])=>[tag,props,children]
export default <main id={row.show()}>{view}{basename('/a/b')}</main>
export {stamp}
export const lazy=async()=>[(await import('./state.js')).stamp,(await import('./types.ts')).row===row]
export const attributes=[new URL(import.meta.url).searchParams.get('test'),new URL(import.meta.url).hash]
`)
file('state.js','export const stamp=globalThis.seq=(globalThis.seq??0)+1')
file('native.mjs','export default 15')
file('invalid.ts','export const a: string = ;')
file('throws.ts','enum Id { Start }\nexport function boom(){\n  throw Error("mapped "+Id.Start)\n}')
file('cjs/package.json',{type:'commonjs'})
file('cjs/index.ts',`import type {Row} from '../types.ts'
enum Flag{Active=7}
const data:Record<string,number>={value:Flag.Active}
module.exports=data
// final comment`)
file('node_modules/my-view/package.json',{type:'module',exports:{'./jsx-runtime':'./render.js','./jsx-dev-runtime':'./render.js'}})
file('node_modules/my-view/render.js',`export const jsx=(t,p)=>[t,p],jsxs=jsx,Fragment='group',jsxDEV=(t,p,k,m,src)=>[t,p,typeof src?.lineNumber]`)
const configs=['react-jsx','react-jsxdev','preserve','react-native',false,null,{},['jsx']]
for(const [i,jsx] of configs.entries()){
  file('auto'+i+'/tsconfig.json',{compilerOptions:{jsx,jsxImportSource:'my-view'}})
  file('auto'+i+'/view.tsx','export default <div className="card">{6*7}</div>')
}
file('app.mjs',`
import {pathToFileURL,fileURLToPath} from 'node:url'
const api=process.argv[2]
const base=import.meta.url
const load=api==='global'?p=>import(p):(await import(api)).loadModule
const results=[]
const shot=async fn=>{
  try{results.push(await fn())}
  catch(e){results.push([e.name,e.code,e.message.replaceAll(process.cwd(),'ROOT')])}
}
for(const path of ['./entry space.tsx?test=one#title',fileURLToPath(new URL('./entry space.tsx',base)),new URL('./entry space.tsx?test=two',base).href]){
  for(const parent of [base,new URL(base),fileURLToPath(base)]){
    await shot(async()=>{
      const mod=await load(path,parent)
      return [mod.default,mod.attributes,mod.stamp,await mod.lazy()]
    })
  }
}
for(const p of ['./native.mjs','./cjs/index.ts','./invalid.ts','./unknown.ts','./types',...Array.from({length:8},(_,i)=>'./auto'+i+'/view.tsx')]){
  await shot(async()=>(await load(p,base)).default)
}
await shot(async()=>{
  const mod=await load('./throws.ts',base)
  try{mod.boom()}catch(e){return [e.message,e.stack.includes('throws.ts:3:')]}
})
await shot(async()=>(await load('node:path',base)).basename('dir/file'))
await shot(async()=>{
  const nested=await Promise.all([load('./entry space.tsx',base),load('./entry space.tsx',base)])
  return [nested[0]===nested[1],nested[0].stamp===nested[1].stamp,...await Promise.all(nested.map(m=>m.lazy()))]
})
await shot(async()=>(await import('./types.ts')).row.show())
console.log(JSON.stringify(results))
`)
function read(scoped,reference){
  const args=scoped?['app.mjs',reference?'remix/node-tsx/load-module':'./load-module.mjs']:
    ['--import',reference?'remix/node-tsx':'./node-tsx.mjs','app.mjs','global']
  const output=execFileSync(process.execPath,args,{cwd:fixture,encoding:'utf8',timeout:20000})
  return JSON.parse(output)
}
for(const scoped of [true,false]){
  test(scoped?'isolated TypeScript graphs':'global Node JSX hook',()=>{
    const ref=read(scoped,true),actual=read(scoped,false)
    assert.equal(actual.length,26)
    for(const [i,value] of actual.entries())assert.deepEqual(value,ref[i],JSON.stringify([i,value,ref[i]]))
    assert.equal(actual[0][0][1].id,'test:47')
    assert.deepEqual(actual[10],{value:7})
    assert.equal(actual[11][0],'SyntaxError')
    assert.equal(actual[14][1].children,42)
    assert.equal(actual[15][2],'number')
    assert.deepEqual(actual[22],['mapped 0',true])
    assert.equal(actual[24][0],!scoped)
    assert.equal(scoped?actual[25][1]:actual[25],scoped?'ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX':'test:47')
  })
}
