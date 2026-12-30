import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {join,isAbsolute,basename,dirname} from 'node:path'

// The asset adapter and CLI must agree on which browser helper files to
// mount. Never consult the working directory of the inspected project.
export function assetCompilerDirectory() {
  const override = process.env.PLASMA_COMPILER_DIR
  if (override) {
    if (!isAbsolute(override)) throw Error('PLASMA_COMPILER_DIR must be an absolute path')
    return override
  }
  const parent = dirname(import.meta.dirname)
  return basename(parent)==='node_modules' ? dirname(parent) : import.meta.dirname
}

// Both public inspection APIs use WHATWG pathnames for URLs. The host
// receives only a routing key, never the supplied origin or credentials.
export function assetInspectionInput(input) {
  if (!input.isWellFormed()) throw TypeError('Asset input must be valid Unicode')
  if (input.startsWith('file://')) {
    fileURLToPath(input) // Validate the authority and encoded separators on this platform.
    return input
  }
  const origin = 'https://assets.invalid'
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(input)) {
    const {pathname} = new URL(input)
    return origin+(pathname||'/')
  }
  if (input.startsWith('/') && /\/(?:\.|%2e){1,2}(?:\/|[?#]|$)/i.test(input)) {
    return new URL(input,origin).pathname
  }
  return input
}

// Only explicit, trusted host selections can launch a native program.
// Never resolve a binary relative to the inspected project or its PATH.
let manifest
export function installedPackage() {
  return manifest ??= JSON.parse(readFileSync(new URL('./package.json',import.meta.url),'utf8'))
}

export function nativeProgram() {
  const override = process.env.PLASMA_BINARY
  if (override) {
    if (!isAbsolute(override)) throw new TypeError('PLASMA_BINARY must name an absolute executable path')
    return override
  }
  const {bin,name} = installedPackage()
  const file = name+(process.platform==='win32'?'.exe':'')
  if (basename(file)!==file || bin?.[name]!=='./'+file) {
    throw new Error('This package has no --with-cli build. Set PLASMA_BINARY to a trusted absolute path')
  }
  return join(import.meta.dirname,file)
}
