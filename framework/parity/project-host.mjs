// Executed only for --node. Isolate import state and global side effects from
// the invoking CLI. The selected app must be trusted, as for a dev server.
import {createRequire} from 'node:module'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {existsSync} from 'node:fs'
import {inspectModule} from '../src/cli-project.js'

function environment(range) {
  const local=createRequire(resolve('package.json'))
  let installed=false
  if(existsSync('node_modules/remix/package.json')){
    try{local.resolve('remix/package.json');installed=true}catch{}
  }
  let supported=null
  if(range?.trim()){
    const global=createRequire(process.execPath)
    let semver
    for(const load of [()=>local('semver'),()=>global('semver'),
      ()=>global('../lib/node_modules/npm/node_modules/semver'),
      ()=>global('./node_modules/npm/node_modules/semver')]){
      try{semver=load();break}catch{}
    }
    if(!semver)throw Error('Node project inspection requires semver. Install semver in the project.')
    if(semver.validRange(range)) supported=semver.satisfies(process.version,range)
  }
  return {installed,supported,version:process.version}
}

const send=data=>process.stdout.write(JSON.stringify(data))
async function loadRoutes(){
  const file=resolve('app/routes.ts')
  const module=await import(pathToFileURL(file).href)
  send(inspectModule(file,module))
}
if(process.argv[2]==='environment'){
  send(environment(process.argv[3]))
}else{
  // An import with no work left on the event loop can end without writing a
  // tree. Top-level await would instead make the worker itself fail to load.
  void loadRoutes().catch(error=>{
    process.stderr.write((error instanceof Error?error.message:String(error))+'\n')
    process.exitCode=1
  })
}
