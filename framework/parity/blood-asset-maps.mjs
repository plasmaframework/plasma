// Compare installed responses, including the URLs embedded in them. Parse
// maps independently, then compare the actual bytes and validators as well.
import assert from 'node:assert/strict'
import {mkdir,mkdtempDisposable,realpath,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test} from 'node:test'
import {local,pinned,requireAt} from './ui-fixture.mjs'

async function setup(t){
  const dir=await mkdtempDisposable(join(tmpdir(),'plasma-maps-'))
  t.after(()=>dir.remove())
  const root=await realpath(dir.path)
  await mkdir(join(root,'app'))
  for(const [name,source] of Object.entries({
    'entry.ts':'import {label} from "./label"; console.log(label)',
    'label.ts':'export const label: string = "🏖"',
    'base.css':'html{margin:0}',
    'theme.css':'@import "./base.css" print;\nmain {color: orange; background-image:url(./note.txt?a=1#id)}',
    'note.txt':'plain',
    'hidden.css':'body {color:red}',
  }))await writeFile(join(root,'app',name),source)
  return root
}

const request=(url,init)=>new Request('https://local.invalid'+url,init)

async function observe(api,options){
  const server=api.createAssetServer({...options,allowFiles:['app'],denyFiles:['app/hidden.css'],
    watch:false,basePath:'/build',files:{extensions:['.txt']}})
  try{
    const records=[]
    const paths=await server.getPreloads(['app/theme.css','app/entry.ts'])
    assert.equal(paths.length,4)
    async function capture(url){
      const response=await server.fetch(request(url))
      assert.equal(response?.status,200,url)
      const headers=Object.fromEntries(response.headers)
      const body=await response.text()
      assert.equal(+headers['content-length'],Buffer.byteLength(body))
      const head=await server.fetch(request(url,{method:'HEAD'}))
      assert.equal(await head.text(),'')
      assert.deepEqual(Object.fromEntries(head.headers),headers)
      const fresh=await server.fetch(request(url,{headers:{'If-None-Match':headers.etag}}))
      assert.equal(fresh.status,304)
      if(options.fingerprint)assert.equal(await server.fetch(request(url.replace(/\.@[^.]+/,'.@absent'))),null)
      records.push({url,body,headers})
      return body
    }
    for(const url of paths){
      const source=await capture(url)
      const link=source.match(/sourceMappingURL=([^\s*]+)/)?.[1]
      if(!options.sourceMaps){assert.equal(link,undefined);continue}
      assert.ok(link,url)
      const data=options.sourceMaps==='external'?await capture(link):Buffer.from(link.split(',')[1],'base64').toString()
      const map=JSON.parse(data)
      assert.equal(map.version,3)
      assert.equal(map.sources.length,1)
      assert.ok(map.sourcesContent[0].length)
      assert.ok(!data.includes(options.rootDir))
      records.push(map)
    }
    assert.equal(await server.fetch(request('/build/app/hidden.css.map')),null)
    await assert.rejects(server.getHref('app/hidden.css'),{code:'FILE_NOT_ALLOWED'})
    return {paths,records}
  }finally{await server.close()}
}

for(const sourceMaps of [undefined,'external','inline'])for(const fingerprint of [false,true]){
  test('installed script and CSS graphs with '+(sourceMaps??'no')+' maps and fingerprint '+fingerprint,async t=>{
    const options={rootDir:await setup(t),sourceMaps,fingerprint}
    const expected=await observe(requireAt(pinned)('remix/assets'),options)
    assert.deepEqual(await observe(requireAt(local)('plasma/assets'),options),expected)
  })
}
