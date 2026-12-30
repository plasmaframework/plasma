import {createHash} from 'node:crypto'
import fs from 'node:fs/promises'
import {dirname, join, resolve} from 'node:path'
import {createFsFileStorage} from './file-storage-fs.js'

const encode = new TextEncoder()
const decode = new TextDecoder('utf-8', {fatal:true})
const digest = bytes => createHash('sha256').update(bytes).digest('hex')

function cacheId(key) {
  if (typeof key !== 'string' || !key.isWellFormed()) throw new TypeError('Expected a Unicode cache key')
  return digest(key)
}

async function inspect(path) {
  try { return await fs.lstat(path) }
  catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}

function corrupt(error) {
  return error instanceof SyntaxError || error.code === 'ENOENT' ||
    (error instanceof TypeError && error.message === 'Invalid storage metadata')
}

// Match the native cache envelope. The digest is bound into the header so
// swapping two intact storage records cannot give a hit for the wrong key.
async function unpack(storage, id, size) {
  const record = await storage.get(id)
  if (!record || record.size !== size) return null
  const bytes = new Uint8Array(await record.arrayBuffer())
  if (bytes.length !== size || bytes[64] !== 10) return null
  const end = bytes.indexOf(10, 65)
  if (end < 0 || !Buffer.from(bytes.buffer, bytes.byteOffset, 64).equals(Buffer.from(digest(bytes.subarray(65))))) {
    return null
  }
  let fields
  try { fields = JSON.parse(decode.decode(bytes.subarray(65, end))) }
  catch { return null }
  if (!Array.isArray(fields) || fields.length !== 4 || fields[0] !== id ||
      typeof fields[1] !== 'string' || typeof fields[2] !== 'string' || !Number.isFinite(fields[3])) return null
  return new File([bytes.subarray(end + 1)], fields[1], {type:fields[2], lastModified:fields[3]})
}

/** Keep one instance per dedicated directory. Only the files subtree and the pending marker are managed. */
export function createFsFileCache(options = {}) {
  const root = resolve(options.directory ?? 'node_modules/.cache/remix/assets')
  const files = join(root, 'files'), pending = join(root, 'pending')
  const maxEntries = options.maxEntries ?? 1024
  const maxFileSize = options.maxFileSize ?? 4 << 20
  const maxTotalSize = options.maxTotalSize ?? 256 << 20
  const limit = Math.min(maxFileSize, maxTotalSize)
  for (const [key, value] of Object.entries({maxEntries, maxFileSize, maxTotalSize})) {
    if (!Number.isSafeInteger(value) || value < 1) throw new TypeError(key + ' must be a positive safe integer')
  }
  if (dirname(root) === root) throw new TypeError('Expected a dedicated cache directory')

  let storage, total = 0, tail = Promise.resolve()
  const sizes = new Map()
  async function remove(id) {
    await storage.remove(id)
    total -= sizes.get(id)
    sizes.delete(id)
  }
  async function trim(incoming = 0) {
    const available = incoming ? maxEntries - 1 : maxEntries
    for (const id of sizes.keys()) {
      if (sizes.size <= available && total <= maxTotalSize - incoming) break
      await remove(id)
    }
  }
  async function mutate(action) {
    // Leave the marker on failure. A subsequent use recovers even if just
    // one of the two storage renames took effect.
    await fs.writeFile(pending, '', {flag:'wx', mode:0o600})
    await action()
    await fs.unlink(pending)
  }
  async function reset() {
    await fs.rm(files, {recursive:true, force:true})
    storage = createFsFileStorage(files)
    sizes.clear()
    total = 0
  }
  async function open() {
    const marker = await inspect(pending)
    if (marker) {
      if (!marker.isFile() || marker.nlink !== 1) throw Error('Invalid file cache marker')
      await reset()
      await fs.unlink(pending)
      return
    }
    sizes.clear()
    total = 0
    storage = createFsFileStorage(files)
    let records
    try {
      records = (await storage.list({includeMetadata:true, limit:Number.MAX_SAFE_INTEGER})).files
    } catch (error) {
      if (corrupt(error)) return mutate(reset)
      throw error
    }
    // Read recency only lives in memory. Break timestamp ties by key.
    records.sort((a,b) => a.lastModified - b.lastModified || a.key.localeCompare(b.key))
    for (const {key, size} of records) {
      if (!/^[a-f0-9]{64}$/.test(key) || size <= 0 || sizes.has(key) || !Number.isSafeInteger(total + size)) {
        return mutate(reset)
      }
      sizes.set(key, size)
      total += size
    }
    if (sizes.size > maxEntries || total > maxTotalSize || records.some(row => row.size > maxFileSize)) {
      await mutate(async () => {
        for (const [id, size] of sizes) if (size > maxFileSize) await remove(id)
        await trim()
      })
    }
  }
  // As with the native cache, serialise reads through consumption of the
  // lazy file. Never call application-provided producers while holding it.
  function serial(action) {
    const task = tail.then(async () => {
      if (!storage) await fs.mkdir(root, {recursive:true, mode:0o700})
      if (!(await inspect(root))?.isDirectory()) throw Error('Expected a cache directory')
      const data = await inspect(files)
      if (data && !data.isDirectory()) throw Error('Expected a cache files directory')
      if (!storage || !data) await open()
      return action()
    })
    tail = task.then(() => {}, () => { storage = undefined })
    return task
  }
  return {
    async get(key) {
      const id = cacheId(key)
      return serial(async () => {
        const size = sizes.get(id)
        if (!size) return null
        let file
        try { file = await unpack(storage, id, size) }
        catch (error) { if (!corrupt(error)) throw error }
        if (!file) {
          await mutate(() => remove(id))
          return null
        }
        sizes.delete(id)
        sizes.set(id, size)
        return file
      })
    },
    async put(key, file) {
      if (file.size > limit) return
      const id = cacheId(key)
      const header = encode.encode(JSON.stringify([id, file.name, file.type, file.lastModified]) + '\n')
      if (65 + header.length + file.size > limit) return
      const body = new Uint8Array(await file.arrayBuffer())
      if (65 + header.length + body.length > limit) return
      const checksum = createHash('sha256').update(header).update(body).digest('hex')
      await serial(() => mutate(async () => {
        const record = new File([checksum, '\n', header, body], 'file-cache')
        if (sizes.has(id)) await remove(id)
        await trim(record.size)
        await storage.set(id, record)
        sizes.set(id, record.size)
        total += record.size
      }))
    }
  }
}

// Transform declarations retain identity. Validate them once at server setup.
export function defineFileTransform(transform) {
  return transform
}

const compiled = new Set(['.js','.jsx','.mjs','.ts','.tsx','.mts','.css','.map'])
const validName = /^[a-z0-9_-]+$/i
const validExtension = /^\.[a-z0-9_-]+$/i
function extensions(values, field) {
  const root = field === 'files.extensions'
  if (!root && values === undefined) return
  if (!Array.isArray(values)) throw new TypeError(field + ' must be an array')
  if (!root && !values.length) throw new TypeError(field + ' must include at least one extension')
  const result = new Set()
  for (const value of values) {
    if (typeof value !== 'string') throw new TypeError(field + ' values must be strings')
    const ext = value.trim().toLowerCase()
    if (!validExtension.test(ext)) {
      throw new TypeError(field + ' values must use ".ext" format. Received "' + value + '".')
    }
    if (root && compiled.has(ext)) {
      throw new TypeError(field + ' cannot include compiled asset extensions like "' + ext + '".')
    }
    result.add(ext)
  }
  return [...result]
}

function rule(value, field, global) {
  if (global) {
    if (typeof value === 'function') return {transform:value}
    if (!value || typeof value !== 'object') throw new TypeError(field + ' must be a function or object')
    if (value.name !== undefined && typeof value.name !== 'string') throw new TypeError(field + '.name must be a string')
  }
  if (!value || typeof value !== 'object' || typeof value.transform !== 'function') {
    throw new TypeError(field + ' must define a transform() function')
  }
  if (!global && value.param !== undefined && value.param !== true && value.param !== 'optional') {
    throw new TypeError(field + '.param must be true or "optional"')
  }
  return {...value, extensions:extensions(value.extensions, field + '.extensions')}
}

export function normalizeFilesOptions(files) {
  const result = {extensions:[], globalTransforms:[], transforms:new Map(), maxRequestTransforms:5, hasTransforms:false}
  if (files == null) return result
  result.extensions = extensions(files.extensions, 'files.extensions')
  const transforms = files.transforms ?? {}
  if (typeof transforms !== 'object' || Array.isArray(transforms)) throw new TypeError('files.transforms must be an object')
  for (const [name, value] of Object.entries(transforms)) {
    if (!validName.test(name)) throw new TypeError('files.transforms keys must use "transform-name" format. Received "' + name + '".')
    result.transforms.set(name, rule(value, 'files.transforms.' + name, false))
  }
  const globals = files.globalTransforms ?? []
  if (!Array.isArray(globals)) throw new TypeError('files.globalTransforms must be an array')
  for (const [index, value] of globals.entries()) {
    result.globalTransforms.push(rule(value, 'files.globalTransforms[' + index + ']', true))
  }
  result.hasTransforms = !!(result.transforms.size || globals.length)
  const max = files.maxRequestTransforms ?? 5
  if (!Number.isInteger(max) || max < 1) throw new TypeError('files.maxRequestTransforms must be a positive integer')
  const {cache, cacheKey} = files
  if (cache !== undefined && (typeof cache !== 'object' || typeof cache?.get !== 'function' || typeof cache.put !== 'function')) {
    throw new TypeError('files.cache must implement the FileCache interface (get and put)')
  }
  if (cacheKey !== undefined && typeof cacheKey !== 'string') throw new TypeError('files.cacheKey must be a string')
  if (cacheKey === '') throw new TypeError('files.cacheKey must be a non-empty string')
  return {...result, cache, cacheKey, maxRequestTransforms:max}
}

function invocation(tuple, rules) {
  if (!Array.isArray(tuple)) throw new TypeError('Expected each transform to be a string name or tuple')
  if (tuple.length < 1 || tuple.length > 2) throw new TypeError('Expected each transform tuple to have one or two items')
  const [name, param] = tuple
  if (typeof name !== 'string' || !validName.test(name)) {
    throw new TypeError('Expected each transform name to use "transform-name" format')
  }
  const entry = rules.get(name)
  if (!entry) throw new TypeError('Unknown file transform "' + name + '"')
  if (tuple.length === 1) {
    if (entry.param === true) throw new TypeError('File transform "' + name + '" requires a param')
    return name
  }
  if (typeof param !== 'string') throw new TypeError('Invalid param for file transform "' + name + '": expected a string')
  if (entry.param === undefined) throw new TypeError('File transform "' + name + '" does not accept a param')
  return [name, param]
}

export function serializeAssetTransformInvocations(chain, rules, max = 5) {
  if (chain.length > max) throw new TypeError('Expected at most ' + max + ' request transforms')
  return chain.map(item => {
    const parsed = invocation(typeof item === 'string' ? [item] : item, rules)
    return typeof parsed === 'string' ? parsed : parsed.join(':')
  })
}

export function parseAssetTransformInvocations(query, rules, max = 5) {
  if (query.length > max) throw new TypeError('Expected at most ' + max + ' request transforms')
  return query.map(item => {
    const at = item.indexOf(':')
    return invocation(at < 0 ? [item] : [item.slice(0, at), item.slice(at + 1)], rules)
  })
}

function failure(code, message, cause) {
  const error = new Error(message, cause === undefined ? undefined : {cause})
  error.name = 'AssetServerCompilationError'
  error.code = code
  return error
}

// The asset graph owns the chain, cache key and access checks. A numeric
// index selects a global transform. Each input is private to this invocation.
export async function applyFileTransform(options, id, {bytes, extension, path, param}, limit = 32 << 20) {
  const global = typeof id === 'number'
  const entry = global ? options.globalTransforms[id] : options.transforms.get(id)
  if (!entry) throw failure('FILE_TRANSFORM_QUERY_INVALID', 'Unknown file transform "' + id + '" requested for ' + path)
  const name = entry.name ?? (entry.transform.name || undefined)
  const label = !global ? 'File transform "' + id + '"' : name === undefined
    ? 'Global file transform at index ' + id : 'Global file transform "' + name + '"'
  if (entry.extensions && !entry.extensions.includes(extension)) {
    if (global) return null
    throw failure('FILE_TRANSFORM_NOT_SUPPORTED', label + ' does not support ' + extension + ' inputs for ' + path)
  }
  const context = {extension, filePath:path}
  if (!global) context.param = param ?? undefined
  let result
  try { result = await entry.transform(bytes, context) }
  catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause)
    throw failure('FILE_TRANSFORM_FAILED', label + ' failed for ' + path + '. ' + message, cause)
  }
  if (global && result === null) return null
  const invalid = reason => failure('FILE_TRANSFORM_RESULT_INVALID', label + ' ' + reason + ' for ' + path)
  let content = result
  if (typeof content !== 'string' && !(content instanceof Uint8Array)) {
    if (!result || typeof result !== 'object') throw invalid('must return a string, Uint8Array, or object')
    content = result.content
    if (typeof content !== 'string' && !(content instanceof Uint8Array)) {
      throw invalid('must return a string or Uint8Array content value')
    }
    const ext = result.extension
    if (ext !== undefined) {
      if (typeof ext !== 'string') throw invalid('must return a string extension')
      extension = ext.trim().toLowerCase()
      if (!validExtension.test(extension)) throw invalid('returned an invalid extension "' + ext + '"')
    }
  }
  if (content.length > limit) throw failure('FILE_TOO_LARGE', 'File too large: ' + path)
  const body = typeof content === 'string' ? encode.encode(content) : content
  if (body.byteLength > limit) throw failure('FILE_TOO_LARGE', 'File too large: ' + path)
  return {body, extension}
}
