// Keep optional development compiler dependencies in the test workspace.
// No dependency on a framework source tree inside node_modules.
import {copyFileSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {pathToFileURL,fileURLToPath} from 'node:url'
import {join} from 'node:path'
export const dir=mkdtempSync(fileURLToPath(new URL('./.compiler-',import.meta.url)))
process.once('exit',()=>rmSync(dir,{recursive:true,force:true}))
writeFileSync(join(dir,'package.json'),'{"type":"module"}')
for(const name of ['transform.mjs','hmr-loaders.mjs','node-components.mjs','hot-server.js','hot.js']){
  copyFileSync(new URL('../src/'+name,import.meta.url),join(dir,name))
}
export const compiler=await import(pathToFileURL(join(dir,'transform.mjs')))
export const loaders=await import(pathToFileURL(join(dir,'hmr-loaders.mjs')))
