import {createReadStream, createWriteStream, statSync} from 'node:fs'
import {Writable} from 'node:stream'
import {LazyFile} from './lazy-file.js'
import {detectMimeType} from './mime.js'

// Waiting for close also covers a descriptor still being opened or read.
const closed = stream => new Promise(resolve => stream.once('close', resolve))

function readRange(path, start = 0, end = Infinity) {
  if (start >= end) return new ReadableStream({start: controller => controller.close()})
  let file, chunks, closing
  return new ReadableStream({
    async pull(controller) {
      if (!file) {
        // Node's end is inclusive. LazyFile supplies half-open offsets.
        file = createReadStream(path, {start, end:end - 1})
        closing = closed(file)
        chunks = file.iterator()
      }
      const {value, done} = await chunks.next()
      if (!file) return
      if (done) {
        await closing
        if (file) controller.close()
      } else {
        controller.enqueue(new Uint8Array(value.buffer, value.byteOffset, value.byteLength))
      }
    },
    cancel() {
      file?.destroy()
      file = undefined
      return closing
    }
  }, {highWaterMark:0})
}

export function openLazyFile(filename, options) {
  const stat = statSync(filename)
  if (!stat.isFile()) throw new Error(`Path "${filename}" is not a file`)
  const source = {byteLength:stat.size, stream:(start, end) => readRange(filename, start, end)}
  return new LazyFile(source, options?.name ?? filename, {
    type:options?.type ?? detectMimeType(filename) ?? '',
    lastModified:options?.lastModified ?? stat.mtimeMs
  })
}

async function copy(source, target) {
  const closing = closed(target)
  try {
    // pipeTo propagates backpressure, cancels a pending read if the target
    // fails, and releases the caller's stream lock in both directions.
    await source.pipeTo(Writable.toWeb(target))
  } finally {
    target.destroy()
    await closing
  }
}

export function writeFile(to, file) {
  // A throwing source must not truncate a path. An open descriptor, on
  // the other hand, belongs to this call even if stream() throws.
  if (typeof to === 'string') {
    const source = file.stream()
    if (source?.locked || typeof source?.pipeTo !== 'function') {
      return Promise.reject(new TypeError('Expected an unlocked ReadableStream'))
    }
    return copy(source, createWriteStream(to))
  }
  const target = createWriteStream(null, {fd:to})
  try {
    return copy(file.stream(), target)
  } catch (error) {
    target.destroy()
    throw error
  }
}
