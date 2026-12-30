import {parseTar} from 'plasma/tar-parser'

export async function inspectArchive(source) {
  const files = []
  await parseTar(source, {maxEntries:64, maxEntrySize:524288, maxTotalSize:4194304}, async entry => {
    if (entry.header.type !== 'file') return
    const record = {name:entry.name, size:entry.size}
    files.push(record)
    if (entry.name.endsWith('.txt')) record.text = await entry.text()
  })
  return files
}
