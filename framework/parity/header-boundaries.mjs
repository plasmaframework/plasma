// Check the root namespace and the dedicated Set-Cookie implementation.
import assert from 'node:assert/strict'
import DefaultHeaders,{SuperHeaders,SetCookie,parse,stringify} from 'remix/headers'
import {SetCookie as Dedicated} from 'remix/headers/set-cookie'
import {parse as parseRaw,stringify as stringifyRaw} from 'remix/headers/raw-headers'

process.env.TZ='UTC'
assert.equal(SetCookie,Dedicated)
assert.equal(DefaultHeaders,SuperHeaders)
assert.equal(parse,parseRaw)
assert.equal(stringify,stringifyRaw)
const spell=(cookie)=>({
  name:cookie.name??null,value:cookie.value??null,domain:cookie.domain??null,path:cookie.path??null,
  httpOnly:!!cookie.httpOnly,partitioned:!!cookie.partitioned,secure:!!cookie.secure,
  expires:cookie.expires?.getTime()??null,sameSite:cookie.sameSite??null,
  maxAge:cookie.maxAge==null?null:String(cookie.maxAge),text:String(cookie),
})
const values=['','""','one','one=two','""noise','a b','a\\ b','"a;b"','"a\\\"b"','open"','"open','\\','\\;','a; Path=/','a; Expires=bad','é','😀','\ufeffyes\ufeff','\u0085hi','a\\\nb','a\\\rb','a\\\u2028b','"a\\\nb"']
const attributes=['','Domain=www.example.org; Path=/','SECURE; httponly=0; partitioned=false','SameSite=noNe; SameSite=bad','SameSite=strict;SAMESITE=Lax','Expires=01 Jan 2000; Expires=invalid','path="/a b"; path','Path=/; Domain=; Path="v; path=3"','HttpOnly; max-age=-0','max-age=+0032x','MAX-AGE=3; MAX-age=invalid','max-age=9999999999999999999999999','max-age=1e3','max-age="'+String.fromCharCode(0xfeff)+'100"','max-age="12 foo"','max-age=0x11','max-age=-12.5','max-age='+'8'.repeat(325),'unknown=a; partitioned','\ufeffpath=/travel','\u0085path=/travel','path=\ufeffhi','path=\u0085hi']
const cookies=[]
for(const value of values)for(const attr of attributes){
 const raw='id='+value+'; '+attr
 const parsed=SetCookie.from(raw)
 assert.deepEqual(spell(new SetCookie(raw)),spell(parsed))
 cookies.push([raw,spell(parsed)])
}
for(const raw of [null,'','token','; token=v',' =v; secure','; ;name=v;secure','\ufeffid=x','\u0085id=x'])cookies.push([raw,spell(SetCookie.from(raw))])
for(const maxAge of [0,-10,0.1,1e-7,1e-6,1e21,1e23,9007199254740992,1000000000000000128,1125899906842624.25]){
 for(const sameSite of ['Strict','lax','none',undefined]){
   const input={name:'id',value:'a; "b"',httpOnly:true,secure:true,partitioned:true,maxAge,sameSite,domain:'example.org',path:'/'}
   cookies.push([input,spell(SetCookie.from(input))])
 }
}
const raw=[]
for(const name of ['content-type','SET-cookie','cookie','etag','X-XSS-Protection','x-www-te-ct','x--path','bad name','bad:name',' Authorization ','','\ufeffuser','\u0085test','x-©']){
 for(const value of ['','  abc ','é','\t one:two\t','x\ry','xy\nstale','hé\x00','a\x03b','\ufeffyes\ufeff','\u0085ok','a\u2028rest','🪐']){
  const input=name+': '+value+'\r\n'+name+': more\r\nNo delimiter\r\nX-Date: 42'
  raw.push([input,stringify(parse(input))])
 }
}
const states=[]
const h=new SuperHeaders()
const save=(op,key,value)=>{
 const item=[op,key,value]
 try{
  if(op==='apply')h.apply([[key,value]])
  else if(op==='remove')h.delete(key)
  else h[op](key,value)
  item.push(false)
 }catch(error){assert.equal(error.name,'TypeError');item.push(true)}
 item.push(stringify(h))
 states.push(item)
}
for(const [key,items] of [
  ['Set-Cookie',['a=one','b="a;b"; Secure','',' a=b; HttpOnly','é=🍊']],
  ['Cookie',['a=one','a=two; b=three','','invalid',' c=4 ','value="a;b"']],
  ['Vary',['Accept, Origin','accept, origin','*','','   ','🌎']],
  ['Content-Length',['42','-2','  01 ','','malformed','9007199254740993']],
  ['Cache-Control',['private','max-age=10','', ' no-store ']],
  ['X-Unlisted',['one','two',' ','','\tthree\t','é','\nwrapped\n','a\nb','☀️']],
]){
 for(const op of ['set','append','apply']){
   for(const value of items)save(op,key,value)
   save('remove',key,'')
 }
}
// Derive the descriptor names from the public prototype. Exercise both
// construction and application to an existing collection, including invalid
// values alongside an earlier valid value.
const properties=[]
const lists=new Set(('acceptCharset acceptPatch acceptPost acceptRanges accessControlAllowHeaders '+
  'accessControlAllowMethods accessControlExposeHeaders accessControlRequestHeaders allow connection '+
  'contentEncoding contentLanguage link permissionsPolicy pragma prefer preferenceApplied tracestate '+
  'via wwwAuthenticate xForwardedFor xRobotsTag ifMatch ifNoneMatch vary setCookie').split(' '))
const dates=new Set(['date','expires','ifModifiedSince','ifUnmodifiedSince','lastModified'])
const numbers=new Set(['age','contentLength','accessControlMaxAge','maxForwards','upgradeInsecureRequests'])
for (const [name,descriptor] of Object.entries(Object.getOwnPropertyDescriptors(SuperHeaders.prototype))){
  if (!descriptor.get) continue
  const key=[...new SuperHeaders({[name]:'sample'}).keys()][0]
  const args=['','  ','id=a',' café ','1, two','*','\u0085hello','one\ntwo','🪐',null]
  if(lists.has(name)) args.push([],[''],['  '],['id=x','a','a','W/"b"'],['id=x','🪐'])
  if(dates.has(name)) args.push(0,-1,-0.1,8640000000000001,'0','1 Jan 1970','junk')
  if(numbers.has(name)) args.push(0,-100,1.5,1e21,'+2e4','\u00854','\u00a042','9'.repeat(325))
  if(name==='vary') args.push([' É','é','Ü','ü'],Array.from({length:160},(_,i)=>'Name'+(i%101)))
  if(name==='contentRange')args.push('bytes\u0085*/10','bytes\u00a01-2/10','bytes 1-3/1000000000000000128')
  if(name==='range')args.push('bytes=\u00851-2','bytes=\u00a01-2')
  if(['accept','acceptEncoding','acceptLanguage','cacheControl'].includes(name)){
    for(const number of ['1125899906842624.25','0b001','0o123','0x1111111111111111111111111111111',
      '0x'+'f'.repeat(257),'0x'+'f'.repeat(257)+'z','invalid','+Inf','Infinity','1e400']){
      args.push(name==='cacheControl'?'max-age='+number:'text/plain;q='+number)
    }
  }
  if(name==='setCookie') args.push(['one=1','', '   ','two=2'])
  if(name==='cookie') args.push('a=🪐','🪐')
  for (const value of args) for (const apply of [false,true]) {
    let fields=apply?new SuperHeaders({[name]:'id=b'}):new SuperHeaders()
    let failed=false
    try{
      if(apply)fields.apply({[name]:value})
      else fields=new SuperHeaders({[name]:value})
    }catch(error){assert.equal(error.name,'TypeError');failed=true}
    const received=fields[name]
    const typed=Array.isArray(received)?received.map(String):
      received instanceof Date ? String(received.getTime()):
      received===null?null:String(received)
    properties.push({name,key,value,apply,failed,typed,wire:stringify(fields)})
  }
}
const browser=[
  ['id=one; Path=/'],
  ['id=one; HttpOnly; path=/; SameSite=strict'],
  ['id=one; Path=/private; SameSite=Lax'],
  ['id=one; Path=/; samesite=lax; samesite=strict'],
  ['id=one; path=/; SameSite=None'],
  ['id=one; path=/; Secure; SameSite=None'],
  ['id=one; path=/; Secure; SameSite=None; Partitioned'],
  ['id=one; Path=/; Max-age=120x; Expires=1 Jan 1970 GMT'],
  ['id=one; Path=/; Max-age=0; Expires=1 Jan 2050 GMT'],
  ['id=one; Path=/','id=two; Path=/; HttpOnly'],
  ['id=one; Path=/','id=two; Path=/private'],
  ['id=one; Path=/','id=x; Path=/; Max-Age=-1'],
  ['id=one; Path=/; Domain=example.invalid'],
  [{name:'id',value:'typed',path:'/',httpOnly:true,sameSite:'lax'}],
  [{name:'id',value:'typed',path:'/private',maxAge:100,sameSite:'strict'}],
].map(inputs=>[inputs,inputs.map(value=>String(SetCookie.from(value)))])
const reads=[]
for(const name of ['cookie','if-range','x-raw']){
 for(const entries of [[],[''],[' \t '],[' a=1  ','\tb=2 '],[' ', '  À  ', '\t'],
    ['  " sample "\t'],['\u00a0value\u00a0'],['    café\t','a\tb  ']]){
  const headers=new SuperHeaders()
  for(const entry of entries)headers.append(name,entry)
  reads.push([name,entries,headers.get(name)])
 }
}
if(process.argv.includes('--json'))process.stdout.write(JSON.stringify({cookies,raw,states,properties,browser,reads}))
else console.log(cookies.length,'cookie fields,',raw.length,'raw headers,',states.length,'merge operations and',properties.length,'property conversions')
