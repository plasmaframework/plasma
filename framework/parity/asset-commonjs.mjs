// Exercise the browser compiler via the public API. A local helper called
// require must remain an ES module binding, including across re-exports.
import {createAssetServer} from 'remix/assets'
import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {dirname,join} from 'node:path'

const rootDir=process.argv[2]
const fixtures=new Map()
async function write(file,source){
  await mkdir(dirname(join(rootDir,file)),{recursive:true})
  await writeFile(join(rootDir,file),source)
}
function check(name,source,expected,reason){
  fixtures.set('app/'+name+'.js',{source,expected,reason})
}
const common='COMMONJS_NOT_SUPPORTED'
await write('app/private.js','export const fn=x=>x')
const pkg='node_modules/bridges/'
await write(pkg+'package.json',JSON.stringify({name:'bridges',type:'module',sideEffects:false,exports:{
  '.':'./index.js','./reject':'./reject.js','./denied':'./denied.js'
}}))
await write(pkg+'bindings.js','export const fn=x=>x+1,record={exports:5},out={value:7}')
await write(pkg+'index.js','export {fn,record,out} from "./bindings.js"; export {unused} from "./unused.js"')
await write(pkg+'unused.js','export const unused=(require)=>require.resolve("local")')
await write(pkg+'reject.js','export {fn} from "./bindings.js"; export {unused} from "./common.js"')
await write(pkg+'common.js','export const unused=require.resolve("legacy")')
await write(pkg+'denied.js','export {fn} from "./bindings.js"; export {unused} from "./hidden.js"')
await write(pkg+'hidden.js','export const unused=1')
check('package','import {fn as require,record as module,out as exports} from "bridges"; globalThis.result=[require(2),module.exports,exports.value]',[3,5,7])
check('hoisted','globalThis.result=require(3); function require(x){return x*3}',9)
check('nested','function load(){ if(true){var require=x=>x+2}return ()=>require(4)}globalThis.result=load()()',6)
check('parameters','function read({module},[require],...exports){return require(module.exports)+exports[0]}globalThis.result=read({module:{exports:2}},[x=>x+1],7)',10)
check('destructure','const {helper:require=x=>x+1,nested:[exports]}={nested:[{n:9}]};globalThis.result=require(exports.n)',10)
check('computed','const require=x=>x; const {[require("n")]:value}={n:11}; globalThis.result=value',11)
check('block','{const exports={};exports.x=3;globalThis.result=exports.x}',3)
check('for','for(const module of [{exports:13}])globalThis.result=module["exports"]',13)
check('switch','switch(1){case 1:const require=Number;globalThis.result=require("14")}',14)
check('catch','try{throw {module:{exports:15}}}catch({module}){globalThis.result=module.exports}',15)
check('expression','const get=function require(n){return n>0?require(n-1)+1:10};globalThis.result=get(6)',16)
check('class','class module {static get exports(){return 17}} globalThis.result=module.exports',17)
check('class-expression','const box=class module {static get exports(){return 18} read(){return module.exports}};globalThis.result=new box().read()',18)
check('factory','const load=(fn=(require=>require(3)))=>fn(x=>x+16);globalThis.result=load()',19)
check('property','const p={require:x=>x,module:{exports:20}};globalThis.result=p.require(p.module.exports)',20)
check('comment','globalThis.result="require( and module.exports"; /* exports.x */','require( and module.exports')
check('optional-local','const require=x=>x+1;globalThis.result=require?.(20)',21)
check('removed','if(false)require("unused");globalThis.result=22',22,compact=>compact?null:common)
for(const [name,source] of Object.entries({
  direct:'require("unsupported")',
  lookup:'globalThis.result=require.resolve("unsupported")',
  bracket:'globalThis.result=require["cache"]',
  exports:'exports.value=5',
  assignment:'exports={value:5}',
  module:'module.exports=5',
  computed:'module["exports"]=5',
  template:'module[`exports`]=5',
  callback:'export function load(cb=require("legacy")){return cb}',
  nested:'export const use=({a:[v=require("legacy")]})=>v',
  key:'const {[module.exports]:v}=input;export {v}',
  local:'function load(require){return require(4)} globalThis.result=require("outside")',
  block:'{const require=String;require(1)} globalThis.result=require("outside")',
  loop:'for(const module of list)register(module.exports);module.exports=0',
  catch:'try{work()}catch(exports){report(exports.err)}exports.err=1',
  class:'const X=class module {read(){return module.exports}}; module.exports=X',
  sibling:'const local=exports=>exports.n;export const other=()=>exports.n',
  package:'import {fn as require} from "bridges/reject"; globalThis.result=require(1)',
}))check('reject-'+name,source,undefined,common)
check('private-request','import {fn as require} from "./private.js";globalThis.result=require(1)',undefined,'IMPORT_NOT_ALLOWED')
check('hidden','import {fn as require} from "bridges/denied";globalThis.result=require(1)',undefined,'IMPORT_NOT_ALLOWED')

for(const [file,{source}] of fixtures)await write(file,source)
const runs=[]
for(const compact of [false,true]){
  const options={allowFiles:['app'],allowPackages:['bridges'],denyFiles:['app/private.js',pkg+'hidden.js'],
    basePath:'/assets',minify:compact,fingerprint:compact}
  const server=createAssetServer({...options,rootDir,watch:false,onError(){}})
  const rows=[]
  try{
    for(const [file,{expected,reason}] of fixtures){
      const error=typeof reason==='function'?reason(compact):reason
      let entry
      try{entry=await server.getScriptEntry(file)}
      catch(failure){
        assert.equal(failure.code,error,file+' '+failure)
        const row={file,error}
        if(!compact){
          const response=await server.fetch(new Request('https://assets.invalid/assets/'+file))
          assert.equal(response.status,500,file)
          row.status=response.status
        }
        rows.push(row)
        continue
      }
      assert(!error,file+' must fail with '+error)
      const modules={}
      for(const url of entry.preloads){
        const response=await server.fetch(new Request('https://assets.invalid'+url))
        assert.equal(response.status,200,url)
        modules[url]={body:await response.text(),etag:response.headers.get('etag')}
      }
      if(file==='app/package.js'){
        assert.equal(entry.preloads.length,2)
        assert.match(entry.preloads[1],/\/bindings\./)
      }
      rows.push({file,entry,modules,expected})
    }
  }finally{await server.close()}
  runs.push({options,rows})
}

// These emitted calls have no binding. The pin's source-text prefilter
// misses the first three. A body var is also invisible to default parameter
// expressions, and a static block's var cannot bind an outer expression.
function load(url,context,next){
  const result=next(url,context)
  if(url.endsWith('/injected.js'))result.source='export const n=require("missing")'
  if(url.endsWith('/converted.js'))result.source='const require=Number;globalThis.result=require("23")'
  return result
}
await write('loader.mjs','export '+load.toString())
const boundaries={
  optional:'export const n=require?.("missing")',
  gap:'export const n=require /* gap */ ("missing")',
  injected:'export const n=1',
  default:'export function load(n=require("missing")){var require=Number;return n}',
  static:'class C {static{var require=Number}} export const n=require("missing")',
  discriminant:'switch(require("missing")){case 1:const require=Number;break}',
  converted:'require("replaced")',
}
const options=runs[0].options
const server=createAssetServer({...options,rootDir,watch:false,scripts:{loaders:[load]},onError(){}})
const rows=[]
try{
  for(const [name,source] of Object.entries(boundaries)){
    const file='app/'+name+'.js'
    await write(file,source)
    const entry=await server.getScriptEntry(file)
    const res=await server.fetch(new Request('https://assets.invalid'+entry.href))
    assert.equal(res.status,200,file)
    const body=await res.text()
    assert.match(body,/require/,file)
    if(name==='converted'){
      rows.push({file,entry,expected:23,modules:{[entry.href]:{body,etag:res.headers.get('etag')}}})
    }else rows.push({file,entry,unbound:true})
  }
}finally{await server.close()}
runs.push({options,loader:'loader.mjs',rows})
console.log(JSON.stringify(runs))
