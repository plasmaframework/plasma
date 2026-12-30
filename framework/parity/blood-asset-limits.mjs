import assert from 'node:assert/strict'
import {test} from 'node:test'
import {mkdir,mkdtempDisposable,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {constants} from 'node:buffer'
import {requireAt,local,pinned} from './ui-fixture.mjs'

test('installed compiler keeps source bounds per project across compilation and Fetch',async()=>{
  await using work=await mkdtempDisposable(join(tmpdir(),'plasma-source-limit-'))
  const rootDir=work.path
  await mkdir(join(rootDir,'app'))
  const code='export const answer = "海";\n'
  const size=Buffer.byteLength(code)
  await writeFile(join(rootDir,'app/main.js'),code)
  const large=Buffer.alloc((32<<20)+1,32)
  large.write(code)
  await writeFile(join(rootDir,'app/large.js'),large)
  const options={rootDir,watch:false,allowFiles:['app'],basePath:'/assets',onError(){}}
  const plasma=requireAt(local)('plasma/assets'), remix=requireAt(pinned)('remix/assets')
  const profile={compatibility:'remix-3.5.0'}
  for(const v of [false,0,-1,3.5,Infinity,constants.MAX_STRING_LENGTH+1])
    assert.throws(()=>plasma.createAssetServer({...options,maxSourceBytes:v}),RangeError)
  assert.throws(()=>plasma.createAssetServer({...options,compatibility:'other'}),TypeError)
  async function check(api,name,extra={},refused=false) {
    const file='app/'+name+'.js'
    const server=api.createAssetServer(Object.assign(Object.create(extra),options,extra))
    try{
      if(refused){
        await assert.rejects(server.getScriptEntry(file),{code:'FILE_TOO_LARGE'})
        const response=await server.fetch(new Request('https://assets.invalid/assets/'+file))
        assert.equal(response.status,500)
        return
      }
      const entry=await server.getScriptEntry(file)
      const response=await server.fetch(new Request('https://assets.invalid'+entry.href))
      assert.equal(response.status,200)
      const body=await response.text()
      assert.match(body,/answer/)
      return {entry,body,etag:response.headers.get('etag')}
    }finally{await server.close()}
  }
  await writeFile(join(rootDir,'app/asset.txt'),'a')
  for (const limit of [2,3]) {
    const server=plasma.createAssetServer({...options,maxSourceBytes:limit,fingerprint:true,
      files:{extensions:['.txt'],globalTransforms:[()=> '海']}})
    try {
      if(limit===2)await assert.rejects(server.getHref('app/asset.txt'),{code:'FILE_TOO_LARGE'})
      else {
        const url=await server.getHref('app/asset.txt')
        const res=await server.fetch(new Request(new URL(url,'https://assets.invalid')))
        assert.equal(await res.text(),'海')
      }
    } finally {await server.close()}
  }
  const small=await check(remix,'main')
  assert.deepEqual(await check(plasma,'main',{maxSourceBytes:size}),small)
  await check(plasma,'main',{...profile,maxSourceBytes:size-1},true)
  await check(plasma,'large',{},true)
  await check(plasma,'large',Object.create(profile),true)
  const expected=await check(remix,'large')
  assert.deepEqual(await check(plasma,'large',profile),expected)
  assert.deepEqual(await check(plasma,'large',{maxSourceBytes:large.length}),expected)
})

test('asset listings see earlier transforms without blocking later reads or waiting for later transforms',
  {timeout:10000},async()=>{
    await using work=await mkdtempDisposable(join(tmpdir(),'plasma-list-order-'))
    const rootDir=work.path
    await mkdir(join(rootDir,'app'))
    await writeFile(join(rootDir,'app/input.txt'),'input')
    const gates=Object.fromEntries(['first','second','stop'].map(name=>
      [name,{started:Promise.withResolvers(),release:Promise.withResolvers()}]))
    const api=requireAt(local)('plasma/assets')
    const server=api.createAssetServer({
      rootDir,watch:false,allowFiles:['app'],basePath:'/assets',fingerprint:false,
      files:{extensions:['.txt'],transforms:{
        wait:{param:true,async transform(input,{param}){
          const {started,release}=gates[param]
          await assert.rejects(server.getAssets(),/re-enter/)
          started.resolve()
          await release.promise
          if(param!=='stop')await writeFile(join(rootDir,'app',param+'.txt'),input)
          return input
        }}
      }}
    })
    const read=async name=>{
      const query=name?'?transform=wait%3A'+name:''
      const response=await server.fetch(new Request('https://app.test/assets/app/input.txt'+query))
      assert.equal(response.status,200)
      return response.text()
    }
    const files=async()=> (await server.getAssets()).map(x=>x.url).filter(url=>url.startsWith('/assets/app/')).sort()
    const pending=[]
    try {
      const first=read('first')
      pending.push(first)
      await gates.first.started.promise
      const earlier=files(), another=files()
      const second=read('second')
      pending.push(earlier,another,second)
      await gates.second.started.promise
      assert.equal(await read(),'input')
      gates.first.release.resolve()
      assert.equal(await first,'input')
      const expected=['/assets/app/first.txt','/assets/app/input.txt']
      assert.deepEqual(await earlier,expected)
      assert.deepEqual(await another,expected)
      gates.second.release.resolve()
      assert.equal(await second,'input')
      const missing=assert.rejects(server.getHref('app/missing.txt'),{code:'FILE_NOT_FOUND'})
      const afterFailure=files()
      await missing
      assert.deepEqual(await afterFailure,[...expected,'/assets/app/second.txt'])

      const blocked=assert.rejects(read('stop'),/closed/)
      await gates.stop.started.promise
      const listing=assert.rejects(files(),/closed/)
      assert.equal(await read(),'input')
      await server.close()
      await Promise.all([blocked,listing])
      await assert.rejects(files(),/closed/)
    } finally {
      for(const gate of Object.values(gates))gate.release.resolve()
      await Promise.allSettled(pending)
      await server.close()
    }
  })
