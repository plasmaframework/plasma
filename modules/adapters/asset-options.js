import { constants as buffers } from 'node:buffer'
import { lstatSync, realpathSync, statSync } from 'node:fs'
import { join, posix, relative, resolve, sep } from 'node:path'
import { normalizeFilesOptions } from './asset-files.js'

function object(value, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(name + ' must be an object')
  return value
}

function boolean(value, name) {
  if (value !== undefined && typeof value !== 'boolean') throw new TypeError(name + ' must be a boolean')
  return value ?? false
}

function text(value, label) {
  if (typeof value !== 'string') throw new TypeError(label + ' must be strings')
  if (!value.isWellFormed() || value.includes('\0')) throw new TypeError(label + ' must be valid Unicode without NUL')
  return value
}

function list(value, name) {
  if (!Array.isArray(value)) throw new TypeError(name + ' must be an array')
  return Array.from(value, item => text(item, name + ' values'))
}

// Snapshot only own, explicit entries before the lazy host opens. The resolver
// validates the pattern or physical installation at the point of use.
function exactGrants(source, name, candidates, label) {
  if (!Array.isArray(source)) throw new TypeError(name + ' must be an array')
  const available = new Set(candidates)
  const grants = []
  for (let i = 0; i < source.length; i++) {
    const value = Object.hasOwn(source, i) && source[i]
    if (!available.delete(value)) {
      throw new TypeError(name + ' must name distinct exact ' + label)
    }
    grants.push(value)
  }
  return grants
}

function packages(values) {
  const names = new Set()
  for (const item of list(values, 'allowPackages')) {
    const name = item.trim(), scoped = name.startsWith('@')
    const parts = (scoped ? name.slice(1) : name).split('/')
    if (parts.length !== (scoped ? 2 : 1) ||
        parts.some(part => part === '.' || part === '..' || !/^[\w.~-]+$/.test(part))) {
      throw new TypeError('allowPackages values must be package names. Received "' + item + '".')
    }
    names.add(name)
  }
  return [...names]
}

const browsers = new Set(['chrome', 'edge', 'firefox', 'ie', 'ios', 'opera', 'safari', 'samsung'])
function targets(input) {
  const target = {}
  for (const [key, version] of Object.entries(object(input, 'target'))) {
    const label = 'target.' + key
    if (key !== 'es' && !browsers.has(key)) throw new TypeError(label + ' is not a supported target')
    if (typeof version !== 'string') throw new TypeError(label + ' must be a string')
    const trimmed = version.trim()
    if (!trimmed) throw new TypeError(label + ' must be a non-empty string')
    if (key === 'es') {
      if (!/^\d+$/.test(trimmed)) throw new TypeError(label + ' must use a single numeric year like "2020"')
      if (trimmed.length !== 4 || Number(trimmed) < 2015) {
        throw new TypeError(label + ' must use a four-digit year of 2015 or higher')
      }
      target.es = trimmed
    } else {
      if (!/^\d+(\.\d+){0,2}$/.test(version)) {
        throw new TypeError(label + ' must use "X", "X.Y", or "X.Y.Z" version format')
      }
      if (version.split('.').some(part => Number(part) > 255)) {
        throw new TypeError(label + ' must use version components between 0 and 255')
      }
      target[key] = version
    }
  }
  return target
}

function watcher(value) {
  if (value === false) return false
  if (value == null || value === true) return {}
  const { ignore, poll, pollInterval } = object(value, 'watch'), watch = {}
  if (ignore !== undefined) watch.ignore = list(ignore, 'watch.ignore')
  if (poll !== undefined) watch.poll = boolean(poll, 'watch.poll')
  if (pollInterval !== undefined) {
    if (!Number.isInteger(pollInterval) || pollInterval < 1 || pollInterval > 2147483647) {
      throw new TypeError('watch.pollInterval must be a positive 32-bit integer')
    }
    watch.pollInterval = pollInterval
  }
  return watch
}

function hot(value) {
  if (value === undefined) return
  if (typeof value === 'function') return { channel: value, moduleImporter: undefined }
  if (!value || typeof value !== 'object' || typeof value.channel !== 'function') {
    throw new TypeError('hmr must be a function or an object with a channel function')
  }
  const { channel, moduleImporter } = value
  if (moduleImporter !== undefined && (typeof moduleImporter !== 'string' || !moduleImporter.trim())) {
    throw new TypeError('hmr.moduleImporter must be a non-empty string')
  }
  return { channel, moduleImporter }
}

function publicPath(value) {
  const path = posix.normalize(value.replaceAll('\\', '/')).replace(/\/+$/, '')
  return path.startsWith('/') ? path : '/' + path
}

function checkPath(path, original, label = original) {
  // The resolver accepts unescaped path segments and encodes each
  // exactly once. Reject encoded separators as well as encoded dot segments.
  if (!original.isWellFormed() || /[%?#:\0-\x1f\x7f]/.test(original) ||
      original.replaceAll('\\', '/').split('/').includes('..') || path === '/.') {
    throw new TypeError('mounts keys must be URL pathnames without query strings, fragments, or encoded dot segments. Received "' + label + '".')
  }
}

function overlaps(a, b) {
  return a === b || a === '/' || b === '/' || a.startsWith(b + '/') || b.startsWith(a + '/')
}

function contains(parent, directory) {
  return parent === directory || directory.startsWith(parent.endsWith(sep) ? parent : parent + sep)
}

function workspaceRoot(root, value) {
  if (value === undefined) return
  // root is already canonical. Its exact ancestors need no extra filesystem
  // lookup, including when rejecting a path in an unrelated workspace.
  if (typeof value !== 'string' || !value || value !== resolve(value) || !contains(value, root)) {
    throw new TypeError('packageWorkspace must be a canonical absolute ancestor of rootDir')
  }
  return value
}

function fileRoot(root, value, workspace) {
  const path = text(value, 'mounts values').replaceAll('\\', '/')
  if (path.startsWith('/') || /^[a-z]:\//i.test(path)) {
    throw new TypeError('mounts values must be relative to rootDir. Received "' + value + '".')
  }
  if (workspace && /^(?:\.\.\/)+node_modules$/.test(path)) {
    const directory = resolve(root, path)
    if (!contains(workspace, directory) || contains(directory, root) || relative(root, directory).split(sep).join('/') !== path ||
        !lstatSync(directory, { throwIfNoEntry: false })?.isDirectory() || realpathSync(directory) !== directory) {
      throw new TypeError('Parent package mounts must be physical node_modules directories inside packageWorkspace')
    }
    return { path, directory: directory.split(sep).join('/') }
  }
  if (!path || path.includes(':') || path.split('/').includes('..')) {
    throw new TypeError('mounts values must stay inside rootDir. Received "' + value + '".')
  }
  // Missing mount roots are permitted for generated files. Check each
  // existing component separately so a missing leaf cannot hide a link.
  let directory = root
  for (const part of path.split('/')) {
    if (!part || part === '.') continue
    directory = join(directory, part)
    if (lstatSync(directory, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new TypeError('mounts values must not traverse symbolic links. Received "' + value + '".')
    }
  }
  return { path, directory: directory.split(sep).join('/') }
}

function mounts(root, entries, workspace) {
  const items = entries.map(([key, value]) => {
    const { path, directory } = fileRoot(root, value, workspace)
    const url = publicPath(key)
    checkPath(url, key)
    return { directory, key, path, url, value }
  })
  for (let i = 0; i < items.length; i++) {
    const a = items[i]
    for (let j = i + 1; j < items.length; j++) {
      const b = items[j]
      if (overlaps(a.directory, b.directory)) {
        throw new TypeError('mounts values must not overlap. Received "' + a.value + '" and "' + b.value +
          '", resolving to "' + a.directory + '" and "' + b.directory + '".')
      }
    }
  }
  const helper = '/__@remix/injected/@oxc-project/runtime'
  const paths = [...items, { url: helper, key: helper }]
  for (let i = 0; i < items.length; i++) {
    const a = items[i]
    for (let j = i + 1; j < paths.length; j++) {
      const b = paths[j]
      if (overlaps(a.url, b.url)) {
        throw new TypeError('mounts keys must not overlap. Received "' + a.key + '" and "' + b.key + '".')
      }
    }
  }
  return Object.fromEntries(items.map(item => [item.url.slice(1), item.path]))
}

function defaultError(error) { console.error(error) }

// Keep hooks separate from the detached, validated compiler options.
export function normalizeAssetOptions(input) {
  const rootDir = realpathSync(resolve(input.rootDir ?? process.cwd()))
  if (!statSync(rootDir).isDirectory()) throw new TypeError('rootDir must be a directory')
  if (typeof input.basePath !== 'string') throw new TypeError('basePath must be a string')
  const basePath = publicPath(input.basePath || '/')
  const fingerprint = boolean(input.fingerprint, 'fingerprint')
  if (fingerprint && input.watch !== false) throw new TypeError('fingerprint cannot be used with watch mode')
  const watch = watcher(input.watch), hmr = hot(input.hmr)
  if (hmr && !watch) throw new TypeError('hmr requires watch mode')
  const roots = Object.entries(object(input.mounts ?? { app: 'app', npm: 'node_modules' }, 'mounts'))
  if (!roots.length) throw new TypeError('mounts must include at least one entry')
  const files = normalizeFilesOptions(input.files)
  const compatibility = Object.hasOwn(input,'compatibility') ? input.compatibility : undefined
  if (compatibility !== undefined && compatibility !== 'remix-3.5.0') {
    throw new TypeError('Unsupported asset compatibility version')
  }
  const supplied = Object.hasOwn(input,'maxSourceBytes') ? input.maxSourceBytes : undefined
  const maxSourceBytes = supplied ?? (compatibility ? buffers.MAX_STRING_LENGTH : 32 << 20)
  if (!Number.isSafeInteger(maxSourceBytes) || maxSourceBytes < 1 || maxSourceBytes > buffers.MAX_STRING_LENGTH) {
    throw new RangeError('maxSourceBytes must be a positive integer within the Node string limit')
  }
  checkPath(basePath, input.basePath, basePath)
  const workspace = workspaceRoot(rootDir, Object.hasOwn(input, 'packageWorkspace') ? input.packageWorkspace : undefined)
  const options = {
    basePath, mounts: mounts(rootDir, roots, workspace),
    target: targets(input.target ?? {}),
    allowFiles: list(input.allowFiles, 'allowFiles'),
    allowPackages: packages(input.allowPackages ?? []),
    denyFiles: list(input.denyFiles ?? [], 'denyFiles'),
    fingerprint, watch, minify: boolean(input.minify, 'minify'),
    sourceMapSourcePaths: input.sourceMapSourcePaths ?? 'url'
  }
  if (workspace) {
    if (!options.allowPackages.length && Object.values(options.mounts).some(path => path.startsWith('../'))) {
      throw new TypeError('Parent package mounts require non-empty allowPackages')
    }
    options.packageWorkspace = workspace
  }
  // Package links and external directories are explicit grants. A prototype
  // must not switch them on. The resolver checks the physical roots again on open.
  if (Object.hasOwn(input, 'allowPackageMounts')) {
    const local = Object.values(options.mounts).filter(path => path !== 'node_modules' &&
      path.split('/').every(part => part && part !== '.' && part !== '..'))
    options.allowPackageMounts = exactGrants(input.allowPackageMounts, 'allowPackageMounts', local, 'local mount directories')
    if (options.allowPackageMounts.length && (!Object.hasOwn(input, 'allowPackages') || !options.allowPackages.length ||
        ('mounts' in input && !Object.hasOwn(input, 'mounts')))) {
      throw new TypeError('allowPackageMounts requires explicit allowPackages and local mounts')
    }
  }
  if (Object.hasOwn(input, 'allowPackageLinks')) {
    options.allowPackageLinks = boolean(input.allowPackageLinks, 'allowPackageLinks')
  }
  for (const key of ['virtualStore', 'virtualStoreRoot']) {
    if (!Object.hasOwn(input, key)) continue
    const value = input[key]
    if (value === undefined) continue
    if (!options.allowPackageLinks || !Object.hasOwn(input, 'allowPackages') || !options.allowPackages.length) {
      throw new TypeError(key + ' requires allowPackageLinks and allowPackages')
    }
    if (key === 'virtualStoreRoot' && options.virtualStore !== undefined) {
      throw new TypeError('virtualStoreRoot cannot be combined with virtualStore')
    }
    if (typeof value !== 'string' || !value.isWellFormed() || value.includes('\0') ||
        resolve(value) !== value || contains(value, rootDir) || contains(rootDir, value)) {
      throw new TypeError(key + ' must be a canonical absolute directory outside rootDir')
    }
    options[key] = value
  }
  if (input.sourceMaps !== undefined) {
    if (!['inline', 'external'].includes(input.sourceMaps)) throw new TypeError('sourceMaps must be inline or external')
    options.sourceMaps = input.sourceMaps
  }
  if (!['url', 'absolute'].includes(options.sourceMapSourcePaths)) {
    throw new TypeError('sourceMapSourcePaths must be url or absolute')
  }
  const { define, external = [], loaders = [] } = object(input.scripts ?? {}, 'scripts')
  options.scripts = {
    define: define === undefined ? undefined : Object.fromEntries(Object.entries(object(define, 'scripts.define')).map(([name, value]) =>
      [text(name, 'scripts.define keys'), text(value, 'scripts.define values')])),
    external: list(external, 'scripts.external')
  }
  const hooks = Array.isArray(loaders) ? [...loaders] : undefined
  if (!hooks || hooks.some(loader => typeof loader !== 'function')) {
    throw new TypeError('scripts.loaders must be an array of functions')
  }
  const onError = input.onError ?? defaultError
  if (typeof onError !== 'function') throw new TypeError('onError must be a function')
  const remixTripleStarGrants = Object.hasOwn(input, 'remixTripleStarGrants')
    ? exactGrants(input.remixTripleStarGrants, 'remixTripleStarGrants',
      Object.hasOwn(input, 'allowFiles') ? options.allowFiles : [], 'allowFiles rules')
    : []
  return { rootDir, options, remixTripleStarGrants, compatibility, maxSourceBytes, files, hmr, loaders: hooks, onError }
}
