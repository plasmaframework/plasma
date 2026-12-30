import assert from 'node:assert/strict'
import fs from 'node:fs'
import {brotliDecompressSync, constants as z, gunzipSync, inflateSync} from 'node:zlib'
import {compressResponse} from 'remix/response/compress'
import {compression} from 'remix/middleware/compression'

const {rows, wire, mode} = JSON.parse(fs.readFileSync(0, 'utf8'))
function decode(encoding, hex, options = {}, early = false) {
  const bytes = Buffer.from(hex, 'hex')
  const decode = {br: brotliDecompressSync, gzip: gunzipSync, deflate: inflateSync}[encoding]
  if (!decode || !bytes.length) return bytes
  if (early) options = {...options, finishFlush: encoding === 'br' ? z.BROTLI_OPERATION_FLUSH : z.Z_SYNC_FLUSH}
  const {buffer, engine} = decode(bytes, {...options, info: true})
  assert.equal(engine.bytesWritten, bytes.length)
  return buffer
}
function options(row) {
  const strategy = {fixed: z.Z_FIXED, huffman: z.Z_HUFFMAN_ONLY, rle: z.Z_RLE, filtered: z.Z_FILTERED}
  return {
    zlib: {level: row.level, windowBits: row.window, memLevel: row.memory,
      strategy: strategy[row.strategy] ?? z.Z_DEFAULT_STRATEGY,
      dictionary: row.dictionary ? Buffer.from(row.dictionary) : undefined,
      flush: row.flush === 'sync' ? z.Z_SYNC_FLUSH : row.flush === 'full' ? z.Z_FULL_FLUSH : z.Z_NO_FLUSH},
    brotli: {params: {[z.BROTLI_PARAM_QUALITY]: row.level, [z.BROTLI_PARAM_LGWIN]: row.window}},
  }
}

async function checkEncode(row, blocks) {
  const {encoding, chunks} = row
  const opts = options(row)
  const dictionary = opts.zlib.dictionary
  const compressed = blocks.slice(0, -1).join('')
  const input = Buffer.from(chunks.join(''), 'hex')
  const request = new Request('https://site.test', {headers: {'Accept-Encoding': encoding}})
  const raw = new ReadableStream({
    start(controller) {
      for (const hex of chunks) controller.enqueue(Buffer.from(hex, 'hex'))
      controller.close()
    }
  })
  const result = await compressResponse(new Response(raw), request, opts)
  assert.equal(result.headers.get('Content-Encoding'), encoding)
  const expected = decode(encoding, Buffer.from(await result.arrayBuffer()).toString('hex'), {dictionary})
  assert.deepEqual(expected, input)
  for (const hex of [compressed, blocks.at(-1)]) {
    assert.ok(hex.length)
    assert.deepEqual(decode(encoding, hex, {dictionary}), input)
    if (dictionary) assert.throws(() => decode(encoding, hex), {code: 'Z_NEED_DICT'})
  }
  if (row.flush !== 'buffer') {
    let prefix = ''
    for (let j = 0; j < chunks.length; j++) {
      prefix += blocks[j]
      const part = decode(encoding, prefix, {dictionary}, true)
      assert.deepEqual(part, Buffer.from(chunks.slice(0, j + 1).join(''), 'hex'))
    }
  }
}

async function checkHttp(row, observed) {
  const {accept, method, route, source} = row
  const headers = {'Accept-Encoding': accept}
  const request = new Request('https://site.test', {method, headers})
  const fields = new Headers({'Content-Type': source === 'large' ? 'text/plain' : 'text/html; charset=UTF-8'})
  if (source !== 'doc') {
    fields.set('ETag', '"stream"')
    fields.set('Vary', 'Origin')
    fields.append('Set-Cookie', 'a=1')
    fields.append('Set-Cookie', 'b=2')
  }
  if (source === 'private') fields.set('Cache-Control', 'private, no-transform')
  const raw = new ReadableStream({start(c) {
    if (source === 'large') {
      for (let i = 0; i < 70; i++) c.enqueue(Buffer.from('aaabbbb🌱'.repeat(1400)))
    } else if (source !== 'empty') {
      if (source === 'doc') c.enqueue(Buffer.from('<!DOCTYPE html>'))
      c.enqueue(Buffer.from('<p>First</p>'))
      c.enqueue(Buffer.from('<p>Last 🌱</p>'))
    }
    c.close()
  }})
  const original = new Response(raw, {headers: fields})
  const res = route === 'direct' ? await compressResponse(original, request)
    : await compression()({request}, async () => original)
  const encoding = res.headers.get('Content-Encoding')
  const get = name => res.headers.get(name)
  const expected = {status: res.status, encoding, tag: get('ETag'), ranges: get('Accept-Ranges'),
    media: get('Content-Type'), vary: get('Vary'), cookies: res.headers.getSetCookie()}
  const {data, ...actual} = observed
  assert.deepEqual(actual, expected, JSON.stringify([row, expected, actual]))
  const plain = method === 'HEAD' ? Buffer.alloc(0) :
    decode(encoding, Buffer.from(await res.arrayBuffer()).toString('hex'))
  assert.deepEqual(decode(encoding, data), plain)
}

if (mode === 'decode') {
  process.stdout.write(JSON.stringify(rows.map(({coding, data, early}) =>
    decode(coding, data, {}, early).toString())))
} else {
  assert.equal(wire.length, rows.length)
  for (let i = 0; i < rows.length; i++) {
    try { await (mode === 'encode' ? checkEncode : checkHttp)(rows[i], wire[i]) }
    catch (e) {
      console.error(i, JSON.stringify({...rows[i], chunks: rows[i].chunks?.map(s => s.length / 2)}).slice(0, 500))
      throw e
    }
  }
  process.stdout.write(JSON.stringify(rows.length))
}
