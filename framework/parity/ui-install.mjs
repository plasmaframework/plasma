// Node's test workers are separate processes. For a batch, install both
// layouts once, then give each worker a private copy. Nothing survives
// between runs. A direct node --test invocation still works on its own.
import {execNpm} from './npm-command.mjs'
import {constants,cpSync,mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {stagePackages} from './blood-stage.mjs'

let template
const layouts=['both','standalone']

function install(root){
  const [framework,ui]=stagePackages(join(root,'packages'))
  for(const layout of layouts){
    const cwd=join(root,layout)
    mkdirSync(cwd)
    writeFileSync(join(cwd,'package.json'),'{"type":"module","private":true}')
    execNpm(['install','--offline','--ignore-scripts','--install-links','--no-audit',
      '--no-fund','--cache',join(root,'cache'),ui,...layout==='both'?[framework]:[]],{cwd})
  }
}

export function globalSetup(){
  template=mkdtempSync(join(tmpdir(),'plasma-test-packages-'))
  try{
    install(template)
    process.env.PLASMA_TEST_PACKAGES=template
  }catch(error){
    globalTeardown()
    throw error
  }
}

export function globalTeardown(){
  if(!template)return
  delete process.env.PLASMA_TEST_PACKAGES
  rmSync(template,{recursive:true,force:true})
  template=undefined
}

export function prepareConsumers(root){
  const source=process.env.PLASMA_TEST_PACKAGES
  if(!source)return install(root)
  for(const layout of layouts){
    cpSync(join(source,layout),join(root,layout),{
      recursive:true,mode:constants.COPYFILE_FICLONE,force:false,errorOnExist:true
    })
  }
}
