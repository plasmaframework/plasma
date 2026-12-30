import {Buffer} from 'node:buffer'
import {PassThrough, finished} from 'node:stream'
import {multipart, requestOptions} from './multipart-core.js'
import {MultipartParser, parseMultipart as parseBytes} from './multipart-parser.js'

export {
  MultipartParseError, MaxFileSizeExceededError, MaxHeaderSizeExceededError,
  MaxPartsExceededError, MaxTotalSizeExceededError, getMultipartBoundary,
  MultipartParser, MultipartPart
} from './multipart-parser.js'

// The Node generator has its own identity but yields the shared part class.
export function* parseMultipart(message, options) {
  yield* parseBytes(message, options)
}

export function isMultipartRequest(request) {
  return multipart(request.headers['content-type'] ?? null)
}

async function* frames(stream) {
  // A byte-mode readable iterator may coalesce adjacent buffers. Keep
  // original frame boundaries observable through MultipartPart.content.
  const queue = new PassThrough({objectMode:true, highWaterMark:1})
  const detach = finished(stream, {writable:false}, error => {
    if (error) queue.destroy(error)
  })
  try {
    stream.pipe(queue)
    for await (const frame of queue) {
      // Keep unrelated bytes from a Node buffer pool out of part views.
      yield Buffer.isBuffer(frame) ? new Uint8Array(frame) : frame
    }
  } finally {
    detach()
    stream.unpipe(queue)
    queue.destroy()
  }
}

export async function* parseMultipartStream(stream, options) {
  const parser = new MultipartParser(options.boundary, options)
  // A Web adapter would leave a flowing data listener behind on early
  // return. Release the iterator without destroying a caller's HTTP socket.
  const input = stream.readableObjectMode ? stream.iterator({destroyOnReturn:false}) : frames(stream)
  for await (const chunk of input) {
    if (chunk.length) yield* parser.write(chunk)
  }
  parser.finish()
}

export async function* parseMultipartRequest(request, options) {
  const settings = requestOptions(request.headers['content-type'] ?? null, request, options)
  yield* parseMultipartStream(request, settings)
}
