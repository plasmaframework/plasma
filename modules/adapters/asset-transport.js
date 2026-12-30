// The private Node adapter owns its graph and callbacks in this process.
// There is no interpreter or compiler subprocess in the native server.
import {AsyncLocalStorage} from 'node:async_hooks'
import {createHash,randomUUID} from 'node:crypto'
import {extname,basename} from 'node:path'
import {constants,statSync,realpathSync} from 'node:fs'
import {open,readFile} from 'node:fs/promises'
import {IfNoneMatch} from './header-if-none-match.js'
import {detectContentType} from './mime.js'
import {discovery,parseVersion} from './asset-discovery.js'
import {compile,graphResult,hotImporter} from './asset-code.js'
import {applyFileTransform,parseAssetTransformInvocations} from './asset-files.js'
import {compilationError} from './asset-errors.js'
export {compilationError} from './asset-errors.js'

const context=new AsyncLocalStorage()
const bytes=input=>typeof input==='string'?new TextEncoder().encode(input):input
const hash=body=>createHash('sha256').update(body).digest('base64url').slice(0,6)
const suffix=(url,key)=>url.replace(/(\.[^./]+)?$/,'.@'+key+'$1')
const fileType=(ext,file)=>detectContentType('file'+ext)??detectContentType(file)??'application/octet-stream'
const large=file=>compilationError('FILE_TOO_LARGE','File too large: '+file)
const changed=Symbol("replaced")
const closed=()=>Error('Asset server is closed')
const graphs=new WeakMap()

export function checkAssetPackages(config){
  graphs.set(config,discovery(config))
}

async function source(record,physical,info,limit){
  const path=record.filePath
  if(info.size>limit)throw large(path)
  const handle=await open(physical,constants.O_RDONLY|(constants.O_NOFOLLOW??0))
  try{
    const current=await handle.stat({bigint:true})
    if(!current.isFile()||realpathSync(path)!==physical){
      throw compilationError('FILE_NOT_ALLOWED','Asset changed during open: '+path)
    }
    if(current.dev!==info.dev||current.ino!==info.ino||current.mtimeNs!==info.mtimeNs||current.size!==info.size)throw changed
    if(current.size>limit)throw large(path)
    const data=new Uint8Array(Number(current.size)+1)
    let offset=0
    while(offset<data.length){
      const {bytesRead}=await handle.read(data,offset,data.length-offset)
      if(!bytesRead)break
      offset+=bytesRead
    }
    if(offset!==Number(current.size)||(await handle.stat({bigint:true})).mtimeNs!==current.mtimeNs)throw changed
    return data.subarray(0,offset)
  }finally{ await handle.close() }
}

function query(chain){
  if(!chain.length)return ''
  const params=new URLSearchParams()
  for(const value of chain)params.append('transform',value)
  return '?'+params.toString()
}

export function openAssetHost(config,watch){
  const lookup=graphs.get(config)
  const {options,files,hmr,maxSourceBytes:limit}=config
  const namespace=files.cacheKey??randomUUID()
  const hotKey='remix/assets@1:'+options.basePath
  const clientPath=options.basePath+'/__remix_hmr/client.js'
  const pending=new Map(),versions=new Map(),watched=new Map()
  const compiled=new Map()
  const subscriptions=new Map(),counts=new Map()
  // Imported files and compiler metadata can be shared by several owners.
  // Notify the channel only for the first and last reference to each path.
  function subscribe(file,inputs){
    const before=subscriptions.get(file)??new Set()
    const after=new Set(inputs.filter(path=>!lookup.ignored(path)))
    const add=[],remove=[]
    for(const key of before){
      if(after.has(key))continue
      const count=counts.get(key)-1
      if(count)counts.set(key,count)
      else{counts.delete(key);remove.push(key)}
    }
    for(const key of after){
      if(before.has(key))continue
      if(!counts.has(key))add.push(key)
      counts.set(key,(counts.get(key)??0)+1)
    }
    subscriptions.set(file,after)
    if(add.length||remove.length)watch({add,remove})
  }
  const requests=new Map()
  const settled=()=>{}
  let done=false

  async function convert(file,chain,version,read){
    const transforms=parseAssetTransformInvocations(chain,files.transforms,files.maxRequestTransforms)
      .map(t=>typeof t==='string'?{name:t}:{name:t[0],param:t[1]})
    const identity=JSON.stringify([file,version,transforms])
    const id=createHash('sha256').update(JSON.stringify(['transformed-file-v3',namespace,identity])).digest('hex')
    const cache=(chain.length||files.globalTransforms.length)?files.cache:undefined
    if(cache){
      const hit=await cache.get(id)
      if(hit){
        if(hit.size>limit)throw large(file)
        const body=new Uint8Array(await hit.arrayBuffer())
        if(body.byteLength>limit)throw large(file)
        return {body,type:fileType(extname(hit.name),file)}
      }
    }
    let body=await read(),extension=extname(file).toLowerCase(),changed=false
    async function apply(index,param){
      if(done)throw closed()
      const result=await applyFileTransform(files,index,{path:file,extension,bytes:body,param},limit)
      if(result){
        changed=true
        body=result.body
        extension=result.extension
      }
    }
    for(const {name,param} of transforms)await apply(name,param)
    for(let i=0;i<files.globalTransforms.length;i++)await apply(i)
    const type=fileType(extension,file)
    if(cache&&changed&&!done){
      const name=basename(file,extname(file))+extension
      await cache.put(id,new File([body],name,{type}))
    }
    return {body,type}
  }

  async function emit(record,chain=[],ancestors=new Set()){
    // An atomic save can replace a regular file between stat and open.
    // Re-authorise the new path and recompute the version before retrying.
    for(let attempt=0;;attempt++){
      try{return await emitVersion(lookup.requireFile(record.filePath),chain,ancestors)}
      catch(error){
        if(error!==changed)throw error
        if(attempt===3)throw Error('Asset changed during read: '+record.filePath)
      }
    }
  }

  async function emitVersion(record,chain,ancestors){
    const {filePath:file,url}=record
    if(ancestors.has(file))throw compilationError('CIRCULAR_IMPORT','Circular asset dependency: '+file)
    const physical=realpathSync(file)
    const info=statSync(physical,{bigint:true})
    if(info.size>limit)throw large(file)
    const stamp=[info.dev,info.ino,info.mtimeNs,info.ctimeNs,info.size].join(':')
    const last=versions.get(file)
    const version=!last?0:last.version+Number(stamp!==last.stamp)
    versions.set(file,{stamp,version})
    const id=JSON.stringify([file,version,chain])
    // Do not wait on an independent stylesheet tree from inside an import.
    // Its own pending work may depend on this tree as well.
    if(pending.has(id)&&!ancestors.size)return pending.get(id)
    if(record.type==='script'&&compiled.get(file)?.id===id)return compiled.get(file).result
    const work=(async()=>{
      const read=()=>source(record,physical,info,limit)
      const result=record.type==='file' ? await convert(file,chain,version,read) :
        await compile({record,config,lookup,read,emit,ancestors:new Set(ancestors).add(file),clientPath})
      function finish(result){
        if(result.map&&options.sourceMaps==='external'){
          const data=bytes(JSON.stringify(result.map))
          const key=hash(data)
          result.external={body:data,hash:key,type:'application/json; charset=utf-8'}
          const href=(options.fingerprint?suffix(url,key):url)+'.map'
          result.body+=record.type==='style'?'\n/*# sourceMappingURL='+href+' */':'\n//# sourceMappingURL='+href
        }
        result.body=bytes(result.body)
        result.hash=hash(result.body)
        result.href=(options.fingerprint?suffix(url,result.hash):url)+query(chain)
        result.file=file
        result.url=url
        return result
      }
      if(result.render)result.optimise=graph=>finish(result.render(graph))
      finish(result)
      if(!done&&record.type==='script'&&versions.get(file)?.version===version)compiled.set(file,{id,result})
      if(hmr&&!done&&record.type!=='file'&&versions.get(file)?.version===version){
        subscribe(file,record.type==='script'?lookup.watchPaths(file,result.imports):[file,...result.files])
        watched.set(file,result)
      }
      return result
    })()
    if(ancestors.size)return work
    pending.set(id,work)
    try{return await work}finally{pending.delete(id)}
  }

  function bad(message){
    return {value:{status:400,headers:[['content-type','text/plain; charset=utf-8']]},bytes:bytes(message)}
  }
  async function serve({uri,headers,channel,local}){
    const url=new URL(uri,'http://assets.invalid')
    const mapped=options.sourceMaps==='external'&&url.pathname.endsWith('.map')
    const {pathname,version}=parseVersion(mapped?url.pathname.slice(0,-4):url.pathname)
    if(channel!==undefined && pathname===clientPath){
      const client=await readFile(new URL('asset-hot.js',import.meta.url),'utf8')
      let prefix='',loader=''
      if(hmr?.moduleImporter){
        const entry=hotImporter(lookup,hmr.moduleImporter)
        await graphResult({lookup,emit,config,command:{op:'preloads',file:entry.filePath}})
        prefix='import { importModule as __loadModule } from '+JSON.stringify(entry.url)+';\n'
        loader=',load:__loadModule'
      }
      const profile=config.compatibility?',compatibility:'+JSON.stringify(config.compatibility):''
      const script=prefix+client+'\nconst channel=connectAssets('+JSON.stringify(channel)+',{key:'+JSON.stringify(hotKey)+loader+profile+'})\n'+
        'export const createHotContext=channel.createHotContext\n'
      return {value:{status:200,headers:[['content-type','application/javascript; charset=utf-8'],['cache-control','no-cache']]},bytes:bytes(script)}
    }
    if(options.fingerprint!==(version!==undefined))return {}
    let match
    try{match=lookup.fromURL(pathname,true)}catch(error){if(error instanceof URIError)return {};throw error}
    if(!match)return {}
    let record
    try{record=lookup.requireFile(match.filePath)}catch(error){if(error.code?.startsWith('FILE_'))return {};throw error}
    const chain=url.searchParams.getAll('transform')
    if(chain.length){
      if(record.type!=='file')return bad('Asset request transforms are only supported for configured file assets')
      try{parseAssetTransformInvocations(chain,files.transforms,files.maxRequestTransforms)}
      catch(error){return bad(error.message)}
    }
    const asset=record.type==='script'?
      await graphResult({lookup,emit,config,command:{op:'asset',file:record.filePath,single:true}}):
      await emit(record,chain)
    const response=mapped?asset.external:asset
    if(!response)return {}
    if(version!==undefined&&version!==response.hash)return {}
    const tag='W/"'+response.hash+'"'
    const fields=[['cache-control',version?'public, max-age=31536000, immutable':'no-cache'],['etag',tag]]
    if(hmr&&!local&&!mapped&&record.type==='script'){
      const agent=new Headers(headers).get('user-agent')??''
      fields.push(['vary',/AppleWebKit/.test(agent)&&!/Chrome|Chromium/.test(agent)?'*':'User-Agent, Accept-Encoding'])
    }
    if(IfNoneMatch.from(new Headers(headers).get('if-none-match')).matches(tag)){
      return {value:{status:304,headers:fields}}
    }
    fields.push(['content-length',String(response.body.length)],['content-type',response.type])
    return {value:{status:200,headers:fields},bytes:response.body}
  }

  // A change can have several independent consumers. Every walk must end
  // at an accepting module or return to an active edge. Only paths that
  // actually deliver an update acquire new import timestamps.
  function propagate(file,time){
    const parents=new Map()
    for(const [parent,module] of watched){
      for(const edge of module.imports??[]){
        if(edge.kind==='hot')continue
        const key=edge.record.filePath
        if(!parents.has(key))parents.set(key,[])
        parents.get(key).push({parent,accept:!!edge.accepted?.length})
      }
    }
    const boundaries=new Map(),dirty=new Set([file])
    const active=new Set(),settled=new Set()
    function accept(owner,child){
      if(!boundaries.has(owner))boundaries.set(owner,new Set())
      boundaries.get(owner).add(child)
      dirty.add(owner)
      for(const path of active)dirty.add(path)
    }
    const stack=[{path:file,index:0}]
    let rejected=false,steps=0
    while(stack.length){
      // A pathologically dense cyclic graph falls back to a full reload.
      if(++steps>100000){rejected=true;break}
      const current=stack.at(-1),path=current.path
      const edges=parents.get(path)
      if(watched.get(path)?.accept){
        accept(path,path)
        stack.pop()
        continue
      }
      if(!edges?.length){rejected=true;break}
      active.add(path)
      if(current.index===edges.length){
        active.delete(path)
        stack.pop()
        if(!current.cycle)settled.add(path)
        else if(stack.length)stack.at(-1).cycle=true
        continue
      }
      const {parent,accept:accepted}=edges[current.index++]
      if(accepted)accept(parent,path)
      else if(active.has(parent))current.cycle=true
      else if(settled.has(parent)){
        if(dirty.has(parent))for(const node of active)dirty.add(node)
      }else stack.push({path:parent,index:0})
    }
    for(const path of rejected?[file]:dirty){
      lookup.timestamps.set(path,time)
      for(const edge of parents.get(path)??[])compiled.delete(edge.parent)
    }
    if(rejected)return null
    return boundaries
  }

  async function execute(command){
    if(done)throw closed()
    const {op,file,chain}=command
    if(lookup.refresh())compiled.clear()
    if(op==='list')return {value:await lookup.list()}
    if(op==='details')return {value:lookup.details(command.input)}
    if(op==='event'){
      if(lookup.ignored(file))return {value:[]}
      if(/\/(?:package|tsconfig(?:\.[^/]+)?)\.json$/.test(file)){
        compiled.clear()
        return {value:[...watched.values()].some(item=>item.accept!==undefined)?[{type:'browser:reload'}]:[]}
      }
      if(command.event==='change')compiled.delete(file)
      else compiled.clear()
      if(!watched.has(file)||command.event!=='change')return {value:[]}
      const previous=watched.get(file)
      if(previous.type==='text/css; charset=utf-8'){
        const dirty=new Set([file]),value=[]
        for(const path of dirty){
          lookup.timestamps.set(path,command.time)
          let root=true
          for(const [parent,item] of watched){
            if(!item.imports?.some(edge=>edge.record.filePath===path))continue
            dirty.add(parent)
            root=false
          }
          if(root){
            const update={path:watched.get(path).url,type:'css'}
            const change={timestamp:command.time,updates:[update]}
            value.push({type:'browser:update',data:{[hotKey]:change}})
          }
        }
        return {value}
      }
      try{await emit(lookup.requireFile(file))}
      catch(error){if(!error.code)throw error}
      const boundaries=propagate(file,command.time)
      if(!boundaries)return {value:[{type:'browser:reload'}]}
      if(!boundaries.size)return {value:[]}
      const updates=[]
      for(const [owner,paths] of boundaries)for(const path of paths){
        const update={path:watched.get(owner).url,type:'js'}
        if(owner!==path)update.acceptedPath=watched.get(path).url
        try{update.importMap=await graphResult({lookup,emit,config,command:{op:'imports',files:[path]}})}
        catch(error){
          // Retain the last known boundary on failure. A subsequent request
          // can report the diagnostic while the next edit repairs the module.
          if(!error.code)throw error
        }
        updates.push(update)
      }
      const change={timestamp:command.time,updates}
      return {value:[{type:'browser:update',data:{[hotKey]:change}}]}
    }
    if(op==='fetch'){
      try{return await serve(command)}
      catch(error){return {value:{status:500},failure:{error}}}
    }
    if(op==='href'){
      const record=lookup.entry(file)
      if(record.type==='file'&&!options.fingerprint)return {value:record.url+query(chain)}
      if(record.type==='script')return {value:(await graphResult({lookup,emit,config,command:{op:'entry',file}})).href}
      return {value:(await emit(record,chain)).href}
    }
    return {value:await graphResult({lookup,emit,config,command})}
  }

  return {
    async request(command){
      if(done)throw closed()
      if(context.getStore()===requests)throw Error('Cannot re-enter the asset server from its callbacks')
      if(Buffer.byteLength(JSON.stringify(command))>4<<20)throw RangeError('Asset control frame exceeds the size limit')
      // A transform can create a file. Wait for earlier work only, without
      // retaining response bodies or passing a failed read on to the listing.
      const listing=command.op==='list'
      if(listing&&requests.size){
        const earlier=[]
        for(const work of requests.values())if(work)earlier.push(work.then(settled,settled))
        if(earlier.length)await Promise.all(earlier)
        if(done)throw closed()
      }
      let reject
      const stop=new Promise((_,fail)=>{reject=fail})
      requests.set(reject,null)
      try{
        const work=Promise.race([stop,context.run(requests,()=>execute(command))])
        if(!listing)requests.set(reject,work)
        return await work
      }finally{requests.delete(reject)}
    },
    close(){
      done=true
      for(const fail of requests.keys())fail(closed())
      watched.clear()
      subscriptions.clear()
      counts.clear()
      versions.clear()
      compiled.clear()
      pending.clear()
    }
  }
}
