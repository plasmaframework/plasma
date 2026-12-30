// Node 24 development child. Discover ES modules through synchronous loader
// hooks and keep the process cache intact for unchanged modules.
import {realpathSync} from 'node:fs'
import {createRequire,registerHooks} from 'node:module'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {relative,isAbsolute,posix} from 'node:path'
if(!process.send||process.env.PLASMA_HMR_CHILD!=='1')throw Error('Expected a supervised development process')
const options=new URL(import.meta.url).searchParams
let entry=pathToFileURL(process.argv[1]).href
const channels=new Map(),modules=new Map(),known=new Map()
const send=payload=>{if(process.connected)process.send(payload)}
const canonical=url=>{const u=new URL(url);u.search='';u.hash='';return u.href}
// Resolve the optional tools from the installed package before registering
// hooks. These are development peers and never part of an application graph.
const require=createRequire(import.meta.url)
const parser=require('oxc-parser')
const {SourceMapConsumer,SourceMapGenerator}=require('source-map-js')
const invalidAccept='import.meta.hot.accept() can only accept a callback, a string literal, or an array of string literals.'
// Keep source paths in source-map URL space, even on Windows.
function originalSource(name,root){
  if(root&&!/^(?:[a-z]+:)?\/\//i.test(name)){
    if(!name.startsWith('/')||!root.startsWith('/'))name=root+'/'+name
  }
  if(name.startsWith('data:'))return name
  const authority=/^(?:[a-z][a-z\d+.-]*:)?\/\/[^/]*/i.exec(name)?.[0]
  if(authority)return authority+posix.normalize(name.slice(authority.length)||'/')
  return posix.normalize(name)
}
function compose(map,lines,offset){
  const ranges=[],contents=new Map()
  function field(object,key){
    if(!Object.hasOwn(object,key))throw Error('"'+key+'" is a required argument.')
    return object[key]
  }
  // Flatten an indexed map into ranges of line starts. A section starting
  // mid-line cannot own that line's column zero. Never load external URLs.
  function visit(current,origin,first,end){
    const version=field(current,'version')
    if(current.sections!=null){
      if(version!=3)throw Error('Unsupported version: '+version)
      let last
      for(const section of current.sections){
        if(section.url&&section.map==null)throw Error('Support for url field in sections not implemented.')
        const point=field(section,'offset')
        const line=field(point,'line'),column=field(point,'column')
        if(!Number.isSafeInteger(line)||line<0||!Number.isSafeInteger(column)||column<0){
          throw Error('Section offset line and column must be non-negative integers.')
        }
        if(line>1e7)throw Error('Section offset line must not exceed 10000000.')
        if(origin+line>1e7)throw Error('Section offset line must not exceed 10000000, including offsets of nested sections.')
        const start=origin+line+(column>0?1:0)
        if(last){
          if(line<last.line||line===last.line&&column<last.column)throw Error('Section offsets must be ordered and non-overlapping.')
          visit(last.map,origin+last.line,Math.max(first,last.start),Math.min(end,start))
        }
        last={line,column,start,map:field(section,'map')}
      }
      if(last)visit(last.map,origin+last.line,Math.max(first,last.start),end)
      return
    }
    const paths=field(current,'sources'),mappings=field(current,'mappings')
    if(version!=3)throw Error('Unsupported version: '+version)
    const sources=paths.map(String).map(name=>originalSource(name,current.sourceRoot))
    const names=current.names===undefined?[]:current.names.map(String)
    for(const [i,source] of sources.entries()){
      const body=current.sourcesContent?.[i]
      if(typeof body==='string'&&!contents.has(source))contents.set(source,body)
    }
    if(first<end)ranges.push([origin,first,end,{version:3,sources,names,mappings}])
  }
  visit(map,0,0,lines)
  // Inserting the prelude translates whole lines. Only a position at
  // column zero in the previous map can supply the start of the line.
  const output=new SourceMapGenerator()
  let last=-1
  for(const [origin,first,end,section] of ranges){
    const input=new SourceMapConsumer(section)
    input.eachMapping(item=>{
      const index=origin+item.generatedLine-1
      if(index<first||index>=end||item.generatedColumn!==0||last===index)return
      last=index
      if(item.originalLine==null||item.source==null)return
      output.addMapping({
        generated:{line:index+offset+1,column:0},
        original:{line:item.originalLine,column:item.originalColumn},
        source:item.source,name:item.name
      })
    })
  }
  const {sources,names,mappings}=output.toJSON()
  const sourcesContent=contents.size?sources.map(source=>contents.get(source)??null):undefined
  return {version:3,sources,names,mappings,sourcesContent}
}
const inlineMap=/(?:\/\/# sourceMappingURL=data:application\/json;base64,([a-zA-Z0-9+/=]+)|\/\*# sourceMappingURL=data:application\/json;base64,([a-zA-Z0-9+/=]+) \*\/)\s*$/
function injectHot(id,original,boundary){
  const trailer=inlineMap.exec(original)
  const source=(trailer?original.slice(0,trailer.index):original).trimEnd()
  const init=[
    'import.meta.hot=globalThis[Symbol.for("plasma.hmr.host")].context(',
    JSON.stringify(id)+',import.meta.resolve,',
    JSON.stringify(boundary)+');'
  ]
  let lines=1
  for(let i=source.indexOf('\n');i>=0;i=source.indexOf('\n',i+1))lines++
  // A plain module needs only the first origin and one line delta per
  // additional line. An earlier loader's map needs real VLQ composition.
  const map=trailer
    ?compose(JSON.parse(Buffer.from(trailer[1]??trailer[2],'base64').toString()),lines,init.length)
    :{version:3,sources:[id],names:[],mappings:';'.repeat(init.length)+'AAAA'+';AACA'.repeat(lines-1),
      file:id,sourcesContent:[source]}
  const start=source.startsWith('#!')?source.search(/[\r\n\u2028\u2029]/)+1:0
  const body=source.slice(0,start)+init.join('\n')+'\n'+source.slice(start)
  return body+'\n//# sourceMappingURL=data:application/json;base64,'+Buffer.from(JSON.stringify(map)).toString('base64')
}
function receiver(node,property){
  if(node?.type==='ChainExpression')node=node.expression
  if(node?.type==='MemberExpression'&&!node.computed&&node.property.name===property)return node.object
}
function isHot(node){
  const base=receiver(node,'hot')
  return base?.type==='MetaProperty'&&base.meta.name==='import'&&base.property.name==='meta'
}
// The accepting boundary is a declaration in the source. A runtime alias
// can register callbacks but cannot turn an arbitrary module into a boundary.
function analyse(source){
  if(!source.includes('import.meta.hot'))return null
  const ast=parser.parseSync('module.js',source,{sourceType:'module'})
  if(ast.errors.length)return null
  const pending=[ast.program],deps=[]
  let self=false,used=false
  while(pending.length){
    const node=pending.pop()
    if(!node)continue
    if(isHot(node))used=true
    if(node.type==='CallExpression'&&isHot(receiver(node.callee,'accept'))){
      const arg=node.arguments[0]
      if(!arg||arg.type==='FunctionExpression'||arg.type==='ArrowFunctionExpression'||
         (arg.type==='Identifier'&&arg.name==='undefined'))self=true
      else for(const item of arg.type==='ArrayExpression'?arg.elements:[arg]){
        if(item?.type!=='Literal'||typeof item.value!=='string'){
          throw TypeError(invalidAccept)
        }
        deps.push(item.value)
      }
    }
    // Stack order is the reverse of the parser's visitor order. Do not
    // collapse repeated specifiers before the application resolves them.
    const keys=parser.visitorKeys[node.type]??[]
    for(let i=keys.length-1;i>=0;i--){
      const value=node[keys[i]]
      if(Array.isArray(value)){
        for(let j=value.length-1;j>=0;j--)pending.push(value[j])
      }else if(value)pending.push(value)
    }
  }
  return used?{self,deps}:null
}
let serial=0
const host=globalThis[Symbol.for('plasma.hmr.host')]={
  kind:'node-hmr',url:options.get('endpoint'),
  ready(){send({type:'ready'})},
  add(handler){channels.set(++serial,handler);return serial},
  remove(id){channels.delete(id);this.watch(id,[])},
  watch(id,files){send({type:'watch',id,files})},
  context(url,resolve,boundary){
    const previous=modules.get(url)
    // Keep the handlers with the original live bindings. Each evaluation
    // replaces the accepted paths and the cleanup for the current revision.
    const state=previous??{data:{},self:[],deps:new Map()}
    state.cleanup=[]
    state.accepts=new Set(boundary?.deps.map(spec=>canonical(resolve(spec))))
    state.selfAccepting=boundary?.self??false
    modules.set(url,state)
    return new NodeHotContext(url,state,resolve,!!previous)
  }
}
class NodeHotContext {
  #state
  #resolve
  #reloaded
  constructor(url,state,resolve,reloaded){
    this.url=url
    this.data=state.data
    this.#state=state
    this.#resolve=resolve
    this.#reloaded=reloaded
  }
  #dependency(path){return canonical(this.#resolve(path))}
  dispose(fn){this.#state.cleanup.push(fn)}
  accept(spec,fn=()=>{}){
    if(typeof spec==='string'||Array.isArray(spec)){
      const many=Array.isArray(spec)
      const urls=(many?spec:[spec]).map(path=>this.#dependency(path))
      if(this.#reloaded)return
      const {deps}=this.#state
      for(const id of new Set(urls)){
        if(!deps.has(id))deps.set(id,[])
        deps.get(id).push(value=>fn(many?urls.map(u=>u===id?value:undefined):value))
      }
    }else if(!this.#reloaded)this.#state.self.push(spec??(()=>{}))
  }
  invalidate(reason){
    if(!this.#reloaded&&this.#state.handling)this.#state.declined=true
    else send({type:'restart',reason})
    if(reason!==undefined)console.warn(reason)
  }
  on(){ /* Custom events are delivered to browser contexts only. */ }
}
const excluded=new Set(['hmr-boot.mjs','node-hmr-runtime.mjs','hmr-channel.mjs','node-hmr.mjs'].map(name=>new URL(name,import.meta.url).href))
// Track actual resolutions. Reset a module's outgoing edges whenever it
// is evaluated again. Keep the latest version for later, unrelated edits.
const edges=new Map(),versions=new Map(),requested=new Set([entry])
registerHooks({resolve(spec,ctx,next){
  let resolved
  try{resolved=next(spec,ctx)}
  catch(error){
    // Node rejects missing imports before the load hook can report the path.
    // Restrict recovery to ordinary files inside this development project.
    if(error.code==='ERR_MODULE_NOT_FOUND'&&error.url?.startsWith('file:')){
      const id=canonical(error.url)
      const path=fileURLToPath(id)
      const rel=relative(process.cwd(),path)
      if(rel&&!rel.startsWith('..')&&!isAbsolute(rel)){
        send({type:'missing',path,url:id})
      }
    }
    throw error
  }
  if(!ctx.parentURL&&resolved.url.startsWith('file:')&&!edges.has(entry)&&
     (spec===entry||spec===pathToFileURL(realpathSync(process.argv[1])).href)){
    // Node normally resolves the main file through symlinks. Use the
    // loader's actual identity, including --preserve-symlinks-main.
    entry=canonical(resolved.url)
    requested.add(entry)
  }
  if(!ctx.parentURL||!resolved.url.startsWith('file:'))return resolved
  const children=edges.get(canonical(ctx.parentURL))
  if(!children)return resolved
  const id=canonical(resolved.url)
  children.add(id)
  requested.add(id)
  if(!versions.has(id)||id!==resolved.url)return resolved
  return {...resolved,url:id+'?t='+versions.get(id)}
},load(url,ctx,next){
  let result
  try{result=next(url,ctx)}
  catch(error){
    // A TypeScript loader may reject the file before we have any source to
    // analyse. On first boot there is no earlier graph to watch for a repair.
    if(url.startsWith('file:')){
      const id=canonical(url)
      if(requested.has(id)&&!excluded.has(id))send({type:'module',path:fileURLToPath(id),url:id})
    }
    throw error
  }
  if(result.format!=='module'||!url.startsWith('file:')||result.source==null)return result
  const id=canonical(url)
  const path=fileURLToPath(id)
  // A workspace dependency can live above cwd. Only follow requests from
  // the supervised entry graph and never scan the surrounding directories.
  if(!requested.has(id)||excluded.has(id))return result
  edges.set(id,new Set())
  if(!known.has(path)){
    known.set(path,id)
    send({type:'module',path,url:id})
  }
  const original=typeof result.source==='string'?result.source:new TextDecoder().decode(result.source)
  const boundary=analyse(original)
  if(boundary===null&&!modules.has(id))return result
  return {...result,source:injectHot(id,original,boundary)}
}})
function graph(){
  const reachable=new Set([entry]),parents=new Map()
  for(const owner of reachable){
    for(const child of edges.get(owner)??[]){
      if(!edges.has(child))continue
      reachable.add(child)
      if(!parents.has(child))parents.set(child,new Set())
      parents.get(child).add(owner)
    }
  }
  return {reachable,parents}
}
// A cached dependency can leave and later rejoin the reachable graph
// without executing the load hook again.
function syncModules(){
  const {reachable}=graph()
  const detached=[]
  for(const [path,url] of known){
    if(reachable.has(url))continue
    known.delete(path)
    detached.push(path)
  }
  if(detached.length)send({type:'detach',files:detached})
  for(const url of reachable){
    const path=fileURLToPath(url)
    if(known.has(path))continue
    known.set(path,url)
    send({type:'module',path,url})
  }
}
// Decide the entire update before running any user callbacks. A path
// to an unhandled root or a cycle requires a fresh process.
function plan(changed,declined){
  const {parents,reachable}=graph()
  const pending=new Set(),dirty=new Set(),targets=[]
  function visit(id){
    if(pending.has(id)||!edges.has(id))return false
    if(dirty.has(id))return true
    dirty.add(id)
    const own=modules.get(id)
    if(own?.selfAccepting&&!declined.has(id)){
      if(!own.self.length)return false
      targets.push({id,owner:id,handlers:own.self})
      return true
    }
    if(!parents.has(id))return false
    pending.add(id)
    for(const parent of parents.get(id)){
      const importer=modules.get(parent)
      if(importer?.accepts.has(id)){
        const handlers=importer.deps.get(id)
        if(!handlers)return false
        targets.push({id,owner:parent,handlers})
      }else if(!visit(parent))return false
    }
    pending.delete(id)
    return true
  }
  if(!reachable.has(changed)||visit(changed))return {dirty,targets}
}
let revision=0
async function replace(id){
  const declined=new Set(),queue=[id]
  let applied=0
  for(const changed of queue){
    const update=plan(changed,declined)
    if(!update)return {accepted:false,applied}
    const version=++revision
    for(const url of update.dirty)versions.set(url,version)
    for(const {id:target,owner,handlers} of update.targets){
      if(target===entry)send({type:'starting'})
      const context=modules.get(owner)
      const old=modules.get(target)
      for(const dispose of old?.cleanup??[])await dispose(old.data)
      context.handling=true
      context.declined=false
      try{
        const candidate=await import(target+'?t='+version)
        for(const accept of handlers)await accept(candidate)
      }finally{context.handling=false}
      if(context.declined){
        if(declined.has(owner))return {accepted:false,applied}
        declined.add(owner)
        queue.push(owner)
      }else applied++
    }
  }
  return {accepted:true,applied}
}
// A failed or slow asset build must not restart a working application.
// Discard that batch, including any late results, after the browser deadline.
async function browserEvents(files){
  if(!files.length)return []
  let timer
  try{
    const handlers=Promise.all([...channels.values()].map(handle=>handle(files)))
    const timeout=new Promise(resolve=>{timer=setTimeout(resolve,1000,[])})
    return (await Promise.race([handlers,timeout])).flat()
  }catch(error){
    console.warn('Browser HMR runtime failed:',error?.message??error)
    return []
  }finally{clearTimeout(timer)}
}
process.on('message',async message=>{
  if(message?.type!=='change')return
  const {files,updates,ticket}=message
  let accepted=true,applied=0
  const events=await browserEvents(files)
  try{
    // One IPC batch can cover several independent acceptance boundaries.
    // Account for successful changes even when a sibling requires a reboot.
    for(const url of updates){
      const result=await replace(url)
      applied+=result.applied
      if(!result.accepted)accepted=false
    }
    if(accepted&&updates.length)syncModules()
  }catch(error){
    accepted=false
    console.error(error)
  }
  const settled={type:'settled',ticket,accepted,applied,events}
  try{send(settled)}catch(error){
    // IPC serialises the payload synchronously. A circular asset value or
    // BigInt is a browser callback failure, independent of server readiness.
    if(!events.length)throw error
    console.warn('Browser HMR runtime failed:',error.message)
    send({...settled,events:[]})
  }
})
let closing=false
async function shutdown(signal){
  if(closing)return
  closing=true
  // Inspect before the app's own once handlers run. They may still be
  // draining connections after the last hot context has been disposed.
  const managed=signal&&process.listenerCount(signal)>0
  try{
    for(const ctx of modules.values())for(const fn of ctx.cleanup.splice(0))await fn(ctx.data)
  }finally{
    if(!managed&&(!signal||!process.listenerCount(signal)))process.exit(signal==='SIGINT'?130:signal==='SIGTERM'?143:0)
  }
}
for(const event of ['disconnect','SIGTERM','SIGINT'])process.once(event,shutdown)
process.channel?.unref()
