import {createHash, randomUUID} from 'node:crypto'
import {constants, mkdirSync, statSync} from 'node:fs'
import fs from 'node:fs/promises'
import {join, resolve} from 'node:path'
import {openLazyFile} from './package-fs.js'

function paths(root, key) {
  // A lone surrogate and U+FFFD would otherwise encode to the same bytes.
  if (typeof key !== 'string' || !key.isWellFormed()) throw new TypeError('Expected a Unicode storage key')
  const hash = createHash('sha256').update(key).digest('hex')
  const dir = join(root, hash.slice(0, 2))
  return {dir, data:join(dir, hash + '.dat'), meta:join(dir, hash + '.meta.json')}
}

async function inspect(path, shard = false) {
  let info
  try { info = await fs.lstat(path) }
  catch (error) {
    if (error.code === 'ENOENT') return
    throw error
  }
  if (shard) {
    if (!info.isDirectory()) throw Error('Expected a storage directory')
  } else if (!info.isFile() || (process.platform !== 'win32' && info.nlink !== 1)) {
    throw Error('Expected a regular storage file with a single link')
  }
  return info
}

async function destinations({dir, data, meta}) {
  if (!await inspect(dir, true)) return
  const sidecar = await inspect(meta)
  const content = await inspect(data)
  return {sidecar, content}
}

function validate(meta, key) {
  if (typeof meta?.key !== 'string' || !meta.key.isWellFormed() ||
      (key !== undefined && key !== meta.key) || typeof meta.name !== 'string' ||
      typeof meta.type !== 'string' || !Number.isSafeInteger(meta.size) || meta.size < 0 ||
      !Number.isFinite(meta.lastModified)) throw TypeError('Invalid storage metadata')
  return meta
}

async function read(path, key) {
  const flag = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  const json = await fs.readFile(path, {encoding:'utf8', flag})
  return validate(JSON.parse(json), key)
}

async function list(root, {cursor, prefix, limit = 32, includeMetadata}) {
  const files = []
  let found = cursor === undefined, previous
  // A cursor names a position in the underlying directory iteration. Do
  // not apply the prefix until we have passed that position.
  for await (const shard of await fs.opendir(root)) {
    if (!shard.isDirectory()) continue
    const dir = join(root, shard.name)
    for await (const entry of await fs.opendir(dir)) {
      if (!entry.isFile() || !entry.name.endsWith('.meta.json')) continue
      const hash = entry.name.slice(0, -'.meta.json'.length)
      if (!found) {
        if (hash === cursor) {
          found = true
          previous = hash
        }
        continue
      }
      const path = join(dir, entry.name)
      if (!await inspect(path)) continue
      const meta = await read(path)
      if (prefix != null && !meta.key.startsWith(prefix)) continue
      if (files.length >= limit) return {cursor:previous, files}
      files.push(includeMetadata ? meta : {key:meta.key})
      previous = hash
    }
  }
  return {cursor:undefined, files}
}

const mode = info => info ? info.mode & 0o777 : 0o600

export function createFsFileStorage(directory) {
  const root = resolve(directory)
  const info = statSync(root, {throwIfNoEntry:false})
  if (!info) mkdirSync(root, {recursive:true, mode:0o700})
  else if (!info.isDirectory()) throw Error(`Path "${root}" is not a directory`)

  // Serialise publication and lookup within this store, never user code
  // or the upload itself. A replacement may read its own previous value.
  let tail = Promise.resolve()
  function serial(action) {
    const operation = tail.then(action)
    tail = operation.then(() => {}, () => {})
    return operation
  }

  async function save(key, file, reopen) {
    const target = paths(root, key)
    const id = '.' + randomUUID() + '.upload'
    const data = target.data + id, meta = target.meta + id
    const output = await serial(async () => {
      await fs.mkdir(target.dir, {recursive:true, mode:0o700})
      const {content, sidecar} = await destinations(target)
      return fs.open(data, 'wx', mode(content ?? sidecar))
    })
    let stagedData = true, stagedMeta = false
    try {
      // FileHandle consumes the stream incrementally. Upload metadata may
      // be unavailable until the last byte has arrived.
      await output.writeFile(file.stream())
      const staged = await output.stat()
      const record = validate({key, lastModified:file.lastModified, name:file.name, size:staged.size, type:file.type})
      return await serial(async () => {
        const entry = await destinations(target)
        const ready = entry && await inspect(data)
        if (!ready || staged.dev !== ready.dev || staged.ino !== ready.ino) {
          throw Error('Storage staging file changed during upload')
        }
        const {content, sidecar} = entry
        const current = content ?? sidecar
        if (current && process.platform !== 'win32') await output.chmod(mode(current))
        await output.close()
        const metadata = await fs.open(meta, 'wx', mode(sidecar))
        stagedMeta = true
        try {
          if (sidecar && process.platform !== 'win32') await metadata.chmod(mode(sidecar))
          await metadata.writeFile(JSON.stringify(record))
        } finally {
          await metadata.close()
        }
        // Both files are complete. Each rename is atomic individually.
        await fs.rename(data, target.data)
        stagedData = false
        await fs.rename(meta, target.meta)
        stagedMeta = false
        if (reopen) return openLazyFile(target.data, record)
      })
    } finally {
      try {
        if (output.fd !== -1) await output.close()
      } finally {
        // Cleanup is best effort. Preserve the original publication error.
        if (stagedData) await fs.unlink(data).catch(() => {})
        if (stagedMeta) await fs.unlink(meta).catch(() => {})
      }
    }
  }

  return {
    async get(key) {
      const target = paths(root, key)
      return serial(async () => {
        try {
          const entry = await destinations(target)
          if (!entry?.sidecar) return null
          const metadata = await read(target.meta, key)
          return entry.content ? openLazyFile(target.data, metadata) : null
        } catch (error) {
          if (error.code === 'ENOENT') return null
          throw error
        }
      })
    },
    async has(key) {
      const {dir, meta} = paths(root, key)
      return serial(async () => Boolean(await inspect(dir, true) && await inspect(meta)))
    },
    async list(options) {
      const {cursor, prefix, limit, includeMetadata} = options ?? {}
      return serial(() => list(root, {cursor, prefix, limit, includeMetadata}))
    },
    async put(key, file) { return save(key, file, true) },
    async remove(key) {
      const target = paths(root, key)
      return serial(async () => {
        const entry = await destinations(target)
        if (!entry) return
        if (entry.content) await fs.unlink(target.data)
        if (entry.sidecar) await fs.unlink(target.meta)
        try { await fs.rmdir(target.dir) }
        catch (error) {
          if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error
        }
      })
    },
    async set(key, file) { await save(key, file, false) }
  }
}
