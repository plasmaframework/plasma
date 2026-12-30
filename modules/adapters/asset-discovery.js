// URL inspection can describe a denied or absent file. Serving it always
// requires a fresh physical check against the explicit project grants.
import {createRequire} from 'node:module'
import {lstatSync,realpathSync,statSync,readFileSync} from 'node:fs'
import {readdir} from 'node:fs/promises'
import {dirname,extname,relative,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import picomatch from 'picomatch'
import {compilationError} from './asset-errors.js'
import {assetCompilerDirectory} from './native-host.js'

const slash = name => name.replaceAll('\\','/').replace(/^[a-z]:/,d=>d.toUpperCase())
const inside = (root,path) => path===root || path.startsWith(root.endsWith('/') ? root : root+'/')
const encode = name => name.split('/').map(encodeURIComponent).join('/')
const script = new Set(['.js','.jsx','.mjs','.ts','.tsx','.mts'])
const runtimeName = '@oxc-project/runtime'
const injected = '__@remix/injected/'+runtimeName
const stat = path => statSync(path,{throwIfNoEntry:false})
const lstat = path => lstatSync(path,{throwIfNoEntry:false})
const normal = path => slash(resolve(path))
const canonical = path => slash(realpathSync(path))
const pathOf = (root,file) => file.startsWith('file://') ? normal(fileURLToPath(file)) : slash(resolve(root,file))

function matcher(root,pattern,strict) {
  const absolute=slash(resolve(root,pattern))
  const tail=slash(relative(root,absolute))
  if(!/[*?[\]{}()!+@]/.test(tail)){
    const dir=stat(absolute)?.isDirectory()
    return [pattern,path=>dir ? inside(absolute,path) : path===absolute,absolute]
  }
  let glob=tail
  if(strict && glob.includes('***')) glob=glob.replaceAll('***','*')
  // Only a reviewed rule may opt into the pin's unescaped dots. Keep
  // discovery rooted at the literal directory even for that explicit grant.
  const test=!strict&&glob.endsWith('/***')&&glob.includes('.')&&!glob.slice(0,-3).includes('*')
    ? RegExp.prototype.test.bind(new RegExp('^'+glob.slice(0,-3).replace(/[\\^$+?()|[\]{}]/g,'\\$&')+'.*$'))
    : picomatch(glob,{dot:true})
  const base=root+'/'
  const literal=!strict&&glob.endsWith('/***')&&pattern.startsWith('/')
    ? tail.slice(0,tail.indexOf('.')) : tail.slice(0,tail.search(/[*?[\]{}()!+@]/))
  return [pattern,path=>test(slash(relative(root,path))),normal(base+literal.slice(0,literal.lastIndexOf('/')+1))]
}

function helperPath(){
  const root=assetCompilerDirectory()
  const require=createRequire(resolve(root,'package.json'))
  try { return canonical(dirname(require.resolve(runtimeName+'/package.json'))) }
  catch(error) { if(error.code!=='MODULE_NOT_FOUND') throw error }
}

// Expose only the named package directory. Never promote a surrounding
// node_modules directory, or another copy sharing the same package name.
const packageName=/^(?:@(?!(?:\.|\.\.)\/)[\w.~-]+\/)?(?!(?:\.|\.\.)$)[\w.~-]+$/
const lockfiles=['bun.lock','bun.lockb','npm-shrinkwrap.json','package-lock.json','pnpm-lock.yaml','pnpm-workspace.yaml','yarn.lock']
function installedPackages(root,options,first=true){
  const packages=[],seen=new Set()
  const dirs=Object.values(options.mounts).filter(part=>/(?:^|\/)node_modules$/.test(part)).map(part=>slash(resolve(root,part)))
  if(!dirs.includes(root+'/node_modules'))dirs.unshift(root+'/node_modules')
  for(const local of options.allowPackageMounts??[])dirs.push(root+'/'+local+'/node_modules')
  for(const dir of dirs){
    if(!inside(root,dir)&&(!lstat(dir)?.isDirectory()||canonical(dir)!==dir)){
      throw TypeError('Invalid parent package mount: '+dir)
    }
  }
  function include(dir,name){
    const path=dir+'/'+name
    if(seen.has(path))return true
    if(!lstat(path))return false
    const real=canonical(path)
    if(path!==real){
      const store=options.virtualStore??options.virtualStoreRoot
      const local=dirs.some(folder=>inside(folder+'/.pnpm',real))
      if(!options.allowPackageLinks || !(local||store&&inside(slash(store),real)&&canonical(store)===slash(store)) ||
         !real.endsWith('/node_modules/'+name))throw TypeError('Unapproved linked package directory: '+path)
    }
    const manifest=real+'/package.json',info=lstat(manifest)
    if(!info?.isFile()||info.size>4<<20)return false
    const data=JSON.parse(readFileSync(manifest,'utf8'))
    if(data.name&&data.name!==name)throw TypeError('Unexpected package root: '+path)
    seen.add(path)
    packages.push({name,path,real,manifest,data})
    return true
  }
  for(const name of options.allowPackages){
    let found=false
    for(const dir of dirs)if(include(dir,name))found=true
    if(!found)throw TypeError(first?'Could not resolve allowed package "'+name+'".':'Package not installed: '+name)
  }
  for(const item of packages){
    for(const group of ['dependencies','optionalDependencies']){
      const optional=group==='optionalDependencies'
      for(const [name,version] of Object.entries(item.data[group]??{})){
        if(typeof version!=='string')continue
        if(!packageName.test(name)){
          throw TypeError((optional?'Optional dependency':'Dependency')+' "'+name+'" from '+item.manifest+' must be a package name.')
        }
        let current=item.path,found=false
        while(dirs.some(dir=>inside(dir,current))){
          if(!current.endsWith('/node_modules')&&include(current+'/node_modules',name)){found=true;break}
          current=slash(dirname(current))
        }
        if(!found)found=dirs.some(dir=>include(dir,name))
        if(!found&&!optional)throw TypeError('Could not resolve dependency "'+name+'" from '+item.manifest+'.')
      }
    }
  }
  return packages
}

export function parseVersion(pathname) {
  const parts=pathname.split('/')
  const last=parts.pop()
  const match=/^(.+)\.@([a-zA-Z0-9_-]+)(\.[^./]+)?$/.exec(last)
  if(!match)return {pathname}
  parts.push(match[1]+(match[3]??''))
  return {pathname:parts.join('/'),version:match[2]}
}

export function discovery(config){
  const {options,files,remixTripleStarGrants}=config
  const root=slash(config.rootDir),base=options.basePath
  const grants=options.allowFiles.map(rule=>matcher(root,rule,!remixTripleStarGrants.includes(rule)))
  const ignores=(options.watch?.ignore??[]).map(rule=>matcher(root,rule,false))
  const ignored=file=>ignores.some(([,matches])=>matches(file))
  const exclusions=options.denyFiles.map(rule=>matcher(root,rule,false))
  const entries=Object.entries(options.mounts).map(([url,fileRoot])=>({
    urlRoot:base+'/'+url,fileRoot,folder:slash(resolve(root,fileRoot))
  }))
  const store=options.virtualStore??options.virtualStoreRoot
  if(store)entries.push({urlRoot:base+'/__@remix/virtual-store',fileRoot:'.pnpm',folder:slash(store)})
  const helpers=helperPath()
  if(helpers && !entries.some(m=>inside(m.folder,helpers))){
    entries.push({urlRoot:base+'/'+injected,fileRoot:runtimeName,folder:helpers})
  }
  const timestamps=new Map()
  let packages=installedPackages(root,options)
  function refresh(){
    for(const pattern of options.allowFiles){
      if(!inside(root,pathOf(root,pattern)))throw TypeError('Invalid asset pattern '+pattern)
    }
    for(const pattern of remixTripleStarGrants){
      const tail=slash(relative(root,resolve(root,pattern)))
      if(!entries.some(m=>inside(m.folder,resolve(root,pattern)))||!/^([^*?[\]]*\.[^*?[\]]*)\/\*{3}$/.test(tail)){
        throw TypeError('Invalid dotted triple-star grant: '+pattern)
      }
    }
    if(!options.allowPackages.length)return false
    const next=installedPackages(root,options,false)
    if(JSON.stringify(packages)===JSON.stringify(next))return false
    packages=next
    return true
  }
  function watchPaths(file,imports){
    const list=[file]
    let config=false
    for(let base=dirname(file);inside(root,base);base=dirname(base)){
      const pkg=base+'/package.json',ts=base+'/tsconfig.json'
      if(!base.endsWith('/node_modules'))list.push(pkg)
      if(!config&&stat(ts)?.isFile()){list.push(ts);config=true}
      if(base===root||dirname(base)===base)break
    }
    for(const edge of imports){
      if(!/^\.{1,2}\//.test(edge.spec)||extname(edge.spec))continue
      const path=normal(resolve(dirname(file),edge.spec))
      list.push(path)
      for(const ext of script)list.push(path+ext)
    }
    if(options.allowPackages.length){
      for(const name of lockfiles)list.push(root+'/'+name)
    }
    return list
  }

  function type(path){
    const ext=extname(path).toLowerCase()
    return script.has(ext)?'script':ext==='.css'?'style':files.extensions.includes(ext)?'file':'unsupported'
  }
  function permission(path){
    if(helpers&&inside(helpers,path))return {allowed:true,allowedBy:{kind:'injected',value:'@remix-run/assets'}}
    const deny=exclusions.find(([,test])=>test(path))
    const match=grants.find(([,test])=>test(path))
    const library=packages.find(p=>inside(p.path,path))
    const allowedBy=match ? {kind:'file',value:match[0]} : library && {kind:'package',value:library.name}
    if(!allowedBy)return {allowed:false}
    if(deny)return {allowed:false,allowedBy,deniedBy:deny[0]}
    return {allowed:true,allowedBy}
  }
  function mount(path){
    const pkg=packages.find(p=>p.real!==p.path&&inside(p.path,path))
    const label=pkg?pkg.real+path.slice(pkg.path.length):path
    const entry=entries.find(m=>inside(m.folder,label))
    if(!entry)return
    const {urlRoot,fileRoot,folder}=entry
    const name=label.slice(folder.length).replace(/^\//,'')
    const url=name?urlRoot+'/'+encode(name):urlRoot
    return {filePath:path,fileRoot,url,urlRoot}
  }
  function fromURL(url,publicRequest=false){
    const entry=entries.find(m=>inside(m.urlRoot,url))
    if(!entry)return
    const suffix=url.slice(entry.urlRoot.length+1)
    if(publicRequest&&/%2f|%5c|\\/i.test(suffix))return
    const path=decodeURIComponent(suffix).replaceAll('\\','/')
    if(path.startsWith('/')||path.includes('\0')||path.split('/').some(p=>p==='.'||p==='..'||p.includes(':')))return
    const data=mount(entry.folder+'/'+path.replace(/\/+/g,'/'))
    if(data)data.url=url.replace(/\/+/g,'/').replace(/\/$/,'')
    return data
  }
  function installedPath(path){
    const pkg=packages.find(p=>inside(p.real,path))
    if(pkg)return pkg.path+path.slice(pkg.real.length)
    return path
  }
  function describe(record){
    if(!record)return {status:'unmapped'}
    const path=record.filePath
    const exists=stat(path)
    const kind=type(path)
    const access=permission(path)
    if(exists&&installedPath(canonical(path))!==path.replace(/\/$/,''))access.allowed=false
    const status=!exists?'missing':!access.allowed?(access.deniedBy?'denied':'not-allowed'):
      kind==='unsupported'?'unsupported':'reachable'
    return {access,...record,type:kind,status}
  }
  function details(input){
    if(input.startsWith('file://'))return describe(mount(pathOf(root,input)))
    const address=/^[a-z][\w+.-]*:\/\//i.test(input)
    if(!address && (!input.startsWith('/')||stat(input)))return describe(mount(pathOf(root,input)))
    return describe(fromURL(parseVersion(new URL(input,'http://asset.invalid').pathname).pathname))
  }
  function entry(file){
    if(file.startsWith('\\\\?\\'))return requireFile(file)
    const name=file.startsWith('file://')?new URL(file).pathname:file.split('?')[0]
    const kind=type(name)
    const path=pathOf(root,file)
    if((kind==='style'||kind==='file'?kind:'script')!==type(path)){
      if(kind==='file'&&stat(path)?.isFile())throw compilationError('FILE_NOT_SUPPORTED','File type is not supported: '+path)
      throw compilationError('FILE_NOT_FOUND','File not found: '+path)
    }
    return requireFile(file)
  }
  function requireFile(file) {
    if(process.platform!=='win32' && file.startsWith('\\\\?\\'))throw compilationError('FILE_OUTSIDE_MOUNTS','File '+file+' is outside all configured mounts.')
    if(process.platform==='win32'&&file.startsWith('\\\\?\\')){
      const raw=file.slice(4)
      if(/^unc\\/i.test(raw))file='\\\\'+raw.slice(4)
      else if(/^[A-Za-z]:\\/.test(raw))file=raw
      else throw compilationError('FILE_OUTSIDE_MOUNTS','Unsupported namespaced path.')
    }
    const path=installedPath(pathOf(root,file))
    if(!stat(path)?.isFile())throw compilationError('FILE_NOT_FOUND','File not found: '+path)
    const kind=type(path)
    if(kind==='unsupported')throw compilationError('FILE_NOT_SUPPORTED','File type is not supported: '+path)
    const access=permission(path)
    if(!access.allowed || installedPath(canonical(path))!==path){
      throw compilationError('FILE_NOT_ALLOWED','File "'+path+'" is not allowed by the asset server access configuration. '+
        'Add a matching allowFiles or allowPackages rule, or remove a conflicting denyFiles rule.')
    }
    const meta=mount(path)
    if(!meta)throw compilationError('FILE_OUTSIDE_MOUNTS','File '+path+' is outside all configured mounts.')
    return {...meta,type:kind,access}
  }
  async function list(){
    const paths=new Set()
    async function collect(path){
      if(!entries.some(({folder})=>inside(folder,path)||inside(path,folder)))return
      const info=lstat(path)
      if(!info||info.isSymbolicLink())return
      if(info.isFile()) paths.add(path)
      else if(info.isDirectory()){
        for(const entry of await readdir(path)){
          if(entry==='node_modules'&&!packages.some(p=>inside(p.path,path)))continue
          await collect(path+'/'+entry)
        }
      }
    }
    for(const [, ,folder] of grants)if(inside(root,folder))await collect(folder)
    for(const pkg of packages)await collect(pkg.path)
    if(helpers)await collect(helpers)
    return [...paths].map(path=>describe(mount(path))).filter(row=>row.status==='reachable')
      .sort((a,b)=>a.url.localeCompare(b.url))
  }
  return {details,list,fromURL,requireFile,entry,ignored,permission,mount,root,timestamps,refresh,watchPaths,get packages(){return packages},type,helpers}
}
