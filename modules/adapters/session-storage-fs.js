import {createHash, randomUUID} from 'node:crypto'
import {constants, mkdirSync, statSync} from 'node:fs'
import fs from 'node:fs/promises'
import {dirname, join, resolve} from 'node:path'
import {createSession} from './session.js'
import {updating} from './session-state.js'

function record(root, id) {
  if (typeof id !== 'string' || !id.isWellFormed()) throw new TypeError('Expected a Unicode session ID')
  const key = createHash('sha256').update(id).digest('hex')
  return join(root, key.slice(0, 2), key.slice(2))
}

// The application owns the root. Match the native store's restrictions
// inside it, including for operations which only replace or remove a file.
async function inspect(file) {
  try {
    const shard = await fs.lstat(dirname(file))
    if (shard.isSymbolicLink()) throw Error('Invalid session shard')
    // Only undefined means missing. Let the actual open, unlink or mkdir
    // report a blocked shard, including its syscall and path.
    if (!shard.isDirectory()) return null
    const info = await fs.lstat(file)
    if (info.isDirectory()) return info
    if (!info.isFile() || (process.platform !== 'win32' && info.nlink !== 1)) {
      throw Error('Expected a regular session file with a single link')
    }
    return info
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}

async function load(file) {
  if (await inspect(file) === undefined) return
  let handle
  try {
    handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    const info = await handle.stat()
    // A concurrent replacement can unlink an already-open snapshot.
    if (!info.isDirectory() && (!info.isFile() || (process.platform !== 'win32' && info.nlink > 1))) {
      throw Error('Unexpected session file after open')
    }
    const content = await fs.readFile(handle, 'utf8')
    try { return {data:JSON.parse(content)} }
    catch (error) { if (!(error instanceof SyntaxError)) throw error }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  } finally {
    await handle?.close()
  }
}

async function retryBusy(action) {
  for (let delay = 10; ; delay *= 2) {
    try { return await action() }
    catch (error) {
      if (process.platform !== 'win32' || delay > 640 ||
          !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error
      await new Promise(resolve => setTimeout(resolve, delay))
    }
  }
}

async function remove(file) {
  if (await inspect(file) === undefined) return
  try { await retryBusy(() => fs.unlink(file)) }
  catch (error) { if (error.code !== 'ENOENT') throw error }
}

async function replace(file, content) {
  await fs.mkdir(dirname(file), {recursive:true, mode:0o700})
  const existing = await inspect(file)
  const temp = file + '.' + randomUUID() + '.tmp'
  const handle = await fs.open(temp, 'wx', 0o600)
  try {
    try {
      await handle.writeFile(content, 'utf8')
      if (existing?.isFile() && process.platform !== 'win32') await handle.chmod(existing.mode & 0o777)
    } finally {
      await handle.close()
    }
    await retryBusy(() => fs.rename(temp, file))
  } catch (error) {
    try { await fs.rm(temp, {force:true}) }
    catch (cleanup) { throw new AggregateError([error, cleanup], 'Session save and cleanup failed') }
    throw error
  }
}

export function createFsSessionStorage(directory, options) {
  const root = resolve(directory)
  const reuse = options != null && Object.hasOwn(options, 'useUnknownIds') && options.useUnknownIds === true
  try {
    if (!statSync(root).isDirectory()) throw Error('Path "' + root + '" is not a directory')
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    mkdirSync(root, {recursive:true, mode:0o700})
  }

  // Reserve both names on rotation before any asynchronous work. Later
  // readers wait for this save, including when an earlier operation failed.
  const pending = new Map()
  return {
    async read(cookie) {
      if (typeof cookie !== 'string' || !cookie) return createSession()
      const file = record(root, cookie)
      await pending.get(file)
      const snapshot = await load(file)
      if (snapshot) return createSession(cookie, snapshot.data)
      return reuse ? createSession(cookie) : createSession()
    },
    async save(session) {
      const {id, deleteId, dirty, destroyed} = session
      if (!deleteId && !dirty && !destroyed) return null
      const file = record(root, id)
      const previous = deleteId && record(root, deleteId)
      const content = dirty && !destroyed ? JSON.stringify(session.data) : undefined
      const existingOnly = !reuse && updating(session)
      const keys = previous && previous !== file ? [previous, file] : [file]
      const running = Promise.all(keys.map(key => pending.get(key))).then(async () => {
        if (previous) await remove(previous)
        if (destroyed) {
          await remove(file)
          return ''
        }
        if (!dirty) return null
        if (existingOnly && await inspect(file) === undefined) return null
        await replace(file, content)
        return id
      })
      function release() {
        for (const key of keys) if (pending.get(key) === done) pending.delete(key)
      }
      const done = running.then(release, release)
      for (const key of keys) pending.set(key, done)
      return running
    }
  }
}
