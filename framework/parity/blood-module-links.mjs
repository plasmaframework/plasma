// Runtime modules may form URLs from expressions. Static links and all
// literal dynamic imports must refer to another file in the native directory.
import {init, parse} from 'es-module-lexer'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

await init
const modules=JSON.parse(readFileSync(0,'utf8'))
let links=0,computed=0
for(const [name,source] of Object.entries(modules)){
  for(const {n,d} of parse(source,name)[0]){
    if(d===-2)continue
    if(d>=0 && n===undefined){computed++;continue}
    assert(n?.startsWith('./') && Object.hasOwn(modules,n.slice(2)),name+' -> '+n)
    links++
  }
}
console.log(JSON.stringify({links,computed}))
