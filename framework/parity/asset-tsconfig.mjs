// Build isolated projects for the Rust replay. Compare the complete public
// entry, helper URLs, response bytes and validators after TypeScript erasure.
import {createAssetServer} from 'remix/assets'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import assert from 'node:assert/strict'

const rootDir=process.argv[2]
const field='function field(...args: unknown[]) {}\nexport class Album { @field title: string = "Tea" }'
const parameter='function inject(...args: unknown[]) {}\n@inject export class Store { constructor(@inject name: string) {} }'
const namespace='export namespace Library { export const title: string = "Tea" }'
const jsx='export const view = <><div>Tea</div></>'
const base={experimentalDecorators:true,emitDecoratorMetadata:true,allowNamespaces:false,
  useDefineForClassFields:false,jsx:'react',jsxFactory:'build',jsxFragmentFactory:'Fragment'}
const cases=[
  ['upper','TS','export const number: number = 9',{}],
  ['mixed','mTs','export const title: string = "Tea"',{}],
  ['upper-js','JS','export const title = "Tea"',{}],
  ['mixed-js','mJs','export const title = "Tea"',{}],
  ['upper-jsx','JsX',jsx,{jsxFactory:'h'}],
  ['upper-tsx','TSX',jsx,{jsxFactory:'h'}],
  ['declaration-name','d.ts','export const number: number = 9',{}],
  ['invalid-language','jS','export const number: number = 9',{},true],
  ['invalid-typed','TSX','export const missing: =',{},true],
  ['legacy','ts',field,{experimentalDecorators:true}],
  ['metadata','ts',field,base],
  ['parameter','mts',parameter,base],
  ['metadata-alone','ts',field,{emitDecoratorMetadata:true}],
  ['enabled','ts',namespace,{allowNamespaces:true}],
  ['disabled','ts',namespace,{allowNamespaces:false},true],
  ['ambient','ts','declare namespace Types { type Value = string }\nexport const value: Types.Value = "Tea"',{allowNamespaces:false},true],
  ['ignored-types','tsx',jsx,{jsxFactory:4,jsxFragmentFactory:['Fragment'],jsxImportSource:false}],
  ['ignored-flags','ts',namespace,{allowNamespaces:'false',experimentalDecorators:1,emitDecoratorMetadata:'true'}],
  ['type-only','ts','import type {Album} from "./missing";export const album: Album = {name:"Tea"}',{verbatimModuleSyntax:true}],
  ['unused-type','ts','import {Album} from "./missing";export const album: Album = {name:"Tea"}',{importsNotUsedAsValues:'preserve'}],
  ['inherited','tsx',jsx,{},false,true],
  ['inherited-field','ts',field,{},false,true],
  ['inherited-disabled','ts',namespace,{},true,true],
  ['override','ts',namespace,{allowNamespaces:true},false,true],
  ['override-metadata','ts',field,{emitDecoratorMetadata:false},false,true],
  ['class-fields','ts','export class Album { name: string; year = 2026 }',{},false,true],
  ['jsx-preserve','tsx',jsx,{jsx:'preserve'},true],
  ['jsx-native','jsx',jsx,{jsx:'react-native'},true],
  ['no-jsx','ts','export const title: string = "Tea"',{jsx:'preserve'}],
  ['jsx-case','tsx',jsx,{jsx:'PrEsErVe'},true],
  ['package-last','tsx',jsx,{},false,['../../tsconfig.shared.json','@plasma/config']],
  ['package-first','tsx',jsx,{},false,['@plasma/config','../../tsconfig.shared.json']],
  ['package-default','tsx',jsx,{},false,'@sample/ui'],
  ['package-nested','tsx',jsx,{},false,'@sample/ui/presets'],
  ['package-subpath','tsx',jsx,{},false,'@sample/ui/presets/view'],
  ['package-conditions','tsx',jsx,{},false,'ui-conditions'],
  ['package-require','tsx',jsx,{},false,'ui-conditions/require'],
  ['package-types','tsx',jsx,{},false,'ui-conditions/types'],
  ['package-exact-field','tsx',jsx,{},false,'ui-fallback'],
  ['parent-directory','tsx',jsx,{},false,'..'],
  ['package-hidden','tsx',jsx,{},"File 'ui-conditions/private' not found.",'ui-conditions/private'],
  ['package-field-missing','tsx',jsx,{},"File 'ui-broken' not found.",'ui-broken'],
  ['relative-directory','tsx',jsx,{},"File '../' not found.",'../'],
  ['missing-order','tsx',jsx,{},"File './second' not found.",['./first','./second']],
  ['nested-missing-order','tsx',jsx,{},"File './second' not found.",['./first','../../broken.json']],
  ['missing-base','tsx',jsx,{},"File './missing' not found.",'./missing'],
  ['cycle','tsx',jsx,{},'Circularity detected while resolving configuration','./tsconfig.json'],
  ['wrong-mode','tsx',jsx,{jsx:4},'jsx'],
]
await writeFile(join(rootDir,'tsconfig.base.json'),JSON.stringify({compilerOptions:base}))
await writeFile(join(rootDir,'tsconfig.shared.json'),'{"extends":"./tsconfig.base"}')
const packageDir=join(rootDir,'node_modules/@plasma/config')
await mkdir(packageDir,{recursive:true})
await writeFile(join(packageDir,'package.json'),'{"name":"@plasma/config","tsconfig":"./tsconfig.ui.json"}')
await writeFile(join(packageDir,'tsconfig.ui.json'),'// UI\n{"compilerOptions":{"jsxFactory":"paint",}}')
const factory=jsxFactory=>({compilerOptions:{jsxFactory}})
await mkdir(join(rootDir,'app'))
await writeFile(join(rootDir,'app/tsconfig.json'),JSON.stringify(factory('parentView')))
await writeFile(join(rootDir,'broken.json'),'{"extends":"./second"}')
for(const [name,manifest,files] of [
  ['@sample/ui',{main:'./main.json'},{
    'tsconfig.json':'defaultView','main.json':'mainView',
    'presets/tsconfig.json':'nestedView','presets/view.json':'explicitView'
  }],
  ['ui-conditions',{exports:{
    '.':{node:'./node.json',default:'./default.json'},
    './require':{require:'./require.json',default:'./default.json'},
    './types':{types:'./types.json',default:'./default.json'}
  }},{'node.json':'nodeView','default.json':'fallbackView','require.json':'requireView',
    'types.json':'typedView','private.json':'internalView'}],
  ['ui-fallback',{tsconfig:'./base'},{'base.json':'unexpectedView','tsconfig.json':'exactView'}],
  ['ui-broken',{tsconfig:'./base'},{'base.json':'unexpectedView'}]
]){
  const dir=join(rootDir,'node_modules',name)
  for(const [path,value] of Object.entries({'package.json':{name,...manifest},...files})){
    await mkdir(join(dir,path,'..'),{recursive:true})
    await writeFile(join(dir,path),JSON.stringify(typeof value==='string'?factory(value):value))
  }
}
const paths=[]
for(const [id,extension,source,compilerOptions,rejected,inherited] of cases){
  const directory=join(rootDir,'app',id)
  await mkdir(directory,{recursive:true})
  const config={compilerOptions}
  if(inherited)config.extends=inherited===true?'../../tsconfig.shared.json':inherited
  await writeFile(join(directory,'tsconfig.json'),JSON.stringify(config))
  await writeFile(join(directory,'entry.'+extension),source)
  paths.push({file:'app/'+id+'/entry.'+extension,rejected})
}
const runs=[]
for(const minify of [false,true]){
  const options={basePath:'/build',allowFiles:['app'],minify,fingerprint:minify}
  const server=createAssetServer({...options,rootDir,watch:false,onError(){}})
  const rows=[]
  try{
    for(const {file,rejected} of paths){
      if(typeof rejected==='string'){
        // get-tsconfig errors surface before the asset compiler assigns a code.
        await assert.rejects(server.getScriptEntry(file),
          error=>error.code===undefined&&error.message.includes(rejected),file)
        rows.push({file,configError:rejected})
        continue
      }
      if(rejected){
        await assert.rejects(server.getScriptEntry(file),{code:'TRANSFORM_FAILED'})
        rows.push({file,error:'TRANSFORM_FAILED'})
        continue
      }
      const entry=await server.getScriptEntry(file)
      const response=await server.fetch(new Request('https://app.invalid'+entry.href))
      assert.equal(response.status,200,file)
      rows.push({file,entry,modules:{[entry.href]:{source:await response.text(),etag:response.headers.get('etag')}}})
    }
    runs.push({options,rows})
  }finally{await server.close()}
}
console.log(JSON.stringify(runs))
