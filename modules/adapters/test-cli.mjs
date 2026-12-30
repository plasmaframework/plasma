// Node 24 runner for trusted local modules. Each file gets a fresh realm.
import {Worker,parentPort,workerData,isMainThread} from 'node:worker_threads'
import {fork} from 'node:child_process'
import {watch,statSync} from 'node:fs'
import {glob,readdir,realpath,stat,readFile} from 'node:fs/promises'
import {resolve,relative,extname,matchesGlob,sep,isAbsolute} from 'node:path'
import {pathToFileURL,fileURLToPath} from 'node:url'
import {runTests} from './test.js'
import {pools,projectSettings,parseTestArgs,mergeTestOptions,resolveSettings,resolveInvocation,resolveBrowserProjects} from './test-options.mjs'

const list=value=>value==null?[]:Array.isArray(value)?value:[value]
export {pools as plasmaTestPools, pools as remixTestPools}
function options(input,structured=false){
  const {pool='forks',concurrency=1,workerShutdownTimeoutMs=10000,glob={},type=['server']}=input
  if(!pools.includes(pool))throw Error('Expected --pool forks or threads')
  if(!structured&&(!Number.isSafeInteger(concurrency)||concurrency<1))throw Error('Expected positive integer concurrency')
  if(!Number.isInteger(workerShutdownTimeoutMs)||workerShutdownTimeoutMs<0||workerShutdownTimeoutMs>2147483647)
    throw Error('Expected integer shutdown timeout between 0 and 2147483647')
  if(!structured&&((!input.projectCli&&!list(type).length)||list(type).some(t=>!['server','browser','e2e'].includes(t))))throw Error('Expected --type server, browser or e2e')
  const patterns=list(input.only)
  return {...input,pool,concurrency,patterns,workerShutdownTimeoutMs,types:list(type),structured,
    include:list(glob.test),exclude:list(glob.exclude),
    browserPatterns:list(glob.browser??'**/*.test.browser.{js,mjs,ts,mts,jsx,tsx}'),
    e2e:list(glob.e2e??'**/*.test.e2e.{js,mjs,ts,mts,jsx,tsx}')}
}

function matches(name,patterns){
  return patterns.some(pattern=>matchesGlob(name,pattern.replace(/^\.\//,'')))
}
function categories(name,config){
  const kinds=[]
  if(matches(name,config.browserPatterns))kinds.push('browser')
  if(matches(name,config.e2e))kinds.push('e2e')
  return kinds.length?kinds:['server']
}
function include(path,files,config,kinds){
  config.matched=true
  config.watchFiles?.add(path)
  const selected=kinds.filter(kind=>config.types.includes(kind))
  if(!selected.length)return
  if(!['.js','.mjs','.cjs','.ts','.mts','.cts','.jsx','.tsx'].includes(extname(path)))throw Error('Expected a JavaScript or TypeScript test module')
  files.add(path)
  if(selected[0]!=='server')config.pageFiles.set(path,selected)
}

// Project globs form an ordered union. Node also decides the order within
// each pattern, which can differ from a recursive alphabetical directory walk.
async function discoverProject(files,config,signal){
  const root=await realpath(config.root)
  const exclude=[...config.exclude,'**/node_modules/**','**/target/**']
  const options={cwd:root,exclude,withFileTypes:true}
  if(config.directories){
    config.directories.add(root)
    for await(const dir of glob('**/',options)){
      if(signal.aborted)return
      if(dir.isDirectory())config.directories.add(resolve(dir.parentPath,dir.name))
    }
  }
  async function* paths(patterns){
    for(const input of patterns){
      if(signal.aborted)return
      const pattern=isAbsolute(input)?relative(root,input):input
      // Keep project discovery beneath the invocation directory. Explicit
      // trusted files outside the tree can still use the direct CLI.
      if(isAbsolute(pattern)||/(?:^|[/\\{,(])\.\.(?:[/\\},)]|$)/.test(pattern))continue
      for await(const entry of glob(pattern,options)){
        if(signal.aborted)return
        if(entry.isFile())yield resolve(entry.parentPath,entry.name)
      }
    }
  }
  // Custom category globs select from the test union. Use the same native
  // path expansion for all three sets, including absolute and braced paths.
  // The built-in suffix patterns need no additional filesystem passes.
  const groups=config.structured&&config.expandCategories?new Map():null
  for await(const path of paths(config.include)){
    if(files.has(path)||groups?.has(path))continue
    const name=relative(root,path).split(sep).join('/')
    // Structured callers can name a hidden path explicitly. The glob
    // iterator still omits hidden directories from ordinary wildcards.
    if(name.split('/').some(part=>part==='..'||(!config.structured&&part.startsWith('.'))||part==='target'||part==='node_modules'))continue
    if(await realpath(path)!==path)continue
    if(groups)groups.set(path,[])
    else include(path,files,config,categories(name,config))
  }
  if(!groups?.size)return
  for(const [kind,patterns] of [['browser',config.browserPatterns],['e2e',config.e2e]]){
    for await(const path of paths(patterns)){
      const kinds=groups.get(path)
      if(kinds&&!kinds.includes(kind))kinds.push(kind)
    }
  }
  if(signal.aborted)return
  for(const [path,kinds] of groups)include(path,files,config,kinds.length?kinds:['server'])
}

async function discover(input,files,config,signal,explicit=true){
  if(signal.aborted)return
  const path=resolve(input)
  const name=relative(process.cwd(),path).split(sep).join('/')
  if(name&&matches(name,config.exclude))return
  const info=await stat(path)
  if(info.isDirectory()){
    config.directories?.add(path)
    const entries=await readdir(path,{withFileTypes:true})
    for(const entry of entries.sort((a,b)=>a.name.localeCompare(b.name))){
      if(signal.aborted)return
      if(entry.isSymbolicLink()||entry.name.startsWith('.')||['target','node_modules'].includes(entry.name))continue
      await discover(resolve(path,entry.name),files,config,signal,false)
    }
  }else if(info.isFile()){
    const kinds=categories(name,config)
    if(!explicit){
      if(config.include.length ? !matches(name,config.include) : kinds[0]==='server'&&!/\.(?:test|spec)\.(?:m?[jt]s|[jt]sx)$/.test(name))return
    }
    include(path,files,config,kinds)
  }
}

// A plain JS entry may import TS or JSX at any depth, including during a
// test. Keep dependency-free projects on Node's built-in loader.
function useCompiler(file){
  try{
    import.meta.resolve('get-tsconfig')
    import.meta.resolve('oxc-transform')
    return true
  }catch(error){
    if(error.code==='ERR_MODULE_NOT_FOUND'){
      if(/\.[jt]sx$/.test(file))throw Error('JSX and TSX require get-tsconfig and oxc-transform. Install both as development dependencies.')
      return false
    }
    throw error
  }
}

function publish(kind,report){
  const message={kind,report}
  if(parentPort)parentPort.postMessage(message)
  else process.send(message)
}
async function execute(file,patterns,flags,signal){
  // Keep the test registry shared with the runner in this worker. A scoped
  // loader would create a second copy and silently register no cases.
  const serverCoverage=flags.coverage&&!flags.kind
  if(!serverCoverage&&flags.kind!=='browser'&&useCompiler(file))await import('./node-tsx.mjs')
  const only=patterns.map(p=>new RegExp(p.source,p.flags))
  let browser
  async function retain(report){
    if(!flags.browser?.open||!browser?.isConnected()||signal.aborted)return report
    if(flags.structured){
      // Publish once, before inspection. The final worker message merely
      // acknowledges release unless closing the browser itself failed.
      publish('plasma:retained',report)
    }else{
      const rows=report.suites?.flatMap(s=>s.tests)??report.tests
      const failures=rows.filter(row=>row.status==='failed')
      for(const row of failures)console.error(row.name+': '+row.error?.message)
      console.error('Browser is open. Press Ctrl+C to close. '+rows.length+' tests, '+failures.length+' failed.')
    }
    await startup(signal,()=>new Promise(resolve=>browser.once('disconnected',resolve)))
    return flags.structured?null:report
  }
  try{
    if(flags.kind){
      const {dependency}=await import('./test-coverage.mjs')
      if(signal.aborted)return {tests:[]}
      const engine=dependency('playwright',flags.root)[flags.engine]
      if(!engine?.launch)throw Error('Unknown browser '+flags.engine)
      const executablePath=process.env[flags.engine.toUpperCase()]||undefined
      browser=await engine.launch({headless:!flags.browser?.open,...flags.launch,executablePath})
      if(flags.kind==='browser'){
        const {browserSuite}=await import('./test-coverage.mjs')
        const api=fileURLToPath(new URL('./test.js',import.meta.url))
        // Share one storage partition per project and generation. Each
        // document still gets its own global scope and test registry.
        const context=await browser.newContext(flags.pageOptions)
        // Browser output and completed files share one ordered IPC channel.
        // The host owns terminal styling, even after setup changes the env.
        if(flags.structured&&flags.browser?.echo)context.on('console',message=>
          publish('plasma:progress',{echo:message.text()}))
        const suites=[]
        let projectFailed=false
        for(const path of flags.browserFiles){
          if(signal.aborted)break
          let report
          try{
            report=await startup(signal,()=>browserSuite(browser,path,api,flags,patterns,context))
            if(report?.projectError){
              console.error('Browser tests failed to run:',report.projectError)
              projectFailed=true
              break
            }
          }catch(error){report=loadFailure(error)}
          if(!report)break
          if(flags.structured)publish('plasma:progress',report)
          else suites.push(report)
        }
        return await retain({tests:[],suites,projectFailed})
      }
    }
    async function run(){
      await startup(signal,()=>import(pathToFileURL(file).href))
      // In the installed API echo applies to browser suites. E2E tests
      // choose which page console messages to forward themselves.
      return runTests({only,browser,signal,open:!!flags.browser?.open,echo:!flags.structured&&!!flags.browser?.echo,
        coverage:flags.coverage,playwrightPageOptions:flags.pageOptions??{}})
    }
    // Preserve the source and counters of dependencies evaluated before a
    // failing import. Finish recording coverage before retiring the worker.
    const report=flags.coverage?await (await import('./test-coverage.mjs')).instrument(
      ()=>run().catch(loadFailure),serverCoverage,flags.root):await run()
    return await retain(report)
  }catch(error){
    if(!flags.structured||flags.kind!=='browser')throw error
    console.error('Browser tests failed to run:',error)
    return {tests:[],suites:[],projectFailed:true}
  }finally{await browser?.close()}
}

const noWorkerError=Symbol()
const fileLabel=file=>file.replaceAll(/[\r\n\u2028\u2029]/g,' ')
function runFile(group,{root,patterns,pool,json,browser,structured,workerShutdownTimeoutMs,collect,playwrightPageOptions},signal,receive){
  const {file,kind,project}=group[0]
  const flags={root,browser,structured,kind:kind==='server'?undefined:kind,coverage:collect,engine:project?.engine,launch:project?.launch,
    browserFiles:kind==='browser'?group.map(job=>job.file):undefined,
    pageOptions:{...playwrightPageOptions,...project?.options}}
  const thread=pool==='threads'
  const child=thread
    ? new Worker(new URL(import.meta.url),{workerData:{file,patterns,flags},stdout:!!json,execArgv:[]})
    : fork(fileURLToPath(import.meta.url),['--worker',file,JSON.stringify(flags),JSON.stringify(patterns)],
        {stdio:['ignore',json?'pipe':'inherit','inherit','ipc'],execArgv:[]})
  if(json)child.stdout.pipe(process.stderr,{end:false})
  // A retained browser may outlive its project. E2E workers continue to
  // occupy a slot until disconnected, even after reporting their result.
  const ready=structured&&browser?.open&&kind==='browser'?Promise.withResolvers():null
  const done=new Promise((resolve,reject)=>{
    let result,error=noWorkerError,deadline,force,stopping=false,terminating=false,held=false
    function terminate(){
      if(terminating)return
      terminating=true
      clearTimeout(deadline)
      if(thread)child.terminate().catch(reject)
      else if(child.exitCode===null&&child.signalCode===null){
        child.kill()
        force=setTimeout(()=>child.kill('SIGKILL'),5000)
      }
    }
    function stop(){
      if(stopping)return
      stopping=true
      if((!held&&(!signal.aborted||result))||(!thread&&!child.connected))return terminate()
      // Let active fixtures release pages and servers before terminating a
      // stuck worker. Keep the total below the Rust host's seven-second limit.
      deadline=setTimeout(terminate,1500)
      const message={kind:'plasma:cancel'}
      if(thread)child.postMessage(message)
      else child.send(message,error=>{if(error)terminate()})
    }
    function finish(code,reason){
      stopping=true
      clearTimeout(deadline)
      clearTimeout(force)
      signal.removeEventListener('abort',stop)
      // A thread can raise a falsy value before producing a report.
      if(error!==noWorkerError)reject(error)
      else if(result)resolve()
      else if(reason||code){
        const worker=thread?'Worker':'Worker process'
        reject(Error(worker+' exited with '+(reason?'signal '+reason:'code '+code)))
      }else reject(Error('Test file exited without results: '+fileLabel(file)))
    }
    signal.addEventListener('abort',stop,{once:true})
    child.on('message',message=>{
      if(structured&&kind==='browser'&&message?.kind==='plasma:progress'){
        if(!stopping&&(!result||held&&message.report?.echo!==undefined)){
          try{receive(message.report,true)}catch(err){error=err;terminate()}
        }
        return
      }
      if(held&&message?.kind==='plasma:result'){
        held=false
        if(message.report?.loadError)error=Error(message.report.tests?.[0]?.error?.message??'Browser cleanup failed')
        if(stopping)return terminate()
        deadline=setTimeout(stop,workerShutdownTimeoutMs)
        return
      }
      if(result||!Array.isArray(message?.report?.tests))return
      held=structured&&browser?.open&&!!flags.kind&&message.kind==='plasma:retained'
      if(!held&&message.kind!=='plasma:result')return
      result=message.report
      if(stopping){
        if(!held)terminate()
        return
      }
      try{receive(result)}catch(err){error=err;return terminate()}
      if(held){
        if(ready)ready.resolve({close:stop,done})
        else console.log('\nBrowser is open. Press Ctrl+C to close.')
        return
      }
      // Bound shutdown after the report, never the test body itself.
      deadline=setTimeout(stop,workerShutdownTimeoutMs)
    })
    child.on('error',err=>{
      error=err
      if(!thread&&!child.pid)finish()
    })
    child.once('exit',finish)
  })
  return ready?Promise.race([ready.promise,done]):done
}

// Imports can contain top-level awaits and setup hooks may never resolve.
// Cancellation must still reach teardown without starting queued files.
async function startup(signal,fn){
  if(signal.aborted)return
  const {promise,resolve}=Promise.withResolvers()
  const stop=()=>resolve()
  signal.addEventListener('abort',stop,{once:true})
  try{return await Promise.race([fn(),promise])}
  finally{signal.removeEventListener('abort',stop)}
}

async function runFiles(files,config,signal,waitForClose){
  const reporter=config.reporter&&!config.json
    ?(await import('./test-reporters.mjs')).createReporter(config):null
  const started=performance.now()
  const rows=[],reports=[],windows=[]
  let failed=false,index=0
  async function batch(jobs){
    const groups=[],projects=new Map()
    for(const job of jobs){
      const item={...job,slot:index++}
      if(job.kind!=='browser'){groups.push([item]);continue}
      if(!projects.has(job.project)){
        const group=[]
        groups.push(group)
        projects.set(job.project,group)
      }
      projects.get(job.project).push(item)
    }
    const queue=groups.values()
    async function consume(){
      for(const group of queue){
        if(signal.aborted)break
        const {kind,project}=group[0]
        const env=project?.name?kind+':'+project.name:kind
        let delivered=false
        function record(report,{file,slot},complete=true){
          // A host thread cannot chdir. Its terminal labels are relative to
          // the host, while discovery and coverage use the invocation root.
          const name=relative(config.structured?process.cwd():config.root,file)
          if(signal.aborted)return
          delivered=true
          const tests=report.tests.map(row=>({...row,file:name,...(project?{project:project.name}:{})}))
          if(tests.some(row=>row.status==='failed'))failed=true
          if(config.collect&&complete)reports[slot]=report
          if(reporter){
            // A failed import is a file diagnostic. Keep the existing
            // machine-readable "load" name for JSON and line output.
            if(report.loadError)tests[0].name=''
            reporter.file(tests,env,complete)
          }else rows[slot]=tests
        }
        const pending=config.structured&&kind==='browser'?[]:null
        function receive(result,progress=false){
          if(progress){
            if(result.echo!==undefined)return reporter.echo(result.echo)
            record(result,group[pending.length],false)
            pending.push(result)
            return
          }
          if(result.suites){
            // Progress already completed before a project failure remains
            // visible, but its aggregate result is one failed project.
            for(const [i,suite] of result.suites.entries())record(suite,group[i],!result.projectFailed)
            if(result.projectFailed){
              failed=true
              reporter?.projectFailure()
            }else if(pending){
              if(pending.length!==group.length)throw Error('Missing browser test results')
              for(const [i,suite] of pending.entries()){
                reporter.count(suite.tests)
                if(config.collect)reports[group[i].slot]=suite
              }
            }
          }else if(pending&&result.loadError){
            // A release failure happens after the last file. Do not open
            // the next project against a fixture that did not close.
            const {message,stack}=result.tests[0].error
            throw Object.assign(Error(message),{stack})
          }else record(result,group[0])
        }
        try{
          const window=await runFile(group,config,signal,receive)
          if(window)windows.push(window)
        }catch(error){
          if(signal.aborted)break
          if(pending)throw error
          if(delivered){
            failed=true
            console.error(error)
          }else if(reporter){
            // No test result crossed the worker boundary. Account for the
            // worker failure without inventing a suite or a TAP assertion.
            failed=true
            reporter.projectFailure()
            console.error('Error running '+fileLabel(group[0].file)+':',error instanceof Error?error.message:error)
            console.error(error)
          }else receive(loadFailure(error))
        }
      }
    }
    await Promise.all(Array.from({length:Math.min(groups.length,config.concurrency)},consume))
  }
  // A module matching both browser and E2E patterns runs in both contexts.
  const jobs=[...files].flatMap(file=>(config.pageFiles.get(file)??['server']).map(kind=>({file,kind})))
  const kinds=Map.groupBy(jobs,job=>job.kind)
  if(reporter&&kinds.has('server')){
    reporter.section()
    await batch(kinds.get('server'))
  }
  const projects=config.pageFiles.size?await startup(signal,()=>browserProjects(config)):[]
  if(signal.aborted)return {results:[],passed:false}
  if(reporter){
    try{
      for(const project of projects){
        if(signal.aborted)break
        reporter.section(String(project.name))
        if(config.structured&&config.browser?.open&&project.launch.headless===true){
          const label=project.name?' (project "'+fileLabel(String(project.name))+'")':''
          console.warn('Warning: browser.open is set but playwright headless is explicitly true'+label+' — ignoring browser.open')
        }
        for(const kind of ['browser','e2e']){
          if(kinds.has(kind))await batch(kinds.get(kind).map(job=>({...job,project})))
        }
      }
      if(windows.length&&!signal.aborted)await waitForClose(windows.at(-1))
    }finally{
      for(const window of windows)window.close()
      const released=await Promise.allSettled(windows.map(window=>window.done))
      const failure=released.find(result=>result.status==='rejected')
      if(failure)throw failure.reason
    }
    if(!signal.aborted)reporter.finish(performance.now()-started)
  }else{
    // Machine-readable and legacy output retain discovery order even
    // when files finish in a different order.
    await batch(jobs.flatMap(job=>job.kind==='server'?[job]:projects.map(project=>({...job,project}))))
  }
  const covered=!config.collect||signal.aborted||
    await (await import('./test-coverage.mjs')).projectCoverage(reports,files,config.coverage,reporter,config.structured,config.root)
  return {results:rows.flat(),passed:covered&&!failed}
}

// Keep events arriving during a run, including writes while teardown awaits.
// Re-open watches after discovery so editors can replace a file atomically.
function changes(signal,config){
  let watchers=[],timer,pending,wake,rescan
  function close(){
    clearInterval(rescan)
    for(const watcher of watchers)watcher.close()
    watchers=[]
  }
  function enqueue(file){
    clearTimeout(timer)
    timer=setTimeout(()=>{
      pending=wake&&typeof file==='string'?file:'queued change'
      wake?.()
    },100)
  }
  signal.addEventListener('abort',()=>{clearTimeout(timer);close();wake?.()},{once:true})
  return {
    update(files){
      close()
      if(signal.aborted)return
      // Watch directories for newly discovered tests, including empty trees.
      // Ignore ordinary report files and trace output written by a test.
      const directories=config.directories
      function candidate(dir,base,directory){
        if(base.startsWith('.')||['target','node_modules'].includes(base))return false
        const path=resolve(dir,base)
        const name=relative(config.root,path).split(sep).join('/')
        if(matches(name,config.exclude))return false
        if(files.has(path)||directories.has(path)||directory)return true
        const kinds=categories(name,config)
        return kinds.some(kind=>config.types.includes(kind))&&(config.projectCli||config.include.length?matches(name,config.include):
          kinds[0]!=='server'||/\.(?:test|spec)\.(?:m?[jt]s|[jt]sx)$/.test(name))
      }
      for(const dir of config.directories??[]){
        const listener=watch(dir,(event,base)=>{
          if(!base)return enqueue()
          const path=resolve(dir,base)
          if(event!=='rename'&&(files.has(path)||directories.has(path)))return
          if(candidate(dir,base,statSync(path,{throwIfNoEntry:false})?.isDirectory()))enqueue()
        })
        listener.on('error',enqueue)
        watchers.push(listener)
      }
      // A dropped rename can leave an empty run waiting forever with no
      // file watcher to wake it. Recheck changed directories until the first
      // matching file appears. Never run setup just to poll for changes.
      if(!files.size&&directories?.size){
        const stamps=new Map()
        let scanning=false
        rescan=setInterval(async()=>{
          if(scanning||pending)return
          scanning=true
          try{
            for(const dir of directories){
              if(signal.aborted||directories!==config.directories)return
              const {mtimeNs}=await stat(dir,{bigint:true})
              if(stamps.get(dir)===mtimeNs)continue
              const entries=await readdir(dir,{withFileTypes:true})
              if(signal.aborted||directories!==config.directories)return
              stamps.set(dir,mtimeNs)
              if(entries.some(e=>(e.isFile()||e.isDirectory()&&!directories.has(resolve(dir,e.name)))&&
                candidate(dir,e.name,e.isDirectory())))return enqueue()
            }
          }catch{
            if(!signal.aborted&&directories===config.directories)enqueue()
          }finally{scanning=false}
        },1000)
      }
      for(const file of files){
        const stamp=()=>statSync(file,{throwIfNoEntry:false})?.mtimeMs
        let previous=stamp()
        const watcher=watch(file,()=>{
          const current=stamp()
          if(current!==previous){previous=current;enqueue(file)}
        })
        watcher.on('error',enqueue)
        watchers.push(watcher)
      }
    },
    async next(){
      if(!pending&&!signal.aborted)await new Promise(resolve=>{wake=resolve})
      wake=undefined
      const reason=pending
      pending=undefined
      return reason
    }
  }
}

async function start(config){
  const controller=new AbortController(),{signal}=controller
  const watcher=config.watch?changes(signal,config):null
  let retained,quit=false
  const interrupt=()=>{
    quit=true
    if(retained)retained.close()
    else controller.abort()
  }
  async function waitForClose(window){
    retained=window
    try{
      console.log('\nBrowser is open. Press Ctrl+C to close.')
      await window.done
    }finally{retained=undefined}
  }
  if(config.signal?.aborted)return 1
  config.signal?.addEventListener('abort',interrupt,{once:true})
  let code=0,watching=false
  process.on('SIGINT',interrupt)
  process.on('SIGTERM',interrupt)
  try{
    do{
      let teardown
      const files=new Set()
      config.matched=false
      config.pageFiles=new Map()
      // Both the installed project CLI and the structured API track the
      // discovered test union. Build tools can replace entire output trees
      // during a test. Such writes must not schedule another generation.
      config.watchFiles=watcher&&config.projectCli?new Set():undefined
      config.directories=watcher&&!config.structured?new Set():undefined
      config.collect=!!config.coverage&&!!(await import('./test-coverage.mjs')).settings(config.coverage,config.structured)
      try{
        if(config.setup){
          const url=pathToFileURL(resolve(config.root,config.setup)).href
          const hooks=await startup(signal,async()=>useCompiler(config.setup)
            ? await (await import('./load-module.mjs')).loadModule(url,import.meta.url)
            : await import(url))
          if(signal.aborted)break
          teardown=hooks.globalTeardown
          if(hooks.globalSetup)await startup(signal,()=>config.structured?hooks.globalSetup():hooks.globalSetup({signal}))
        }
        if(signal.aborted)break
        if(config.projectCli)await discoverProject(files,config,signal)
        else for(const root of config.paths??['.']){
          if(signal.aborted)break
          await discover(root,files,config,signal)
        }
        if(signal.aborted)break
        if(watcher&&(files.size||!config.structured)){
          // Keep directory discovery for an empty direct invocation.
          if(config.projectCli&&config.watchFiles.size)config.directories=undefined
          watcher.update(config.watchFiles??files)
        }
        if(!files.size){
          if(config.reporter&&!config.json&&(config.projectCli||config.include.length)){
            console.log(config.matched
              ?'No test files remain after filtering for type '+config.types.join(', ')
              :'No test files found matching pattern: '+config.include.join(', '))
          }else console.error('Pass a file or directory containing .test.js or .spec.mjs files')
          code=config.emptyCode??1
        }else{
          if(config.reporter&&!config.json){
            const kinds=[...config.pageFiles.values()].flat()
            const browser=kinds.filter(value=>value==='browser').length
            const server=files.size-config.pageFiles.size
            console.log('Found '+(server+kinds.length)+' test file(s) ('+server+' server, '+browser+' browser, '+(kinds.length-browser)+' e2e)')
          }
          const {results,passed}=await runFiles(files,config,signal,waitForClose)
          if(!signal.aborted){
            if(config.json){
              // Keep stdout machine-readable, but also surface import failures
              // when a caller sends the JSON report straight to a file.
              for(const row of results){
                if(row.status==='failed'&&row.name==='load'&&row.error)
                  console.error(fileLabel(row.file)+': '+row.error.message)
              }
              console.log(JSON.stringify(results))
            }
            else if(!config.reporter)for(const row of results)if(!config.quiet||row.status!=='skipped')console.log([row.status,row.file,row.suiteName,row.name,row.reason||row.error?.message].filter(Boolean).join(' '))
            code=Number(!passed)
          }
        }
      }catch(error){
        if(config.reporter&&!config.json)console.error('Error running tests:',error)
        else console.error(error)
        code=1
      }finally{
        try{await teardown?.()}catch(error){
          // A failed cleanup leaves an unknown fixture state. Do not run a
          // queued watch generation against it.
          if(!config.structured)console.error(error)
          code=1
          interrupt()
        }
      }
      if(!watcher||quit||(!files.size&&(config.structured||!config.directories?.size))||signal.aborted)break
      if(config.projectCli&&!watching){
        watching=true
        console.log('Watching for changes. Press Ctrl+C to stop.')
      }
      const reason=await watcher.next()
      if(config.projectCli&&!signal.aborted)console.log('\n↻ Change detected ('+reason+'), re-running tests...\n')
    }while(!signal.aborted)
    return config.signal?.aborted?1:code
  }finally{
    config.signal?.removeEventListener("abort",interrupt)
    interrupt()
    process.off('SIGINT',interrupt)
    process.off('SIGTERM',interrupt)
  }
}

async function browserProjects(config){
  if(config.structured){
    const {dependency}=await import('./test-coverage.mjs')
    try{dependency('playwright',config.root)}
    catch(error){
      if(error.code!=='MODULE_NOT_FOUND'||!error.message.includes("'playwright'"))throw error
      throw Error('Playwright is required to run browser and E2E tests. Install it with `npm i -D playwright`.')
    }
  }
  async function load(file){
    const url=pathToFileURL(resolve(config.root,file)).href
    const mod=useCompiler(file)
      ?await (await import('./load-module.mjs')).loadModule(url,import.meta.url):await import(url)
    return mod.default??mod
  }
  let settings=config.playwrightConfig
  if(typeof settings==='string')settings=await load(settings)
  else if(settings==null){
    for(const file of ['playwright.config.ts','playwright.config.js']){
      if(!statSync(resolve(config.root,file),{throwIfNoEntry:false})?.isFile())continue
      try{settings=await load(file);break}
      catch(error){
        // Only automatic discovery in the installed API tolerates a broken
        // candidate. The direct runner reports the first configuration error.
        if(!config.structured)throw error
      }
    }
  }
  return resolveBrowserProjects(settings,list(config.project),config.projectCli&&config.project!=null)
}

async function configured(input){
  const path=resolve(input.cwd??'.',input.config??'plasma.json')
  let text
  try{text=await readFile(path,'utf8')}
  catch(error){
    if(!input.config&&error.code==='ENOENT')return mergeTestOptions(input)
    throw error
  }
  if(text.charCodeAt(0)===0xfeff)text=text.slice(1)
  let parsed
  try{parsed=JSON.parse(text)}
  catch{
    const {dependency}=await import('./test-coverage.mjs')
    const errors=[]
    const {parse,printParseErrorCode}=dependency('jsonc-parser')
    parsed=parse(text,errors,{allowTrailingComma:true})
    if(parsed===undefined&&errors.every(e=>printParseErrorCode(e.error)==='ValueExpected'))return mergeTestOptions(input)
    if(errors.length)throw Error('Invalid test configuration in '+path)
  }
  if(!parsed||Array.isArray(parsed)||typeof parsed!=='object')throw Error('Expected an object in '+path)
  const test=input.projectCli?projectSettings(parsed.test,path,input.cwd??'.'):parsed.test
  return mergeTestOptions(input,test)
}

let active=false
export function runPlasmaTest(input={}){
  return invoke(input,false)
}
export function runRemixTest(input={}){
  return invoke(input,true)
}
async function invoke(input,structured){
  if(!structured&&input.signal?.aborted)return 1
  if(active)throw Error('The process already has an active test run')
  const previous=process.cwd()
  const cwd=resolve(input.cwd??previous)
  if(!structured&&!isMainThread&&cwd!==previous)throw Error('Cannot change the working directory within a thread')
  process.env.NODE_ENV??='test'
  active=true
  try{
    // Direct invocation resolves its optional settings file before chdir.
    // Structured calls only consult the supplied object.
    const settings=structured?undefined:resolveSettings(await configured(input))
    if(isMainThread&&cwd!==previous)process.chdir(cwd)
    const config=options(settings??resolveInvocation(input),structured)
    config.root=isMainThread?process.cwd():await realpath(cwd).catch(()=>cwd)
    if(input.coverage?.retain!==undefined&&typeof input.coverage.retain!=='boolean')
      throw Error('Expected a boolean for coverage.retain')
    if(config.coverage&&input.coverage?.retain)config.coverage.session=input.coverage
    // Capture the caller's preference before a setup module can change
    // process.env. Each invocation still reads its own terminal settings.
    if(config.reporter&&!config.json)config.colour=(await import('./test-reporters.mjs')).useColour(process.env)
    return await start(config)
  }finally{
    active=false
    if(isMainThread&&process.cwd()!==previous)process.chdir(previous)
  }
}

function loadFailure(error){
  // A module can throw any value. Never transport a foreign message or
  // stack object over IPC, or invoke those accessors on a non-Error.
  let message='Unable to describe thrown value',stack
  try{
    if(error instanceof Error){
      message=String(error.message)
      const trace=error.stack
      if(typeof trace==='string')stack=trace
    }else message=String(error)
  }catch{} // A custom conversion or stack getter can itself throw.
  return {loadError:true,tests:[{name:'load',suiteName:'',duration:0,status:'failed',
    error:{message,stack}}]}
}

async function workerReport(file,patterns,flags){
  const port=parentPort??process
  const control=new AbortController()
  const receive=message=>{if(message?.kind==='plasma:cancel')control.abort()}
  port.on('message',receive)
  try{return await execute(file,patterns,flags,control.signal)}
  catch(error){
    // A failed import or browser launch is a result too. Send the original
    // diagnostic over IPC rather than relying on process stderr.
    return loadFailure(error)
  }finally{port.off('message',receive)}
}

async function main(){
  if(parentPort){
    parentPort.postMessage({kind:'plasma:result',report:await workerReport(workerData.file,workerData.patterns,workerData.flags)})
  }else if(process.argv[2]==='--worker'&&process.send){
    const report=await workerReport(process.argv[3],JSON.parse(process.argv[5]),JSON.parse(process.argv[4]))
    process.send({kind:'plasma:result',report},()=>process.disconnect())
  }else{
    const project=process.argv[2]==='--project-cli'
    const controlled=project&&process.argv[3]==='--pipe-control'
    const control=new AbortController()
    if(controlled)process.stdin.once('end',()=>control.abort()).resume()
    try{
      const input=parseTestArgs(process.argv.slice(controlled?4:project?3:2),project)
      if(controlled)input.signal=control.signal
      process.exitCode=await runPlasmaTest(input)
    }catch(error){console.error(error.message);process.exitCode=1}
    finally{if(controlled)process.stdin.destroy()}
  }
}

// Keep the public namespace synchronous for both Node loaders. Workers
// enter only through this file and surface failures to their parent.
if(import.meta.main)main().catch(error=>{console.error(error);process.exitCode=1})
