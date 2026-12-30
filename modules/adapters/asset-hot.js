// Opt-in development client. One connection per graph, no production side effects.
const absolute=(path,base=document.baseURI)=>new URL(path,base).href
const pathOf=(owner,dep)=>dep.startsWith('/')?dep:new URL(dep,absolute(owner,location.href)).pathname
function revision(path,time){
  const url=new URL(path,location.href)
  url.searchParams.set('t',time)
  return url.pathname+url.search
}

function maps(){
  const installed=new Map(),seen=new WeakSet()
  function delta(data,commit){
    const result=Object.create(null)
    for(const [scope,entries] of [[null,data?.imports],...Object.entries(data?.scopes??{})]){
      if(!entries||typeof entries!=='object')continue
      const added=Object.create(null)
      for(const [key,value] of Object.entries(entries)){
        if(!key||(value!==null&&typeof value!=='string'))continue
        let id,target
        try{
          const name=/^(?:\.{1,2}\/|\/|[a-z][\w+.-]*:)/i.test(key)?absolute(key):key
          id=JSON.stringify([scope===null?null:absolute(scope),name])
          target=value===null?null:absolute(value)
        }catch{continue}
        if(installed.has(id)){
          if(!commit&&installed.get(id)!==target)return null
        }else{
          added[key]=value
          if(commit)installed.set(id,target)
        }
      }
      if(!Object.keys(added).length)continue
      if(scope===null)result.imports=added
      else (result.scopes??=Object.create(null))[scope]=added
    }
    return result
  }
  // A script can install a mapping and leave the document before the
  // next file event. The browser retains the mapping for this document.
  const selector='script[type="importmap"]'
  const nonce=document.querySelector(selector+'[data-rmx-import-map]')?.nonce||
    document.querySelector('meta[name="rmx-nonce"]')?.nonce
  function record(tag){
    if(seen.has(tag))return
    seen.add(tag)
    try{delta(JSON.parse(tag.textContent),true)}catch{}
  }
  function consume(records){
    for(const change of records)for(const node of change.addedNodes){
      if(node.matches?.(selector))record(node)
    }
  }
  const observer=new MutationObserver(consume)
  observer.observe(document,{childList:true})
  observer.observe(document.head,{childList:true})
  document.querySelectorAll(selector).forEach(record)
  function install(data){
    consume(observer.takeRecords())
    document.querySelectorAll(selector).forEach(record)
    const next=delta(data,false)
    if(!next)return false
    if(Object.keys(next).length){
      const tag=document.createElement('script')
      tag.type='importmap'
      tag.setAttribute('data-rmx-import-map','')
      if(nonce)tag.nonce=nonce
      tag.textContent=JSON.stringify(next)
      document.head.append(tag)
      seen.add(tag)
      delta(next,true)
    }
    return true
  }
  return {install,disconnect:()=>observer.disconnect()}
}

// A managed history entry can intercept reload() as a frame refresh.
// Navigate to the page again so the browser starts a fresh module graph.
export function connectAssets(endpoint,{key='assets',load=path=>import(path),reload=()=>location.assign(location.href),compatibility}={}){
  const target=new URL(endpoint,location.href)
  if(target.origin!==location.origin&&!['localhost','127.0.0.1','[::1]'].includes(target.hostname))throw TypeError('Expected a local development endpoint')
  const source=new EventSource(target.href)
  const contexts=new Map(),failed=new Map(),{install,disconnect}=maps()
  function report(step,error){
    if(compatibility==='remix-3.5.0')console.error('[remix] HMR '+step+' failed',error)
    else console.error(error)
  }
  let closed=false,refresh=false,tail=Promise.resolve(),opened=false
  function restart(){
    if(closed||refresh)return
    refresh=true
    setTimeout(()=>{if(!closed)reload()},20)
  }
  function createHotContext(path){
    const data=contexts.get(path)?.data??{}
    const row={data,subscriptions:[],events:[],cleanup:[],busy:false,invalid:false}
    contexts.set(path,row)
    return {
      data,
      accept(input,handler){
        if(typeof input==='string'||Array.isArray(input)){
          const deps=[].concat(input).map(dep=>pathOf(path,dep))
          row.subscriptions.push({deps,fn:handler})
        }else row.subscriptions.push({fn:input})
      },
      dispose(fn){row.cleanup.push(fn)},
      invalidate(){row.invalid=true;if(!row.busy)restart()},
      on(type,fn){row.events.push([type,fn])}
    }
  }
  async function replace(owner,path,time,propagating=false){
    const row=contexts.get(owner)
    if(!row)return
    const handles=row.subscriptions.filter(h=>owner===path?!h.deps:h.deps?.includes(path))
    if(!handles.length){restart();return}
    const old=propagating?row:contexts.get(path)
    if(old)for(const fn of old.cleanup)await fn(old.data)
    const mod=await load(revision(path,time),import.meta.url)
    if(closed)return
    row.invalid=false
    row.busy=true
    try{
      for(const {deps,fn} of handles)await fn?.(deps?.length>1?deps.map(id=>id===path?mod:undefined):mod)
    }finally{row.busy=false}
    if(!row.invalid)return
    if(propagating)return restart()
    let count=0
    for(const [parent,record] of contexts){
      if(parent!==owner&&record.subscriptions.some(h=>h.deps?.includes(owner))){
        await replace(parent,owner,time,true)
        count++
      }
    }
    if(!count)restart()
  }
  async function sheet(path,time){
    await Promise.all([...document.querySelectorAll('link[rel="stylesheet"]')].filter(link=>new URL(link.href).pathname===path).map(link=>new Promise(done=>{
      const copy=link.cloneNode(false)
      copy.href=revision(path,time)
      copy.onload=()=>{if(closed)copy.remove();else link.remove();done()}
      copy.onerror=()=>{copy.remove();done()}
      link.after(copy)
    })))
  }
  async function apply(msg){
    if(closed||refresh)return
    if(msg.type==='browser:reload')return restart()
    if(msg.type==='browser:update'){
      const batch=msg.data?.[key]
      if(!batch)return
      for(const change of batch.updates){
        if(closed||refresh)return
        if(change.type==='css'){await sheet(change.path,batch.timestamp);continue}
        if(change.importMap&&!install(change.importMap))return restart()
        const path=change.acceptedPath??change.path
        try{
          await replace(change.path,path,batch.timestamp)
          failed.delete(change.path)
        }catch(e){
          failed.set(change.path,path)
          report('update',e)
          if(batch.updates.some(u=>u.type!=='js'))restart()
          return
        }
      }
    }else if(msg.type==='server:update'||msg.type==='reconnect'){
      const time=msg.timestamp??Date.now()
      if(msg.type==='reconnect'){
        const urls=new Set([...document.querySelectorAll('link[rel="stylesheet"]')].map(l=>new URL(l.href).pathname))
        for(const url of urls)await sheet(url,time)
      }
      for(const [owner,path] of failed){
        try{await replace(owner,path,time);failed.delete(owner)}catch(e){report('recovery update',e)}
      }
      if(!refresh&&msg.type==='server:update'){
        for(const row of contexts.values())for(const [name,fn] of row.events)if(name===msg.type)await fn(msg)
      }
    }
  }
  function queue(msg){
    tail=tail.then(()=>apply(msg)).catch(e=>{
      report(msg.type==='reconnect'?'reconnect recovery':'update',e)
      restart()
    })
  }
  source.onmessage=e=>queue(JSON.parse(e.data))
  source.onopen=()=>{if(opened)queue({type:'reconnect'});opened=true}
  return {createHotContext,ready:()=>tail,close(){closed=true;disconnect();source.close();contexts.clear();failed.clear()}}
}
