// The pinned runtime uses the host's URLSearchParams to decode a
// declaration. Preserve Node and browser observations independently.
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'
import {chromium,firefox,webkit} from 'playwright'
import {local,pinned,requireAt} from './ui-fixture.mjs'

function module(dir){
  const source=readFileSync(new URL('route-query.mjs',import.meta.url),'utf8')
  const file=join(dir,'queries.mjs')
  writeFileSync(file,dir===pinned?source:source.replaceAll("'remix/","'plasma/"))
  const {declarations,mixedQueries}=requireAt(dir)(file)
  const script=buildSync({bundle:true,write:false,platform:'browser',stdin:{resolveDir:dir,contents:`
    import {declarations,mixedQueries} from './queries.mjs'
    window.queries=[declarations(),mixedQueries()]`}}).outputFiles[0].text
  return [[declarations(),mixedQueries()],script]
}

test('mixed percent escapes, repeated query parameters and native UTF-8 decoding',async()=>{
  const [reference,pin]=module(pinned),[candidate,client]=module(local)
  assert.deepEqual(candidate,reference)
  assert.equal(reference[0].length,6)
  assert.equal(reference[1].length,2560)
  assert.deepEqual(reference[0].map(row=>row.hit),[false,true,false,true,true,true])
  for(const engine of [chromium,firefox,webkit]){
    const browser=await engine.launch()
    try{
      const run=async content=>{
        const page=await browser.newPage()
        try{
          await page.addScriptTag({content})
          return await page.evaluate(()=>window.queries)
        }finally{await page.close()}
      }
      const expected=await run(pin),actual=await run(client)
      assert.deepEqual(actual,expected,engine.name())
      for(const [i,row] of expected[0].entries()){
        const canonical=reference[0][i|1]
        assert(row.hit && row.url===canonical.url && row.href===canonical.href)
      }
      assert.equal(actual[1].length,2560)
    }finally{await browser.close()}
  }
})
