import assert from 'node:assert/strict'
import {test} from 'node:test'
import {execFileSync} from 'node:child_process'
import {symlinkSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {local,pinned,here} from './ui-fixture.mjs'

function execute(dir,code,preload) {
  const name=dir===pinned?'remix':'plasma'
  const flags=preload?['--import',name+'/'+preload]:[]
  const env={...process.env}
  delete env.NODE_OPTIONS
  delete env.NODE_PATH
  const source=code.replaceAll('pkg/',name+'/')
  return JSON.parse(execFileSync(process.execPath,[...flags,'--input-type=module','-e',source],
    {cwd:dir,encoding:'utf8',timeout:15000,env}))
}

test('fresh application resolves transforms and loaders only after installing their peers',()=>{
  const missing=execute(local,`
    const errors=[]
    for(const id of ['typescript','oxc-transform','remix','pkg/node-tsx','pkg/node-tsx/load-module']){
      try {await import(id)} catch(e) {errors.push(e.code)}
    }
    try {
      const api=await import('pkg/component-hmr')
      api.transformComponentsForServer('export function Clock(){return ()=>1}',{})
    } catch(e){errors.push(e.code)}
    console.log(JSON.stringify(errors))
  `)
  assert.deepEqual(missing,[...Array(5).fill('ERR_MODULE_NOT_FOUND'),'MODULE_NOT_FOUND'])
  for(const peer of ['typescript','source-map-js','get-tsconfig','oxc-transform']){
    symlinkSync(join(here,'node_modules',peer),join(local,'node_modules',peer),'dir')
  }
  const compare=(expected,code,preload)=>{
    const before=execute(pinned,code,preload)
    assert.deepEqual(before,expected)
    assert.deepEqual(execute(local,code,preload),before)
  }
  for(const dir of [local,pinned]){
    writeFileSync(join(dir,'tsconfig.json'),JSON.stringify({compilerOptions:{jsx:'react',jsxFactory:'make'}}))
    writeFileSync(join(dir,'title.ts'),'globalThis.reads=(globalThis.reads??0)+1; export const name:string="Café"')
    writeFileSync(join(dir,'view.tsx'),`import {name} from './title.ts'
      const make=(type:string,p:object,title:string)=>[type,title,globalThis.reads]
      export default <h2>{name}</h2>`)
    writeFileSync(join(dir,'broken.tsx'),'export const view = <h2>')
  }
  compare([['h2','Café',1],['h2','Café',2],true],`
    import {loadModule} from 'pkg/node-tsx/load-module'
    const run=name=>loadModule(name,import.meta.url)
    const rows=[(await run('./view.tsx')).default,(await run('./view.tsx')).default]
    try{await run('./broken.tsx')}catch(e){rows.push(e instanceof SyntaxError)}
    console.log(JSON.stringify(rows))
  `)
  compare([['h2','Café',1],true,true],`
    const view=await import('./view.tsx')
    const rows=[view.default,view===await import('./view.tsx')]
    try{await import('./broken.tsx')}catch(e){rows.push(e instanceof SyntaxError)}
    console.log(JSON.stringify(rows))
  `,'node-tsx')
  compare([1,'stop',1,2],`
    import {writeFileSync} from 'node:fs'
    const load=async(n,stop=false)=>{
      writeFileSync('clock.js','export function Clock(){return ()=>'+n+'}'+(stop?';throw Error("stop")':''))
      return await import('./clock.js?n='+n)
    }
    const {Clock}=await load(1)
    const values=[Clock()()]
    try{await load(3,true)}catch(e){values.push(e.message)}
    values.push(Clock()())
    await load(2)
    values.push(Clock()())
    console.log(JSON.stringify(values))
  `,'component-hmr/node')
  compare([true,true,true,true,true,true],`
    import {componentHmr} from 'pkg/component-hmr/assets'
    import transform from 'pkg/component-hmr/bun-hmr'
    const href=new URL('clock.js',import.meta.url).href
    const source='export function Clock(){return ()=>1}'
    const input={source,format:'module'},read=componentHmr()
    const output=read(href,{format:'module'},()=>input)
    const server=transform(source,{moduleUrl:href})
    console.log(JSON.stringify([
      output.source.includes('pkg/component-hmr/runtime/browser'),
      output.source.includes('sourceMappingURL=data:application/json;base64'),
      read(href,{format:'module'},()=>({source:'export const data=1',format:'module'})).source==='export const data=1',
      server.code.includes('__componentHmrServerRuntime__'),
      JSON.parse(server.map).sourcesContent.includes(source),
      transform(source,{moduleUrl:'https://app.test/remote.js'})===undefined
    ]))
  `)
})
