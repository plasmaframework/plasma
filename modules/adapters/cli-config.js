import { access, readFile, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

class CliError extends Error {
  constructor(code, title, context, message, fix) {
    super(message)
    this.code = code
    this.context = context
    this.docsUrl = undefined
    this.fix = fix
    this.showHelp = false
    this.title = title
    this.name = 'CliError'
  }
}

function missing(filePath) {
  return new CliError('RMX_CONFIG_NOT_FOUND', 'Remix configuration not found', { filePath },
    'Could not find Remix configuration file: ' + filePath, 'Check the --config path and try again.')
}

function invalid({ text, filePath, root }, path, details, offset) {
  if (offset === undefined) {
    let node = root
    for (const key of path) node = node?.children?.[key]
    offset = node?.offset ?? 0
  }
  // Locations use UTF-16 code units, counting the first column as one.
  let line = 1, column = 1
  for (let i = 0; i < offset; i++) {
    if (text[i] === '\n') { line++; column = 1 }
    else column++
  }
  const suffix = path.length ? ' at ' + path.join('.') : ''
  throw new CliError('RMX_INVALID_CONFIG', 'Invalid Remix configuration', { column, filePath, line },
    filePath + ':' + line + ':' + column + ': ' + details + suffix, 'Correct the configuration file and try again.')
}

// JSON with comments and trailing commas. Retain the first source location
// of each field for diagnostics, even when a later declaration sets its value.
function parse(source) {
  const { text } = source
  const number = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y
  const keyword = /(?:true|false|null)(?=$|[ \r\n\t{}\[\]:,",/])/y
  let cursor = 0, offset, token, literal
  const fail = message => invalid(source, [], message, offset)

  function string() {
    let issue
    while (cursor < text.length) {
      const ch = text[cursor++]
      if (ch === '"') {
        if (issue) fail(issue)
        return JSON.parse(text.slice(offset, cursor))
      }
      if (ch === '\r' || ch === '\n') break
      if (ch < ' ') issue = 'InvalidCharacter'
      if (ch !== '\\') continue
      const escaped = text[cursor++]
      if (escaped === 'u') {
        if (/^[a-f\d]{4}$/i.test(text.slice(cursor, cursor + 4))) cursor += 4
        else issue = 'InvalidUnicode'
      } else if (!'"\\/bfnrt'.includes(escaped)) issue = 'InvalidEscapeCharacter'
    }
    fail('UnexpectedEndOfString')
  }

  function advance() {
    for (;;) {
      while (cursor < text.length && ' \n\r\t'.includes(text[cursor])) cursor++
      offset = cursor
      if (cursor === text.length) { token = 'end'; return }
      const ch = text[cursor++]
      if (ch === '/' && text[cursor] === '/') {
        while (cursor < text.length && text[cursor] !== '\n' && text[cursor] !== '\r') cursor++
        continue
      }
      if (ch === '/' && text[cursor] === '*') {
        const end = text.indexOf('*/', cursor + 1)
        if (end < 0) fail('UnexpectedEndOfComment')
        cursor = end + 2
        continue
      }
      if ('{}[]:,'.includes(ch)) { token = ch; return }
      if (ch === '"') { token = 'string'; literal = string(); return }
      const pattern = ch === '-' || (ch >= '0' && ch <= '9') ? number : keyword
      pattern.lastIndex = offset
      const match = pattern.exec(text)
      if (!match) fail('InvalidSymbol')
      cursor = pattern.lastIndex
      if (pattern === number) {
        const more = text[cursor]
        if ((more === '.' && !/[.eE]/.test(match[0])) ||
            ((more === 'e' || more === 'E') && !/[eE]/.test(match[0]))) fail('UnexpectedEndOfNumber')
      }
      token = 'literal'
      literal = JSON.parse(match[0])
      return
    }
  }

  function value(depth) {
    const node = { offset }
    if (token === 'string' || token === 'literal') {
      node.value = literal
      advance()
      return node
    }
    if (token !== '[' && token !== '{') fail('ValueExpected')
    if (depth >= 128) fail('Configuration nesting limit exceeded')
    const array = token === '[', end = array ? ']' : '}'
    node.value = array ? [] : Object.create(null)
    node.children = Object.create(null)
    advance()
    let first = true
    while (token !== end) {
      if (token === 'end') fail(array ? 'CloseBracketExpected' : 'CloseBraceExpected')
      if (!first) {
        if (token !== ',') fail('CommaExpected')
        advance()
        if (token === end) break
      } else if (token === ',') fail('ValueExpected')
      first = false
      let key
      if (array) key = node.value.length
      else {
        if (token !== 'string') fail('PropertyNameExpected')
        key = literal
        advance()
        if (token !== ':') fail('ColonExpected')
        advance()
      }
      const child = value(depth + 1)
      node.children[key] ??= child
      node.value[key] = child.value
    }
    advance()
    return node
  }
  advance()
  if (token === 'end') return
  const root = value(0)
  if (token !== 'end') fail('EndOfFileExpected')
  return root
}

function validate(source, cwd) {
  const directory = dirname(source.filePath)
  const fail = (path, message) => invalid(source, path, message)
  function object(value, path, keys) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail(path, 'Expected an object')
    if (keys) {
      for (const key of Object.keys(value)) {
        if (!keys.includes(key)) fail([...path, key], 'Unknown property "' + key + '"')
      }
    }
    return value
  }
  function string(value, path) {
    if (typeof value !== 'string') fail(path, 'Expected a string')
    return value
  }
  function bool(value, path) {
    if (typeof value !== 'boolean') fail(path, 'Expected a boolean')
    return value
  }
  function numeric(value, path) {
    if (!Number.isFinite(value)) fail(path, 'Expected a number')
    return value
  }
  function strings(value, path) {
    if (!Array.isArray(value)) fail(path, 'Expected an array of strings')
    return value.map((item, index) => string(item, [...path, index]))
  }
  const oneOf = (...choices) => (value, path) => {
    if (!choices.includes(string(value, path))) fail(path, 'Expected one of: ' + choices.join(', '))
    return value
  }
  const filename = (value, path) => resolve(directory, string(value, path))
  const globs = (value, path) => strings(value, path).map(pattern =>
    relative(cwd, resolve(directory, pattern)).split(sep).join('/'))
  const optional = (value, path, check) => value === undefined ? undefined : check(value, path)
  function fields(value, path, schema) {
    const keys = Object.keys(schema), result = {}
    object(value, path, keys)
    for (const key of keys) {
      if (value[key] !== undefined) result[key] = schema[key](value[key], [...path, key])
    }
    return result
  }

  function assets(value, path) {
    const keys = ['allowFiles', 'basePath', 'rootDir', 'allowPackages', 'denyFiles', 'mounts', 'files']
    if (basename(source.filePath) === 'plasma.json') {
      if (source.transforms) keys.push('target', 'minify', 'scripts', 'fingerprint', 'sourceMaps', 'sourceMapSourcePaths')
      keys.push('packageWorkspace', 'allowPackageMounts', 'allowPackageLinks', 'virtualStore', 'virtualStoreRoot')
    }
    object(value, path, keys)
    const result = {
      allowFiles: strings(value.allowFiles, ['assets', 'allowFiles']),
      basePath: string(value.basePath, ['assets', 'basePath']),
      rootDir: optional(value.rootDir, ['assets', 'rootDir'], filename) ?? directory
    }
    if (source.transforms) {
      for (const key of ['target','minify','scripts','fingerprint','sourceMaps','sourceMapSourcePaths']) {
        if (Object.hasOwn(value,key)) result[key]=value[key]
      }
    }
    if (Object.hasOwn(value, 'allowPackageLinks')) {
      result.allowPackageLinks = bool(value.allowPackageLinks, [...path, 'allowPackageLinks'])
    }
    for (const key of ['packageWorkspace', 'virtualStore', 'virtualStoreRoot']) {
      if (!Object.hasOwn(value, key)) continue
      const at = [...path, key]
      const directory = string(value[key], at)
      // Never infer a trust boundary from the current directory. Generated
      // asset roots may not exist yet. Check physical ancestry at startup.
      if (!directory.isWellFormed() || directory.includes('\0') || !isAbsolute(directory) || resolve(directory) !== directory) {
        fail(at, 'Expected a canonical absolute directory path')
      }
      result[key] = directory
    }
    for (const key of ['allowPackages', 'allowPackageMounts', 'denyFiles']) {
      if (Object.hasOwn(value, key)) result[key] = strings(value[key], ['assets', key])
    }
    if (value.mounts !== undefined) {
      const mappings = object(value.mounts, ['assets', 'mounts'])
      result.mounts = Object.fromEntries(Object.entries(mappings).map(([key, dir]) =>
        [key, string(dir, ['assets', 'mounts', key])]))
    }
    if (value.files !== undefined) {
      const files = object(value.files, ['assets', 'files'], ['extensions'])
      result.files = { extensions: strings(files.extensions, ['assets', 'files', 'extensions']) }
    }
    return result
  }

  // Environment references stay declarative. No connection settings are
  // resolved or database clients opened by config discovery.
  function dbString(value, path) {
    if (typeof value === 'string') return value
    object(value, path, ['default', 'env'])
    const result = { env: string(value.env, [...path, 'env']) }
    if (value.default !== undefined) result.default = string(value.default, [...path, 'default'])
    return result
  }
  function adapter(value) {
    const path = ['db', 'adapter']
    if (value === undefined) fail(path, 'Expected an adapter configuration')
    object(value, path)
    const type = oneOf('sqlite', 'postgres', 'mysql')(value.type, [...path, 'type'])
    if (type === 'sqlite') {
      object(value, path, ['type', 'filename', 'foreignKeys', 'busyTimeout'])
      const busyTimeout = optional(value.busyTimeout, [...path, 'busyTimeout'], numeric)
      if (busyTimeout < 0) fail([...path, 'busyTimeout'], 'Expected a non-negative number')
      return {
        type, filename: dbString(value.filename, [...path, 'filename']),
        foreignKeys: optional(value.foreignKeys, [...path, 'foreignKeys'], bool), busyTimeout
      }
    }
    const keys = type === 'postgres'
      ? ['connectionString', 'maintenanceDatabase', 'template']
      : ['uri', 'characterSet', 'collation']
    object(value, path, ['type', ...keys])
    const [key, ...options] = keys
    const result = { type, [key]: dbString(value[key], [...path, key]) }
    for (const option of options) result[option] = optional(value[option], [...path, option], string)
    return result
  }
  function db(value, path) {
    object(value, path, ['adapter', 'migrations', 'seed'])
    const result = { adapter: adapter(value.adapter) }
    if (value.migrations !== undefined) {
      const at = ['db', 'migrations']
      const { directory, journalTable } = object(value.migrations, at, ['directory', 'journalTable'])
      result.migrations = {
        directory: filename(directory, [...at, 'directory']),
        journalTable: optional(journalTable, [...at, 'journalTable'], string)
      }
    }
    if (value.seed !== undefined) result.seed = filename(value.seed, ['db', 'seed'])
    return result
  }

  function only(pattern, index) {
    let end = 0
    if (pattern.startsWith('/')) {
      for (let i = 1; i < pattern.length; i++) {
        if (pattern[i] === '\\') i++
        else if (pattern[i] === '/') end = i
      }
    }
    try { new RegExp(end ? pattern.slice(1, end) : pattern, end ? pattern.slice(end + 1) : 'i') }
    catch (error) { fail(['test', 'only', index], 'Expected a valid JavaScript regular expression: ' + error.message) }
  }
  function test(value, path) {
    const patterns = ['browserFiles', 'e2eFiles', 'exclude', 'files']
    object(value, path, [...patterns, 'only', 'concurrency', 'pool', 'quiet', 'reporter', 'setup', 'type', 'watch', 'coverage', 'playwright'])
    const result = {}
    for (const key of patterns) if (value[key] !== undefined) result[key] = globs(value[key], ['test', key])
    const filters = optional(value.only, ['test', 'only'], strings)
    const concurrency = optional(value.concurrency, ['test', 'concurrency'], numeric)
    const setup = optional(value.setup, ['test', 'setup'], filename)
    if (filters) { filters.forEach(only); result.only = filters }
    if (concurrency !== undefined) {
      if (!Number.isInteger(concurrency) || concurrency < 1) fail(['test', 'concurrency'], 'Expected a positive integer')
      result.concurrency = concurrency
    }
    if (value.pool !== undefined) result.pool = oneOf('forks', 'threads')(value.pool, ['test', 'pool'])
    if (value.quiet !== undefined) result.quiet = bool(value.quiet, ['test', 'quiet'])
    if (value.reporter !== undefined) result.reporter = oneOf('spec', 'files', 'tap', 'dot')(value.reporter, ['test', 'reporter'])
    if (setup !== undefined) result.setup = setup
    if (value.type !== undefined) {
      if (!Array.isArray(value.type)) fail(['test', 'type'], 'Expected an array')
      const kind = oneOf('server', 'browser', 'e2e')
      result.type = value.type.map((item, index) => kind(item, ['test', 'type', index]))
    }
    if (value.watch !== undefined) result.watch = bool(value.watch, ['test', 'watch'])
    if (value.coverage !== undefined) result.coverage = fields(value.coverage, ['test', 'coverage'], {
      branches: numeric, dir: filename, enabled: bool, exclude: globs,
      functions: numeric, include: globs, lines: numeric, statements: numeric
    })
    if (value.playwright !== undefined) result.playwright = fields(value.playwright, ['test', 'playwright'], {
      configFile: filename, echo: bool, open: bool, projects: strings
    })
    return result
  }
  const result = fields(source.root.value, [], {
    $schema: string, assets, db, doctor: (value, path) => fields(value, path, { strict: bool }), test
  })
  delete result.$schema
  return result
}

async function candidate(directory) {
  for (const name of ['plasma.json', 'remix.json']) {
    const file = join(directory, name)
    try { await access(file); return file }
    catch (error) { if (error.code !== 'ENOENT') throw error }
  }
}

export async function findConfigPath(startDirectory) {
  for (let dir = resolve(startDirectory); ; dir = dirname(dir)) {
    const path = await candidate(dir)
    if (path || dir === dirname(dir)) return path
  }
}

async function inspect(filePath) {
  try {
    const info = await stat(filePath)
    if (info.isFile() || info.isDirectory()) return info
    throw new TypeError('Expected a Remix config file or directory: ' + filePath)
  } catch (error) {
    if (error.code === 'ENOENT') throw missing(filePath)
    throw error
  }
}

async function read(filePath, cwd, transforms=false) {
  let text
  try { text = await readFile(filePath, 'utf8') }
  catch (error) {
    if (error.code === 'ENOENT') throw missing(filePath)
    throw error
  }
  const source = { filePath, transforms, text: text.replace(/^\ufeff/, '') }
  source.root = parse(source)
  return source.root ? validate(source, cwd) : {}
}

export async function loadRemixConfig(cwd, configPath) {
  const path = configPath == null ? await candidate(resolve(cwd)) : resolve(cwd, configPath)
  if (!path) return {}
  await inspect(path)
  return read(path, cwd)
}

export async function loadConfig(from = process.cwd()) {
  const start = resolve(from instanceof URL ? fileURLToPath(from) : from)
  if ((await inspect(start)).isFile()) return read(start, dirname(start))
  const path = await findConfigPath(start)
  if (!path) return {}
  await inspect(path)
  return read(path, dirname(path))
}

export async function assetSettings(cwd,path) {
  await inspect(path)
  return read(path,cwd,true)
}
