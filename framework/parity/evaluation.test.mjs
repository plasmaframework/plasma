// Run the actual output with a development host supplying import.meta.hot.
// Compare calls, public identities, and values, never generated source text.
import * as reference from 'remix/component-hmr'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {compiler,dir} from './compiler.mjs'
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'

let serial=0
async function evaluate(engine,mode,code,host,url,asset){
  const output=asset??engine['transformComponentsFor'+mode](code,{
    moduleUrl:url,importSource:'remix',sourceMap:true,
    ...(engine===compiler?{runtime:new URL('../src/hot-'+mode.toLowerCase()+'.js',import.meta.url).href,refresh:new URL('../src/refresh.js',import.meta.url).href}:{})
  })
  assert.ok(output.transformed)
  const file=join(dir,'revision'+(++serial)+'.mjs')
  const key='plasmaHost'+serial
  globalThis[key]=host
  const text='import.meta.hot=globalThis.'+key+';\n'+output.code
  writeFileSync(file,text)
  try{return await import(pathToFileURL(file))}finally{delete globalThis[key]}
}
function host(data={}){
  return {data,issues:[],accept(fn){this.callback=fn},invalidate(reason){this.issues.push(reason)}}
}

for(const mode of ['Browser','Server']){
  test(mode+' host validation and invalidation reasons',async()=>{
    const url='file:///local/module'+mode+'.js'
    const source='export function View(h){return ()=>h};export const version=1'
    async function run(engine){
      const rows=[]
      for(const saved of [{},{componentNamesByModuleUrl:{[url]:['Other']}},{clientEntryNamesByModuleUrl:{[url]:['View']}}]){
        const context=host(saved)
        const module=await evaluate(engine,mode,source,context,url)
        rows.push([context.data,context.issues.splice(0)])
        for(const value of [undefined,3,null,{}, {View(){},extra:false},{View(){},version:2},{...module,Other(){}}]){
          context.callback(value)
          rows.push(context.issues.splice(0))
        }
      }
      return rows
    }
    const expected=await run(reference)
    assert.equal(expected.length,24)
    assert.deepEqual(await run(compiler),expected)
  })
  test(mode+' setup scopes, arity, self references and bindings',async()=>{
    const sources=[
      'export function View(h){return ()=>View}',
      'export function View(h){if(h.value){var enabled=1};return ()=>enabled++}',
      'export function View(h){return ()=>typeof x;var x=3}',
      'export function View(h){return ()=>{if(!x)x=h.value;return x++};if(false){var x}}',
      'export const View=function Named(h){const me=Named;return ()=>[me,Named]}',
      'export const View=h=>()=>View',
      'export function View({value},other=9,...rest){return ()=>[value,other,rest.length]}',
      'export const View=({value: n})=>()=>[n,...[1,2].map(n=>n)]',
      'export function View(h){let n=1;return ()=>({n,plus:n++,value:h.value})}',
      'export function View(h){let count=1;return ()=>next()+h.value;function next(){return count++}}',
      'export function View(h){const fn=()=>h.value;return ()=>fn()}',
      'export const View=function Item(h){return ()=>({Item})}',
      'export function View(h){return ()=>h.value;const skipped=12}',
      'export function View(h,...values){return ()=>values.join("|")}',
      'export const View=h=>{let x=1;return ()=>[x++,...[7,8].map(x=>x*x)]}',
      'export const View=(h,b,c)=>()=>h.value+b+c',
      'export const View=h=>()=>({View})',
      'export const View=h=>{let data=3;return ()=>{const f=data=>data*2;return f(data++)}}'
    ]
    async function run(engine){
      const rows=[]
      for(const [i,source] of sources.entries()){
        const context=host()
        const {View}=await evaluate(engine,mode,source,context,'file:///local/'+mode+i+'.mjs')
        const ctrl=new AbortController()
        const h={signal:ctrl.signal,value:5}
        const read=View(h,3,6)
        const row=[View.name,View.length,read(),read()]
        rows.push(JSON.parse(JSON.stringify(row,(_,value)=>typeof value==='function'?(value===View?'self':'wrong'):value)))
        ctrl.abort()
      }
      return rows
    }
    const expected=await run(reference)
    const actual=await run(compiler)
    assert.deepEqual(actual,expected)
  })
}

test('browser setup invalidation fingerprints include declarations after the render',()=>{
  for(const declaration of ['function View(h)','const View=(h,b=1)=>','const View=function Named(h, b)']){
    for(const setup of ['let n=1;','if(h){var flag=1}','const {value:v}=h;','']){
      for(const tail of ['',';function later(){return 3}',';var x=9']){
        const code='export '+declaration+'{'+setup+'return ()=>h'+tail+'}'
        const stamp=engine=>{
          const out=engine.transformComponentsForBrowser(code,{moduleUrl:'file:///local/hash.js',importSource:'remix'})
          assert.equal(out.transformed,true)
          return out.code.match(/setupComponentForHmr\(.*?"View",\s*"(h\w+)"/)?.[1]
        }
        const expected=stamp(reference)
        assert.ok(expected)
        assert.equal(stamp(compiler),expected,code)
      }
    }
  }
})
