import * as reference from 'remix/component-hmr'
import {componentHmr} from 'remix/component-hmr/assets'
import {strict as assert} from 'node:assert'
import {pathToFileURL} from 'node:url'
import {join} from 'node:path'

const mode=process.argv[2]
// The Remix control also runs directly from this checkout. Load the
// Plasma compiler only when comparing it inside a generated consumer.
const {compiler,loaders,dir}=mode.startsWith('plasma')?await import('./compiler.mjs'):{dir:import.meta.dirname}
const transform=mode==='plasma'?compiler:reference
const modules=[]
const moduleUrl='https://app.invalid/counter.js'
for(const [label,initial] of [['A',1],['B',1],['C',20],['D',20]]){
  const source='export function Clock(handle){let count='+initial+';return ()=>"'+label+':"+count++}'
  if(mode.endsWith('-assets')){
    const loader=mode.startsWith('plasma')?loaders.componentHmr({importSource:'plasma',
      runtime:'/plasma/hot-browser.js',refresh:'/plasma/refresh.js'}):componentHmr()
    const url=pathToFileURL(join(dir,'counter.js')).href
    const out=loader(url,{moduleUrl},()=>({format:'module',source:new TextEncoder().encode(source)}))
    assert.match(out.source,/sourceMappingURL=data:/)
    modules.push(out.source)
  }else{
    const out=transform.transformComponentsForBrowser(source,{importSource:'remix',moduleUrl})
    assert(out.transformed)
    assert.deepEqual(out.componentNames,['Clock'])
    modules.push(out.code)
  }
}
console.log(JSON.stringify(modules))
