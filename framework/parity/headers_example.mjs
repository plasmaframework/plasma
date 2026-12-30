import SuperHeaders from 'plasma/headers'

export function albumHeaders(version) {
  const fields = new SuperHeaders({
    contentType: {mediaType: 'application/json', charset: 'utf-8'},
    cacheControl: {private: true},
    etag: version,
  })
  fields.cacheControl.maxAge = 60
  fields.vary.add('Accept-Language')
  fields.apply({vary: ['Accept-Encoding', 'accept-language']})
  return fields
}
