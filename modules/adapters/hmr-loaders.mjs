// Development loaders for already-transpiled modules and file-based transforms.
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {transformComponentsForBrowser,transformComponentsForServer} from './transform.mjs'

function supported(url){
  return url.startsWith('file:')&&!url.includes('/node_modules/')
}
function preset(url,client,packageName){
  let resolver
  try{resolver=createRequire(fileURLToPath(url))}catch{return}
  // An installed loader is bound to its crate. Standalone loaders can still
  // discover the reference APIs when instrumentation is requested directly.
  for(const base of packageName?[packageName]:['remix','@remix-run']){
    try{
      resolver.resolve(base+'/component-hmr/runtime/'+(client?'browser':'server'))
      if(client)resolver.resolve(base+'/component/dev/refresh')
      return base
    }catch{}
  }
}
function canonical(url){
  const parsed=new URL(url)
  parsed.search=''
  parsed.hash=''
  return parsed.href
}
function loader(client,options){
  return (url,context,next)=>{
    const result=next(url,context)
    if(!supported(url)||result.source==null||(result.format!=null&&result.format!=='module'))return result
    const importSource=options?.importSource??preset(url,client,options?.packageName)
    if(!importSource)return result
    const original=typeof result.source==='string'?result.source:new TextDecoder().decode(result.source)
    const source=original.replace(/(?:\/\/# sourceMappingURL=data:application\/json;base64,[\w+/=]+|\/\*# sourceMappingURL=data:application\/json;base64,[\w+/=]+ \*\/)\s*$/,'')
    const transform=client?transformComponentsForBrowser:transformComponentsForServer
    const output=transform(source,{...options,importSource,sourceMap:true,moduleUrl:client?context.moduleUrl??url:canonical(url)})
    if(!output.transformed)return result
    const encoded=Buffer.from(output.map).toString('base64')
    return {...result,format:result.format??context.format??'module',source:output.code+'\n//# sourceMappingURL=data:application/json;base64,'+encoded}
  }
}
// Plasma's asset router supplies its own module locations. Packages using
// the Remix protocol can instead use the auto-detected runtime specifiers.
export function componentHmr(options){return loader(true,options)}
export function serverHooks(options){return {load:loader(false,options)}}
export default function transformForBun(source,{moduleUrl},packageName){
  if(!supported(moduleUrl))return
  const importSource=preset(moduleUrl,false,packageName)
  if(!importSource)return
  const out=transformComponentsForServer(source,{moduleUrl,importSource,sourceMap:true})
  if(out.transformed)return {code:out.code,map:out.map}
}
