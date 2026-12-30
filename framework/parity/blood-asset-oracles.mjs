// Run the original compiler fixtures twice, first with the development
// oracle and then with the offline package. Only the public imports change.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test} from 'node:test'

const here=import.meta.dirname
const env={...process.env,PLASMA_COMPILER_DIR:here,BROWSERS:'chromium,firefox,webkit'}
const cwd=process.env.PLASMA_TEST_PACKAGES
assert.equal(join(cwd,'oracle/parity'),here)
const run=(...args)=>execFileSync(process.execPath,args,
  {env,cwd,encoding:'utf8',maxBuffer:16<<20,timeout:100000,stdio:['ignore','pipe','pipe']})

for(const variant of ['importer','cold','commonjs','paths','targets','tsconfig','suffixes',
  'mixed-helpers','mixed-helpers external','mixed-helpers loaders','barrels','updates','updates cycles',
  'loaders','watch','watch coalesced-css','source-watch'])test('compiler fixture '+variant,()=>{
  const [name,flag]=variant.split(' ')
  const path=join(here,'asset-'+name+'.mjs')
  const text=readFileSync(path,'utf8')
  let local=text.replaceAll("from 'remix/","from 'plasma/")
  if(name==='commonjs'){
    // Exercise the same six unbound expressions through the public
    // compiler and Fetch paths. Plasma consistently refuses to emit them.
    const marker='    const entry=await server.getScriptEntry(file)\n    const res='
    assert.equal(local.split(marker).length,2)
    local=local.replace(marker,`    if(name!=='converted'){
      await assert.rejects(server.getScriptEntry(file),{code:'COMMONJS_NOT_SUPPORTED'},file)
      const response=await server.fetch(new Request('https://assets.invalid/assets/'+file))
      assert.equal(response.status,500,file)
      rows.push({file,refused:true})
      continue
    }
`+marker)
  }
  assert.notEqual(local,text)
  const copy=join(here,'local-'+name+'.mjs')
  writeFileSync(copy,local,{flag:'wx'})
  const work=mkdtempSync(join(tmpdir(),'plasma-asset-'+name+'-'))
  const project=join(work,'site')
  function inspect(file){
    if(['updates','watch','loaders'].includes(name)&&!flag)return run(file)
    if(name!=='cold'&&name!=='source-watch')mkdirSync(project)
    try{return JSON.parse(run(file,project,...(flag?['--'+flag]:[])))}
    finally{rmSync(project,{recursive:true,force:true})}
  }
  try{
    const expected=inspect(path),actual=inspect(copy)
    if(name==='commonjs'){
      // Re-run the full pinned fixture through the opt-in compiler. Preserve
      // the ordinary passes and all unbound outputs in this comparison.
      const source=text.replace("import {createAssetServer} from 'remix/assets'",
        "import {createAssetServer as create} from 'plasma/assets'\n"+
        "const createAssetServer=options=>create({...options,compatibility:'remix-3.5.0'})")
      assert.notEqual(source,text)
      writeFileSync(copy,source)
      assert.deepEqual(inspect(copy),expected)
      const before=expected.at(-1).rows,after=actual.at(-1).rows
      assert.equal(before.length,7)
      assert.equal(after.length,7)
      const files=['optional','gap','injected','default','static','discriminant'].map(n=>'app/'+n+'.js')
      assert.deepEqual(before.splice(0,6).map(({file,unbound})=>[file,unbound]),files.map(file=>[file,true]))
      assert.deepEqual(after.splice(0,6),files.map(file=>({file,refused:true})))
    }
    if(name==='importer'){
      const interchange=join(work,'importer.json')
      writeFileSync(interchange,JSON.stringify([expected.browser,actual.browser]))
      delete expected.browser
      delete actual.browser
      assert.deepEqual(actual,expected)
      const result=run(join(here,'asset-importer-live.mjs'),interchange)
      assert.equal(result.trim().split('\n').length,3)
    }else assert.deepEqual(actual,expected)
  }finally{
    rmSync(copy)
    rmSync(work,{recursive:true,force:true})
  }
})
