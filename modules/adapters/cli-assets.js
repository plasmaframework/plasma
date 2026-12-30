import {realpathSync} from 'node:fs'
import {relative,sep,isAbsolute} from 'node:path'
import {createAssetServer} from './package-assets.js'

export async function showAssets(settings,input,json=false) {
  const root=realpathSync(settings.rootDir)
  function file(name) {
    const path=relative(root,name)
    return !path||isAbsolute(path)||path.startsWith('..'+sep)?name:path.split(sep).join('/')
  }
  let server
  try {
    server=createAssetServer({...settings,watch:false})
  }catch(error) {
    throw Error('Invalid assets settings: '+error.message.replace('must be a boolean','expected a boolean'),{cause:error})
  }
  try {
    if (input===undefined) {
      const rows=await server.getAssets()
      const listing=rows.map(row=>row.url+' -> '+file(row.filePath)).join('\n')
      process.stdout.write((json?JSON.stringify(rows):listing||'No assets.')+'\n')
    }else{
      const row=await server.getAssetDetails(input)
      const lines=['Status: '+row.status]
      if (row.url!==undefined)lines.push('URL: '+row.url)
      if (row.filePath!==undefined)lines.push('File: '+file(row.filePath))
      if (row.access?.deniedBy!==undefined)lines.push('Denied by: '+row.access.deniedBy)
      process.stdout.write((json?JSON.stringify(row):lines.join('\n'))+'\n')
    }
    return 0
  }finally{await server.close()}
}

// Structured inspection for tooling. This adapter has no shell command,
// project imports or implicit interpreter selection in the native CLI.
if(import.meta.main) {
  try {
    const {loadConfig}=await import('./cli-config.js')
    const [topic,action,input,...other]=process.argv.slice(2)
    if(topic!=='assets'||action!=='inspect'||!input||other.length)throw Error('Expected assets inspect PATH')
    const {assets}=await loadConfig()
    await showAssets(assets,input,true)
  }catch(error){
    process.stderr.write(error.message+'\n')
    process.exitCode=1
  }
}
