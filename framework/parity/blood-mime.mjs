import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { detectContentType, detectMimeType, defineMimeType, isCompressibleMimeType, mimeTypeToContentType } from 'remix/mime'

for (const [name, version] of Object.entries({ remix: '3.5.0', '@remix-run/mime': '1.0.1' })) {
  const pkg = new URL('./node_modules/' + name + '/package.json', import.meta.url)
  assert.equal(JSON.parse(readFileSync(pkg)).version, version)
}

const out = []
for (const {definitions, names, types} of JSON.parse(readFileSync(0, 'utf8'))) {
  for (const {extensions, mime, coding, charset} of definitions) {
    const definition = {extensions: extensions.length === 1 ? extensions[0] : extensions, mimeType: mime}
    if (coding !== null) definition.compressible = coding
    if (charset !== null) definition.charset = charset
    assert.equal(defineMimeType(definition), undefined)
  }
  for (const path of names) {
    out.push({mime: detectMimeType(path) ?? null, content: detectContentType(path) ?? null})
  }
  for (const type of types) {
    out.push({content: mimeTypeToContentType(type), compressible: isCompressibleMimeType(type)})
  }
}
assert.throws(() => detectMimeType(null), TypeError)
assert.throws(() => defineMimeType({extensions: [false], mimeType: 'x/invalid'}), TypeError)
console.log(JSON.stringify(out))
