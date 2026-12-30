// The project command uses patterns. Direct invocation also accepts literal
// file and directory paths, including JS-only projects with no configuration.
import {dirname,resolve,relative,sep} from 'node:path'
import {parseArgs} from 'node:util'
import {availableParallelism} from 'node:os'

export const pools=Object.freeze(['forks','threads'])
const string={type:'string'},many={...string,multiple:true},flag={type:'boolean'}
const definitions={
  config:string,pool:string,project:{...many,short:'p'},type:{...many,short:'t'},
  setup:{...string,short:'s'},playwrightConfig:string,concurrency:{...string,short:'c'},
  reporter:{...string,short:'r'},quiet:{...flag,short:'q'},'no-quiet':flag,
  watch:{...flag,short:'w'},'no-watch':flag,only:many,json:flag,
  'worker-shutdown-timeout':string,glob:many,exclude:many,
  'glob.browser':many,'glob.e2e':many,'glob.exclude':many,'glob.test':many,
  'browser.echo':flag,'no-browser.echo':flag,'browser.open':flag,'no-browser.open':flag,
  coverage:flag,'no-coverage':flag,'coverage.dir':string,'coverage.include':many,
  'coverage.exclude':many,'coverage.statements':string,'coverage.functions':string,
  'coverage.lines':string,'coverage.branches':string,
}
// Share aliases and repeatability with the portable CLI without exporting
// the mutable parser definitions.
export function testOption(key){
  const {short,type,multiple}=definitions[key]
  return {short,type,multiple}
}
function clean(obj){
  return Object.fromEntries(Object.entries(obj).filter(([,value])=>value!==undefined))
}
function number(text,key){
  if(text===undefined)return
  if(!text.trim()||!Number.isFinite(Number(text)))throw Error(key==='concurrency'?'Expected positive integer concurrency':'Expected a number after --'+key)
  return Number(text)
}
function matchName(name){
  return /[*?()[\]{}\\/]/.test(name)||/\.tsx?$/.test(name)?name:'**/*'+name+'*.test*.{ts,tsx}'
}
export function parseTestArgs(args,project=false){
  const {values:v,tokens,positionals}=parseArgs({args,options:definitions,tokens:true,allowPositionals:true})
  function last(key){
    const item=tokens.findLast(t=>t.kind==='option'&&(t.name===key||t.name==='no-'+key))
    if(item)return item.name===key
  }
  const browser=clean({echo:last('browser.echo'),open:last('browser.open')})
  const glob=clean({test:project&&positionals.length?positionals.map(matchName):v['glob.test']??v.glob,
    exclude:v['glob.exclude']??v.exclude,browser:v['glob.browser'],e2e:v['glob.e2e']})
  const options=clean({dir:v['coverage.dir'],include:v['coverage.include'],exclude:v['coverage.exclude']})
  for(const key of ['lines','functions','statements','branches']){
    const n=number(v['coverage.'+key],'coverage.'+key)
    if(n!==undefined)options[key]=n
  }
  const enabled=last('coverage')
  const coverage=enabled===false?false:enabled===true?{...options,enabled:true}:
    Object.keys(options).length?{...options,enabled:project?'inherit':true}:undefined
  const paths=project?['.']:positionals
  if(!paths.length&&(Object.keys(glob).length||v.config||v.type||v.project||v.playwrightConfig||coverage||v.reporter))paths.push('.')
  return clean({paths,emptyCode:project?1:2,projectCli:project,
    browser:Object.keys(browser).length?browser:undefined,
    coverage,glob,config:v.config,json:v.json,watch:last('watch'),quiet:last('quiet'),
    only:v.only,setup:v.setup,playwrightConfig:v.playwrightConfig,project:v.project,
    type:v.type,pool:v.pool,concurrency:number(v.concurrency,'concurrency'),
    workerShutdownTimeoutMs:number(v['worker-shutdown-timeout'],'worker-shutdown-timeout'),reporter:v.reporter})
}
export function mergeTestOptions(input,test={}){
  const browserRequested=test.playwright||test.playwrightConfig||input.playwrightConfig||input.project
  const defaults=input.projectCli?{
    reporter:process.env.CI==='true'?'files':'spec',
    type:['server','browser','e2e'],concurrency:availableParallelism(),
  }:{type:browserRequested?['server','browser','e2e']:['server']}
  const glob={
    ...(input.projectCli?{test:'**/*.test{,.e2e,.browser}.{ts,tsx}'}:{}),
    ...test.glob,...clean({test:test.files,browser:test.browserFiles,e2e:test.e2eFiles,exclude:test.exclude})
  }
  for(const [key,value] of Object.entries(input.glob??{}))if(value?.length)glob[key]=value
  const base=test.coverage
  let coverage=input.coverage??base
  if(input.coverage&&typeof input.coverage==='object'){
    const enabled=input.coverage.enabled==='inherit'?
      (typeof base==='boolean'?base:(base!=null&&base.enabled!==false)):input.coverage.enabled!==false
    coverage={...base,...input.coverage,enabled}
  }else if(input.coverage===true)coverage={...base,enabled:true}
  return {...defaults,...test,...input,glob,coverage,
    browser:{...test.browser,...clean({echo:test.playwright?.echo,open:test.playwright?.open}),...input.browser},
    playwrightConfig:input.playwrightConfig??test.playwright?.configFile??test.playwrightConfig,
    project:input.project??test.playwright?.projects??test.project}
}


const list=value=>Array.isArray(value)?[...value]:[value]
const csv=value=>list(value).flatMap(item=>item.split(',').map(s=>s.trim()).filter(Boolean))
const engines=['chromium','firefox','webkit']
const pageKeys=['bypassCSP','colorScheme','deviceScaleFactor','extraHTTPHeaders','geolocation',
  'hasTouch','httpCredentials','ignoreHTTPSErrors','isMobile','javaScriptEnabled','locale',
  'offline','permissions','storageState','timezoneId','userAgent','viewport','navigationTimeout','actionTimeout']

export function resolveBrowserProjects(config,selected=[],explicitProjectFilter=false){
  if(config!=null&&(typeof config!=='object'||Array.isArray(config)))throw Error('Expected a Playwright configuration object')
  if(config?.projects!=null&&!Array.isArray(config.projects))throw Error('Expected a Playwright projects array')
  // Preserve the direct CLI's built-in browser names without requiring a
  // configuration file. Configured projects run in declaration order.
  const projects=!config&&selected.length&&!explicitProjectFilter
    ? engines.map(name=>({name,use:{browserName:name}}))
    : config?.projects?.length?config.projects:[{name:'chromium'}]
  const matches=selected.length||explicitProjectFilter?projects.filter(p=>p.name&&selected.includes(p.name)):projects
  if(!matches.length&&explicitProjectFilter)throw Error('No playwright projects found with name(s) "'+selected.join(', ')+'"')
  if(!matches.length)throw Error('Unknown Playwright project '+selected.join(', '))
  return matches.map(project=>{
    const use={...config?.use,...project.use}
    const engine=use.browserName??'chromium'
    if(!engines.includes(engine))throw Error('Unsupported browser "'+engine+'". Supported browsers are: '+engines.join(', '))
    const launch=clean({headless:use.headless,channel:use.channel})
    const options=Object.fromEntries(pageKeys.filter(key=>use[key]!==undefined).map(key=>[key,use[key]]))
    return {name:project.name,engine,launch,options}
  })
}
function expression(input){
  let {source,flags}=typeof input==='string'?{source:input,flags:'i'}:input
  if(typeof input==='string'&&input.startsWith('/')){
    let end=0
    for(let i=1;i<input.length;i++){
      if(input[i]==='\\')i++
      else if(input[i]==='/')end=i
    }
    if(end){source=input.slice(1,end);flags=input.slice(end+1)}
  }
  try{new RegExp(source,flags)}catch(error){
    throw Error('Invalid --only pattern "'+input+'". --only patterns must be valid JavaScript regular expressions, or regex literals like "/pattern/flags". '+error.message)
  }
  return {source,flags}
}
// The programmatic contract is independent of plasma.json and the direct
// command's aliases, literal paths and JSON output mode.
export function resolveInvocation(input){
  const {glob,browser,coverage,setup,playwrightConfig,pool,only,project,quiet,watch,concurrency}=input
  const reporter=input.reporter??(process.env.CI==='true'?'files':'spec')
  return resolveSettings({
    glob:glob??{},browser:browser??{},coverage,setup,playwrightConfig,pool,only,project,quiet,watch,concurrency,
    expandCategories:glob?.browser!=null||glob?.e2e!=null,
    reporter:['files','dot','tap'].includes(reporter)?reporter:'spec',
    type:input.type??['server','browser','e2e'],projectCli:true
  },true)
}
export function resolveSettings(input,structured=false){
  const resolved={...input}
  const project=input.projectCli
  const {glob={},browser={},coverage:c}=input
  const runAll=project?'**/*.test{,.e2e,.browser}.{ts,tsx}':undefined
  const extensions=project?'{ts,tsx}':'{js,mjs,ts,mts,jsx,tsx}'
  resolved.glob={
    test:glob.test===undefined&&!project?[]:list(glob.test??runAll),
    exclude:list(glob.exclude??(project?['node_modules/**']:[])),
    browser:list(glob.browser??'**/*.test.browser.'+extensions),
    e2e:list(glob.e2e??'**/*.test.e2e.'+extensions)
  }
  resolved.pool=input.pool??'forks'
  resolved.concurrency=Number(input.concurrency??(project?availableParallelism():1))
  if(!Number.isInteger(resolved.concurrency)||resolved.concurrency<1){
    if(structured)throw Error('Invalid concurrency value "'+input.concurrency+'". Expected a positive integer')
    throw Error('Expected positive integer concurrency')
  }
  resolved.watch=input.watch??false
  resolved.quiet=input.quiet??false
  resolved.browser={echo:browser.echo??false,open:browser.open??false}
  if(c&&c.enabled!==false&&c.enabled!=='inherit'){
    resolved.coverage={dir:c.dir??'.coverage',include:c.include==null?undefined:list(c.include),
      exclude:c.exclude==null?undefined:list(c.exclude)}
    for(const name of ['statements','lines','branches','functions']){
      const value=c[name]===undefined?undefined:Number(c[name])
      if(Number.isNaN(value))throw Error('Invalid coverage.'+name+' value "'+c[name]+'". Expected a number')
      resolved.coverage[name]=value
    }
  }else resolved.coverage=undefined
  if(structured&&!pools.includes(resolved.pool))throw Error('Unsupported test pool "'+resolved.pool+'". Supported pools are: '+pools.join(', '))
  if(input.only!=null)resolved.only=list(input.only).map(expression)
  if(input.project!=null)resolved.project=csv(input.project)
  resolved.type=csv(input.type??['server'])
  return resolved
}

// Normalise file-backed values before merging CLI overrides. Explicit options
// on the command line still resolve from the invocation directory.
export function projectSettings(test={},file,cwd){
  const dir=dirname(file)
  function object(value,name,keys){
    if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Expected object at '+name)
    const result={}
    for(const [key,item] of Object.entries(value)){
      if(!Object.hasOwn(keys,key))throw Error('Unknown setting '+name+'.'+key)
      result[key]=keys[key](item,name+'.'+key)
    }
    return result
  }
  function check(valid,value,name){
    if(!valid)throw Error('Invalid setting '+name+' in '+file)
    return value
  }
  const bool=(v,k)=>check(typeof v==='boolean',v,k)
  const numeric=(v,k)=>check(Number.isFinite(v),v,k)
  const choice=(...allowed)=>(v,k)=>check(allowed.includes(v),v,k)
  const path=(v,k)=>resolve(dir,check(typeof v==='string',v,k))
  const strings=(v,k)=>check(Array.isArray(v)&&v.every(s=>typeof s==='string'),v,k)
  const patterns=(v,k)=>strings(v,k).map(s=>relative(cwd,path(s,k)).split(sep).join('/'))
  return object(test,'test',{
    only:(v,k)=>{strings(v,k).forEach(expression);return v},
    concurrency:(v,k)=>check(Number.isInteger(v)&&v>0,v,k),
    pool:choice('threads','forks'),quiet:bool,watch:bool,setup:path,
    reporter:choice('spec','files','tap','dot'),
    type:(v,k)=>strings(v,k).map(t=>choice('server','browser','e2e')(t,k)),
    files:patterns,e2eFiles:patterns,browserFiles:patterns,exclude:patterns,
    playwright:(v,k)=>object(v,k,{configFile:path,projects:strings,echo:bool,open:bool}),
    coverage:(v,k)=>object(v,k,{
      enabled:bool,dir:path,include:patterns,exclude:patterns,
      statements:numeric,lines:numeric,branches:numeric,functions:numeric
    }),
  })
}
