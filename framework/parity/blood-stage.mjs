// Give the shared fixtures private copies of the actual exporter output.
import {cpSync,mkdirSync,symlinkSync} from 'node:fs'
import {join} from 'node:path'

export function stagePackages(destination,{peers=[]}={}){
  mkdirSync(destination)
  const root=process.env.PLASMA_TEST_PACKAGES
  for(const peer of peers){
    symlinkSync(join(root,'node_modules',peer),join(destination,peer),'dir')
  }
  return ['plasma','plasma-ui'].map(name=>{
    const path=join(destination,name)
    cpSync(join(root,'output',name),path,{recursive:true})
    return path
  })
}
