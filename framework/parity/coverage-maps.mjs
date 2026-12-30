// Replay the exact V8 ranges for both reporters. Never let reference conversion
// see the unsafe cases, which exercise Plasma's local file policy separately.
import assert from 'node:assert/strict'
import {mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,symlinkSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {transformSync} from 'esbuild'
import {instrument,projectCoverage} from '../src/test-coverage.mjs'
import {collectCoverageMapFromPlaywright,generateCombinedCoverageReport} from './node_modules/@remix-run/test/dist/lib/coverage.js'

const old=process.cwd()
const parent=realpathSync(mkdtempSync(join(tmpdir(),'plasma coverage ')))
const root=join(parent,'app')
mkdirSync(root)
const read=name=>readFileSync(name+'/lcov.info','utf8')
const origin='http://127.0.0.1:9090'
const script='build/catalogue.mjs'
const ts='export function label(n:number){\n  if(n===1) return "album"\n  return "albums"\n}\n'
try{
  process.chdir(root)
  mkdirSync('build')
  mkdirSync('source')
  mkdirSync('node_modules')
  for(const pkg of ['istanbul-lib-coverage','istanbul-lib-report','istanbul-reports','v8-to-istanbul']){
    symlinkSync(join(import.meta.dirname,'node_modules',pkg),join('node_modules',pkg),'dir')
  }
  writeFileSync('source/catalogue.ts',ts)
  const {code,map}=transformSync(ts,{loader:'ts',format:'esm',sourcemap:'external',sourcefile:'../source/catalogue.ts'})
  let index=0
  const observed=async directive=>{
    writeFileSync(script,code+directive+'\n')
    const raw=await instrument(async()=>{
      const url=pathToFileURL(join(root,script)).href
      assert.equal((await import(url+'?test='+ ++index)).label(1),'album')
      return {}
    })
    const entry=raw.serverEntries.find(row=>row.url.includes(script))
    assert.ok(entry)
    return entry
  }
  const report=async(entry,browser,name)=>{
    const reports=browser?[{e2eBrowserCoverageEntries:[{baseUrl:origin,entries:[{...entry,url:origin+'/'+script}]}]}]:[{serverEntries:[entry]}]
    return projectCoverage(reports,[],{dir:name,lines:100})
  }
  for(const withContent of [true,false])for(const block of [true,false]){
    const sourceMap=JSON.parse(map)
    if(!withContent)delete sourceMap.sourcesContent
    const file=script+'.map'
    writeFileSync(file,JSON.stringify(sourceMap))
    const entry=await observed(block?'/*# sourceMappingURL=catalogue.mjs.map */':'//# sourceMappingURL=catalogue.mjs.map')
    const pinned=await collectCoverageMapFromPlaywright([{...entry,url:origin+'/'+script}],root,new Set(),async path=>path.slice(1))
    const pass=await generateCombinedCoverageReport([pinned],root,{dir:'reference',lines:100})
    assert.equal(pass,false)
    assert.match(read('reference'),/SF:source\/catalogue.ts/)
    for(const browser of [true,false]){
      assert.equal(await report(entry,browser,'actual'),pass)
      assert.equal(read('actual'),read('reference'))
    }
  }
  writeFileSync('../escape.map',map)
  symlinkSync('../../escape.map','build/escape.map')
  writeFileSync('../outside.ts',ts)
  symlinkSync('../../outside.ts','source/link.ts')
  const escaped={...JSON.parse(map),sources:['../source/link.ts']}
  delete escaped.sourcesContent
  writeFileSync('build/bad.map',JSON.stringify(escaped))
  const inline='data:application/json;base64,'+Buffer.from(JSON.stringify(escaped)).toString('base64')
  for(const directive of ['../../escape.map','escape.map','bad.map','https://invalid.invalid/a.map',inline,'missing.map']){
    const entry=await observed('//# sourceMappingURL='+directive)
    await report(entry,true,'guarded')
    assert.match(read('guarded'),/SF:build\/catalogue.mjs/)
    assert.doesNotMatch(read('guarded'),/\.ts/)
  }
  console.log('Eight paired LCOV reports and six rejected map or source paths passed')
}finally{
  process.chdir(old)
  rmSync(parent,{recursive:true,force:true})
}
