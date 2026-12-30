import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {lstat,readdir} from 'node:fs/promises'
import {basename,resolve,join} from 'node:path'
import {findConfigPath,loadRemixConfig,assetSettings} from './cli-config.js'
import {assetInspectionInput,installedPackage,nativeProgram} from './native-host.js'
export {loadConfig} from './cli-config.js'

const commands = ['new','assets','completion','db','doctor','help','routes','test','version']

const usage = {
  ROUTES_FILE_NOT_FOUND:['Routes file not found','Run the command from a project containing app/routes.ts.'],
  TARGET_DIRECTORY_NOT_EMPTY:['Target directory is not empty','Re-run with --force to continue.'],
  TARGET_PATH_NOT_DIRECTORY:['Target path is not a directory','Choose a directory path for the new app target.'],
  MISSING_TARGET_DIRECTORY:['Missing target directory','Pass a target directory, for example `plasma new my-app`.'],
  APP_NAME_UNAVAILABLE:['Could not determine an app name','Pass --app-name or choose a directory with a name.'],
  INVALID_PACKAGE_NAME:['Could not derive a valid package name','Choose an app name containing letters or digits.'],
  MISSING_OPTION_VALUE:['Missing option value','Pass a value immediately after the option.'],
  INVALID_OPTION_VALUE:['Invalid option value','Check the command help for the supported option syntax.'],
  INVALID_FLAG_COMBINATION:['Invalid flag combination','Remove one of the conflicting flags and try again.'],
  UNKNOWN_ARGUMENT:['Unknown argument','Run the command with --help to see supported arguments.'],
  UNEXPECTED_ARGUMENT:['Unexpected extra argument','Remove the extra argument or run the command with --help.'],
  UNKNOWN_COMMAND:['Unknown command','Run `plasma help` to see available commands.'],
  UNKNOWN_HELP_TOPIC:['Unknown help topic','Run `plasma help` to see available commands and help topics.']
}

function usageError(code,details,topic) {
  const [title,fix] = usage[code]
  return Object.assign(Error(details),{code:'RMX_'+code,title,fix,topic,showHelp:true})
}

function unexpected(arg,topic) {
  const code = arg.startsWith('-') ? 'UNKNOWN_ARGUMENT' : 'UNEXPECTED_ARGUMENT'
  return usageError(code,usage[code][0]+': '+arg,topic)
}

async function readSettings(cwd,path) {
  try { return await loadRemixConfig(cwd,path) }
  catch (cause) {
    if (cause.name==='CliError') throw cause
    throw Error('Error [RMX_INTERNAL_ERROR] Unexpected Remix CLI error\n'+cause.message,{cause})
  }
}

function parse(argv) {
  if (!Array.isArray(argv)||argv.some(value=>typeof value!=='string'||value.includes('\0'))) {
    throw TypeError('Expected an array of command arguments')
  }
  const args = []
  let index = 0, config, noColor = false
  while (argv[index]==='--') index++
  for (; index<argv.length; index++) {
    const arg = argv[index]
    if (arg==='--') {
      args.push(...argv.slice(index))
      break
    }
    if (arg==='--no-color') noColor = true
    else if (arg==='--config'||arg.startsWith('--config=')) {
      config = arg==='--config'?argv[++index]:arg.slice('--config='.length)
      if (!config || (arg==='--config'&&config.startsWith('-'))) {
        throw usageError('MISSING_OPTION_VALUE','--config requires a value.')
      }
    } else args.push(arg)
  }
  let start = 0
  while(args[start]==='--') start++
  return {config,noColor,args:args.slice(start)}
}

// Validate each option before dispatch, including duplicates.
// A later --force must never turn a malformed switch into a confirmation.
function commandOptions(topic,rest,strings,switches) {
  const values = new Map()
  let target
  for (let i=0; i<rest.length; i++) {
    const arg = rest[i]
    if (switches.includes(arg)) values.set(arg,true)
    else if (topic==='new' && arg && !arg.startsWith('-') && target===undefined) target = arg
    else {
      const at = arg.indexOf('=')
      const key = at<0 ? arg : arg.slice(0,at)
      if (!strings.includes(key)) throw unexpected(arg,topic)
      const value = at<0 ? rest[++i] : arg.slice(at+1)
      if (!value || (at<0&&value.startsWith('-'))) throw usageError('MISSING_OPTION_VALUE',key+' requires a value.',topic)
      values.set(key,value)
    }
  }
  const flags = Array.from(values,([key,value])=>value===true?key:key+'='+value)
  return {target,values,flags}
}

const migrations = ['--journal-table','--migrations']
const database = {
  migrate:[...migrations,'--to'],rollback:[...migrations,'--to','--step'],
  status:migrations,seed:['--seed'],reset:[...migrations,'--seed'],wipe:[]
}
function dbArgs([action,...rest]) {
  if (action==='--file'||action.startsWith('--file=')) {
    throw Error('Configure a SQLite file in the project settings. Both wipe and reset require --force.')
  }
  if (!Object.hasOwn(database,action)) throw Error('Unknown database command')
  const confirm = action==='wipe'||action==='reset'
  const switches = confirm ? ['--force'] : action==='rollback' ? ['--dry-run'] : []
  const {values,flags} = commandOptions('db',rest,['--connection-env',...database[action]],switches)
  if (confirm&&!values.has('--force')) throw Error('Database '+action+' requires --force')
  if (values.has('--step')) {
    if (values.has('--to')) throw Error('Options --step and --to are mutually exclusive')
    const step = Number(values.get('--step'))
    if (!Number.isInteger(step)||step<1) throw Error('Option --step expects a positive integer')
  }
  return ['db',action,...flags]
}

function nativeArgs(command,rest,cwd) {
  if (command==='db') return dbArgs(rest)
  if (command==='new') {
    const {target,values} = commandOptions(command,rest,['--app-name'],['--force'])
    if (!target) throw usageError('MISSING_TARGET_DIRECTORY','A target directory is required.',command)
    // Resolve before deriving the default name or creating any directories.
    // Do not create cancelled components of a relative destination.
    const directory = resolve(cwd,target)
    const name = values.get('--app-name') ?? basename(directory)
    if (!name) throw usageError('APP_NAME_UNAVAILABLE','Could not determine an app name from the target directory.',command)
    if (!/[a-z0-9]/.test(name.toLowerCase())) {
      throw usageError('INVALID_PACKAGE_NAME','Could not derive a valid package name from "'+name+'".',command)
    }
    return {directory,name,explicit:values.has('--app-name'),force:values.has('--force')}
  }
  if (command==='assets') {
    // Reject the first flag or excess positional before checking the action.
    for (const [i,arg] of rest.entries()) {
      if (i>=2||arg.startsWith('-')) throw unexpected(arg,command)
    }
    if (rest.length && rest[0]!=='inspect') throw usageError('UNKNOWN_COMMAND','Unknown command: assets '+rest[0],command)
    if (rest.length===1) throw usageError('INVALID_OPTION_VALUE','`plasma assets inspect` requires a URL or file path.',command)
    return [command,...rest]
  }
  if (command==='doctor'||command==='routes') {
    const flags = command==='routes' ? ['--json','--table','--no-headers','--verbose'] : ['--json','--strict','--no-strict','--fix']
    for (const arg of rest) if (!flags.includes(arg)) throw unexpected(arg,command)
    if (command==='routes') {
      const conflict = message=>usageError('INVALID_FLAG_COMBINATION',message,command)
      if (rest.includes('--json')) {
        if (rest.includes('--table')) throw conflict('Cannot combine --json with --table.')
        if (rest.includes('--verbose')) throw conflict('Cannot combine --json with --verbose.')
      }
      if (rest.includes('--no-headers')&&!rest.includes('--table')) throw conflict('Cannot use --no-headers without --table.')
    }
    return [command,...rest]
  }
  return [command,...rest]
}

// Drain the streams independently with backpressure. Closing a test host's
// control pipe lets the runner finish teardown on interruption or parent EOF.
function execute(cwd,file,args,{noColor,controlled,quiet}) {
  const env = {...process.env}
  if (noColor) {
    delete env.FORCE_COLOR
    env.NO_COLOR='1'
  }
  return new Promise((done,fail)=>{
    const child = spawn(file,args,{cwd,env,stdio:[controlled?'pipe':'ignore','pipe','pipe'],windowsHide:true})
    const output=child.stdout
    const stop = signal=>{
      if (controlled) child.stdin.end()
      else child.kill(signal)
    }
    const interrupt = ()=>stop('SIGINT')
    const terminate = ()=>stop('SIGTERM')
    process.once('SIGINT',interrupt)
    process.once('SIGTERM',terminate)
    const release = ()=>{
      process.off('SIGINT',interrupt)
      process.off('SIGTERM',terminate)
    }
    child.once('error',error=>{
      release()
      output.unpipe(process.stdout)
      child.stderr.unpipe(process.stderr)
      fail(error)
    })
    child.once('close',code=>{
      release()
      done(code??1)
    })
    if(quiet)output.resume()
    else output.pipe(process.stdout,{end:false})
    child.stderr.pipe(process.stderr,{end:false})
  })
}

/** Use the native dispatcher for project operations and the installed
 * JavaScript runner for test discovery. No shell interprets arguments. */
export async function runRemix(argv = process.argv.slice(2),options = {}) {
  let noColor = false
  try {
    const cwd = resolve(options.cwd?.trim() || '.')
    const compatibility = Object.hasOwn(options,'compatibility') ? options.compatibility : undefined
    if(compatibility!==undefined&&compatibility!=='remix-3.5.0') throw new TypeError('Unsupported CLI compatibility version')
    const typescript = compatibility==='remix-3.5.0'
    const parsed = parse(argv)
    const {args,config} = parsed
    noColor = parsed.noColor
    const [command,...rest] = args
    const separator = rest.indexOf('--')
    const optionArgs = separator<0 ? rest : rest.slice(0,separator)
    const completing = command==='completion'&&separator===0
    const help = !completing &&
      (command==='test'?optionArgs:rest).some(arg=>arg==='--help'||arg==='-h')
    const selected = config && resolve(cwd,config)
    // A missing explicit file takes precedence over local argument errors.
    // The asset command also accepts declarative compiler settings.
    let settings
    const nativeAssets = selected && command==='assets' && !help && basename(selected)==='plasma.json'
    if (selected && (!nativeAssets || !existsSync(selected))) {
      settings = await readSettings(cwd,selected)
    }
    if (command==='--version' || command==='-v' || (command==='version'&&!rest.length)) {
      process.stdout.write((options.remixVersion?.trim()||installedPackage().version)+'\n')
      return 0
    }
    if (command===undefined || command==='--help' || command==='-h') {
      return (await import('./package-help.js')).printHelp(undefined,noColor)
    }
    // The native program also has standalone Blood and private commands.
    // The programmatic interface must never invoke these as a fallback.
    if (!commands.includes(command)) throw usageError('UNKNOWN_COMMAND','Unknown command: '+command)
    const implicitHelp = !rest.length && ['new','db','completion'].includes(command)
    if (command==='help'||help||implicitHelp) {
      const {printHelp}=await import('./package-help.js')
      if (command!=='help'||help) return printHelp(command,noColor)
      if (rest.length>1 || rest.length===1&&!commands.includes(rest[0])) {
        throw usageError('UNKNOWN_HELP_TOPIC','Unknown help topic: '+rest.join(' '))
      }
      return printHelp(rest[0],noColor)
    }
    if (command==='version') throw unexpected(rest[0],command)
    // Assets has no local flags. Report even a separator as an unknown argument.
    const assets = command==='assets' ? nativeArgs(command,rest,cwd) : undefined
    // A leading separator left after global extraction ends that pass.
    // Do not let a second parser reinterpret a rejected local option as
    // a new configuration path, particularly on a destructive command.
    if (separator>=0 && command!=='test' && !completing) throw Error('Unexpected -- separator')
    const global = arg=>arg==='--no-color'||arg==='--config'||arg.startsWith('--config=')
    if (optionArgs.some(global)) throw Error('Unexpected global option after --')
    // db and assets parse their invocation before reading project settings.
    // doctor and test resolve the configured defaults before local flags.
    const invocation = command==='db' ? nativeArgs(command,rest,cwd) : assets
    const project = ['test','db','assets','doctor'].includes(command)
    const path = selected ?? (project ? await findConfigPath(cwd) : undefined)
    const flags = path ? ['--config',path] : []
    if(path&&!settings) {
      if(command==='assets'&&basename(path)==='plasma.json')settings=await assetSettings(cwd,path)
      else if(command!=='doctor'||basename(path)!=='plasma.json'||!existsSync(join(path,'..','workspace.blood')))settings=await readSettings(cwd,path)
    }
    if (command==='assets' && (!path || (settings && settings.assets===undefined))) {
      const name = path ? 'remix.json' : 'plasma.json'
      throw Object.assign(Error('Asset configuration is missing from '+name+'.'),{
        code:'RMX_ASSETS_CONFIG_REQUIRED',title:'Asset configuration is required',
        fix:'Add an assets configuration to '+name+'.'
      })
    }
    if (command==='test') {
      const invalid = optionArgs.find(arg=>/^--(?:json|glob|exclude|worker-shutdown-timeout)(?:=|$)/.test(arg))
      if (invalid) throw unexpected(invalid,command)
      return await execute(cwd,process.execPath,[
        join(import.meta.dirname,'test-cli.mjs'),'--project-cli','--pipe-control',...flags,...rest
      ],{noColor,controlled:true})
    }
    const native = invocation ?? nativeArgs(command,rest,cwd)
    if (command==='assets' && rest[0]==='inspect') {
      try { native[native.length-1] = assetInspectionInput(rest[1]) }
      catch (cause) { throw Error('Error [RMX_INTERNAL_ERROR] Unexpected Remix CLI error\n'+cause.message,{cause}) }
    }
    if(command==='assets') {
      const {showAssets}=await import('./cli-assets.js')
      return await showAssets(settings.assets,rest.length?native.at(-1):undefined)
    }
    if(command==='completion'){
      const {completion}=await import('./cli-completion.js')
      return completion(rest)
    }
    if(command==='db'){
      const {databaseCommand}=await import('./cli-database.js')
      return await databaseCommand(cwd,path,settings?.db,native.slice(1))
    }
    if(command==='new'){
      const {directory,name,force}=native
      process.stderr.write('\n• Prepare target directory...\n')
      const info=await lstat(directory).catch(e=>{if(e.code!=='ENOENT')throw e})
      if(info&&!info.isDirectory())throw usageError('TARGET_PATH_NOT_DIRECTORY','Target path is not a directory: '+directory,command)
      if(info&&!force&&(await readdir(directory)).length)throw usageError('TARGET_DIRECTORY_NOT_EMPTY',
        'Target directory is not empty: '+directory+'. Re-run with --force to continue.',command)
      const {createProject}=await import('./cli-new.js')
      return await createProject(typescript?null:nativeProgram(),cwd,native,noColor,execute,typescript)
    }
    if (typescript||Object.hasOwn(options,'project')){
      const {inspectProject,nodeProject}=await import('./cli-project.js')
      const adapter=Object.hasOwn(options,'project')?options.project:nodeProject
      const status=await inspectProject(cwd,adapter,command,rest,settings?.doctor)
      if(status!==undefined)return status
      if(typescript)throw usageError('ROUTES_FILE_NOT_FOUND','No app/routes.ts found from '+cwd,command)
    }
    if(command==='doctor'){
      // Resolve precedence once. The native interface deliberately rejects
      // a conflicting or repeated pair supplied directly on the command line.
      const strict=rest.findLast(arg=>arg==='--strict'||arg==='--no-strict')??
        (settings?.doctor?.strict?'--strict':'--no-strict')
      const flags=new Set(rest.filter(arg=>arg!=='--strict'&&arg!=='--no-strict'))
      return await execute(cwd,nativeProgram(),[command,...flags,strict],{noColor})
    }
    return await execute(cwd,nativeProgram(),native,{noColor})
  } catch(error) {
    if (error?.code?.startsWith('RMX_TARGET_')) process.stderr.write('✗ Prepare target directory\n\n')
    if (error?.title && error.code?.startsWith('RMX_')) {
      process.stderr.write('Error ['+error.code+'] '+error.title+'\n'+error.message+'\n')
      if (error.fix) process.stderr.write('\nTry:\n  '+error.fix+'\n')
      if (error.showHelp) {
        const {printHelp}=await import('./package-help.js')
        process.stderr.write('\n')
        printHelp(error.topic,noColor,process.stderr)
      }
    } else process.stderr.write(String(error?.message??error)+'\n')
    return 1
  }
}
