import {createS3FileStorage} from 'plasma/file-storage/s3'
import {inspectArchive} from './archive_example.mjs'

export function catalogue(options) {
  const store = createS3FileStorage({...options, maxDownloadBytes:4194304})
  return async key => {
    const file = await store.get(key)
    if (file === null) return null
    return inspectArchive(file.stream())
  }
}
