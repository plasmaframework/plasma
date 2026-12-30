import { readFileSync } from 'node:fs'
import { createFsFileStorage } from 'remix/file-storage/fs'
import { openLazyFile, writeFile } from 'remix/fs'
import { LazyFile } from 'remix/lazy-file'

async function inspect(file) {
  if (!file) return null
  const raw = Buffer.from(await file.arrayBuffer())
  return { name:file.name, size:file.size, type:file.type, lastModified:file.lastModified, bytes:raw.toString('hex') }
}
async function run(row) {
  const {dir, op, key, text, name, type, time} = row
  const file = new LazyFile([text], name, {type,lastModified:time})
  try {
    if (op === 'path') { await writeFile(dir,file); return true }
    if (op === 'open') return await inspect(await openLazyFile(dir))
    const store = createFsFileStorage(dir)
    switch (op) {
      case 'put': return await inspect(await store.put(key,file))
      case 'set': await store.set(key,file); return true
      case 'get': return await inspect(await store.get(key))
      case 'has': return await store.has(key)
      case 'remove': await store.remove(key); return true
      case 'list':
      case 'keys': {
        const page = await store.list({prefix:row.prefix,limit:row.limit,
          cursor:row.cursor ?? undefined,includeMetadata:op === 'list'})
        return {cursor:page.cursor ?? null,files:op === 'list'?page.files:page.files.map(item => item.key)}
      }
      default: throw Error('Unknown operation')
    }
  } catch { return 'error' }
}
const result = []
for (const row of JSON.parse(readFileSync(0,'utf8'))) result.push(await run(row))
process.stdout.write(JSON.stringify(result))
