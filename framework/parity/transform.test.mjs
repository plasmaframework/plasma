import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {SourceMapConsumer} from 'source-map-js'
import {compiler,loaders,dir} from './compiler.mjs'
import * as reference from 'remix/component-hmr'
import {componentHmr} from 'remix/component-hmr/assets'
import bun from 'remix/component-hmr/bun-hmr'
import {__componentHmrServerRuntime__ as runtime} from '../src/hot-server.js'
const url=pathToFileURL(join(dir,'item.js')).href
const options={importSource:'remix',moduleUrl:url,sourceMap:true}
const variants=[]
for(const name of ['App','A','_Thing','app']){
  for(const expr of ['()=>()=>1','async ()=>()=>1','()=>async()=>1','()=>1','function Clock(h){let i=1;return ()=>i++}','(h)=>{return function(){return h.props.x}}','()=>{return null}','()=>()=> <button />','({a})=>()=>a','clientEntry("file:///x",function C(h){return ()=>h})','clientEntry("file:///x",wrap(h=>()=>h))','clientEntry("x",Ref)','other("x",()=>()=>1)']){
    variants.push('export const '+name+'='+expr,'const '+name+'='+expr+';export {'+name+'}', 'const '+name+'='+expr+';export {'+name+' as Item}')
  }
}
const panel='export function Panel(handle){let count=1;return ()=>handle.props.n+count++}'
for(const suffix of ['', 'export const version=42','export default 42','export const Other=()=>()=>true',
    'export const Header=clientEntry("id",h=>()=>h)','export default function View(){return ()=>1}',
    'export {Panel as Alias}','export async function Button(){return ()=>1}', 'export function helper(x){return x}',
    'export class Data {}','export enum Flags{One,Two}','export type Key=string', 'export interface Props{x:string}',
    'export type {T} from "./types.js"', 'export * from "./external.js"', 'export {x} from "./data.js"',
    'export type * from "./types.js"', 'export const {label,child:{id}}=data','export const [a,b]=items',
    'export const __plasma=0','export const Upper=()=>1','export const Card=()=>()=>null,Badge=()=>()=>true',
    'export function* Icons(){yield 1}', 'let unclosed = {']){
  variants.push(panel+'\n'+suffix)
}
variants.push('export default function Clock(){return ()=>1}','export async function Page(){return ()=>1}',
 'export const Bad=','export const C=()=>{return function*(){}}','export const X=()=>()=>42; export const Y=()=>()=>16',
 'export const Entry=clientEntry("x",()=>()=>1);export const Widget=()=>()=>2',
 'const App=(h:Handle)=>()=>h;export {App}','export function App(){return ()=>0;function after(){return 1}}')
const bodies=[
 'if(h.hidden)return ()=>null;return ()=>h',
 'try{return ()=>h}catch{return ()=>null}',
 'const cb=()=>{return 1};return ()=>cb()',
 'return ()=>1;return ()=>h',
 'return ()=>h; const x=2',
 'return ()=>F();function F(){return h.x}',
 'return ()=>F();function F(){return 3}',
 'const {value:x}=h;return ()=>x',
 'let {v=0}=h; return ()=>({v})',
 'let n=0;return ()=>[1,2].map(n=>n)+n',
 'let n=0;return ()=>[n,...[1,2].map(n=>n)]',
 'let n=0;return ()=>{function inner(n){return n}return inner(8)+n}',
 'const me=Box;return ()=>me===Box',
 'let n=0;return function render(){return [n++,this]}',
 'const x=arguments[0];return ()=>x',
 'return ()=>arguments.length',
 'return ()=>this',
 'if(h)throw Error("no");return ()=>h',
 'if(h.enabled){var x=2};return ()=>x',
 'function nested(){return 3}return ()=>nested()',
 'class Test {go(){return h}} return ()=>new Test().go()',
 'let enabled=true;return ()=>enabled?1:0',
 'for(let i=0;i<4;i++){if(i===1)return ()=>3};return ()=>4',
 'switch(h){case 1:return ()=>true};return ()=>2',
 'const __plasma=1;return ()=>__plasma',
 'return (()=>1) as any',
 'return function*(){yield h}',
 'return (function(){return h})'
]
for(const body of bodies)variants.push('export function Box(h){'+body+'}','export const Box=h=>{'+body+'}')
for(const params of ['a,b=2,c','a,...b','{x},b','[a,b]','h=42','arg: Handle','{key:k=1}={}', 'this: Thing, h']){
  variants.push('export function Box('+params+'){return ()=>42}')
}

function shape(value){
  const map=value.map&&JSON.parse(value.map)
  return [value.transformed,value.componentNames,map?.version,map?.sources,map?.sourcesContent]
}
for(const mode of ['Browser','Server']){
  test('safe '+mode+' export analysis and generated mappings',()=>{
    let modified=0
    const differences=[]
    for(const source of variants){
      const action='transformComponentsFor'+mode
      const expected=reference[action](source,options)
      const actual=compiler[action](source,options)
      if(JSON.stringify(shape(actual))!==JSON.stringify(shape(expected))){
        differences.push([source,actual.componentNames,expected.componentNames])
        continue
      }
      if(!actual.transformed){
        assert.deepEqual(actual,expected)
        continue
      }
      modified++
      const map=new SourceMapConsumer(actual.map)
      const pos=actual.code.indexOf('count++')
      if(pos!==-1){
        const before=actual.code.slice(0,pos).split('\n')
        const place=map.originalPositionFor({line:before.length,column:before.at(-1).length})
        assert.equal(place.source,url)
        assert.equal(place.line,1)
      }
      assert.ok(actual.code.includes('import.meta.hot'))
      const plain=compiler[action](source,{...options,sourceMap:false})
      assert.equal(plain.map,null)
      assert.equal(plain.code,actual.code)
    }
    assert.deepEqual(differences,[])
    assert.ok(modified>25)
    console.log(variants.length,mode,'boundaries with',modified,'rewrites')
  })
}

test('asset loader continuation, byte inputs, maps and Bun source decisions',()=>{
  let count=0
  for(const target of [url,url+'?dev=1',url.replace('/item.js','/node_modules/item.js'),'data:text/javascript,ok','https://app.invalid/file.js']){
    for(const format of [undefined,'module','commonjs']){
      for(const source of [panel,new TextEncoder().encode(panel),'const v=0',null,panel+'\n//# sourceMappingURL=data:application/json;base64,e30=']){
        const context={moduleUrl:'https://app.invalid/ui.js'}
        const input={format,source,shortCircuit:true}
        function run(load){
          let calls=0
          const out=load(target,context,(id,ctx)=>{calls++;assert.equal(id,target);assert.equal(ctx,context);return input})
          assert.equal(calls,1)
          if(out===input)return null
          const data=out.source.split('base64,')
          assert.equal(data.length,2)
          const map=JSON.parse(Buffer.from(data[1],'base64').toString())
          return [out.format,out.shortCircuit,map.sources,map.sourcesContent]
        }
        assert.deepEqual(run(loaders.componentHmr()),run(componentHmr()))
        count++
      }
    }
    for(const source of [panel,'export const data=42','export const Bad=']){
      function summary(fn){
        const result=fn(source,{moduleUrl:target})
        return result?[result.code.includes('__componentHmrServerRuntime__'),JSON.parse(result.map).sources]:null
      }
      assert.deepEqual(summary(loaders.default),summary(bun))
      count++
    }
  }
  assert.equal(count,90)
})
test('server module hook preserves existing imports and ignores failed evaluation',()=>{
  const body=`
    import {writeFileSync} from 'node:fs'
    const load=async (tag,fail=false)=>{
      writeFileSync('item.js','export function Item(handle){return ()=>handle.key+" '+tag+'"}'+(fail?'\\nthrow Error("failed")':''))
      return import('./item.js?revision='+tag)
    }
    const view=await load('first')
    const read=()=>view.Item({key:'page'})()
    const results=[read()]
    try{await load('broken',true)}catch(e){results.push(e.message)}
    results.push(read())
    await load('next')
    results.push(read())
    console.log(JSON.stringify(results))
  `
  function observe(loader){
    return JSON.parse(execFileSync(process.execPath,['--import',loader,'--input-type=module','-e',body],{cwd:dir,encoding:'utf8',timeout:15000}))
  }
  const expected=observe('remix/component-hmr/node')
  assert.deepEqual(expected,['page first','failed','page first','page next'])
  assert.deepEqual(observe('./node-components.mjs'),expected)
})
test('server declarations stay live for closures, client entries and mixed exports',async()=>{
  const versions=[]
  for(const step of [1,2]){
    const code=`const clientEntry=(id,setup)=>setup
export const Pane=clientEntry('id',function Draw(h){return ()=>h.value+${step}})
export const Badge=h=>()=>h.value*${step},Label=h=>()=>h.value-${step}
export function Clock(h){return ()=>h.value/${step}}
export const version=${step}`
    const out=compiler.transformComponentsForServer(code,{...options,runtime:new URL('../src/hot-server.js',import.meta.url).href})
    const namespace=await import('data:text/javascript;base64,'+Buffer.from(out.code).toString('base64'))
    versions.push(namespace)
    for(const prior of versions){
      assert.deepEqual(['Pane','Badge','Label','Clock'].map(name=>prior[name]({value:8})()),[8+step,8*step,8-step,8/step])
    }
  }
  assert.equal(versions[0].version,1)
  assert.throws(()=>runtime.getCurrentComponentForHmr('unknown','Item'))
})
