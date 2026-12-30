import { isCompressibleMimeType } from './mime.js'
import { compressResponse } from './response-compress.js'

function setting(options, key, response) {
  if (!options?.[key]) return
  return typeof options[key] === 'function' ? options[key](response) : options[key]
}

export function compression(options) {
  return async (context, next) => {
    const response = await next()
    const type = response.headers.get('Content-Type')?.split(';', 1)[0].trim()
    if (!type) return response
    const filter = options?.filterMediaType ?? isCompressibleMimeType
    if (!filter(type)) return response

    // Resolve settings against the original response before negotiation.
    // The compressor handles thresholds, bypasses, HEAD and identity fallback.
    return compressResponse(response, context.request, {
      threshold: options?.threshold,
      encodings: setting(options, 'encodings', response),
      zlib: setting(options, 'zlib', response),
      brotli: setting(options, 'brotli', response)
    })
  }
}
