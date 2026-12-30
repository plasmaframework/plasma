// Local JS coverage for Node workers and Chromium pages launched by t.serve.
// Keep optional reporting packages out of the normal test path.
import {Session} from 'node:inspector/promises'
import {hash} from 'node:crypto'
import {createRequire,findPackageJSON,registerHooks} from 'node:module'
import {readFileSync} from 'node:fs'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {resolve,relative,sep,matchesGlob,isAbsolute,dirname} from 'node:path'
import {mkdir,realpath,writeFile,open,constants} from 'node:fs/promises'

const metrics=['statements','lines','branches','functions']
const paths=value=>Array.isArray(value)?value:value?[value]:[]
export function settings(value,structured=false){
  if(!value||value.enabled===false||value.enabled==='inherit')return null
  const config={dir:'.coverage',...value}
  for(const key of metrics){
    if(config[key]===undefined)continue
    // The structured runner has already parsed its numeric thresholds.
    // Its contract compares percentages literally, including bounds
    // outside 0–100. The direct command still validates percentages.
    if(!structured&&(!Number.isFinite(config[key])||config[key]<0||config[key]>100))
      throw Error('Expected coverage.'+key+' between 0 and 100')
  }
  return config
}

export function dependency(name,root=process.cwd()){
  const local=createRequire(resolve(root,'package.json'))
  try{return local(local.resolve(name))}
  catch(error){
    if(error.code!=='MODULE_NOT_FOUND')throw error
    return createRequire(import.meta.url)(name)
  }
}
function localName(root,file){
  const name=relative(root,file)
  return name&&name!=='..'&&!name.startsWith('..'+sep)&&!isAbsolute(name)&&!name.split(sep).includes('node_modules')?name:null
}

// Resolve maps ourselves. Otherwise the converter follows paths from the
// response, including missing sourcesContent in an inline map.
async function readProjectText(root,path,extension,limit){
  if(!localName(root,path)||!extension.test(path))throw Error('invalid file')
  const file=await realpath(path)
  if(!localName(root,file)||!extension.test(file))throw Error('invalid file')
  const handle=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  try{
    const stat=await handle.stat()
    if(!stat.isFile()||stat.size>limit)throw Error('invalid source file')
    return await handle.readFile('utf8')
  }finally{await handle.close()}
}

async function coverageSource(root,file,source){
  if(!source.includes('sourceMappingURL='))return {source}
  // Disable automatic map discovery even if a directive is malformed.
  // Keep the exact UTF-16 offsets reported by V8.
  const input={source:source.replaceAll('sourceMappingURL=',' '.repeat('sourceMappingURL='.length))}
  // A compiler constructing a directive inside a string is not itself
  // source-mapped. Quoted JS fragments cannot be a line-comment URL.
  const comments=source.matchAll(/\/\/[#@][ \t]+sourceMappingURL=([^\s'"\x60]+)[ \t]*$|\/\*[#@][ \t]+sourceMappingURL=(\S+?)[ \t]*\*\/[ \t]*$/gm)
  let ref
  for(const match of comments)ref=match[1]??match[2]
  if(!ref)return input
  try{
    let remaining=16*1024*1024
    let text
    const data=/^data:(?:(?:application|text)\/json)?(?:;charset=[^;,]+)?(;base64)?,(.*)$/i.exec(ref)
    if(data){
      text=data[1]?Buffer.from(data[2],'base64').toString():decodeURIComponent(data[2])
    }else{
      if(!ref.endsWith('.map')||isAbsolute(ref)||ref.includes(':'))throw Error('invalid map URL')
      text=await readProjectText(root,resolve(dirname(file),ref),/\.map$/,remaining)
    }
    const map=JSON.parse(text)
    if(map.version!==3||!Array.isArray(map.sources)||!map.sources.length||
       typeof map.mappings!=='string')throw Error('invalid map')
    const contents=[]
    for(const [i,name] of map.sources.entries()){
      const embedded=map.sourcesContent?.[i]
      if(typeof embedded==='string'){contents.push(embedded);continue}
      const prefix=map.sourceRoot??''
      if(prefix.includes(':')||name.includes(':')||isAbsolute(name))throw Error('invalid source URL')
      const text=await readProjectText(root,resolve(dirname(file),prefix,name),/\.[cm]?[jt]sx?$/,remaining)
      remaining-=Buffer.byteLength(text)
      contents.push(text)
    }
    input.sourceMap={sourcemap:{...map,sourcesContent:contents}}
  }catch{
    console.error('Ignoring unavailable or unsafe coverage map for '+relative(root,file))
  }
  return input
}

// Produce unminified TypeScript with an inline map. Stripping types in
// Node or reusing the ordinary development transform gives V8 different
// function and branch boundaries before mapping the result back to TS.
function coverageLoader(root){
  const configs=new Map()
  let compiler,config
  return registerHooks({load(url,context,next){
    if(!url.startsWith('file:'))return next(url,context)
    const file=fileURLToPath(url)
    const loader=file.match(/\.(tsx?|jsx)$/)?.[1]
    if(!loader)return next(url,context)
    compiler??=dependency('esbuild',root)
    config??=dependency('get-tsconfig',root)
    const tsconfig=config.getTsconfig(dirname(file),'tsconfig.json',configs)
    const {code}=compiler.transformSync(readFileSync(file,'utf8'),{
      loader,sourcefile:file,sourcemap:'inline',sourcesContent:true,
      tsconfigRaw:{compilerOptions:tsconfig?.config.compilerOptions??{}},
    })
    return {format:'module',source:code,shortCircuit:true}
  }})
}

// Ask the VM for the actual source it executed rather than reconstructing
// offsets after a compiler hook has transformed a module.
export async function instrument(run,server=false,root=process.cwd()){
  const session=new Session()
  session.connect()
  let hook
  try{
    if(server)hook=coverageLoader(root)
    await session.post('Debugger.enable')
    await session.post('Profiler.enable')
    await session.post('Profiler.startPreciseCoverage',{callCount:true,detailed:true})
    const report=await run()
    const {result}=await session.post('Profiler.takePreciseCoverage')
    report.serverEntries=[]
    for(const {url,functions,scriptId} of result){
      if(!url.startsWith('file:')||!localName(root,fileURLToPath(url)))continue
      const {scriptSource}=await session.post('Debugger.getScriptSource',{scriptId})
      report.serverEntries.push({url,functions,source:scriptSource})
    }
    return report
  }finally{
    hook?.deregister()
    session.disconnect()
  }
}

// Only a caller holding the same coverage object can extend a session.
// Never import old V8 files or feed cumulative hits into CI thresholds.
const retained=new WeakMap()

export async function projectCoverage(reports,tests,options,reporter,structured=false,cwd=process.cwd()){
  const root=await realpath(cwd)
  const config=settings(options,structured)
  const {createCoverageMap}=dependency('istanbul-lib-coverage',root)
  const convert=dependency('v8-to-istanbul',root)
  const coverage=createCoverageMap({})
  const out=resolve(root,config.dir)
  const session=config.session
  const previous=retained.get(session)
  const versions=session?new Map():null
  const cumulative=session?createCoverageMap({}):null
  const testPaths=new Set(await Promise.all([...tests].map(path=>realpath(path))))
  async function add(entry,base,virtual){
    let file
    try{
      const url=new URL(entry.url)
      if(base){
        if(url.origin!==new URL(base).origin)return
        const name=decodeURIComponent(url.pathname).replace(/^\/+/,'')
        file=resolve(root,name)
      }else{
        file=fileURLToPath(url)
        if(structured&&!/\.tsx?$/.test(file))return
      }
      if(!localName(root,file))return
      if(!virtual||file!==resolve(root,virtual))file=await realpath(file)
    }catch{return}
    if(!localName(root,file)||testPaths.has(file))return
    if(!entry.source)throw Error('Missing source for coverage of '+entry.url)
    const converter=convert(file,undefined,await coverageSource(root,file,entry.source))
    try{
      await converter.load()
      converter.applyCoverage(entry.functions)
      const data=converter.toIstanbul()
      if(session&&!base&&/\.tsx?$/.test(file)&&Object.hasOwn(data,file)){
        // Istanbul mutates the first set of counters when combining hits.
        // Keep a distinct snapshot of each server module before adding
        // browser results, which are never part of the retained report.
        cumulative.addFileCoverage(structuredClone(data[file]))
        const version=hash('sha256',entry.source)
        versions.set(file,!versions.has(file)||versions.get(file)===version?version:null)
      }
      coverage.merge(data)
    }finally{converter.destroy?.()}
  }
  for(const report of reports){
    for(const entry of report?.serverEntries??[])await add(entry)
    for(const page of report?.e2eBrowserCoverageEntries??[])
      for(const entry of page.entries)await add(entry,page.baseUrl,page.virtual)
  }
  if(!coverage.files().length){
    const log=reporter?console.log:console.error
    log('No coverage data collected.')
    return true
  }
  const filtered=createCoverageMap({})
  for(const path of coverage.files().sort()){
    const name=localName(root,path)
    if(!name||testPaths.has(path))continue
    const matches=pattern=>matchesGlob(name,pattern)
    if(paths(config.include).length&&!paths(config.include).some(matches))continue
    if(paths(config.exclude).some(matches))continue
    filtered.addFileCoverage({...coverage.fileCoverageFor(path).toJSON(),path:name})
  }
  await mkdir(out,{recursive:true})
  const {createContext}=dependency('istanbul-lib-report',root)
  const context=createContext({dir:out,coverageMap:filtered})
  const reportsLib=dependency('istanbul-reports',root)
  if(reporter){
    console.log('\nCoverage report:')
    // Istanbul caches terminal detection. Apply the runner's colour
    // policy to this report without changing process-wide variables.
    const text=Object.create(context)
    const output=context.writer.writeFile(null)
    const colours={low:31,medium:33,high:32}
    output.colorize=(value,level)=>reporter.colour&&Object.hasOwn(colours,level)
      ?'\x1b['+colours[level]+';1m'+value+'\x1b[0m':value
    Object.defineProperty(text,'writer',{value:{writeFile:()=>output}})
    reportsLib.create('text').execute(text)
  }
  reportsLib.create('lcovonly').execute(context)
  if(session){
    const included=new Set(filtered.files().map(name=>resolve(root,name)))
    cumulative.filter(path=>included.has(path))
    for(const [path,version] of versions){
      if(!included.has(path)||!version){versions.delete(path);continue}
      if(previous?.root===root&&previous.out===out&&previous.versions.get(path)===version)
        cumulative.addFileCoverage(previous.cumulative.fileCoverageFor(path))
    }
    const report=createContext({dir:out,coverageMap:cumulative})
    reportsLib.create('lcovonly',{file:'retained-lcov.info',projectRoot:root}).execute(report)
    retained.set(session,{root,out,versions,cumulative})
  }
  const summary=filtered.getCoverageSummary().toJSON()
  await writeFile(resolve(out,'summary.json'),JSON.stringify(summary,null,2)+'\n')
  const written='LCOV coverage written to '+relative(root,resolve(out,'lcov.info'))
  if(reporter)console.log('\n'+written)
  else console.error(written)
  let pass=true
  for(const key of metrics){
    const {pct,covered,total}=summary[key]
    if(!reporter)console.error(key+' '+pct+'% ('+covered+'/'+total+')')
    if(pct<config[key]){
      const message='Error: Coverage threshold not met ('+key+' '+pct.toFixed(2)+'% < '+config[key]+'%)'
      if(reporter)reporter.threshold(message)
      else console.error(message)
      pass=false
    }
  }
  return pass
}

const scriptURL=name=>'/scripts/'+name.split(sep).map(encodeURIComponent).join('/')
const browserScript=/\.(?:[cm]?[jt]s|[jt]sx)$/
const runnerURL='/__plasma_test__.mjs'
const deniedImport=Symbol('private browser import')

// Let the browser own project module identity, including cycles, query
// strings and rejected imports. Keep package resolution, tsconfig and
// CommonJS interop with esbuild. Every test import shares one registry.
function browserImports(root,api){
  // Only serve installed ESM files reached through the resolver. An
  // arbitrary URL must never grant access to a node_modules path.
  const packages=new Map(),urls=new Map()
  const require=createRequire(import.meta.url)
  function packageURL(path){
    if(!path.split(sep).includes('node_modules'))return
    if(!urls.has(path)){
      if(!/\.m[jt]s$/.test(path)){
        const manifest=findPackageJSON(pathToFileURL(path))
        if(!manifest||require(manifest).type!=='module')return
      }
      const url='/__plasma_imports__/'+urls.size+'.mjs'
      urls.set(path,url)
      packages.set(url,path)
    }
    return urls.get(path)
  }
  const plugin={name:'plasma-test-imports',setup(build){
    build.onResolve({filter:/.*/},async args=>{
      if(args.kind==='entry-point'||args.pluginData)return
      const {path:specifier,kind,importer,resolveDir}=args
      if(specifier.startsWith('/scripts/'))return {path:specifier,external:true}
      const result=await build.resolve(specifier,{kind,importer,resolveDir,pluginData:true})
      if(result.errors.length){
        // Let the browser request a missing relative script. Its URL is
        // the failed resource, even for a static import by another file.
        if(specifier.startsWith('.')&&(kind==='import-statement'||kind==='dynamic-import')){
          const name=localName(root,resolve(resolveDir,specifier))
          if(name&&browserScript.test(name))return {path:scriptURL(name),external:true}
        }
        return {errors:result.errors}
      }
      if(result.external)return
      const {path,suffix}=result
      if(path===api)return {path:runnerURL,external:true}
      const name=localName(root,path)
      if(!name&&localName(root,importer)&&(specifier.startsWith('.')||isAbsolute(specifier)))
        return {errors:[{text:'Browser import is outside the project: '+specifier,detail:deniedImport}]}
      if(kind!=='import-statement'&&kind!=='dynamic-import')return
      if(!browserScript.test(path)||/\.c[jt]s$/.test(path))return
      const url=name?scriptURL(name):packageURL(path)
      if(url)return {path:url+suffix,external:true}
    })
  }}
  return {packages,source(file,contents,loader){
    const plugins=[plugin]
    if(contents!==undefined)plugins.push({name:'plasma-test-source',setup(build){
      // Keep esbuild's native tsconfig lookup while feeding it the exact
      // bytes read through the project file and size guards.
      let first=true
      build.onLoad({filter:/.*/},args=>{
        if(!first)return
        first=false
        if(args.path!==file)return {errors:[{text:'Project script changed during load'}]}
        return {contents,loader,resolveDir:dirname(file)}
      })
    }})
    return {entryPoints:[file],plugins}
  }}
}

// Keep the module URL relative to the project even when compiling a
// TypeScript entry. Interception supplies a secure context without any
// listener. Computed imports can only request project script sources.
export async function browserSuite(browser,file,api,flags,patterns,context){
  const origin='https://plasma.test'
  // A structured caller running in a thread cannot chdir. Map requests
  // and inline coverage sources against the selected project only.
  const root=flags.root??await realpath(process.cwd())
  const name=localName(root,file)??'__plasma_suite__.mjs'
  const script=scriptURL(name)
  const virtual='__plasma_suite__.mjs'
  const engine=browser.browserType().name()
  const collect=flags.coverage&&engine==='chromium'
  const esbuild=dependency('esbuild',root)
  async function compile(input){
    const result=await esbuild.build({...input,outfile:resolve(root,virtual),format:'esm',
      platform:'browser',bundle:true,write:false,sourcemap:collect?'inline':false})
    return result.outputFiles[0].text
  }
  const graph=flags.structured&&!/\.c[jt]s$/.test(file)?browserImports(root,api):null
  const runtime=graph?runnerURL:script
  const entry=await compile(graph?{entryPoints:[api]}:{stdin:{
    contents:'import '+JSON.stringify(file)+';export {runTests} from '+JSON.stringify(api),
    resolveDir:root,sourcefile:'__plasma_entry__.mjs'}})
  const page=context?await context.newPage():await browser.newPage(flags.pageOptions)
  const deadline=90000
  if(flags.structured){
    page.setDefaultTimeout(deadline)
    page.setDefaultNavigationTimeout(deadline)
  }
  if(!flags.structured&&flags.browser?.echo)page.on('console',message=>console.log(message.text()))
  const compiled=new Set()
  const transport=Promise.withResolvers()
  let watchdog
  try{
    if(engine==='webkit'){
      await page.exposeFunction('__plasmaHistoryWarning',test=>{
        watchdog?.refresh()
        const label=relative(process.cwd(),file)+(test?' ('+test+')':'')
        console.warn("Warning: WebKit's history update limit was reached in "+label+
          '. Waiting 11 seconds for the budget to reset. Split history-heavy tests across smaller files or reduce history updates to avoid repeated waits.')
      })
    }
    await page.route(origin+'/**',async handler=>{
      const request=handler.request(),url=new URL(request.url())
      if(request.method()!=='GET')return handler.fulfill({status:405,body:''})
      if(url.pathname==='/')return handler.fulfill({contentType:'text/html',body:'<!doctype html><body>'})
      let body=entry
      if(url.pathname!==runtime){
        const installed=graph?.packages.get(url.pathname)
        if(!installed&&!url.pathname.startsWith('/scripts/'))return handler.fulfill({status:404,body:''})
        try{
          const path=installed??resolve(root,decodeURIComponent(url.pathname.slice('/scripts/'.length)))
          const contents=installed?undefined:await readProjectText(root,path,browserScript,16*1024*1024)
          const loader=path.match(/([jt]sx?)$/)[1]
          body=await compile(graph
            ?graph.source(path,contents,loader)
            :{stdin:{contents,loader,sourcefile:path,resolveDir:dirname(path)}})
        }catch(error){
          // A failed project script response ends execution even if the
          // page catches import(). Keep denied requests as opaque 404s.
          const missing=error.code==='ENOENT'||error.code==='ENOTDIR'
          const malformed=error.errors?.some(issue=>issue.detail!==deniedImport)
          if(graph&&(missing||malformed)){
            const delivery=handler.fulfill({status:500,body:''})
            transport.resolve({delivery,error:Error('Failed to load script: '+url.href)})
            return delivery
          }
          return handler.fulfill({status:404,body:''})
        }
      }
      compiled.add(url.href)
      return handler.fulfill({contentType:'text/javascript',body})
    })
    if(collect)await page.coverage.startJSCoverage({resetOnNavigation:false})
    await page.goto(origin)
    const stalled=new Promise((resolve,reject)=>{
      watchdog=setTimeout(()=>{
        const files=flags.structured&&flags.browserFiles
        const progress=files?.length?' ('+files.indexOf(file)+'/'+files.length+' files completed)':''
        const error=Error('Timed out waiting '+deadline+'ms for browser test progress'+progress)
        if(files)resolve({projectError:error})
        else reject(error)
      },deadline)
    })
    const execution=page.evaluate(async({script,runtime,patterns,backoff})=>{
      // Capture browser time before imports can install a test clock.
      const delay=globalThis.setTimeout.bind(globalThis)
      const warn=globalThis.__plasmaHistoryWarning
      const {runTests}=await import(runtime)
      if(script!==runtime){
        try{await import(script)}
        catch(reason){
          // Capture the original import failure in its own realm. Crossing
          // page.evaluate as an exception would append Playwright's stack.
          const error=reason instanceof Error?{message:reason.message,stack:reason.stack}:{message:String(reason)}
          return {loadError:true,tests:[{suiteName:script,name:'',status:'failed',duration:0,error}]}
        }
      }
      return runTests({
        only:patterns.map(p=>new RegExp(p.source,p.flags)),
        onHistoryQuotaExceeded:backoff?async test=>{
          await warn(test)
          await new Promise(done=>delay(done,11000))
        }:undefined
      })
    },{script,runtime,patterns,backoff:engine==='webkit'})
    const report=await Promise.race([execution,stalled,transport.promise])
    if(report.projectError)return report
    if(report.delivery){
      await report.delivery
      // WebKit runs each file in a separate navigation. Other engines
      // terminate the project when its shared harness loses a script.
      if(engine!=='webkit')return {projectError:report.error}
      const {message,stack}=report.error
      return {loadError:true,tests:[{suiteName:script,name:'',status:'failed',duration:0,error:{message,stack}}]}
    }
    if(collect){
      const entries=await page.coverage.stopJSCoverage()
      // Inline source maps are emitted relative to the project root.
      for(const item of entries)if(compiled.has(item.url))item.url=origin+'/'+virtual
      report.e2eBrowserCoverageEntries=[{baseUrl:origin,entries,virtual}]
    }
    return report
  }finally{
    clearTimeout(watchdog)
    if(!flags.browser?.open)await page.close()
  }
}
