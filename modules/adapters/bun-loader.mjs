// The Bun VM caches imports by identifier. Only changed modules and the
// importers between them and an acceptance boundary get a new identifier.
import { plugin, resolveSync } from 'bun'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// Resolve optional development tools in the supervised project.
const project = createRequire(resolve('package.json'))
const ts = project('typescript')
const MagicString = project('magic-string')
const {SourceMapConsumer, SourceMapGenerator} = project('source-map-js')
const namespace = 'plasma-hmr'
const url = path => pathToFileURL(path).href
const script = /\.[cm]?[jt]sx?$/
const key = Symbol.for('plasma.hmr.meta')

function resolveFrom(spec, parent) {
  if (spec.startsWith('file:')) return fileURLToPath(spec)
  if (parent instanceof URL || parent.startsWith('file:')) parent = fileURLToPath(parent)
  return resolveSync(spec, /[\\/]$/.test(parent) ? parent : dirname(parent))
}

// Compose as soon as a second map arrives. An invalid layer must reject
// the import before the next transform or the module itself can run.
function composeMaps(moduleUrl, previous, current) {
  const outer = new SourceMapConsumer(JSON.parse(current))
  const inner = new SourceMapConsumer(JSON.parse(previous))
  const merged = new SourceMapGenerator({file:moduleUrl})
  const refersToInput = source => new URL(source,moduleUrl).href === moduleUrl
  outer.eachMapping(segment => {
    const generated = {line:segment.generatedLine, column:segment.generatedColumn}
    let {source, originalLine:line, originalColumn:column, name} = segment
    if (source != null && line != null && column != null && refersToInput(source)) {
      const prior = inner.originalPositionFor({line,column})
      source = prior.source
      line = prior.line
      column = prior.column
      name = prior.name ?? name
    }
    // Keep explicit gaps so a preceding location cannot bleed into
    // generated code. Another source in the outer map stands on its own.
    if (source == null || line == null || column == null) merged.addMapping({generated})
    else merged.addMapping({generated,source,original:{line,column},name})
  })
  for (const layer of [inner,outer]) {
    for (const source of layer.sources) {
      if (layer === outer && refersToInput(source)) continue
      const content = layer.sourceContentFor(source,true)
      if (content != null) merged.setSourceContent(source,content)
    }
  }
  return merged.toString()
}

async function transforms(specs) {
  const pipeline = []
  for (const spec of specs) {
    // Preserve file URL queries in plugin identity and error messages.
    const file = spec.startsWith('file:') ? spec : url(resolveFrom(spec, resolve('package.json')))
    const fn = (await import(file)).default
    if (typeof fn !== 'function') throw TypeError('HMR transform '+file+' must have a default function export')
    pipeline.push({fn,file})
  }
  return async (source, moduleUrl) => {
    let map
    const context = {moduleUrl}
    for (const {fn,file} of pipeline) {
      const result = await fn(source, context)
      if (result === undefined) continue
      if (!result || typeof result !== 'object' || typeof result.code !== 'string' ||
          result.map != null && typeof result.map !== 'string') {
        throw TypeError('HMR transform '+file+' must return { code, map? } or undefined')
      }
      if (result.map) map = map ? composeMaps(moduleUrl,map,result.map) : result.map
      else if (source !== result.code) map = undefined
      source = result.code
    }
    if (!map) {
      const inline = /\/[/*]# sourceMappingURL=data:application\/json(?:;charset=[\w-]+)?;base64,([\w+/=]+)(?: \*\/)?\s*$/.exec(source)
      if (inline) map = Buffer.from(inline[1], 'base64').toString('utf8')
    }
    return {source,map}
  }
}

// Retain revision-specific mappings for exceptions from old closures. Build
// the high-resolution map only if a stack actually visits the revision.
function mapStackTraces() {
  const positions = new Map()
  const previous = Error.prepareStackTrace
  Error.prepareStackTrace = (error, stack) => {
    const frames = stack.map(frame => {
      const name = frame.getFileName()
      const locate = positions.get(name)
      if (!locate) return frame
      const line = frame.getLineNumber()
      const column = frame.getColumnNumber()
      if (!line || !column) return frame
      const point = locate(line, column - 1)
      if (!point) return frame
      const text = frame.toString().replace(name+':'+line+':'+column, point.file+':'+point.line+':'+point.column)
      return new Proxy(frame, {get(target, property) {
        switch (property) {
          case 'getFileName': case 'getScriptNameOrSourceURL': return () => point.file
          case 'getLineNumber': return () => point.line
          case 'getColumnNumber': return () => point.column
          case 'toString': case Symbol.toPrimitive: return () => text
          default: {
            const value = target[property]
            return typeof value === 'function' ? value.bind(target) : value
          }
        }
      }})
    })
    if (previous) return previous(error,frames)
    return [Error.prototype.toString.call(error), ...frames].join('\n    at ')
  }
  return (id, file, editor, map) => {
    let trace
    positions.set(id, (line, column) => {
      if (!trace) {
        const rewrite = new SourceMapConsumer(editor.generateMap({source:file, hires:true}))
        // A lone transform map stays lazy. Publish only a complete trace so
        // repeated reads cannot skip a failed map after the first exception.
        trace = map ? [rewrite,new SourceMapConsumer(JSON.parse(map))] : [rewrite]
        editor = map = undefined
      }
      let source = file
      for (const table of trace) {
        const original = table.originalPositionFor({line, column})
        if (original.line == null || original.column == null || original.source == null) return
        source = original.source
        line = original.line
        column = original.column
      }
      if (!isAbsolute(source)) {
        const location = new URL(source,url(file))
        source = location.protocol === 'file:' ? fileURLToPath(location) : location.href
      }
      return {file:source,line,column:column+1}
    })
  }
}

function isImportMeta(node) {
  return ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword && node.name.text === 'meta'
}

function parse(file, source, rewriteMeta) {
  let ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  // TypeScript diagnoses the valid constructor form "new import.meta.C()"
  // as a missing operand followed by an independent import.meta expression.
  // Reparse just those operands as equal-width identifiers so offsets and
  // constructor semantics survive. Keep all other syntax checks, including
  // the error for "new import(specifier)".
  if (ast.parseDiagnostics.some(item => item.code === 1109)) {
    const starts = new Set(ast.parseDiagnostics.filter(item => item.code === 1109).map(item => item.start))
    const pieces = []
    let end = 0
    function recover(node) {
      if (isImportMeta(node)) {
        const start = node.getStart(ast)
        if (starts.has(start) && ts.findPrecedingToken(start,ast)?.kind === ts.SyntaxKind.NewKeyword) {
          pieces.push(source.slice(end,start), '_'.repeat(node.end-start))
          rewriteMeta?.(start,node.end)
          end = node.end
        }
      }
      ts.forEachChild(node,recover)
    }
    recover(ast)
    if (end) {
      pieces.push(source.slice(end))
      ast = ts.createSourceFile(file,pieces.join(''),ts.ScriptTarget.Latest,true)
    }
  }
  if (ast.parseDiagnostics.length) {
    throw SyntaxError(file+': '+ts.flattenDiagnosticMessageText(ast.parseDiagnostics[0].messageText,'\n'))
  }
  return ast
}

// Package scope lasts for a worker generation. An empty manifest stops
// inheritance, and a dependency cannot inherit its caller's package type.
const scopes = new Map()
function packageType(dir) {
  if (!scopes.has(dir)) {
    let type
    try {
      const pkg = JSON.parse(readFileSync(resolve(dir,'package.json'),'utf8'))
      if (pkg?.type === 'module' || pkg?.type === 'commonjs') type = pkg.type
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      const parent = dirname(dir)
      if (dir !== parent && basename(dir) !== 'node_modules') type = packageType(parent)
    }
    scopes.set(dir,type)
  }
  return scopes.get(dir)
}

const commonNames = new Set(['module','exports','require','__dirname','__filename'])
function freeNames(ast, references, declarations) {
  // Only ambiguous bindings need a scope lookup. Isolate it to this source
  // file so a format check never resolves imports or reads a declaration lib.
  let checker
  const result = new Set()
  for (const node of references) {
    if (declarations.has(node.text)) {
      if (!checker) {
        const options = {allowJs:true,noResolve:true,noLib:true,types:[]}
        const host = {...ts.createCompilerHost(options),readFile:()=>undefined,
          fileExists:file=>file===ast.fileName,getSourceFile:file=>file===ast.fileName?ast:undefined}
        checker = ts.createProgram([ast.fileName],options,host).getTypeChecker()
      }
      const value = ts.isShorthandPropertyAssignment(node.parent)
        ? checker.getShorthandAssignmentValueSymbol(node.parent) : checker.getSymbolAtLocation(node)
      // Type-only namespaces still introduce a lexical namespace binding.
      const symbol = value ?? checker.resolveName(node.text,node,ts.SymbolFlags.Namespace,false)
      if (symbol?.declarations?.some(d => !ts.isIdentifier(d) && !(d.flags & ts.NodeFlags.Ambient))) continue
    }
    result.add(node.text)
  }
  return result
}

function truthiness(node) {
  switch (node.kind) {
    case ts.SyntaxKind.TrueKeyword: return true
    case ts.SyntaxKind.FalseKeyword: case ts.SyntaxKind.NullKeyword: return false
    case ts.SyntaxKind.StringLiteral: return !!node.text
    case ts.SyntaxKind.NumericLiteral: return !!Number(node.text)
    case ts.SyntaxKind.BigIntLiteral: return !!Number(node.text.slice(0,-1))
    case ts.SyntaxKind.RegularExpressionLiteral: return true
  }
}

function isESModule(file, source) {
  const scope = /\.m[jt]s$/.test(file) ? 'module' : /\.c[jt]s$/.test(file) ? 'commonjs' : packageType(dirname(file))
  // Ordinary ES modules need only the parser pass that applies transforms.
  if (scope === 'module' && !source.includes('\\u') && !/\b(?:module|exports|return|this|with|require)\b|\bexport\s*=/.test(source)) return true
  const ast = parse(file,source)
  if (ast.statements.some(s => ts.isExportDeclaration(s) ||
      ts.isExportAssignment(s) && !s.isExportEquals ||
      s.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword))) return true
  let asyncModule = false, native = false, topThis = false
  let moduleSyntax = ast.statements.some(ts.isImportDeclaration)
  const references = [], declarations = new Set()
  // A type query still names a value. For typeof module.exports the
  // reference is the root identifier, never the property on the right.
  function queryNames(node, inFunction, bindsThis) {
    // TypeScript classifies a class base and a generic instantiation as
    // type nodes. Their expressions (unlike implements or interface bases)
    // are evaluated. Computed type keys also contain value references.
    if (ts.isComputedPropertyName(node)) {
      visit(node.expression,inFunction,bindsThis)
      return
    }
    if (ts.isExpressionWithTypeArguments(node)) {
      const clause = node.parent
      if (!ts.isHeritageClause(clause) ||
          clause.token === ts.SyntaxKind.ExtendsKeyword && ts.isClassLike(clause.parent)) {
        visit(node.expression,inFunction,bindsThis)
      }
      for (const arg of node.typeArguments ?? []) queryNames(arg,inFunction,bindsThis)
      return
    }
    if (ts.isTypeQueryNode(node)) {
      let name = node.exprName
      while (ts.isQualifiedName(name)) name = name.left
      if (ts.isIdentifier(name)) {
        if (commonNames.has(name.text)) references.push(name)
        if (name.text === 'this' && !bindsThis) topThis = true
      }
    }
    ts.forEachChild(node,child => queryNames(child,inFunction,bindsThis))
  }
  function visit(node, inFunction, bindsThis, dead = false) {
    // A JSX tag (including a dotted tag) is a name, not a variable
    // reference. Continue visiting attribute values and children.
    if (node.parent?.tagName === node || ts.isJsxNamespacedName(node)) return
    if (ts.isTypeNode(node)) {
      if (!dead && !ts.isPropertyDeclaration(node.parent)) queryNames(node,inFunction,bindsThis)
      return
    }
    const awaits = !inFunction && (ts.isAwaitExpression(node) || ts.isForOfStatement(node) && node.awaitModifier)
    // Even an unreachable branch can contain module syntax or hoist a
    // binding. Only live references select a CommonJS wrapper.
    // Only a live for-await loop forces ESM. An await expression or
    // import.meta still contributes module syntax in an unreachable arm.
    if (awaits && ts.isAwaitExpression(node) || isImportMeta(node)) moduleSyntax = true
    if (ts.isIdentifier(node) && commonNames.has(node.text)) {
      const parent = node.parent
      if (ts.isDeclarationName(node) && !ts.isShorthandPropertyAssignment(parent)) declarations.add(node.text)
      else if (!dead && !(ts.isPropertyAccessExpression(parent) && node === parent.name) &&
          !((ts.isBindingElement(parent) || ts.isImportSpecifier(parent)) && node === parent.propertyName) &&
          !ts.isLabeledStatement(parent) && !ts.isBreakStatement(parent) && !ts.isContinueStatement(parent)) {
        references.push(node)
      }
    }
    if (dead) {
      if (ts.isFunctionLike(node)) inFunction = true
      ts.forEachChild(node,child => visit(child,inFunction,bindsThis,true))
      return
    }
    if (ts.isIfStatement(node) || ts.isConditionalExpression(node)) {
      const value = truthiness(node.expression ?? node.condition)
      if (value !== undefined) {
        const yes = ts.isIfStatement(node) ? node.thenStatement : node.whenTrue
        const no = ts.isIfStatement(node) ? node.elseStatement : node.whenFalse
        visit(yes,inFunction,bindsThis,!value)
        if (no) visit(no,inFunction,bindsThis,value)
        return
      }
    }
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind
      const value = truthiness(node.left)
      if (value !== undefined && (
          op === ts.SyntaxKind.AmpersandAmpersandToken && !value ||
          op === ts.SyntaxKind.BarBarToken && value ||
          op === ts.SyntaxKind.QuestionQuestionToken && node.left.kind !== ts.SyntaxKind.NullKeyword)) {
        visit(node.right,inFunction,bindsThis,true)
        return
      }
    }
    if (awaits) asyncModule = true
    if (ts.isWithStatement(node) || ts.isReturnStatement(node) && !inFunction ||
        node.parent === ast && (
          ts.isImportEqualsDeclaration(node) && !node.isTypeOnly && ts.isExternalModuleReference(node.moduleReference) ||
          ts.isExportAssignment(node) && node.isExportEquals)) native = true
    if (node.kind === ts.SyntaxKind.ThisKeyword && !bindsThis) topThis = true
    if (ts.isFunctionLike(node)) {
      // Computed method names run outside the body, with the enclosing
      // function's this and await context.
      ts.forEachChild(node,child => {
        if (child === node.name) visit(child,inFunction,bindsThis)
        else visit(child,true,bindsThis || !ts.isArrowFunction(node))
      })
      return
    }
    if (ts.isClassStaticBlockDeclaration(node)) bindsThis = true
    ts.forEachChild(node,child => visit(child,inFunction,
      bindsThis || ts.isPropertyDeclaration(node) && child === node.initializer))
  }
  visit(ast,false,false)
  if (asyncModule) return true
  if (native || topThis && !moduleSyntax) return false
  const names = freeNames(ast,references,declarations)
  if (names.has('module') || names.has('exports')) return false
  if (scope === 'module') return true
  if (scope === 'commonjs') return moduleSyntax
  if (ast.statements.some(s=>ts.isImportDeclaration(s) && !s.importClause?.isTypeOnly)) return true
  if (names.size) return false
  for (const statement of ast.statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) break
    if (statement.expression.getText(ast).slice(1,-1) === 'use strict') return false
  }
  return true
}

// Recompute the declared boundaries on each evaluation. Calls through
// aliases are deliberately outside the statically analysable contract.
function analyseAccept(node, boundary) {
  const call = node.expression
  if (!ts.isPropertyAccessExpression(call) || call.name.text !== 'accept') return
  const hot = call.expression
  if (!ts.isPropertyAccessExpression(hot) || hot.name.text !== 'hot' || !isImportMeta(hot.expression)) return
  const arg = node.arguments[0]
  if (!arg || ts.isArrowFunction(arg) || ts.isFunctionExpression(arg) ||
      ts.isIdentifier(arg) && arg.text === 'undefined') {
    boundary.self = true
    return
  }
  if (ts.isStringLiteral(arg)) {
    boundary.deps.add(arg.text)
    return
  }
  if (ts.isArrayLiteralExpression(arg) && arg.elements.every(ts.isStringLiteral)) {
    for (const item of arg.elements) boundary.deps.add(item.text)
    return
  }
  throw TypeError('import.meta.hot.accept() can only accept a callback, a string literal, or an array of string literals.')
}

export async function install({entry, transforms:specs}, host) {
  const transform = await transforms(specs)
  const register = mapStackTraces()
  const revisions = new Map()
  const managed = new Map()
  const native = new Set()
  const boundaries = new Map()
  let resolving = false
  const excluded = new Set(['bun-hmr-runtime.mjs','node-hmr-runtime.mjs','hmr-channel.mjs'].map(name => fileURLToPath(new URL(name,import.meta.url))))

  function dependency(spec, file) {
    const previous = resolving
    resolving = true
    try { return resolveFrom(spec,file) }
    catch (error) {
      if (/^\.{1,2}\//.test(spec) && typeof file === 'string') host.missing(resolve(dirname(file),spec))
      throw error
    } finally {resolving = previous}
  }
  function markNative(file) {
    // A require cache hit will not report the file's children again.
    // On eviction, discard its old edges before the fresh evaluation.
    if (!native.has(file) || !project.cache[file]?.loaded) host.reset(file)
    native.add(file)
  }
  function identify(file, parent) {
    if (!isAbsolute(file) || excluded.has(file)) return file
    host.track(file,parent)
    if (!managed.has(file)) managed.set(file,script.test(file) && isESModule(file,readFileSync(file,'utf8')))
    if (!managed.get(file)) {
      markNative(file)
      return file
    }
    return namespace+':'+file+'?v='+(revisions.get(file) ?? 0)
  }
  function link(spec, file) {
    return identify(dependency(spec,file),file)
  }
  globalThis[key] = (file, env) => ({
    env, url:url(file), main:file === entry, file:basename(file), path:file,
    filename:file, dir:dirname(file), dirname:dirname(file), require:createRequire(file),
    resolveSync:(spec,parent=file) => dependency(spec,parent),
    resolve(spec,parent=file) {
      const target = dependency(spec,parent)
      return isAbsolute(target) ? url(target) : target
    },
    hot:host.context(file, url(file), spec => dependency(spec,file), boundaries.get(file)),
    // Dynamic import uses ToString, which rejects symbols. Keep that
    // conversion inside the async function so errors reject the promise.
    async load(spec, options) { return import(link(`${spec}`,file),options) }
  })

  async function load({path:id}) {
    const file = id.slice(0, id.lastIndexOf('?v='))
    if (!managed.get(file)) throw Error('Unknown development module '+file)
    host.reset(file)
    const {source,map} = await transform(await Bun.file(file).text(),url(file))
    const editor = new MagicString(source)
    const shebang = ts.getShebang(source)
    if (shebang) editor.remove(0,shebang.length)
    let local = '__plasmaMeta'
    while (source.includes(local)) local += '_'
    const ast = parse(file,source,(start,end)=>editor.overwrite(start,end,local))
    const boundary = {self:false, deps:new Set()}
    // The static scan is enabled by an exact spelling anywhere in the
    // transformed module. The runtime import.meta object is always present.
    const analyse = source.includes('import.meta.hot',shebang?.length ?? 0)
    editor.prepend('const '+local+'=globalThis[Symbol.for("plasma.hmr.meta")]('+JSON.stringify(file)+',import.meta.env);\n')
    function visit(node) {
      if (isImportMeta(node)) {
        editor.overwrite(node.getStart(ast),node.end,local)
      } else if (ts.isCallExpression(node)) {
        if (node.expression.kind === ts.SyntaxKind.ImportKeyword)
          editor.overwrite(node.expression.getStart(ast), node.expression.end, local+'.load')
        else if (analyse) analyseAccept(node,boundary)
      } else if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
          !node.isTypeOnly && !node.importClause?.isTypeOnly && node.moduleSpecifier) {
        const spec = node.moduleSpecifier
        const target = link(spec.text,file)
        if (target !== spec.text) editor.overwrite(spec.getStart(ast),spec.end,JSON.stringify(target))
      }
      ts.forEachChild(node, visit)
    }
    visit(ast)
    boundaries.set(file,boundary)
    register(namespace+':'+id,file,editor,map)
    return {contents:editor.toString(), loader:file.endsWith('x') ? 'tsx' : 'ts'}
  }
  await plugin({name:namespace,setup(builder) {
    // A managed ES module can also call import.meta.require or createRequire.
    // Observe its native dependencies without taking over Bun's cache. Avoid
    // tracing the loader's own lookups, including import.meta.resolve.
    builder.onResolve({namespace:'file',filter:/.*/}, ({path,importer}) => {
      if (resolving || !native.has(importer) && !managed.has(importer)) return
      const child = dependency(path,importer)
      if (isAbsolute(child) && !excluded.has(child)) {
        host.track(child,importer)
        markNative(child)
      }
    })
    builder.onResolve({namespace,filter:/.*/}, ({path}) => ({namespace,path}))
    builder.onLoad({namespace,filter:/.*/}, load)
  }})
  return {
    isNative(file) { return native.has(file) },
    importModule(file) { return import(identify(file)) },
    invalidate(files,version) {
      for (const file of files) {
        revisions.set(file,version)
        managed.delete(file)
      }
    }
  }
}
