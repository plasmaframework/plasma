// Optional development supervisor. No browser channels or watchers are
// started by importing this module, or by a production Plasma application.
import {fork} from 'node:child_process'
import {watch,watchFile,unwatchFile,existsSync,statSync} from 'node:fs'
import {resolve,dirname,basename,extname,relative,matchesGlob,sep,isAbsolute,join,normalize} from 'node:path'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {browserFileKey} from './hmr-channel.mjs'

const retryable=({request,response})=>['GET','HEAD'].includes(request.method)&&
  (response===undefined||[502,503,504].includes(response.status))
export function createHmrReadyFetch(runner,fetch,options={}){
  const shouldRetry=options.shouldRetry??retryable
  return async request=>{
    for(;;){
      await runner.ready()
      const generation=runner.generation
      try{
        const response=await fetch(request)
        if(await shouldRetry({generation,request,response})){
          await runner.ready()
          if(runner.generation!==generation)continue
        }
        return response
      }catch(error){
        await runner.ready()
        if(runner.generation===generation||!await shouldRetry({error,generation,request}))throw error
      }
    }
  }
}

const headers={'cache-control':'no-cache','content-type':'text/event-stream; charset=utf-8','x-accel-buffering':'no'}
function channel(setting){
  if(setting===false)return
  const cfg=typeof setting==='object'?setting:{mode:setting}
  const embedded=cfg.mode==='fetch'
  const {pathname:path=embedded?'/__remix_hmr':'/hmr',port=0}=cfg
  if(!path.startsWith('/'))throw TypeError("Invalid browser HMR channel pathname: "+path+" (must start with '/')")
  if(cfg.publicUrl!==undefined&&!cfg.publicUrl.trim())throw TypeError('Invalid browser HMR channel publicUrl: must be a non-empty string')
  if(!embedded&&(!Number.isInteger(port)||port<0||port>65535))throw TypeError('Invalid browser HMR channel port: '+port)
  const sinks=new Set()
  let closed=false,server
  function send(text){for(const sub of sinks)sub.write(text)}
  function attach(write,end){
    if(closed){end();return ()=>{}}
    // Each EventSource has its own idle period, including reconnections.
    const sink={write,end(){detach();end()}}
    const timer=setInterval(()=>write(': heartbeat\n\n'),30000)
    timer.unref()
    function detach(){if(sinks.delete(sink))clearInterval(timer)}
    sinks.add(sink)
    try{write(': connected\n\n')}catch(error){detach();throw error}
    return detach
  }
  function fetch(req){
    if(req.method!=='GET'||new URL(req.url).pathname!==path)return null
    if(closed)return new Response(null,{status:204})
    let release
    const utf8=new TextEncoder()
    return new Response(new ReadableStream({
      start(controller){
        if(req.signal.aborted){controller.close();return}
        const stop=()=>{release();controller.close()}
        const off=attach(chunk=>controller.enqueue(utf8.encode(chunk)),stop)
        release=()=>{req.signal.removeEventListener('abort',stop);off()}
        req.signal.addEventListener('abort',stop,{once:true})
      },cancel(){release?.()}
    }),{headers})
  }
  async function open(){
    if(embedded)return cfg.publicUrl??path
    const host=cfg.host??'127.0.0.1'
    server=createServer((req,res)=>{
      if(new URL(req.url,'http://localhost').pathname!==path)return res.writeHead(404).end()
      if(req.method==='OPTIONS')return res.writeHead(204,{'access-control-allow-origin':'*','access-control-allow-methods':'GET, OPTIONS','access-control-allow-headers':'Cache-Control'}).end()
      if(req.method!=='GET')return res.writeHead(404).end()
      res.writeHead(200,{...headers,'access-control-allow-origin':'*',connection:'keep-alive'})
      res.once('close',attach(chunk=>res.write(chunk),()=>res.end()))
    })
    server.listen(port,host)
    await once(server,'listening')
    return cfg.publicUrl??'http://'+(host.includes(':')?'['+host+']':host)+':'+server.address().port+path
  }
  async function close(){
    closed=true
    for(const sink of sinks)sink.end()
    if(server?.listening)await new Promise(done=>server.close(done))
  }
  return {fetch:embedded?fetch:null,open,close,publish:event=>send('data: '+JSON.stringify(event)+'\n\n')}
}

function stamp(file){
  let stat
  try{stat=statSync(file,{throwIfNoEntry:false})}
  catch(error){
    if(!['EACCES','EPERM','ENOENT','ENOTDIR'].includes(error.code))throw error
  }
  return stat&&[stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs,stat.birthtimeMs].join('/')
}
// Match the binary polling cadence without starting a second file watcher.
// Extension data from chokidar 5.0.0, loaded only for polling subscriptions.
/*
The MIT License (MIT)

Copyright (c) 2012 Paul Miller (https://paulmillr.com), Elan Shanker

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the “Software”), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
*/
let binaryExtensions
function pollingInterval(file,interval){
  binaryExtensions??=new Set(`3dm 3ds 3g2 3gp 7z a aac adp afdesign afphoto afpub ai aif aiff alz ape apk appimage ar arj asf
au avi bak baml bh bin bk bmp btif bz2 bzip2 cab caf cgm class cmx cpio cr2 cur dat dcm deb dex
djvu dll dmg dng doc docm docx dot dotm dra dsk dts dtshd dvb dwg dxf ecelp4800 ecelp7470
ecelp9600 egg eol eot epub exe f4v fbs fh fla flac flatpak fli flv fpx fst fvt g3 gh gif graffle
gz gzip h261 h263 h264 icns ico ief img ipa iso jar jpeg jpg jpgv jpm jxr key ktx lha lib lvp lz
lzh lzma lzo m3u m4a m4v mar mdi mht mid midi mj2 mka mkv mmr mng mobi mov movie mp3 mp4 mp4a
mpeg mpg mpga mxu nef npx numbers nupkg o odp ods odt oga ogg ogv otf ott pages pbm pcx pdb pdf
pea pgm pic png pnm pot potm potx ppa ppam ppm pps ppsm ppsx ppt pptm pptx psd pya pyc pyo pyv
qt rar ras raw resources rgb rip rlc rmf rmvb rpm rtf rz s3m s7z scpt sgi shar sil sketch slk
smv snap snk so stl sub suo swf tar tbz tbz2 tga tgz thmx tif tiff tlz ttc ttf txz udf uvh uvi
uvm uvp uvs uvu viv vob war wav wax wbmp wdp weba webm webp whl wim wm wma wmv wmx woff woff2
wrm wvx xbm xif xla xlam xls xlsb xlsm xlsx xlt xltm xltx xm xmind xpi xpm xwd xz z zip zipx`.split(/\s+/))
  return binaryExtensions.has(extname(file).slice(1).toLowerCase())?300:interval
}

function observe(file,options,change,directories){
  let previous=stamp(file)
  const changed=()=>{
    const current=stamp(file)
    if(current===previous)return
    change(file,current?(previous?'change':'add'):'unlink')
    previous=current
  }
  function poll(){
    const interval=pollingInterval(file,options.pollInterval??100)
    watchFile(file,{interval},changed)
    // watchFile takes its first sample asynchronously. A write between
    // registration and that sample becomes its baseline without an event.
    // Reconcile once against our original stamp, deduplicating a real
    // notification through the same changed() path.
    let initial=setTimeout(()=>{initial=undefined;changed()},interval)
    return ()=>{
      if(initial)clearTimeout(initial)
      unwatchFile(file,changed)
    }
  }
  if(options?.poll??(process.platform==='win32'))return poll()
  // One descriptor per directory covers atomic renames and missing files.
  // A backend can fail asynchronously after fs.watch has already returned.
  const dir=dirname(file),name=basename(file)
  let group=directories.get(dir)
  if(!group){
    const files=new Map()
    let handle,rescan=false
    function checkRegistered(){
      rescan=false
      for(const item of files.values())item.changed()
    }
    try{handle=watch(dir,(event,leaf)=>{
      if(leaf&&event!=='rename')files.get(String(leaf))?.changed()
      // Some native backends only report the source of an atomic rename.
      // Coalesce the burst and recheck registered paths, never the directory.
      else if(!rescan){
        rescan=true
        setImmediate(checkRegistered)
      }
    })}catch{return poll()}
    group={handle,files}
    directories.set(dir,group)
    handle.on('error',()=>{
      if(directories.get(dir)!==group)return
      directories.delete(dir)
      handle.close()
      for(const item of files.values())item.fallback()
      files.clear()
    })
  }
  let stopPolling
  group.files.set(name,{changed,fallback(){stopPolling=poll();changed()}})
  return ()=>{
    if(stopPolling)return stopPolling()
    group.files.delete(name)
    if(!group.files.size){
      directories.delete(dir)
      group.handle.close()
    }
  }
}
async function terminate(child,signal='SIGTERM'){
  if(!child||child.exitCode!==null||child.signalCode!==null||!child.pid)return
  const done=once(child,'exit')
  child.kill(signal)
  const timer=setTimeout(()=>child.kill('SIGKILL'),5000)
  try{await done}finally{clearTimeout(timer)}
}

// A proxy may own several development servers. Install one pair of process
// handlers while they are active and never touch application handlers.
const supervisors=new Set()
const interrupt = () => shutdown('SIGINT')
const terminateAll = () => shutdown('SIGTERM')
function shutdown(signal){
  for(const close of supervisors)close(signal).catch(error=>console.error(error))
}

function nodeWorker(entry,cwd,options,endpoint){
  const init=new URL('./hmr-boot.mjs',import.meta.url)
  if(endpoint)init.searchParams.set('endpoint',endpoint)
  return fork(entry,options.entryArgs,{
    cwd,env:{...options.env,REMIX_NODE_HMR:'1',PLASMA_HMR_CHILD:'1'},
    execArgv:[...options.nodeArgs,'--conditions=node-hmr','--import',init.href]
  })
}

// Runtime adapters own the worker launch and module loader. Both speak the
// same IPC protocol, so the parent owns all listener and watcher lifetimes.
export function run(entry,options={},startWorker=nodeWorker){
  const cwd=resolve(options.cwd??process.cwd())
  // Launch is asynchronous and can repeat. Keep argv fixed but read the
  // captured environment object afresh on each launch. Bun prepares its own.
  const launchOptions=startWorker===nodeWorker?{
    entryArgs:[...(options.entryArgs??[])],
    env:options.env??process.env,
    nodeArgs:[...(options.nodeArgs??[])]
  }:options
  // These overrides belong to the supervisor, independently of the
  // environment passed to application workers. Leave user options intact.
  const {CHOKIDAR_USEPOLLING:poll,CHOKIDAR_INTERVAL:interval}=process.env
  const settings=options.watch
  const watch={
    poll:poll===undefined?settings?.poll:!!poll&&poll!=='0'&&poll.toLowerCase()!=='false',
    pollInterval:interval?Number.parseInt(interval,10):settings?.pollInterval
  }
  // The pinned supervisors pass strings directly to Chokidar, which treats
  // them as literal files or immediate directories, even with glob syntax.
  const paths=settings?.ignore
  const ignored=paths?.length ? new Set(paths.map(path=>{
    // Keep a final separator. "generated/" and "generated" differ here.
    const absolute=isAbsolute(path) ? path : join(cwd,path)
    return normalize(absolute.replaceAll('\\',sep))
  })) : null
  const ignoreGlobs=settings?.ignoreGlobs?.slice()
  const hub=channel(options.browserHmrChannel)
  const modules=new Map(),owners=new Map(),watched=new Map(),pending=new Map(),directories=new Map()
  const browserFiles=new Set()
  let child,endpoint,opening,retiring,stopped,closed=false,generation=0,ticket=0,busy=false,timer,deadline
  let latch=Promise.withResolvers(),restart=false,starting=true
  let serverUpdate=false,browserReload=false,recoveryFiles
  const browserUpdates=[],waitingForServer=new Set(),checked=new Set()
  // A compiler can report browser work for several server modules whose
  // edits arrive in different watcher batches. Track the whole group, but
  // continue reporting each accepted server revision while it is pending.
  function queueBrowserEvents(events){
    for(const event of events){
      for(const path of event.files??[]){
        const file=resolve(cwd,path)
        if(modules.has(file))waitingForServer.add(file)
      }
      if(event.type==='reload')browserReload=true
      else if(!browserReload&&event.type==='update')browserUpdates.push(event.data)
    }
    for(const file of checked)waitingForServer.delete(file)
  }
  function publish(){
    if(starting&&(serverUpdate||browserReload))return
    if(!waitingForServer.size){
      if(browserReload){
        hub?.publish({type:'browser:reload'})
        browserReload=serverUpdate=false
      }else for(const data of browserUpdates)hub?.publish({data,type:'browser:update'})
      browserUpdates.length=0
    }
    if(serverUpdate){
      hub?.publish({type:'server:update'})
      serverUpdate=false
    }
  }
  function wait(){latch??=Promise.withResolvers()}
  function settle(){
    if(!closed&&(starting||timer||busy||pending.size))return
    latch?.resolve()
    latch=null
  }
  function track(file){
    if(watched.has(file)||ignored?.has(file)||ignored?.has(dirname(file)))return
    const local=relative(cwd,file)
    if(matchesGlob(local,'**/.git/**')||ignoreGlobs?.some(x=>matchesGlob(local,x)||matchesGlob(file,x)))return
    watched.set(file,observe(file,watch,(path,event)=>{
      if(closed)return
      pending.set(path,event)
      schedule()
    },directories))
  }
  function refresh(){
    const files=new Set([resolve(cwd,entry),...modules.keys()])
    if(recoveryFiles)for(const file of recoveryFiles)files.add(file)
    browserFiles.clear()
    for(const set of owners.values())for(const file of set)browserFiles.add(file)
    if(browserFiles.size){
      // Share an existing module watcher while preserving the native event
      // path. Do not reinterpret newly introduced dot segments on POSIX.
      const registered=new Set([...files].map(browserFileKey))
      for(const key of browserFiles){
        const file=key.replaceAll('/',sep)
        if(!registered.has(key)&&browserFileKey(resolve(file))===key)files.add(file)
      }
    }
    for(const [file,off] of watched)if(!files.has(file)){off();watched.delete(file)}
    for(const file of files)track(file)
  }
  function schedule(){
    wait()
    clearTimeout(timer)
    timer=setTimeout(()=>{timer=undefined;flush()},60)
  }
  function flush(){
    if(closed||busy)return
    const updates=[],files=[]
    checked.clear()
    for(const [filePath,event] of pending){
      if(modules.has(filePath)){
        checked.add(filePath)
        updates.push(modules.get(filePath))
      }
      if(browserFiles.has(browserFileKey(filePath)))files.push({filePath,event})
    }
    pending.clear()
    if(!child?.connected)return reboot()
    busy=true
    child.send({type:'change',files,updates,ticket:++ticket})
    deadline=setTimeout(reboot,5000)
  }
  function finish(){
    clearTimeout(deadline)
    busy=false
    if(pending.size)schedule()
    else settle()
  }
  async function reboot(){
    if(closed||restart&&!child)return
    restart=true
    if(browserUpdates.length)browserReload=true
    waitingForServer.clear()
    serverUpdate=true
    busy=true
    clearTimeout(deadline)
    // A failed boot never exposed a new server. Retrying the same
    // generation must not trigger another replay of a proxied request.
    if(child?.connected)generation++
    wait()
    const old=child
    child=undefined
    retiring=terminate(old)
    await retiring
    if(closed)return
    // A loader can reject a broken dependency before the replacement
    // reports its path. Keep the previous graph's watches until startup
    // succeeds, without accumulating paths across failed retries.
    recoveryFiles??=[...modules.keys()]
    modules.clear()
    owners.clear()
    refresh()
    launch()
  }
  async function requestEndpoint(worker){
    if(hub&&!endpoint){
      try{
        opening??=hub.open()
        endpoint=await opening
      }catch(error){
        console.warn('Failed to create browser HMR channel:',error.message)
      }
    }
    if(child===worker&&!closed&&worker.connected)worker.send({type:'endpoint',url:endpoint})
  }
  function launch(){
    if(closed)return
    refresh()
    const worker=child=startWorker(resolve(cwd,entry),cwd,launchOptions,endpoint)
    // Do not block hot replacements during top-level await. Keep ready()
    // pending until the worker has announced and all edits have settled.
    starting=true
    busy=false
    if(pending.size)schedule()
    const ready=()=>{
      if(!starting||child!==worker||closed)return
      starting=false
      restart=false
      if(recoveryFiles){recoveryFiles=undefined;refresh()}
      if(!busy){publish();finish()}
    }
    worker.on('message',message=>{
      if(child!==worker||closed||!message)return
      switch(message.type){
        case 'endpoint':void requestEndpoint(worker);break
        case 'starting':starting=true;wait();break
        case 'ready':ready();break
        case 'watch':
          if(message.files.length)owners.set(message.id,new Set(message.files.map(file=>browserFileKey(resolve(cwd,file)))))
          else owners.delete(message.id)
          refresh()
          break
        case 'missing':
          modules.set(message.path,message.url)
          refresh()
          // The file can appear between the failed resolution and the
          // parent installing its watcher.
          if(existsSync(message.path)){
            pending.set(message.path,'add')
            schedule()
          }
          break
        case 'module':
          modules.set(message.path,message.url)
          if(browserFiles.has(browserFileKey(message.path)))refresh()
          else track(message.path)
          break
        case 'detach':
          for(const file of message.files)modules.delete(file)
          refresh()
          break
        case 'restart':void reboot();break
        case 'settled':{
          if(message.ticket!==ticket||!busy)return
          generation+=message.applied
          if(!message.accepted){
            // An asset update for an abandoned server revision is unsafe
            // to apply. Let the new child settle before asking for a reload.
            if(message.events.length)browserReload=true
            void reboot()
            break
          }
          // Keep shared server/browser edits together until a replacement
          // entry has reopened its listener. Reload supersedes all updates.
          queueBrowserEvents(message.events)
          if(message.applied)serverUpdate=true
          publish()
          finish()
        }
      }
    })
    const lost=()=>{
      if(child===worker&&!closed){
        // Keep readiness pending until a corrected file starts a new
        // worker. The parent still owns the watcher and any SSE readers.
        restart=false
        starting=true
        clearTimeout(deadline)
        busy=false
        wait()
        if(pending.size)schedule()
      }
    }
    worker.once('exit',lost)
    worker.once('error',lost)
  }
  const initial=Promise.resolve(hub?.fetch?hub.open():undefined).then(url=>{endpoint=url;launch()})
  const close=signal=>stopped??=stop(signal)
  if(!supervisors.size){
    process.on('SIGINT',interrupt)
    process.on('SIGTERM',terminateAll)
  }
  supervisors.add(close)
  initial.catch(()=>close().catch(error=>console.error(error)))
  async function stop(signal){
    closed=true
    if(supervisors.delete(close)&&!supervisors.size){
      process.off('SIGINT',interrupt)
      process.off('SIGTERM',terminateAll)
    }
    clearTimeout(timer)
    clearTimeout(deadline)
    for(const off of watched.values())off()
    watched.clear()
    settle()
    await initial.catch(()=>{})
    await Promise.all([retiring,terminate(child,signal)])
    // Report a failed standalone bind to the owner as well as the child.
    // Even on failure the channel's heartbeat must be released.
    try{await opening}finally{await hub?.close()}
  }
  return {
    get generation(){return generation},
    async ready(){await initial;while(latch)await latch.promise},
    close(){return close()},
    ...(hub?.fetch?{fetch:hub.fetch}:{})
  }
}
