import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {test} from 'node:test'
import {pathToFileURL} from 'node:url'
import {SourceMapConsumer} from 'source-map-js'
import ts from 'typescript'
import * as pinned from 'remix/component-hmr'
import {compiler,dir} from './compiler.mjs'

const moduleUrl='https://example.invalid/app/view.tsx'
const options={moduleUrl,importSource:'remix',sourceMap:true}
const setup='export function Good(){return ()=>true}\n'
const boundaries=[
  'return ()=>value; const value=0',
  'return ()=>Item; class Item {}',
  'return ()=>Choice.A; enum Choice { A }',
  'return ()=>read(); function read(){return count};let count=1',
  'return ()=>{const value=1; return value};const value=2',
  'let x;return ()=>x; if(h){var y=0}',
  'return ()=>[x,y,z]; for(var [x,{a:y},...z] of h){}',
  'return ()=>{ return arguments[0] }',
  'if(h)return ()=>h;return ()=>null',
  'return ()=>eval("h")',
  'return ()=>(eval as any)("h")',
  'return ()=>eval?.("h")',
  'return ()=>(0,eval)("h")',
  'return ()=>h.eval("h")',
  'return ()=>{function run(){return eval("h")};return run()}',
  'return ()=>{function run(){return h};return run()}',
  'return ()=>h; eval("h")',
  'return ()=>h; const x=1;log(x)',
  'return ()=>class extends Base{};class Base{}',
  'return ()=>{type Item=typeof h;return h}',
  'return ()=>{return Later};let Later=0',
]
const sources=boundaries.flatMap(body=>[
  'export function App(h){'+body+'}',
  'export const App=function Self(h){'+body+'}',
  'export const App=clientEntry("id",wrapper((h)=>{'+body+'}))',
]).flatMap(source=>[source,setup+source])
sources.push(...[
  'export {} from "./x"',
  'export {type Props} from "./x"',
  'export type {Props} from "./x"',
  'export * as tools from "./x"',
  'export type * as tools from "./x"',
  'export declare function action(): string',
].map(s=>setup+s))

for(const mode of ['Browser','Server']){
  const method='transformComponentsFor'+mode
  test(mode+' rejects unsafe captures across the entire module',()=>{
    const errors=[]
    for(const source of sources){
      const expected=pinned[method](source,options)
      const actual=compiler[method](source,options)
      if(JSON.stringify(expected.componentNames)!==JSON.stringify(actual.componentNames))errors.push(source)
      else if(!expected.transformed)assert.deepEqual(actual,expected)
    }
    assert.deepEqual(errors,[])
  })

  test(mode+' maps authored UTF-16 positions and leaves generated code unmapped',()=>{
    for(const nl of ['\n','\r\n','\r','\u2028','\u2029']){
      const source=[
        'const emoji = "🧪";',
        'export function Preview(handle, title="initial"){',
        '  const tag = emoji + title;',
        '  return ()=>{',
        '    const shown = tag + handle.value;',
        '    return shown + format("𐐀") + tag;',
        '  };',
        '  function format(input){return input.toUpperCase()}',
        '}',
        'const other = emoji.length',
      ].join(nl)
      const where=(text,offset)=>{
        const lines=text.slice(0,offset).split(/\r\n|[\n\r\u2028\u2029]/)
        return {line:lines.length,column:lines.at(-1).length}
      }
      const observe=impl=>{
        const {code,map}=impl[method](source,options)
        const consumer=new SourceMapConsumer(map)
        const origins={}
        for(const token of ['🧪','"initial"','emoji + title','const shown','.value','shown +','𐐀','input.toUpperCase','emoji.length','registerComponentForHmr','getCurrentComponentForHmr','commitComponentModuleForHmr']){
          const start=code.indexOf(token)
          assert.notEqual(start,-1,token)
          origins[token]=Array.from({length:token.length},(_,i)=>{
            const {source:src,line,column}=consumer.originalPositionFor(where(code,start+i))
            if(!src)return null
            assert.equal(src,moduleUrl)
            return {line,column}
          })
        }
        return origins
      }
      const expected=observe(pinned)
      assert.deepEqual(expected['.value'][1],where(source,source.indexOf('.value')+1))
      assert.deepEqual(observe(compiler),expected)
    }
  })
}

let serial=0
async function evaluate(impl,mode,source,url,hot,tsx=false){
  const path=join(dir,'entry-'+(++serial)+'.mjs')
  const runtime=new URL('../src/hot-'+mode.toLowerCase()+'.js',import.meta.url).href
  const refresh=new URL('../src/refresh.js',import.meta.url).href
  const output=impl['transformComponentsFor'+mode](source,{...options,moduleUrl:url,runtime,refresh})
  assert.equal(output.transformed,true,source)
  let code=output.code
  if(tsx){
    const result=ts.transpileModule(code,{fileName:'view.tsx',reportDiagnostics:true,
      compilerOptions:{jsx:ts.JsxEmit.React,jsxFactory:'create',module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ESNext}})
    assert.deepEqual(result.diagnostics.map(d=>d.messageText),[])
    code=result.outputText
  }
  writeFileSync(path,(hot?'import.meta.hot=globalThis.__componentTestHot;\n':'')+code)
  globalThis.__componentTestHot=hot
  try{return await import(pathToFileURL(path))}finally{delete globalThis.__componentTestHot}
}

const cases=[
  'function App(h){function receiver(){return this===undefined};return ()=>[receiver(),receiver?.(),receiver\x60tag\x60]}',
  'function App(h){let item;return ()=>{item=()=>0;return item.name}}',
  'function App(h){let f;return ()=>{f??=class {};return f.name}}',
  'function App(h){let a,b;return ()=>{a=()=>b=()=>0;return [a.name,a().name]}}',
  'function App(h){let f;return ()=>{({f=()=>true}={});return f.name}}',
  'function App(h){let __proto__=3;return ()=>Object.hasOwn({__proto__},"__proto__")}',
  'function App(h){let x=0;return ()=>{({x=1}={});return {x}}}',
  'function App(h){return ()=>[arguments[1],arguments.length,(function(){return arguments.length})(1)]}',
  'const App=h=>()=>typeof arguments',
  'function App(h){return ()=>[x,y,z];for(var [x,{a:y},...z] of h){throw Error("unused")}}',
  'function App(h){return ()=>({m:1,n:2});function after(){return h}}',
  'function App(h){let value=1;return ()=>[value++, [3,4].map(value=>value*2)]}',
  'function App(h){class Base{};return ()=>new (class extends Base {})() instanceof Base}',
  'const App=function View(h,other=View){return ()=>[other===App,View===App,({View}).View===App]}',
  'const App=function View(h){let self=View;return ()=>[self===View,View.name]}',
  'const App=clientEntry("id",function Draw(h,other=Draw){return ()=>[Draw===App,Draw===App.original,other===Draw,Draw.name]})',
  'const App=clientEntry("id",function Draw(h){return ()=>({Draw}).Draw===App.original})',
  'function App(h){const fixed=1;return ()=>{try{fixed=2}catch(e){return e.name}}}',
  'function App(h){let n=0;return ()=>{const f=()=>++n;return [f(),f()]}}',
]
for(const mode of ['Browser','Server']){
  test(mode+' supports TSX tags, generic calls, typed parameters and read-only prior HMR data',async()=>{
    const source=`
      const create=(type,props,...children)=>[typeof type==='string'?type:type.name,props,children]
      export const App=(<T,>(h:T)=>{
        const item=8,Child=function Badge(){}, library={Child}
        const read=<U,>(value:U)=>value
        return ()=> <Child><library.Child n={read<number>(item)}/><item id={item}/></Child>
      }) satisfies Widget
      export function View(this:object,h:Handle){
        const x=h.value
        const fn=function(){return this===undefined}
        return ()=>[(fn as Function)(),fn!(),x]
      }
    `
    async function run(impl){
      const unchanged=Object.freeze({other:['Card']})
      const hot={data:{componentNamesByModuleUrl:unchanged,clientEntryNamesByModuleUrl:unchanged},accept(){},invalidate(reason){throw Error(reason)}}
      const {App,View}=await evaluate(impl,mode,source,moduleUrl,hot,true)
      const left=new AbortController(),right=new AbortController()
      try{
        return [App({signal:left.signal})(),View({signal:right.signal,value:5})(),hot.data]
      }finally{left.abort();right.abort()}
    }
    const expected=await run(pinned)
    assert.deepEqual(expected[0],['Badge',null,[['Badge',{n:8},[]],['item',{id:8},[]]]])
    assert.deepEqual(expected[1],[true,true,5])
    assert.deepEqual(await run(compiler),expected)
  })

  test(mode+' preserves lexical cells, native receiver and inferred names during replacement',async()=>{
    async function run(impl,source){
      const url=moduleUrl+'?case='+serial
      const hot={data:{},accept(fn){this.fn=fn},invalidate(reason){throw new Error(reason)}}
      const body='function clientEntry(_,fn){return Object.assign((...args)=>fn(...args),{original:fn})}\nexport '+source
      const first=await evaluate(impl,mode,body,url,hot)
      const controller=new AbortController()
      const handle={signal:controller.signal}
      try{
        const read=first.App(handle,undefined,3)
        const values=[first.App.length,read()]
        const accept=hot.fn
        const next=await evaluate(impl,mode,body+'\n// revision',url,hot)
        accept(next)
        values.push(mode==='Browser'?read():first.App(handle,undefined,3)())
        return values
      }finally{controller.abort()}
    }
    for(const source of cases){
      const expected=await run(pinned,source)
      assert.deepEqual(await run(compiler,source),expected,source)
    }
  })
}
