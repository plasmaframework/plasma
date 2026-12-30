import {createSession} from 'plasma/session'
import {createFsSessionStorage} from 'plasma/session-storage/fs'
import {createMemorySessionStorage} from 'plasma/session-storage/memory'

export async function oneRequestNotice(directory) {
  const storage = directory === undefined
    ? createMemorySessionStorage()
    : createFsSessionStorage(directory)
  const first = createSession()
  first.set('language', 'en-AU')
  first.flash('notice', 'Album saved')
  const id = await storage.save(first)

  const next = await storage.read(id)
  const notice = next.get('notice')
  await storage.save(next)
  const last = await storage.read(id)
  const result = [notice, last.has('notice'), last.get('language')]
  last.destroy()
  await storage.save(last)
  return result
}
