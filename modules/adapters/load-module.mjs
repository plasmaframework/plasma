// Optional adapter for Node tooling. The native application never evaluates
// arbitrary user source. Pass trusted project modules only.
import {registerHooks} from 'node:module'
import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {dirname,extname,isAbsolute,join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {getTsconfig} from 'get-tsconfig'
import {transformSync} from 'oxc-transform'

const extensions=new Set(['.ts','.tsx','.jsx'])
const manifests=new Map()
const configs=new Map()
const options=['jsx','jsxFactory','jsxFragmentFactory','jsxImportSource']
function jsxSettings(file){
  const compiler=getTsconfig(dirname(file),'tsconfig.json',configs)?.config.compilerOptions??{}
  const issues=[]
  for(const option of options){
    const v=compiler[option]
    if(v===undefined||typeof v==='string')continue
    const type=v===null?'null':Array.isArray(v)?'array':typeof v
    issues.push('- compilerOptions.'+option+': Expected string, received '+type)
  }
  if(issues.length)throw new Error('Invalid tsconfig compilerOptions for '+file+'.\nremix/node-tsx only supports string values for JSX transform options.\n'+issues.join('\n'))
  const {jsx,jsxFactory,jsxFragmentFactory,jsxImportSource}=compiler
  if(['preserve','react-native'].includes(jsx)){
    throw new Error('Unsupported tsconfig compilerOptions.jsx = "'+jsx+'" for '+file+'. remix/node-tsx must compile JSX to runnable JavaScript.')
  }
  if(jsx===undefined||jsx==='react-jsx'||jsx==='react-jsxdev'){
    return {runtime:'automatic',development:jsx==='react-jsxdev',importSource:jsxImportSource}
  }
  return {runtime:'classic',pragma:jsxFactory,pragmaFrag:jsxFragmentFactory}
}

function formatFor(file,source){
  for(let dir=dirname(file);;dir=dirname(dir)){
    const path=join(dir,'package.json')
    if(manifests.has(path))return manifests.get(path)
    try{
      const manifest=JSON.parse(readFileSync(path,'utf8'))
      if(!manifest||typeof manifest!=='object')throw Error('Invalid package.json at '+path+'. Expected an object.')
      const format=manifest.type==='module'?'module':'commonjs'
      manifests.set(path,format)
      return format
    }catch(e){
      if(!['ENOENT','ENOTDIR'].includes(e.code))throw e
    }
    if(dirname(dir)===dir)break
  }
  return isModule(source)?'module':'commonjs'
}
function isModule(source){
  if(/\bimport\.meta\b/.test(source))return true
  let depth=0
  for(const line of source.split('\n')){
    if(!depth&&/^\s*(?:await\b|export\s+(?!(?:type|interface|declare)\b)|import\s+(?!type\b)(?:[\w*{'"\x60]|\S+\s+from\s+)|(?:class|const|let)\s+(?:module|exports|require|__filename|__dirname)\b)/.test(line))return true
    for(const ch of line){
      if(ch==='{')depth++
      if(ch==='}')depth--
    }
    depth=Math.max(0,depth)
  }
  return false
}

// Only emitted code enters Node. Keep line mappings to the original file
// through nested imports, without replacing Node's package resolver.
export function load(url,context,next){
  if(!url.startsWith('file:'))return next(url,context)
  const file=fileURLToPath(url)
  const extension=extname(file)
  if(!extensions.has(extension))return next(url,context)
  const source=readFileSync(file,'utf8')
  const format=formatFor(file,source)
  const {code,map,errors}=transformSync(file,source,{
    lang:extension.slice(1),sourceType:format,sourcemap:true,jsx:jsxSettings(file)
  })
  if(errors.length){
    const error=new SyntaxError(errors.map(e=>e.message).join('\n'))
    error.stack=errors.map(e=>[e.codeframe?.trimEnd()??e.message,'SyntaxError: '+e.message,e.helpMessage].filter(Boolean).join('\n\n')).join('\n\n')
    throw error
  }
  // Type-only imports can leave an otherwise CommonJS file with a
  // synthetic module marker. Keep following comments and source positions.
  let js=code
  if(format==='commonjs'&&!isModule(source)){
    js=js.replace(/^export \{\};(?=(?:\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*(?![\s\S]))/m,'')
  }
  if(map)js+='\n//# sourceMappingURL=data:application/json;base64,'+Buffer.from(JSON.stringify(map)).toString('base64')
  return {format,shortCircuit:true,source:js}
}

// One resolver serves independent graphs. An import nested under an
// already-loaded graph keeps its token, even if it runs much later.
const key='remix-node-tsx-namespace'
const prefix='plasma-tsx:'+randomUUID()+':'
const graphPrefix='remix-node-tsx-'+randomUUID()+'-'
function token(url){
  if(!url?.includes(key+'=')||!URL.canParse(url))return
  const value=new URL(url).searchParams.get(key)
  if(value?.startsWith(graphPrefix))return value
}
let scoped
function resolve(specifier,context,next){
  const root=specifier.startsWith(prefix)
  let namespace
  if(root){
    const entry=JSON.parse(decodeURIComponent(specifier.slice(prefix.length)))
    context={...context,parentURL:entry.parent}
    specifier=entry.specifier
    namespace=entry.namespace
  }else namespace=token(specifier)??token(context.parentURL)
  const result=next(specifier,context)
  if(!namespace||result.format==='builtin'||!result.url.startsWith('file:'))return result
  const url=new URL(result.url)
  url.searchParams.set(key,namespace)
  return {...result,url:url.href}
}
export async function loadModule(specifier,parent){
  process.setSourceMapsEnabled(true)
  scoped??=registerHooks({resolve,load(url,context,next){
    return token(url)?load(url,context,next):next(url,context)
  }})
  const entry={
    parent:URL.canParse(parent)?new URL(parent).href:pathToFileURL(parent).href,
    specifier:isAbsolute(specifier)?pathToFileURL(specifier).href:specifier,
    namespace:graphPrefix+randomUUID()
  }
  return import(prefix+encodeURIComponent(JSON.stringify(entry)))
}
