import {extname} from 'node:path'
import {assetInspectionInput} from './native-host.js'
import {openAssetHost,compilationError,checkAssetPackages} from './asset-transport.js'
import {normalizeAssetOptions} from './asset-options.js'
import {serializeAssetTransformInvocations} from './asset-files.js'
import {browserFileKey} from './hmr-channel.mjs'

export {createFsFileCache,defineFileTransform} from './asset-files.js'

const scripts = new Set(['.ts','.tsx','.mts','.js','.jsx','.mjs'])
const list = paths=>Array.isArray(paths)?paths:[paths]

function extension(name) {
  // A literal '#' is part of a filename. Only file URLs have fragments.
  // Skip the namespace marker when locating the first real query.
  if (name.startsWith('file://')) name = new URL(name).pathname
  else {
    const query = name.indexOf('?', /^\\\\\?\\(?:[a-z]:\\|UNC\\)/i.test(name) ? 4 : 0)
    if (query >= 0) name = name.slice(0,query)
  }
  return extname(name).toLowerCase()
}

function watchKey(file) {
  const key = browserFileKey(file)
  if (key.startsWith('//?/UNC/')) return '//' + key.slice(8)
  if (/^\/\/\?\/[a-z]:\//i.test(key)) return browserFileKey(key.slice(4))
  return key
}

// Only translate spellings actually supplied by the asset host. A watcher
// can hold both a compiler path and a verbatim path for the same module.
function watchDelta(paths, {add,remove}) {
  const next = {add:[],remove:[]}
  for (const file of add) {
    const key = watchKey(file)
    if (!paths.has(key)) {
      paths.set(key,new Set())
      next.add.push(key)
    }
    paths.get(key).add(file)
  }
  for (const file of remove) {
    const key = watchKey(file), names = paths.get(key)
    if (names?.delete(file) && !names.size) {
      paths.delete(key)
      next.remove.push(key)
    }
  }
  return next
}

function registeredPath(paths,key) {
  const names = paths?.get(key)
  if (!names) return key
  // Workspace manager files live outside rootDir. Windows must see the
  // exact canonical name registered by the package policy.
  for (const name of names) if (name.startsWith('\\\\?\\')) return name
  return names.values().next().value
}

function script(file,method) {
  if (!scripts.has(extension(file))) throw TypeError('assetServer.'+method+'() only supports script files: '+file)
}

function connect(channel) {
  if (channel===undefined) return
  if (!channel||typeof channel!=='object') throw TypeError('hmr must create an object')
  if (typeof channel.url!=='string') throw TypeError('hmr must create a channel with a string url')
  for(const name of ['close','onFileEvents','updateWatchedFiles']) {
    if (typeof channel[name]!=='function') throw TypeError('hmr must create a channel with a '+name+' function')
  }
  return channel
}

export function createAssetServer(input) {
  const config = normalizeAssetOptions(input)
  checkAssetPackages(config)
  const {files,hmr,onError} = config
  const watchPaths = hmr && process.platform==='win32' ? new Map() : undefined
  let closed=false, host, unsubscribe, channel, closing
  const clientPath = config.options.basePath+'/__remix_hmr/client.js'
  let vary = !!hmr
  const ready = (async()=>{
    if (!hmr) return
    const createChannel = hmr.channel
    channel = connect(await createChannel())
    vary = !!channel
    if (!closed && channel) unsubscribe=channel.onFileEvents(events)
  })()
  ready.catch(()=>{ vary=false }) // Client requests and close() observe startup failures.

  function updateWatchedFiles(delta) {
    if (watchPaths) {
      delta = watchDelta(watchPaths,delta)
      if (!delta.add.length && !delta.remove.length) return
    }
    ready.then(()=>{
      if (!closed) return channel?.updateWatchedFiles(delta)
    }).catch(error=>console.error('There was an error updating browser HMR watched files: '+error))
  }
  async function send(command) {
    if (closed) throw Error('Asset server is closed')
    host ??= openAssetHost(config,updateWatchedFiles)
    if (hmr && !vary) command.local=true
    return host.request(command)
  }
  async function query(command) { return (await send(command)).value }
  async function events(changes) {
    const results = []
    for(const {filePath,event} of changes) {
      const key = watchKey(filePath)
      const file = registeredPath(watchPaths,key)
      const payloads = await query({op:'event',file,event,time:Date.now()})
      for (const payload of payloads) {
        const type = payload.type==='browser:update'?'update':'reload'
        results.push({type,files:[key],...type==='update'&&{data:payload.data}})
      }
    }
    return results
  }
  async function report(error) {
    try {
      const response = await onError(error)
      if (response!=null) return response
    } catch (error) {
      console.error('There was an error in the asset server error handler: '+error)
    }
    return new Response('Internal Server Error',{status:500,headers:{'content-type':'text/plain; charset=utf-8'}})
  }

  return {
    async getAssetDetails(input) { return query({op:'details',input:assetInspectionInput(input)}) },
    getAssets() { return query({op:'list'}) },
    async getHref(file,options) {
      const transform = options ? options.transform : []
      const chain = transform.length === 0 ? [] :
        serializeAssetTransformInvocations(transform,files.transforms,files.maxRequestTransforms)
      const ext = extension(file)
      if (chain.length&&(scripts.has(ext)||ext==='.css')) {
        throw TypeError('assetServer.getHref() only supports transforms for configured file assets')
      }
      if (!scripts.has(ext)&&ext!=='.css'&&!files.extensions.includes(ext)) {
        throw compilationError('FILE_NOT_SUPPORTED','File type is not supported: '+file)
      }
      return query({op:'href',file,chain})
    },
    async getScriptEntry(file) {
      script(file,'getScriptEntry')
      return query({op:'entry',file})
    },
    getPreloads(input) { return query({op:'preloads',files:list(input)}) },
    async getImportMap(input) {
      const files = list(input)
      for (const file of files) script(file,'getImportMap')
      return query({op:'imports',files})
    },
    async fetch(request) {
      const {method} = request
      if (method!=='GET'&&method!=='HEAD') return null
      const {pathname,search} = new URL(request.url)
      const headers = []
      // Forward only the asset protocol fields. Never copy ambient cookies
      // or authorisation data to the compiler or a module loader.
      for (const name of ['if-none-match','user-agent']) {
        if (request.headers.has(name)) headers.push([name,request.headers.get(name)])
      }
      const client = hmr && pathname===clientPath
      if (client) {
        await ready
        if (!channel) throw TypeError('hmr must be provided')
      }
      const {value,bytes,failure} = await send({
        op:'fetch',method,uri:pathname+search,headers,channel:client?channel.url:undefined
      })
      if (!value) return null
      if (value.status===500) {
        const error = failure?failure.error:compilationError(value.code,'Asset compilation failed for '+pathname)
        if (client) throw error
        return report(error)
      }
      if (hmr && !vary) value.headers=value.headers.filter(([name])=>name!=='vary')
      const body = method==='HEAD'||value.status===304 ? null : bytes
      return new Response(body,value)
    },
    close() {
      if (closing) return closing
      closed=true
      const exit = host?.close()
      closing = (async()=>{
        try {
          unsubscribe?.()
          await ready
        } finally {
          try { channel?.close() }
          finally { watchPaths?.clear(); await exit }
        }
      })()
      return closing
    }
  }
}
