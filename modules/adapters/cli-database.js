import {resolve,dirname} from 'node:path'
import {mkdir} from 'node:fs/promises'
import {runRemixDb} from './table-cli.js'
import {loadMigrations,loadSeed} from './table-migrations-node.js'

function setting(value) {
  if (typeof value==='string') return value
  const result=process.env[value.env]||value.default
  if (!result) throw Error('Database environment variable '+value.env+' is not set')
  return result
}

async function open(adapter,dir,override) {
  const value=key=>setting(override?{env:override}:adapter[key])
  switch(adapter.type){
    case 'sqlite': {
      const {createSqliteDatabase}=await import('./table-driver-sqlite.js')
      const name=value('filename')
      if(!name)throw Error('Missing SQLite filename')
      const filename=name===':memory:'?name:resolve(dir,name)
      if(filename!==':memory:')await mkdir(dirname(filename),{recursive:true})
      return createSqliteDatabase({filename,foreignKeys:adapter.foreignKeys,busyTimeout:adapter.busyTimeout})
    }
    case 'postgres': {
      const {createPostgresDatabase}=await import('./table-driver-postgres.js')
      return createPostgresDatabase({connectionString:value('connectionString')},
        {maintenanceDatabase:adapter.maintenanceDatabase,template:adapter.template})
    }
    case 'mysql': {
      const {createMysqlDatabase}=await import('./table-driver-mysql.js')
      return createMysqlDatabase({uri:value('uri'),multipleStatements:true},
        {characterSet:adapter.characterSet,collation:adapter.collation})
    }
    default:throw Error('Unknown database type')
  }
}

// Arguments have already been checked, including repeated flags. Do not
// touch an environment setting or an installation during argument parsing.
export async function databaseCommand(cwd,path,config,[command,...flags]) {
  if(!config)throw Error('Database configuration is required')
  if((command==='wipe'||command==='reset')&&!flags.includes('--force'))throw Error('Expected --force')
  function option(key) {
    const prefix='--'+key+'='
    return flags.find(arg=>arg.startsWith(prefix))?.slice(prefix.length)
  }
  const override=option('connection-env')
  const directory=option('migrations')?resolve(cwd,option('migrations')):config.migrations?.directory
  const filename=option('seed')?resolve(cwd,option('seed')):config.seed
  const plan={command,to:option('to'),journalTable:option('journal-table')??config.migrations?.journalTable}
  if(command!=='seed'&&command!=='wipe'){
    if(!directory)throw Error('Database command "'+command+'" requires db.migrations.directory or --migrations')
    plan.migrations=await loadMigrations(directory)
  }
  if(command==='seed'||command==='reset'&&filename){
    if(!filename)throw Error('Database command "seed" requires db.seed or --seed')
    plan.seed=await loadSeed(filename)
  }
  if(command==='rollback'){
    if(option('step'))plan.step=Number(option('step'))
    plan.dryRun=flags.includes('--dry-run')
  }
  const db=await open(config.adapter,override?cwd:dirname(path),override)
  let failure
  try{return await runRemixDb({...plan,db})}
  catch(error){failure=error;throw error}
  finally{
    try{await db.close()}
    catch(error){
      if(failure)throw new AggregateError([failure,error],'Database command and close both failed',{cause:failure})
      throw error
    }
  }
}
