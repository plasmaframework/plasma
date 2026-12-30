import assert from 'node:assert/strict'
import {after,before} from 'node:test'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createRequire} from 'node:module'
import {prepareConsumers} from './ui-install.mjs'

const here=import.meta.dirname
const root=mkdtempSync(join(tmpdir(),'plasma-ui-'))
const local=join(root,'both'),uiOnly=join(root,'standalone')
const pinned=mkdtempSync(join(here,'.ui-fixture-'))
const pkg=cwd=>cwd===pinned?'@remix-run/ui':'plasma-ui'
const host=cwd=>cwd===pinned?'remix/component':'plasma/component'
const requireAt=cwd=>createRequire(join(cwd,'package.json'))
before(()=>{
  prepareConsumers(root)
  writeFileSync(join(pinned,'package.json'),'{"type":"module","private":true}')
  for(const cwd of [local,uiOnly]){
    for(const id of ['remix','@remix-run/ui/accordion',...cwd===uiOnly?['plasma/component']:[]]){
      assert.throws(()=>requireAt(cwd).resolve(id),{code:'MODULE_NOT_FOUND'})
    }
  }
})
after(()=>{
  rmSync(root,{recursive:true,force:true})
  rmSync(pinned,{recursive:true,force:true})
})

export {here,local,uiOnly,pinned,pkg,host,requireAt}
