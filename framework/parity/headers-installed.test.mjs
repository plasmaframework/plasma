import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {copyFileSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {local,pinned,here,requireAt} from './ui-fixture.mjs'

const name=dir=>dir===pinned?'remix':'plasma'
const load=(dir, suffix='')=>requireAt(dir)(name(dir)+'/headers'+suffix)
const text=file=>readFileSync(join(here,file),'utf8')

function compare(label,actual,expected){
  assert.deepEqual(Object.keys(actual),Object.keys(expected))
  for(const [category,rows] of Object.entries(expected)){
    assert.equal(actual[category].length,rows.length,category)
    for(const [i,row] of rows.entries())assert.deepEqual(actual[category][i],row,label+' '+category+' '+i)
  }
}

for(const file of ['super.mjs','header-boundaries.mjs'])test('replay '+file+' in both installed consumers',()=>{
  function trace(dir){
    copyFileSync(join(here,'date-inputs.mjs'),join(dir,'date-inputs.mjs'))
    const source=text(file).replaceAll("from 'remix/","from '"+name(dir)+"/")
    writeFileSync(join(dir,file),source+(file==='super.mjs'?'\nprocess.stdout.write(JSON.stringify(superCases))':''))
    return JSON.parse(execFileSync(process.execPath,[file,'--json'],{cwd:dir,maxBuffer:8000000}))
  }
  const expected=trace(pinned)
  console.log(file,Object.fromEntries(Object.entries(expected).map(([k,v])=>[k,v.length])))
  compare(file,trace(local),expected)
})

test('root and dedicated paths share the same constructors and functions',()=>{
  const original=load(pinned)
  const fieldNames=Object.getOwnPropertyNames(original.SuperHeaders.prototype).sort()
  assert.equal(fieldNames.length,85)
  for(const dir of [local,pinned]){
    const api=load(dir)
    assert.equal(api.default,api.SuperHeaders)
    assert.deepEqual(Object.keys(api).sort(),Object.keys(original).sort())
    assert.deepEqual(Object.getOwnPropertyNames(api.SuperHeaders.prototype).sort(),fieldNames)
    const exports=JSON.parse(text('inventory.json')).entries
    for(const key of Object.keys(exports).filter(k=>k.startsWith('remix/headers/'))){
      const entry=load(dir,key.slice('remix/headers'.length))
      for(const [name,value] of Object.entries(entry))assert.equal(value,api[name],key)
    }
  }
})

import {buildSync} from 'esbuild'
import {chromium,firefox,webkit} from 'playwright'
import ts from 'typescript'

function mutations({SuperHeaders,Range,SetCookie,CacheControl,parse,stringify}){
  const result=[]
  const h=new SuperHeaders({setCookie:['a=1','b=2','c=3'],range:'bytes=0-2,4-5,7-9',
    cacheControl:{private:true},ifMatch:['one','two'],vary:['Accept'],cookie:'id=1; id=2'})
  const log=()=>result.push([...h],h.getSetCookie())
  log()
  const cookies=h.setCookie
  const ranges=h.range.ranges
  result.push([cookies[0] instanceof SetCookie, h.range instanceof Range, h.cacheControl instanceof CacheControl,
    h===h.apply({'X-Test':'ok',cookie:{name:'A B'},vary:['Origin','origin']}),h.setCookie===cookies])
  const removed=cookies[1]
  cookies.copyWithin(1,0,2)
  removed.value='orphan'
  cookies[0].path='/a'
  result.push([cookies[1].path,cookies[1]===cookies[0]])
  log()
  const old=cookies.splice(1,1,'fresh=2',{name:'third',value:'3',secure:true})
  old[0].path='/old'
  cookies.unshift('seed=v')
  cookies.shift().secure=false
  cookies.fill('x=v',1,-1)
  cookies[1].value='y'
  cookies.reverse().sort((a,b)=>a.name.localeCompare(b.name))
  log()
  const oldRange=ranges.pop()
  oldRange.end=128
  ranges.unshift({start:1,end:5})
  ranges.copyWithin(1,0,2)
  ranges[1].end=8
  result.push(h.range.normalize(10))
  log()
  const tags=h.ifMatch.tags
  tags.push('"three"')
  tags[0]='bare'
  log()
  tags.splice(1,1)
  log()
  h.ifMatch.tags=['"current"']
  tags.push('detached')
  h.range.ranges=[{end:4}]
  ranges[0].start=12
  ranges.push({end:6})
  log()
  const control=h.cacheControl
  Headers.prototype.set.call(h,'Cache-Control','public, max-age=12')
  result.push([h.cacheControl===control,h.cacheControl.maxAge])
  control.maxAge=65
  const retained=cookies[0]
  h.setCookie=['valid=ok']
  retained.name='bad'
  cookies.push('ignored=yes')
  h.apply({range:null,cookie:null,ifMatch:null})
  log()
  const r=h.range
  h.set('Range','bytes=0-1')
  r.unit='bytes'
  r.ranges.push({start:5})
  log()
  const errors=[]
  for(const f of [()=>h.apply('raw'),()=>new SuperHeaders('raw'),()=>{h.date={}},
    ()=>h.set('x','bad\nvalue'),()=>h.apply({'Invalid Name':'x'})]){
    try{f();errors.push(false)}catch(e){errors.push(e.name)}
  }
  const raw=parse('Content-Type: text/plain\r\nX-Test: one\r\nBad Name: skip\r\nX-Test: two\r\nSet-Cookie: one=1\r\nSet-Cookie: two=2')
  result.push(errors,stringify(raw),[...raw])
  return result
}

test('live accessors follow the same order and detach replaced and removed members',()=>{
  const a=load(pinned)
  const b=load(local)
  assert.deepEqual(Object.getOwnPropertyNames(a.SuperHeaders.prototype),Object.getOwnPropertyNames(b.SuperHeaders.prototype))
  const expected=mutations(a)
  assert.deepEqual(expected[2],[true,true,true,true,true])
  assert.deepEqual(expected.at(-3),Array(5).fill('TypeError'))
  assert.deepEqual(mutations(b),expected)
  // Prototype member names are valid header tokens. Never inherit a
  // function or an object as their canonical spelling.
  assert.equal(b.stringify(b.parse('constructor: ok\r\n__proto__: value')),'__proto__: value\r\nConstructor: ok')
})

test('typed setters accept raw or structured input and getters retain their concrete result',()=>{
  for(const dir of [pinned,local]){
    const file=join(dir,'headers.mts')
    const valid=[
      "import H, {SuperHeaders, type SuperHeadersInit,type SuperHeadersPropertyInit,SetCookie,Range,Accept,parse} from 'PKG/headers'",
      "import {Range as Standalone} from 'PKG/headers/range'",
      "const init:SuperHeadersInit={vary:['Accept'], contentType:{mediaType:'application/json'},cookie:{key:'val'}}",
      "const h:SuperHeaders=new H(init).apply(parse('ETag: abc'))",
      "const fields:SuperHeadersPropertyInit={setCookie:['id=1'],ifRange:new Date()}",
      "h.lastModified=1000",
      "h.cacheControl.maxAge=25",
      "h.setCookie.splice(0,1,'id=2',{name:'token',value:'abc'})",
      "const first:SetCookie=h.setCookie[0]",
      // All SetCookie fields are optional. A number also has toString,
      // which is enough for the native Array.push overload in the pin.
      "h.setCookie.push(4)",
      "h.range='bytes=2-3'",
      "const r:Standalone=h.range",
      "const clock:Date|null=h.lastModified",
      "const accepts:Accept=h.accept",
      "h.acceptEncoding=['br','gzip']",
      "h.contentLength='21'",
      "const size:number|null=h.contentLength",
      "h.acceptCharset=['utf-8'] as const",
      "const req=new Request('https://example.invalid',{headers:h})",
    ]
    const invalid=[
      "h.age=true", "h.range={ranges:[{start:'12'}]}", "h.vary.add(3)",
      "h.setCookie.push({secure:'yes'})", "const forced:string=h.date", "h.location=['a','b']",
      "h.apply('raw')","new SuperHeaders({contentLength:{}})",
      "import type {ResponseCookies} from 'PKG/headers'",
    ]
    writeFileSync(file,[...valid,...invalid].join('\n').replaceAll('PKG',name(dir)))
    const program=ts.createProgram([file],{types:[],strict:true,noEmit:true,
      module:ts.ModuleKind.NodeNext,target:ts.ScriptTarget.ESNext,skipLibCheck:dir===pinned})
    const failed=new Set()
    for(const d of ts.getPreEmitDiagnostics(program)){
      assert.equal(d.file?.fileName,file,ts.flattenDiagnosticMessageText(d.messageText,' '))
      const line=d.file.getLineAndCharacterOfPosition(d.start).line
      assert.ok(line>=valid.length,valid[line]+' '+ts.flattenDiagnosticMessageText(d.messageText,' '))
      failed.add(line)
    }
    assert.deepEqual([...failed],invalid.map((_,i)=>valid.length+i))
  }
})

for(const browser of [chromium,firefox,webkit])test(browser.name()+' installed live headers and manual',async()=>{
  const proc=await browser.launch()
  try{
    async function trace(dir){
      const page=await proc.newPage()
      const example=text('headers_example.mjs').replaceAll("from 'plasma/","from '"+name(dir)+"/")
      const payload=example+"\nimport * as api from '"+name(dir)+"/headers'\nglobalThis.api=api;globalThis.demo=albumHeaders"
      const js=buildSync({stdin:{contents:payload,resolveDir:dir},write:false,bundle:true,platform:'browser'}).outputFiles[0].text
      await page.addScriptTag({content:js})
      const changes=await page.evaluate(mutations,await page.evaluateHandle(()=>globalThis.api))
      const exampleHeaders=await page.evaluate(()=>[...new Response('{}',{headers:globalThis.demo('albums-3')}).headers])
      assert.equal(Object.fromEntries(exampleHeaders).etag,'"albums-3"')
      return {changes,exampleHeaders}
    }
    const expected=await trace(pinned)
    assert.deepEqual(await trace(local),expected)
  }finally{await proc.close()}
})
