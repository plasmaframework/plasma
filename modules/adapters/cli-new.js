import {constants} from 'node:fs'
import {mkdir,lstat,mkdtemp,realpath,rename,copyFile,readdir,rm,writeFile} from 'node:fs/promises'
import {dirname,join,relative} from 'node:path'

async function inspect(path) {
  try{return await lstat(path)}
  catch(error){if(error.code!=='ENOENT')throw error}
}

async function plan(folder,dest,tasks,replace) {
  for(const entry of await readdir(folder,{withFileTypes:true})){
    const source=join(folder,entry.name),path=join(dest,entry.name)
    const existing=await inspect(path)
    if(entry.isDirectory()){
      if(existing&&!existing.isDirectory())throw Error('Expected a directory at '+path)
      if(!existing)tasks.push(async()=>mkdir(path))
      await plan(source,path,tasks,replace)
    }else{
      // Native starters always use exclusive creation. For TypeScript
      // --force, replace only preflighted, ordinary template destinations.
      // Rename the staged file so no symlink or hard link is written through.
      if(!entry.isFile()||existing&&(!replace||!existing.isFile()))throw Error('Conflict at '+path)
      tasks.push(async()=>{
        if(!existing)return copyFile(source,path,constants.COPYFILE_EXCL)
        const current=await lstat(path)
        if(!current.isFile()||current.ino!==existing.ino||current.dev!==existing.dev||
           current.ctimeMs!==existing.ctimeMs)throw Error('Conflict at '+path)
        await rename(source,path)
      })
    }
  }
}

export async function createProject(binary,cwd,{directory,name,explicit,force},noColor,execute,typescript=false){
  if(/\p{Cc}/u.test(name))throw Error('Invalid application name')
  const slug=name.toLowerCase().match(/[a-z0-9]+/g).join('-')
  const title=explicit?name:name.split(/[-_\s]+/).filter(Boolean)
    .map(part=>part.slice(0,1).toUpperCase()+part.slice(1)).join(' ')
  const parent=dirname(directory)
  await mkdir(parent,{recursive:true})
  const stage=await mkdtemp(join(parent,'.plasma-new-'))
  try{
    const source=join(stage,'project')
    if(typescript){
      const {typescriptStarter}=await import('./cli-typescript.js')
      await typescriptStarter(source,directory,slug,title)
    }else{
      const status=await execute(cwd,binary,['new',source],{noColor,quiet:true})
      if(status!==0)return status
      await writeFile(join(source,'APP_NAME'),slug+'\n',{flag:'wx'})
    }
    const current=await inspect(directory)
    if(current&&!current.isDirectory())throw Error('Expected a directory at '+directory)
    if(current&&!force&&(await readdir(directory)).length)throw Error('Destination is no longer empty')
    const tasks=[]
    await plan(source,directory,tasks,typescript&&force)
    if(!current)await mkdir(directory)
    for(const perform of tasks)await perform()
    const label=relative(await realpath(cwd),await realpath(directory))||'.'
    process.stdout.write('Created '+title+' at '+label+'\n\n')
    return 0
  }finally{await rm(stage,{recursive:true,force:true})}
}
