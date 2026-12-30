import {test} from 'node:test'
import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'
import ts from 'typescript'
import {buildSync} from 'esbuild'
import {chromium, firefox, webkit} from 'playwright'
import {local, pinned, requireAt} from './ui-fixture.mjs'

const name=dir=>dir===local?'plasma':'remix'

// Also run this workload in a browser with its own File implementation.
async function exercise(create){
  const store=create()
  const rows=[Object.keys(store),store.get('missing'),store.has('missing'),store.remove('missing')]
  const first=new File(['old'],'demo.txt',{type:'TEXT/plain',lastModified:10})
  const saved=await store.put('a/one',first)
  rows.push([first!==saved,saved===store.get('a/one'),saved instanceof File,await saved.text()])
  for(const key of ['','a/two','__proto__','other','a/three','then']){
    const file=new File([new Uint8Array([0,255,97])],key,{type:'IMAGE/png',lastModified:42})
    rows.push(await store.set(key,file))
  }
  const page=store.list({prefix:'a/',limit:2,includeMetadata:true})
  rows.push(page,store.list({cursor:page.cursor,prefix:'a/'}))
  for(const limit of [undefined,0,-1,0.5,1,2,3,10,NaN]){
    for(const cursor of [undefined,'','a/one','other','missing','a/three']){
      for(const prefix of [undefined,'a/','not-there']){
        rows.push(store.list({cursor,prefix,limit,includeMetadata:limit===1}))
      }
    }
  }

  // Keep the old value observable throughout pending and rejected writes.
  let finish
  const waiting=store.put('a/one',{name:'slow',type:'text/html',lastModified:73,
    arrayBuffer:()=>new Promise(resolve=>{finish=resolve})})
  rows.push(store.get('a/one')===saved)
  await store.set('a/one',new File(['fast'],'fast',{lastModified:0}))
  rows.push(await store.get('a/one').text())
  finish(new Uint8Array([0,255,13]).buffer)
  const last=await waiting
  rows.push([last===store.get('a/one'),last.name,Array.from(new Uint8Array(await last.arrayBuffer()))])
  const reason=new Error('producer stopped')
  for(const fn of [store.put,store.set]){
    try{await fn('a/one',{arrayBuffer:async()=>{throw reason}});rows.push(false)}
    catch(error){rows.push(error===reason&&store.get('a/one')===last)}
  }
  const metadata=store.list({includeMetadata:true})
  metadata.files[0].name='changed'
  rows.push(store.list({includeMetadata:true}))
  store.remove('a/two')
  rows.push(store.list({cursor:page.cursor}),store.has('a/two'))
  await store.put('a/two',first)
  rows.push(store.list(),create().has('a/two'))
  return rows
}

test('installed contract has only type exports and memory handles detached calls, ordering and failure',async()=>{
  const get=dir=>requireAt(dir)(name(dir)+'/file-storage/memory')
  for(const dir of [pinned,local]){
    assert.deepEqual(Object.keys(requireAt(dir)(name(dir)+'/file-storage')),[])
    assert.deepEqual(Object.keys(get(dir)),['createMemoryFileStorage'])
  }
  const expected=await exercise(get(pinned).createMemoryFileStorage)
  assert.deepEqual(expected[4],[true,true,true,'old'])
  assert.deepEqual(expected.slice(-7,-5),[true,true])
  assert.deepEqual(expected.at(-4),{cursor:undefined,files:[]})
  assert.equal(expected.at(-2).files.at(-1).key,'a/two')
  assert.deepEqual(await exercise(get(local).createMemoryFileStorage),expected)
})
test('installed declarations infer metadata only for explicit metadata requests',()=>{
  for(const dir of [pinned,local]){
    const file=join(dir,'files.mts')
    const rows=[
      "import type {FileStorage,FileKey,FileMetadata,FileLike,ListResult} from 'PKG/file-storage'",
      "import {createMemoryFileStorage} from 'PKG/file-storage/memory'",
      'const storage:FileStorage=createMemoryFileStorage()',
      'const src:FileLike=new File([],"image")',
      'const stored:File=await storage.put("id",src)',
      'const key:FileKey=(await storage.list()).files[0]!',
      'const results:ListResult<{includeMetadata:true}>=await storage.list({includeMetadata:true})',
      'const row:FileMetadata=results.files[0]!',
      'const size:number=row.size',
      'const maybe:File|null=await storage.get(key.key)',
      'const deleted:void=await storage.remove(key.key)',
      'const has:boolean=await storage.has(key.key)',
    ]
    const bad=['key.size','storage.list({limit:"10"})','storage.put("id",new Blob())',
      'const absent:File=await storage.get("missing")','const f:File=await storage.set("key",src)',
      'const bare:FileMetadata=(await storage.list({includeMetadata:false})).files[0]!']
    writeFileSync(file,[...rows,...bad].join('\n').replaceAll('PKG',name(dir)))
    const program=ts.createProgram([file],{strict:true,noEmit:true,noUncheckedIndexedAccess:true,
      types:[],target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.NodeNext,skipLibCheck:dir===pinned})
    const lines=new Set()
    for(const issue of ts.getPreEmitDiagnostics(program)){
      assert.equal(issue.file?.fileName,file,ts.flattenDiagnosticMessageText(issue.messageText,' '))
      lines.add(issue.file.getLineAndCharacterOfPosition(issue.start).line)
    }
    assert.deepEqual([...lines],bad.map((_,i)=>i+rows.length))
  }
})

for(const browser of [chromium,firefox,webkit])test(browser.name()+' installed browser memory store',async()=>{
  const proc=await browser.launch()
  try{
    const page=await proc.newPage()
    async function run(dir){
      const code=buildSync({stdin:{contents:"import {createMemoryFileStorage} from '"+name(dir)+
        "/file-storage/memory';globalThis.create=createMemoryFileStorage",resolveDir:dir},
        platform:'browser',bundle:true,write:false}).outputFiles[0].text
      await page.addScriptTag({content:code})
      const result=await page.evaluate(exercise,await page.evaluateHandle(()=>globalThis.create))
      await page.evaluate(()=>{delete globalThis.create})
      return result
    }
    const expected=await run(pinned)
    assert.deepEqual(await run(local),expected)
  }finally{await proc.close()}
})
