// Browser imports and host paths can spell the same subscription differently.
// Fold only the Windows drive prefix. Keep UNC paths and filename case intact.
export function browserFileKey(file){
  return file.replaceAll('\\','/').replace(/^[a-z]:\//,drive=>drive.toUpperCase())
}

function validEvent(event){
  if(!event||typeof event!=='object')return false
  if(event.files!==undefined&&(!Array.isArray(event.files)||!event.files.every(file=>typeof file==='string')))return false
  return event.type==='reload'||(
    event.type==='update'&&event.data!==null&&typeof event.data==='object'&&!Array.isArray(event.data)
  )
}

// A child owns one bridge. Reject the other runtime even when both
// supervisors are installed in the same application.
export function runtime(kind){
  const host=globalThis[Symbol.for('plasma.hmr.host')]
  if(host?.kind!==kind)throw Error('The '+kind+'/runtime API is only available when running inside '+kind)
  function emitServerReady(){host.ready()}
  // One request per child even if two asset servers start at the same time.
  // A server without browser assets never needs to bind the standalone port.
  let opening
  function requestEndpoint(){
    return new Promise(resolve=>{
      const done=url=>{
        clearTimeout(timer)
        process.off('message',receive)
        process.off('disconnect',done)
        resolve(url)
      }
      const receive=message=>{if(message?.type==='endpoint')done(message.url)}
      const timer=setTimeout(done,5000)
      process.on('message',receive)
      process.once('disconnect',done)
      if(process.connected)process.send({type:'endpoint'})
      else done()
    })
  }
  async function createBrowserHmrChannel(){
    if(!host.url){
      opening??=requestEndpoint()
      try{host.url=await opening}finally{opening=undefined}
    }
    if(!host.url)throw Error('Browser HMR is disabled for this '+kind+' runtime')
    const files=new Set(),listeners=new Set()
    const id=host.add(async batch=>{
      const groups=await Promise.all([...listeners].map(fn=>fn(batch)))
      if(!groups.every(group=>Array.isArray(group)&&group.every(validEvent)))throw TypeError('Invalid browser HMR events')
      return groups.flat()
    })
    let closed=false
    function updateWatchedFiles(delta){
      if(closed)return
      for(const file of delta.add)files.add(file)
      for(const file of delta.remove)files.delete(file)
      host.watch(id,[...files])
    }
    function onFileEvents(fn){
      if(!closed)listeners.add(fn)
      return ()=>{listeners.delete(fn)}
    }
    function close(){
      if(closed)return
      closed=true
      files.clear()
      listeners.clear()
      host.remove(id)
    }
    return {url:host.url,onFileEvents,updateWatchedFiles,close}
  }
  return {emitServerReady,createBrowserHmrChannel}
}
