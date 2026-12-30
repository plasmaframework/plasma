// Store small repeat recipes and digests of *every* ordered capture so
// boundary-sized inputs do not add megabytes to generated projects.
import {Worker,isMainThread,parentPort} from 'node:worker_threads'
import {createHash} from 'node:crypto'
import {RoutePattern,getRoutePatternCaptures} from 'remix/route-pattern'
import {createHref} from 'remix/route-pattern/href'
import {createMultiMatcher} from 'remix/route-pattern/match'

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const expand=recipe=>recipe.map(x=>typeof x==='string'?x:x[0].repeat(x[1])).join('')
const spans=list=>list.map(s=>[s.type,s.name,s.value,s.begin,s.end])
function attempt(fn){
  try{return fn()}catch(error){
    if(!error.details?.limit)throw error
    return [error.details.limit,error.details.maximum,error.details.actual]
  }
}
export const largeRoutes=[]
function compare(source,request,limits={},ignoreCase=false){
  const pattern=expand(source),url=new URL(expand(request),'https://site.test')
  const m=createMultiMatcher({limits,ignoreCase})
  const row={source,request,limits,ignoreCase}
  largeRoutes.push(row)
  row.add=attempt(()=>{m.add(pattern,1);return true})
  if(row.add!==true)return
  const parsed=RoutePattern.parse(pattern)
  row.canonical=Buffer.byteLength(parsed.source)
  row.declarations=digest(getRoutePatternCaptures(parsed).map(c=>[c.part,c.type,c.name,c.optional]))
  row.href=digest(createHref(parsed,{x:'q',id:'42',tail:'other/path',y:'w'}))
  const describe=h=>h?digest([Object.entries(h.params).sort(),spans(h.paramsMeta.hostname),spans(h.paramsMeta.pathname)]):null
  row.best=attempt(()=>describe(m.match(url)))
  row.all=attempt(()=>m.matchAll(url).map(describe))
}
// Remix walks segment tries recursively. Give the oracle a large
// worker stack to measure the configured limits independently of V8's
// host stack. Plasma runs the same cases on a standard Rust test thread.
if(isMainThread){
  const worker=new Worker(new URL(import.meta.url),{resourceLimits:{stackSizeMb:64}})
  const rows=await new Promise((resolve,reject)=>{
    worker.once('message',resolve)
    worker.once('error',reject)
    worker.once('exit',code=>{if(code)reject(Error('route oracle exited '+code))})
  })
  largeRoutes.push(...rows)
  if(import.meta.main)console.log(JSON.stringify(largeRoutes,null,2))
}else{
  for(const n of [32,33,128,129,260,513]){
    compare(['/root',['(/:x',n],[')',n]],['/root',['/a',n]])
    compare(['/root',['(/:x',n],[')',n]],['/root',['/a',n-1]])
    compare(['/root',['(/:x',n],[')',n]],['/root',['/a',n],'/x'])
    compare(['/',['(',n],':id',[')',n]],['/ok'])
    compare(['/',['(',n],':id',[')',n]],['/'])
    compare(['/',['(',n],':id',[')',n]],['/ok'],{maxMatchWork:12})
    compare([['/:x',n],'/:id'],[['/e',n],'/café'])
    compare([['/:x',n],'/*tail'],[['/A',n],'/C%2Fd/e'],{},true)
    compare(['/v',['.:x',n]],['/v',['.b',n]])
    compare(['/v',['.:x',n]],['/v',['.b',n-1]])
    compare(['/v',['.:x',n],'(.:y)'],['/v',['.b',n],'.end'])
  }
  for(const n of [1024,4096,16384,21845]){
    compare([['/:x',n]],[['/z',n]])
    compare([['/:x',n]],[['/z',n]],{maxMatchWork:200})
  }
  for(const n of [32,129,260,513]){
    compare(['https://',[':x.',n],'test/a'],['https://',['a.',n],'test/a'])
    compare(['https://',['(:x.)',n],'test/a'],['https://',['a.',n],'test/a'])
    compare(['https://',['(:x.)',n],'test/a'],['https://test/a'])
    compare(['http(s)://',['(:x.)',n],'test/:id'],['https://',['a.',n],'test/42'])
  }
  for(const n of [65535,65536,65537]){
    compare([['x',n]],['/',['x',n]])
    compare(['/',['x',n-1]],['/',['x',n-1]])
    compare(['/',['x',n-1]],['/miss'],{maxPatternSize:70000,maxMatcherSize:65536})
  }
  for(const n of [16383,16384]){
    compare(['/',['💡',n]],['/',['💡',n]])
    compare(['/',['💡',n],'/:x'],['/',['💡',n],'/ok'],{maxPatternSize:70000})
  }
  compare([['/:x',21846]],[['/z',21846]],{maxPatternSize:70000})
  compare([['/:x',21846]],[['/z',21846]])
  compare(['/',['(',2048],'a/:id',[')',2048]],['/a/42'])
  compare(['/',['(',2048],'a/:id',[')',2048]],['/missing'])
  parentPort.postMessage(largeRoutes)
}
