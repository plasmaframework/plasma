import {readFileSync,statSync,lstatSync} from 'node:fs'
import picomatch from 'picomatch'
import MagicString from 'magic-string'
import {transformSync} from 'oxc-transform'
import {parseSync,visitorKeys} from 'oxc-parser'
import {analyze} from '@typescript-eslint/scope-manager'
import {ResolverFactory} from 'oxc-resolver'
import {minifySync} from 'oxc-minify'
import {transform as style} from 'lightningcss'
import {getTsconfig} from 'get-tsconfig'
import {SourceMapConsumer,SourceMapGenerator} from 'source-map-js'
import {dirname,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {loaderChain,compilationError} from './asset-errors.js'

const conditions=['browser','import','module','default']
const remote=value=>/^(?:https?:\/\/|data:|blob:)/.test(value)
const scripts='application/javascript; charset=utf-8'
const fail=(stage,path,error)=>compilationError('TRANSFORM_FAILED','Failed to '+stage+' '+path+'. '+error.message,stage.endsWith('style')?error:undefined)

async function stylesheet({record,read,config:{options},lookup,emit,ancestors}){
  const filename=record.filePath
  const targets={}
  for(const [name,version] of Object.entries(options.target)){
    if(name==='es')continue
    const [a,b=0,c=0]=version.split('.').map(Number)
    targets[name==='ios'?'ios_saf':name]=(a<<16)|(b<<8)|c
  }
  const code=Buffer.from(await read())
  let output
  try{
    output=style({filename,code,targets,minify:options.minify,sourceMap:!!options.sourceMaps,
      analyzeDependencies:{preserveImports:true}})
  }catch(error){throw fail('transform style',filename,error)}
  const source=output.code.toString(),edited=new MagicString(source)
  const imports=[],files=[],handled=new Set()
  for(const dependency of output.dependencies){
    const {url,placeholder}=dependency
    if(handled.has(placeholder))continue
    handled.add(placeholder)
    let href=url
    if(!remote(url)&&!url.startsWith('/')&&!url.startsWith('#')){
      const [,name,suffix]=/^([^?#]*)(.*)$/.exec(url)
      const isImport=dependency.type==='import'
      const child=importFile(url,filename,resolve(dirname(filename),decodeURIComponent(name)),lookup,isImport?'style':'url')
      const [query,fragment]=suffix.split(/(?=#)/,2)
      const params=new URLSearchParams(query)
      const chain=isImport?[]:params.getAll('transform')
      let extra=suffix
      if(chain.length){
        params.delete('transform')
        extra=(params.size?'?'+params:'')+(fragment??'')
      }
      const emitted=await emit(child,chain,ancestors)
      if(isImport)imports.push({kind:'static',record:child,emitted})
      else files.push(child.filePath)
      const time=lookup.timestamps.get(child.filePath)
      const target=time!==undefined?emitted.href+'?t='+time:emitted.href
      href=target+(extra.startsWith('?')&&target.includes('?')?'&'+extra.slice(1):extra)
    }
    for(let i=source.indexOf(placeholder);i!==-1;i=source.indexOf(placeholder,i+placeholder.length)){
      edited.overwrite(i,i+placeholder.length,href)
    }
  }
  let body=edited.toString(),map
  if(output.map){
    map=JSON.parse(output.map.toString())
    map.sources=[options.sourceMapSourcePaths==='url'?record.url:filename]
    if(handled.size)map=chainMap(map,edited.generateMap({hires:true}))
    if(options.sourceMaps==='inline'){
      body+='\n/*# sourceMappingURL=data:application/json;base64,'+Buffer.from(JSON.stringify(map)).toString('base64')+' */'
    }
  }
  return {body,type:'text/css; charset=utf-8',imports,files,map}
}

function scriptTarget(target){
  const entries=Object.entries(target).map(([key,value])=>key+value)
  return entries.length?entries:'esnext'
}

function unresolved(name,path,kind='script'){
  const text=kind==='url'?'url('+JSON.stringify(name)+')':'import '+JSON.stringify(name)
  const help=kind==='script'?' Ensure it resolves to a file within a configured asset server mount, or mark it as external.':''
  return compilationError(kind==='url'?'URL_RESOLUTION_FAILED':'IMPORT_RESOLUTION_FAILED',
    'Failed to resolve '+text+' in '+path+'.'+help)
}

function importFile(spec,path,file,lookup,kind='script'){
  const url=kind==='url',hot=kind==='hot'
  const target=lookup.type(file)
  const intro=(url?'URL':hot?'Accepted HMR dependency':'Import')+' "'+spec+'" in '+path+', resolved to "'+file+'", '
  if(kind==='style'&&target!=='style')throw unresolved(spec,path,kind)
  if(url&&target!=='file')throw compilationError('URL_NOT_SUPPORTED',intro+
    'is not a supported file asset. Add the file extension to files.extensions to serve this asset.')
  if(!url&&kind!=='style'&&target!=='script')throw compilationError('IMPORT_NOT_SUPPORTED',intro+
    'is not a supported script file. Supported extensions are .ts, .tsx, .js, .jsx, .mts, .mjs.')
  try{return lookup.requireFile(file)}
  catch(error){
    if(error.code==='FILE_NOT_ALLOWED'){
      const message=hot?'allow/deny configuration. Add a matching allow rule for this file path, remove a conflicting deny rule for this file path, or mark this import as external.':
        'access configuration. Add a matching allowFiles or allowPackages rule, '+
        (url?'or remove a conflicting denyFiles rule.':'remove a conflicting denyFiles rule, or mark this import as external.')
      throw compilationError(url?'URL_NOT_ALLOWED':'IMPORT_NOT_ALLOWED',intro+'is not allowed by the asset server '+message)
    }
    if(error.code==='FILE_OUTSIDE_MOUNTS'){
      throw compilationError(url?'URL_OUTSIDE_MOUNTS':'IMPORT_OUTSIDE_MOUNTS',intro+
        'is outside all configured mounts. Add a matching mount for this file path'+(url?'.':', or mark this import as external.'))
    }
    if(error.code==='FILE_NOT_FOUND')throw unresolved(spec,path,kind==='hot'?'script':kind)
    throw error
  }
}

// Read string-valued imports and explicit hot.accept arguments from the
// emitted syntax tree. Comments and string contents never grant a file.
function importsOf(parsed,hot={}){
  const specs=new Map()
  function add(spec,kind,statement,accept){
    if(typeof spec!=='string')return
    const old=specs.get(spec)
    if(!old)specs.set(spec,{spec,kind,statement,accepted:[],tokens:[]})
    else if(kind==='static')old.statement=undefined
    if(accept)specs.get(spec).accepted.push(accept)
    if(statement?.moduleRequest)specs.get(spec).tokens.push(statement.moduleRequest)
  }
  for(const stmt of parsed.module.staticImports)add(stmt.moduleRequest.value,'static',stmt)
  for(const stmt of parsed.module.staticExports){
    const requests=new Map()
    for(const entry of stmt.entries)if(entry.moduleRequest)requests.set(entry.moduleRequest.start,entry)
    for(const entry of requests.values())add(entry.moduleRequest.value,'static',{moduleRequest:entry.moduleRequest})
  }
  if(parsed.module.dynamicImports.length||parsed.module.importMetas.length){
    const pending=[parsed.program]
    while(pending.length){
      const node=pending.pop()
      if(node.type==='ImportExpression'){
        const value=node.source.value??(node.source.quasis?.length===1?node.source.quasis[0].value.cooked:undefined)
        add(value,'dynamic',{moduleRequest:node.source})
      }
      if(node.type==='MemberExpression'&&!node.computed&&node.property.name==='hot'&&
        node.object.type==='MetaProperty'&&node.object.meta.name==='import')hot.used=true
      if(node.type==='CallExpression'&&!node.callee?.computed&&node.callee?.property?.name==='accept'){
        const owner=node.callee.object
        if(!owner?.computed&&owner?.property?.name==='hot'&&owner.object?.type==='MetaProperty'&&owner.object.meta?.name==='import'){
          const arg=node.arguments[0]
          if(typeof arg?.value!=='string'&&arg?.type!=='ArrayExpression')hot.self=true
          else for(const item of arg?.elements??[arg]){
            if(item)add(item.value,'hot',undefined,{start:item.start,end:item.end})
          }
        }
      }
      for(const part of Object.values(node)){
        if(Array.isArray(part)){
          for(let i=part.length-1;i>=0;i--)if(part[i]?.type)pending.push(part[i])
        }else if(part?.type)pending.push(part)
      }
    }
  }
  return specs.values()
}

function moduleResolver(file,auto=false){
  const config=auto?null:getTsconfig(file)
  return new ResolverFactory({tsconfig:auto?'auto':config?{configFile:config.path}:undefined,conditionNames:conditions,mainFields:['browser','module','main'],
    extensions:['.ts','.tsx','.js','.jsx','.mts','.mjs'],symlinks:false,
    extensionAlias:{'.js':['.ts','.tsx','.js','.jsx'],'.mjs':['.mts','.mjs'],'.jsx':['.tsx','.jsx']}})
}

export function hotImporter(lookup,name){
  const host=resolve(lookup.root,'package.json')
  const {path}=moduleResolver(host).sync(lookup.root,name)
  if(!path)throw unresolved(name,host)
  if(lookup.type(path)!=='script')throw compilationError('FILE_NOT_FOUND','File not found: '+path)
  return lookup.requireFile(path)
}

function dependencies(code,record,lookup,options,hot){
  const parsed=parseSync(record.filePath,code,{lang:'js',sourceType:'module'})
  if(parsed.errors.length)throw fail('parse script',record.filePath,parsed.errors[0])
  const resolver=moduleResolver(record.filePath)
  const fileResolver=moduleResolver(record.filePath,true)
  const results=[]
  for(const item of importsOf(parsed,hot)){
    const local=authored.test(item.spec)
    const spec=local?'@'+item.spec.slice(1):item.spec
    if(remote(spec)||options.scripts.external.includes(spec)){hot.external=true;continue}
    const generated=!local&&runtime.test(spec)
    const resolved=generated&&lookup.helpers?
      new ResolverFactory({conditionNames:conditions}).sync(lookup.helpers,spec):
      fileResolver.resolveFileSync(record.filePath,spec)
    if(!resolved.path)throw unresolved(spec,record.filePath)
    const file=resolved.path.replaceAll('\\','/')
    if(!statSync(file,{throwIfNoEntry:false})&&/[?#]/.test(spec)){
      throw compilationError('IMPORT_NOT_SUPPORTED','Cannot import a file with an unresolved query or fragment: '+spec)
    }
    // An import map scope may climb to a parent only while that same
    // specifier resolves to the same file within this mount.
    let scope
    if(!/^\.{1,2}\//.test(spec)&&!spec.startsWith('/')){
      let directory=dirname(record.filePath)
      let current=lookup.mount(directory)
      while(current){
        scope=current.url.replace(/\/?$/,'/')
        const parent=dirname(directory)
        if(parent===directory)break
        current=lookup.mount(parent)
        if(!current||generated||moduleResolver(parent).sync(parent,spec).path!==resolved.path)break
        directory=parent
      }
    }
    results.push({...item,spec,authored:local,file,scope,generated})
  }
  return results.map(item=>{
    const child=importFile(item.spec,record.filePath,item.file,lookup,item.kind)
    if(item.scope&&!item.generated&&resolver.sync(dirname(record.filePath),item.spec).path?.replaceAll('\\','/')!==item.file){
      throw compilationError('IMPORT_RESOLUTION_NOT_DIRECTORY_UNIFORM','Cannot determine a directory-wide resolution of '+item.spec)
    }
    return {...item,record:child}
  })
}

function mayRun(patterns,name){
  if(patterns===false)return false
  if(!Array.isArray(patterns)||patterns.some(v=>typeof v!=='string'))return true
  return patterns.some(pattern=>{
    try{
      const rule=pattern.startsWith('./')?pattern.slice(2):pattern
      return picomatch(rule,{dot:true,basename:!pattern.replaceAll('\\','/').includes('/')})(name)
    }catch{return true}
  })
}

function pureOwner(file,lookup){
  let pkg=lookup.packages.find(p=>file.startsWith(p.path+'/'))
  if(!pkg){
    for(let path=dirname(file);path.startsWith(lookup.root+'/')||path===lookup.root;path=dirname(path)){
      const manifest=path+'/package.json'
      const info=lstatSync(manifest,{throwIfNoEntry:false})
      if(info){
        if(!info.isFile()||info.size>1<<20)return
        try{pkg={path,data:JSON.parse(readFileSync(manifest,'utf8'))}}catch{return}
        break
      }
      if(path===lookup.root)break
    }
  }
  if(!pkg||mayRun(pkg.data.sideEffects,file.slice(pkg.path.length+1)))return
  return pkg
}

// Record only bindings that can be followed without evaluating a module.
// Use the already transformed, resolved graph. A barrel hidden in the browser
// remains in the compiler graph for access checks, diagnostics and hot edits.
function forwarded(file,code,edges){
  if(!code.includes('export'))return
  const {program}=parseSync(file,code,{sourceType:'module',lang:'js'})
  const imports=new Map(),exports=new Map()
  const link=(node,name)=>{
    const edge=edges.find(item=>item.spec===node.source.value)
    if(edge&&name)return {record:edge.record,name}
  }
  for(const node of program.body){
    if(node.type==='ImportDeclaration'){
      if(!node.specifiers.length)return
      for(const binding of node.specifiers){
        if(binding.type!=='ImportSpecifier')return
        imports.set(binding.local.name,link(node,binding.imported.name))
      }
    }else if(node.type!=='ExportAllDeclaration'&&
      (node.type!=='ExportNamedDeclaration'||node.declaration))return
  }
  for(const node of program.body){
    if(node.type!=='ExportNamedDeclaration')continue
    for(const pair of node.specifiers){
      const name=pair.local?.name
      const edge=node.source?link(node,name):imports.get(name)
      if(edge&&pair.exported?.name)exports.set(pair.exported.name,edge)
    }
  }
  if(exports.size)return exports
}

function followBindings(item,graph){
  const stmt=item.statement
  if(!stmt?.entries?.length||item.authored||item.generated)return
  const rows=new Map()
  for(const entry of stmt.entries){
    if(entry.importName.kind!=='Name')return
    let record=item.record,name=entry.importName.name
    const path=new Set()
    for(;;){
      if(path.has(record.url))return
      path.add(record.url)
      const next=graph.get(record.url)?.links?.get(name)
      if(!next)break
      record=next.record
      name=next.name
    }
    if(record===item.record)return
    if(!rows.has(record.url))rows.set(record.url,{record,names:[]})
    rows.get(record.url).names.push({...entry,original:name})
  }

  // Keep declaration order from the exporting modules, even when the
  // consumer requests their names in a different order.
  const pending=[item.record.url],seen=new Set(),ordered=[]
  while(pending.length){
    const url=pending.pop()
    if(seen.has(url))continue
    seen.add(url)
    if(rows.has(url)){ordered.push(rows.get(url));continue}
    const child=graph.get(url)
    if(!child||!child.pure||child.externalImports)return
    for(let i=child.imports.length-1;i>=0;i--)pending.push(child.imports[i].record.url)
  }
  if(ordered.length===rows.size)return ordered
}

function declaration(stmt,rows,lookup){
  const positions=[]
  let text=''
  function add(value,from,name){
    positions.push({at:text.length,from,name})
    text+=value
  }
  for(const row of rows){
    if(text)text+='\n'
    text+='import { '
    for(const [index,binding] of row.names.entries()){
      if(index)text+=', '
      const {importName,localName,original}=binding
      add(original,importName.start,importName.name)
      if(original!==localName.value){
        text+=' as '
        add(localName.value,localName.start,localName.value)
      }
    }
    text+=' } from "'
    const stamp=lookup.timestamps.get(row.record.filePath)
    const url=stamp===undefined?row.record.url:row.record.url+'?t='+stamp
    add(JSON.stringify(url).slice(1,-1),stmt.moduleRequest.start+1)
    text+='";'
  }
  return {start:stmt.start,end:stmt.end,text,positions}
}

function rewriteImports(body,imports,lookup,map,graph){
  const edits=[],edges=[]
  const replace=(token,value)=>{
    // Dynamic imports and hot arguments own a literal expression. Static
    // specifiers retain the generated columns of the surrounding quotes.
    const literal=token.type!==undefined
    const quote=body[token.start]
    let content=JSON.stringify(value).slice(1,-1)
    if(quote==="'")content=content.replaceAll("'","\\'")
    if(quote==='`')content=content.replaceAll('`','\\`').replaceAll('${','\\${')
    edits.push(literal?{start:token.start,end:token.end,text:quote+content+quote}:
      {start:token.start+1,end:token.end-1,text:content})
  }
  for(const item of imports){
    for(const token of item.accepted)replace(token,item.record.url)
    const time=lookup.timestamps.get(item.record.filePath)
    const rewrite=item.authored||time!==undefined
    const direct=graph&&followBindings(item,graph)
    if(direct){
      edits.push(declaration(item.statement,direct,lookup))
      for(const {record} of direct)edges.push({record,spec:record.url,kind:'static'})
    }else{
      if(rewrite)for(const token of item.tokens)replace(token,time===undefined?item.spec:item.record.url+'?t='+time)
      edges.push(item)
    }
  }
  if(!edits.length)return {body,map,imports}
  const output=new MagicString(body),additions=[]
  let delta=0
  for(const {start,end,text,positions=[]} of edits.sort((a,b)=>a.start-b.start)){
    output.overwrite(start,end,text)
    for(const item of positions)additions.push({...item,at:item.at+start+delta})
    delta+=text.length-(end-start)
  }
  const result=output.toString()
  if(map){
    const coordinates=(text,offset)=>{
      const head=text.slice(0,offset)
      return {line:head.split('\n').length,column:offset-head.lastIndexOf('\n')-1}
    }
    const points=additions.map(({at,from,name})=>({
      generated:coordinates(result,at),original:coordinates(body,from),name
    }))
    map=chainMap(map,output.generateMap({hires:true}),points)
  }
  return {body:result,map,imports:edges}
}

function scriptOptions(file){
  const suffix=file.slice(file.lastIndexOf('.')+1).toLowerCase()
  const lang=suffix==='mjs'?'js':suffix==='mts'?'ts':suffix
  const compiler=getTsconfig(dirname(file))?.config.compilerOptions??{}
  const string=key=>typeof compiler[key]==='string'?compiler[key]:undefined
  const bool=key=>typeof compiler[key]==='boolean'?compiler[key]:undefined
  const pragma=string('jsxFactory'),pragmaFrag=string('jsxFragmentFactory')
  let jsx
  if(lang==='jsx'||lang==='tsx'){
    const mode=string('jsx')?.toLowerCase()
    if(mode==='react-native'||mode==='preserve')throw compilationError('TRANSFORM_FAILED',
      'Unsupported tsconfig compilerOptions.jsx = "'+mode+'" for '+file+'. Asset server must compile JSX to browser-runnable JavaScript.')
    jsx=mode==='react-jsx'||mode==='react-jsxdev' ? {runtime:'automatic',development:mode==='react-jsxdev',
      importSource:string('jsxImportSource')} : {runtime:'classic',pragma,pragmaFrag}
  }
  const legacy=bool('experimentalDecorators'),emitDecoratorMetadata=bool('emitDecoratorMetadata')
  const set=bool('useDefineForClassFields')===false
  return {lang,jsx,assumptions:set?{setPublicClassFields:true}:undefined,
    decorator:legacy||emitDecoratorMetadata?{legacy,emitDecoratorMetadata}:undefined,
    typescript:{jsxPragma:pragma,jsxPragmaFrag:pragmaFrag,allowNamespaces:bool('allowNamespaces'),
      removeClassFieldsWithoutInitializer:set||undefined}}
}

const runtime=/^@oxc-project\/runtime(?:$|\/)/
const authored=/^~oxc-project\/runtime(?:$|\/)/
function maskAuthored(file,source,lang){
  if(!source.includes('oxc-project'))return source
  const parsed=parseSync(file,source,{lang,sourceType:'module'})
  const edits=new MagicString(source)
  for(const item of importsOf(parsed)){
    if(!runtime.test(item.spec))continue
    for(const token of [...item.tokens,...item.accepted]){
      edits.overwrite(token.start,token.end,JSON.stringify('~'+item.spec.slice(1)))
    }
  }
  return edits.toString()
}

// Match the historical detector's two passes for projects comparing
// emitted source. The first pass examines author text before loaders.
// Host compilation is bounded and access checks are independent.
function commonJSHint(source){
  return /\brequire\s*[(.\[]/.test(source)||/\bexports\s*[.=\[]/.test(source)||
    /\bmodule\s*(?:\.\s*exports|\[\s*(['"`])exports\1\s*\])/.test(source)
}

function legacyBindings(scopes){
  // In the original analysis function-scoped vars also cover parameter
  // expressions. A switch shares one scope with its discriminant, and
  // static-block vars belong to the containing function or module.
  const declarations=new Map()
  for(const scope of scopes.scopes){
    for(const variable of scope.variables){
      if(!['require','exports','module'].includes(variable.name))continue
      const hoisted=variable.defs.some(def=>def.parent?.kind==='var')
      if(scope.type!=='switch'&&!hoisted)continue
      let owner=scope
      if(hoisted)while(owner.upper&&!['function','module'].includes(owner.type))owner=owner.upper
      const values=declarations.get(variable.name)??[]
      values.push(owner.block.range)
      declarations.set(variable.name,values)
    }
  }
  return identifier=>declarations.get(identifier.name)?.some(([start,end])=>
    start<=identifier.range[0]&&identifier.range[1]<=end)
}

// References which pass all lexical scopes are the only candidates.
// Parse the transformed programme so eliminated branches do not count.
function commonJS(code,file,source,compatibility){
  if(compatibility&&!commonJSHint(source))return false
  if(!/\b(?:require|exports|module)\b/.test(code))return false
  const {program}=parseSync(file,code,{sourceType:'module',lang:'js',astType:'ts',range:true})
  const scopes=analyze(program,{sourceType:'module',childVisitorKeys:visitorKeys,lib:[]})
  const covered=compatibility?legacyBindings(scopes):null
  const free=new Set(scopes.globalScope.through.map(ref=>ref.identifier).filter(id=>!covered?.(id)))
  if(!free.size)return false
  const stack=[program]
  while(stack.length){
    const node=stack.pop()
    if(node.type==='CallExpression'&&node.callee.name==='require'&&free.has(node.callee))return true
    if(node.type==='AssignmentExpression'&&node.left.name==='exports'&&free.has(node.left))return true
    if(node.type==='MemberExpression'&&free.has(node.object)){
      const name=node.object.name
      if(name==='require'||name==='exports')return true
      const prop=node.property
      if(name==='module'&&(prop.name==='exports'||prop.value==='exports'||
        prop.quasis?.length===1&&prop.quasis[0].value.cooked==='exports'))return true
    }
    for(const child of Object.values(node)){
      if(Array.isArray(child)){
        for(const part of child)if(part?.type)stack.push(part)
      }else if(child?.type)stack.push(child)
    }
  }
  return false
}
const inline=map=>'\n//# sourceMappingURL=data:application/json;base64,'+Buffer.from(JSON.stringify(map)).toString('base64')
const footer=/(?:\/\/|\/\*)#\s*sourceMappingURL=data:application\/json;base64,([a-zA-Z0-9+/=]+)(?:\s*\*\/)?\s*$/
function chainMap(base,extra,points=[]){
  const first=new SourceMapConsumer(base),next=new SourceMapConsumer(extra)
  const out=new SourceMapGenerator()
  const mappings=[]
  next.eachMapping(item=>mappings.push({generated:{line:item.generatedLine,column:item.generatedColumn},
    original:item.originalLine==null?null:{line:item.originalLine,column:item.originalColumn},name:item.name}))
  mappings.push(...points)
  mappings.sort((a,b)=>a.generated.line-b.generated.line||a.generated.column-b.generated.column)
  mappings.forEach(({generated,original,name},i)=>{
    const later=mappings[i+1]?.generated
    if(later?.line===generated.line&&later.column===generated.column)return
    const pos=original&&first.originalPositionFor(original)
    if(!pos?.source||pos.line==null)out.addMapping({generated})
    else out.addMapping({generated,original:{line:pos.line,column:pos.column},
      source:pos.source,name:pos.name??name??undefined})
  })
  for(const source of first.sources)out.setSourceContent(source,first.sourceContentFor(source,true))
  return out.toJSON()
}

export async function compile(args){
  const {record,read,config:{options,loaders,hmr},lookup,clientPath}=args
  if(record.type==='style')return stylesheet(args)
  const file=record.filePath
  const source=new TextDecoder().decode(await read())
  let result
  const settings=scriptOptions(file)
  const input=maskAuthored(file,source,settings.lang)
  try{
    result=transformSync(file,input,{sourceType:'module',target:scriptTarget(options.target),
      define:options.scripts.define,...settings,sourcemap:!!options.sourceMaps})
    if(result.errors.length)throw result.errors[0]
  }catch(error){throw fail('transform script',file,error)}
  let body=result.code.trimEnd(),map=result.map
  if(map&&input!==source)map.sourcesContent=[source]
  if(loaders.length){
    const context={conditions:[...conditions],format:'module',importAttributes:{},moduleUrl:record.url}
    const input=body+(map?inline(map):'')
    body=loaderChain(loaders,{url:pathToFileURL(file).href,context,source:input})
    const match=footer.exec(body)
    if(body!==input){
      // A loader that edits the code without updating its mappings has
      // invalidated the old coordinates, even if it left the footer.
      const extra=match&&Buffer.from(match[1],'base64').toString()
      if(!extra||extra===JSON.stringify(map))map=undefined
      else map=map?chainMap(map,JSON.parse(extra)):JSON.parse(extra)
    }
    if(match)body=body.slice(0,match.index).trimEnd()
  }
  if(options.minify){
    try{
      const target=scriptTarget(options.target)
      const output=minifySync(file,body,{module:true,compress:target==='esnext'?true:{target},sourcemap:!!options.sourceMaps})
      if(output.errors.length)throw output.errors[0]
      body=output.code
      if(output.map)map=map?chainMap(map,output.map):output.map
    }catch(error){throw fail('minify script',file,error)}
  }
  if(commonJS(body,file,source,args.config.compatibility))throw compilationError('COMMONJS_NOT_SUPPORTED',
    'CommonJS module detected: '+file+'. This module uses CommonJS (require/module.exports) which is not supported. Please use an ESM-compatible module.')
  const hot={self:false,used:false}
  const imports=dependencies(body,record,lookup,options,hot)
  if(map)map.sources=[options.sourceMapSourcePaths==='url'?record.url:file]
  function render(graph){
    const result=rewriteImports(body,imports,lookup,map&&{...map},graph)
    if(hmr&&hot.used){
      result.body='import { createHotContext as __remixCreateHotContext } from '+JSON.stringify(clientPath)+';\n'+
        'import.meta.hot = __remixCreateHotContext('+JSON.stringify(record.url)+');\n'+result.body
      if(result.map)result.map.mappings=';;'+result.map.mappings
    }
    if(result.map){
      result.map.sourcesContent=[source]
      if(options.sourceMapSourcePaths==='url')result.map.sources=[record.url]
      if(options.sourceMaps==='inline')result.body+=inline(result.map)
    }
    return {...result,type:scripts,accept:!!hmr&&hot.self}
  }
  result=render()
  if(!loaders.length){
    result.pure=!!pureOwner(file,lookup)
    result.externalImports=hot.external
    if(result.pure)result.links=forwarded(file,body,imports)
    if(imports.some(edge=>edge.statement?.entries?.length))result.render=render
  }
  return result
}

export async function graphResult({lookup,emit,config,command}){
  const roots=(command.files??[command.file]).map(file=>command.single?lookup.requireFile(file):lookup.entry(file))
  const preloads=[],imports={},scopes={},seen=new Map(),queue=[...roots]
  const emitted=new Map(),eager=new Set(queue.map(r=>r.url))
  const edges=[]
  const importer=config.hmr?.moduleImporter
  if(importer&&command.op!=='preloads'&&!command.single)queue.push(hotImporter(lookup,importer))
  const start=queue.length
  // Visit entry points before any children. Static edges become preloads,
  // dynamic imports still participate in resolution and the import map.
  for(const record of queue){
    if(seen.has(record.url))continue
    const item=emitted.get(record.url)??await emit(record)
    seen.set(record.url,item)
    for(const edge of item.imports??[]){
      if(edge.kind==='hot')continue
      queue.push(edge.record)
      if(edge.emitted)emitted.set(edge.record.url,edge.emitted)
      if(record.type==='script')edges.push([record,edge])
    }
  }
  if([...seen.values()].some(item=>item.links)){
    const graph=new Map(seen)
    seen.clear()
    queue.length=start
    edges.length=0
    for(const record of queue){
      if(seen.has(record.url))continue
      const source=graph.get(record.url)
      const item=source.optimise?source.optimise(graph):source
      seen.set(record.url,item)
      for(const edge of item.imports??[]){
        if(edge.kind==='hot')continue
        queue.push(edge.record)
        if(record.type==='script')edges.push([record,edge])
      }
    }
  }
  if(command.op==='asset')return seen.get(roots[0].url)
  for(const record of queue){
    if(eager.has(record.url)){
      for(const edge of seen.get(record.url).imports??[])if(edge.kind==='static')eager.add(edge.record.url)
    }
  }
  for(const [url,item] of seen)if(eager.has(url)){
    const time=lookup.timestamps.get(item.file)
    preloads.push(time===undefined ? item.href : item.href+'?t='+time)
  }
  // A later import may reference a different physical package with the
  // same display name. Apply the bindings in source order for each owner.
  const order=new Map([...seen.keys()].map((url,i)=>[url,i]))
  edges.sort(([a,x],[b,y])=>order.get(a.url)-order.get(b.url)||
    (x.tokens?.at(-1)?.start??0)-(y.tokens?.at(-1)?.start??0))
  for(const [owner,edge] of edges){
    const child=seen.get(edge.record.url)
    if(config.options.fingerprint)imports[child.url]=child.href
    if(edge.scope){
      const scope=edge.scope??owner.url.slice(0,owner.url.lastIndexOf('/')+1)
      const entries=scopes[scope]??={}
      Object.defineProperty(entries,edge.spec,{value:child.href,enumerable:true,configurable:true})
    }else{
      const key=new URL(edge.spec,'http://local'+owner.url).pathname
      if(key!==child.href)imports[key]=child.href
    }
  }
  const importMap={imports}
  if(Object.keys(scopes).length)importMap.scopes=scopes
  return command.op==='preloads'?preloads:command.op==='imports'?importMap:{href:preloads[0],preloads,importMap}
}
