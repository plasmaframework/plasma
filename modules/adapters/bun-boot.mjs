// This bootstrap is only launched by the Bun development supervisor.
import {install} from './bun-loader.mjs'
if (!process.send || process.env.PLASMA_HMR_CHILD !== '1') throw Error('Expected a supervised development process')
const config = JSON.parse(process.argv[2])
process.argv = [process.execPath,config.entry,...process.argv.slice(3)]
const send = data => {if (process.connected) process.send(data)}
const channels = new Map()
let serial = 0
globalThis[Symbol.for('plasma.hmr.host')] = {
  kind:'bun-hmr', url:config.endpoint,
  ready(){send({type:'ready'})},
  add(handler){channels.set(++serial,handler);return serial},
  remove(id){channels.delete(id);this.watch(id,[])},
  watch(id,files){send({type:'watch',id,files})}
}

const children = new Map()
const contexts = new Map()
function context(file, url, resolve, boundary) {
  let record = contexts.get(file)
  const active = !record
  if (active) {
    record = {data:{}, dispose:[], self:[], dependencies:new Map()}
    contexts.set(file,record)
  }
  record.boundary = {self:boundary.self, deps:new Set([...boundary.deps].map(resolve))}
  // The original callbacks retain the application's live bindings. Each
  // evaluation supplies a fresh set of cleanup handlers for that revision.
  return {
    url, data:record.data,
    dispose(callback) {record.dispose.push(callback)},
    accept(spec,callback=()=>{}) {
      if (!active) return
      if (typeof spec === 'string' || Array.isArray(spec)) {
        const many = Array.isArray(spec)
        const sources = (many ? spec : [spec]).map(resolve)
        for (const target of new Set(sources)) {
          if (!record.dependencies.has(target)) record.dependencies.set(target,[])
          record.dependencies.get(target).push(next => callback(many ?
            sources.map(path => path === target ? next : undefined) : next))
        }
      } else record.self.push(spec ?? (()=>{}))
    },
    invalidate(reason) {
      const updating = active && record.handling
      if (updating) record.invalid = true
      if (reason !== undefined) console.warn(reason)
      if (!updating) send({type:'restart',reason})
    },
    on() { /* The server contract registers no custom events. */ }
  }
}

const loader = await install(config, {
  context, reset(file){children.set(file,new Set())},
  track(file,parent) {
    children.get(parent)?.add(file)
    if (!children.has(file)) {
      children.set(file,new Set())
      send({type:'module',path:file,url:file})
    }
  },
  missing(file) {send({type:'missing',path:file,url:file})}
})

// Plan every path before mutating any module. A shared descendant can have
// more than one boundary. A cycle without an accepting edge requires restart.
function plan(changes, propagate) {
  const parents = new Map()
  const reachable = new Set([config.entry])
  for (const file of reachable) {
    for (const child of children.get(file) ?? []) {
      reachable.add(child)
      if (!parents.has(child)) parents.set(child,new Set())
      parents.get(child).add(file)
    }
  }
  const replace = new Set(), handlers = new Map()
  function add(owner, file, callbacks) {
    if (!handlers.has(owner)) handlers.set(owner,[])
    handlers.get(owner).push([file,callbacks])
  }
  // One edit can reach a boundary through several import paths. Distinct
  // edited files each deliver an update, even if the module is shared.
  // Disposal and evaluation still run just once per revision.
  const visiting = new Set(), visited = new Set()
  function visit(file) {
    const record = contexts.get(file)
    // A file loaded through both import and require has a hot context
    // and a separate native instance. Both must see the same revision.
    if (visiting.has(file) || !record || loader.isNative(file)) return false
    if (visited.has(file)) return true
    visited.add(file)
    replace.add(file)
    if (!propagate.has(file) && record.boundary.self) {
      if (!record.self.length) return false
      add(file,file,record.self)
      return true
    }
    if (!parents.has(file)) return false
    visiting.add(file)
    for (const owner of parents.get(file)) {
      if (loader.isNative(owner)) return false
      const context = contexts.get(owner)
      if (context?.boundary.deps.has(file)) {
        const callbacks = context.dependencies.get(file)
        if (!callbacks) return false
        add(owner,file,callbacks)
      } else if (!visit(owner)) return false
    }
    visiting.delete(file)
    return true
  }
  for (const file of changes) {
    visited.clear()
    if (reachable.has(file) && !visit(file)) return
  }
  return {replace,handlers}
}

async function dispose(record) {
  for (const callback of record.dispose.splice(0)) await callback(record.data)
}
async function apply(changes, version) {
  let applied = 0
  const rejected = new Set()
  while (changes.length) {
    const work = plan(changes,rejected)
    if (!work) return {accepted:false,applied}
    // Entry evaluation can reopen its listener asynchronously. The parent
    // should release ready() only after this revision calls emitServerReady.
    if (work.replace.has(config.entry)) send({type:'starting'})
    loader.invalidate(work.replace,version)
    for (const file of work.replace) await dispose(contexts.get(file))
    const failures = []
    await Promise.all([...work.handlers].map(async ([owner,targets]) => {
      const record = contexts.get(owner)
      for (const [file,callbacks] of targets) {
        record.handling = true
        try {
          const next = await loader.importModule(file)
          for (const accept of callbacks) await accept(next)
        } finally { record.handling = false }
        if (!record.invalid) applied++
        else {
          record.invalid = false
          failures.push(owner)
        }
      }
    }))
    for (const owner of failures) {
      if (rejected.has(owner)) return {accepted:false,applied}
      rejected.add(owner)
    }
    changes = failures
  }
  return {accepted:true,applied}
}

process.on('message', async message => {
  if (message?.type !== 'change') return
  const {ticket, files, updates} = message
  let result = {accepted:false,applied:0}, events = []
  try {
    if (files.length) {
      let timer
      try {
        const batch = Promise.all([...channels.values()].map(fn => fn(files)))
        const timeout = new Promise(resolve => {timer=setTimeout(()=>resolve([]),1000)})
        events = (await Promise.race([batch, timeout])).flat()
      } catch (error) {
        console.warn('Browser HMR runtime failed:',error.message)
      } finally {clearTimeout(timer)}
    }
    result = await apply(updates,ticket)
  } catch (error) {
    console.error(error.stack ?? error)
  } finally {
    send({type:'settled',ticket,events,...result})
  }
})
process.channel?.unref()

let closing = false
async function shutdown(signal) {
  if (closing) return
  closing = true
  const handled = process.listenerCount(signal) > 0
  try {
    // Allow the application to observe the signal before disposing its contexts.
    await Promise.resolve()
    for (const record of contexts.values()) await dispose(record)
  } finally {
    if (signal === 'disconnect') process.exit(0)
    if (!handled && process.listenerCount(signal) === 0) {
      process.exit(signal === 'SIGINT' ? 130 : 143)
    }
  }
}
for (const event of ['SIGTERM','SIGINT','disconnect']) process.once(event, () => shutdown(event))
await loader.importModule(config.entry)
