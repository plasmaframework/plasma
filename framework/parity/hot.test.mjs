import {test} from 'node:test'
import {deepStrictEqual,strictEqual,throws,ok} from 'node:assert'
import {transformComponentsForServer} from 'remix/component-hmr'
import {__componentHmrServerRuntime__ as reference} from 'remix/component-hmr/runtime/server'
import {__componentHmrServerRuntime__ as candidate} from '../src/hot-server.js'

test('staging, import failures, idempotent commits and unrelated module isolation',()=>{
  const run=r=>{
    const url='file:///one.js',other='file:///two.js',x=()=>{},y=()=>{},z=()=>{}
    const record=[]
    const register=(wrapper,id,tag)=>r.registerComponentForHmr(id,'App',()=>tag,wrapper)
    const read=(id,wrapper)=>{
      try{record.push(r.getCurrentComponentForHmr(id,'App',wrapper)())}catch(e){record.push(e.message)}
    }
    read(url)
    register(x,url,1);register(z,other,9)
    read(url,x);read(url)
    r.commitComponentModuleForHmr([x,x,z,()=>{}])
    register(y,url,2)
    read(url,x);read(url,y);read(url);read(other)
    r.commitComponentModuleForHmr([y]);r.commitComponentModuleForHmr([x])
    read(url,x);read(url,y);read(other)
    return record
  }
  deepStrictEqual(Object.keys(candidate).sort(),Object.keys(reference).sort())
  const actual=run(candidate)
  deepStrictEqual(actual,run(reference))
  deepStrictEqual(actual.slice(-3),[2,2,9])
})
test('component-only exports and module invalidation',()=>{
  const proto=Object.create({n:3})
  const snapshots=[{},proto,{n:1},{n:2},{n:NaN},{App:()=>0},{App:()=>1,n:1},{n:2,App:()=>2},{default:1,Other:4}]
  for(const next of snapshots)for(const prev of snapshots)for(const names of [[],['App'],['App','default']]){
    const args=[next,prev,names]
    strictEqual(candidate.getComponentModuleInvalidationMessage(...args),reference.getComponentModuleInvalidationMessage(...args))
  }
})
test('old exports follow successful re-evaluation of the pinned server transform',async()=>{
  async function load(version,broken=false){
    const input='export function Panel(handle){return ()=>handle.page+" version '+version+'"}'+(broken?'\nthrow new Error("fixture failure")':'')
    const output=transformComponentsForServer(input,{importSource:'remix',moduleUrl:'file:///views.js'})
    ok(output.transformed)
    const modulePath=new URL('../src/hot-server.js',import.meta.url).href
    const source=output.code.replace('remix/component-hmr/runtime/server',modulePath)
    return import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))
  }
  const first=await load(1)
  const draw=()=>first.Panel({page:'News'})()
  strictEqual(draw(),'News version 1')
  let error
  try{await load(2,true)}catch(e){error=e}
  strictEqual(error?.message,'fixture failure')
  strictEqual(draw(),'News version 1')
  await load(3)
  strictEqual(draw(),'News version 3')
  throws(()=>candidate.getCurrentComponentForHmr('x','y'),/Missing HMR/)
})
