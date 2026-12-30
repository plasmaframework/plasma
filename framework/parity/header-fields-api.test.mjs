import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {test} from 'node:test'
import ts from 'typescript'
import {observe} from '../src/header-params.js'
import * as cache from '../src/header-cache-control.js'
import * as disposition from '../src/header-content-disposition.js'
import * as contentType from '../src/header-content-type.js'
import * as csp from '../src/header-content-security-policy.js'
import * as cookie from '../src/header-cookie.js'
import * as setCookie from '../src/header-set-cookie.js'
import * as pinCache from 'remix/headers/cache-control'
import * as pinDisposition from 'remix/headers/content-disposition'
import * as pinContentType from 'remix/headers/content-type'
import * as pinCsp from 'remix/headers/content-security-policy'
import * as pinCookie from 'remix/headers/cookie'
import * as pinSetCookie from 'remix/headers/set-cookie'

const paths = [
  ['cache-control',cache,pinCache],
  ['content-disposition',disposition,pinDisposition],
  ['content-type',contentType,pinContentType],
  ['content-security-policy',csp,pinCsp],
  ['cookie',cookie,pinCookie],
  ['set-cookie',setCookie,pinSetCookie]
]

function snapshot(header) {
  return [Object.entries(header),String(header),header.preferredFilename]
}
function fields(local,pin,inputs) {
  for (const input of inputs) {
    const value = new local(input)
    const expected = new pin(input)
    assert.deepEqual(snapshot(value),snapshot(expected))
    assert.deepEqual(snapshot(local.from(input)),snapshot(pin.from(input)))
    const copy = local.from(value)
    assert.notEqual(copy,value)
    assert.deepEqual(snapshot(copy),snapshot(pin.from(expected)))
    assert.deepEqual(snapshot(new local(String(value))),snapshot(new pin(String(expected))))
  }
}
function rejection(action) {
  try { action() } catch (error) { return [error.name,error.message] }
  assert.fail('Expected header operation to fail')
}

test('six public paths match exports, methods, empty fields, null factories and missing factory arguments', () => {
  function shape(cls) {
    return [cls.name,cls.length,cls.from.length,Reflect.ownKeys(cls.prototype)
      .filter(key => typeof key === 'string' || key === Symbol.iterator)
      .map(key => {
        const {value,get} = Object.getOwnPropertyDescriptor(cls.prototype,key)
        return [key,value?.length,get?.name]
      })]
  }
  for (const [path,local,pin] of paths) {
    assert.deepEqual(Object.keys(local),Object.keys(pin),path)
    const [A] = Object.values(local), [B] = Object.values(pin)
    assert.deepEqual(shape(A),shape(B))
    assert.deepEqual(snapshot(new A()),snapshot(new B()))
    assert.deepEqual(snapshot(A.from(null)),snapshot(B.from(null)))
    if (A === csp.ContentSecurityPolicy) assert.deepEqual(snapshot(A.from()),snapshot(B.from()))
    else assert.deepEqual(rejection(() => A.from()),rejection(() => B.from()))
  }
})

test('Cache-Control handles directive ordering, duplicate numbers, bare flags and mutable options', () => {
  const inputs = [
    'immutable, must-understand, proxy-revalidate, no-cache="Cookie, Date", Max-Age=0, S-MAXAGE=55, public, PRIVATE, Max-stale=12, no-transform, no-store, only-if-cached, min-fresh=2, must-revalidate, stale-if-error=5, stale-while-revalidate=4',
    'max-age=123,max-age=-1.5, s-maxage=, max-stale, min-fresh=bogus, stale-while-revalidate=1e2, stale-if-error=Infinity',
    'foo="abc, public", private=no, , , MAX-AGE = "4", constructor, toString=1, __proto__=bad',
    ' ,no-cache="unterminated, immutable, max-age=1',
    {noStore:true,public:true,maxAge:-0,sMaxage:NaN,staleIfError:Infinity,custom:'ignored'},
    Object.create({maxAge:2,noStore:true})
  ]
  fields(cache.CacheControl,pinCache.CacheControl,inputs)
  function mutate(Type) {
    const value = new Type(inputs[0])
    value.maxAge = 0
    value.noCache = undefined
    delete value.public
    value.immutable = false
    value.maxStale = '3'
    return snapshot(value)
  }
  assert.deepEqual(mutate(cache.CacheControl),mutate(pinCache.CacheControl))
})

test('Content-Type keeps the first supplied boundary and charset, including empty and quoted values', () => {
  fields(contentType.ContentType,pinContentType.ContentType,[
    ' text/Plain\t; CHARSET = UTF-8 ; charset=last;boundary="part; \\"A\\" \\\\ Δ"; extra=x',
    'multipart/form-data; boundary; Boundary = first; boundary=last; charset=; charset=last',
    ';; text/x ;charset="open;boundary=untouched',
    'text/x; =bad; boundary=a\\ b; charset=abc\\;charset=repeated', ' \t ', ' ; ; ',
    {boundary:'ignored without type',charset:'utf-8'}, {mediaType:'text/a',boundary:';\\name "2"',charset:'utf 8'}
  ])
  const invalid = Type => new Type({mediaType:'text/x',charset:1}).toString()
  assert.deepEqual(rejection(() => invalid(contentType.ContentType)),rejection(() => invalid(pinContentType.ContentType)))
})

test('Content-Disposition handles escaped parameters, case-sensitive names, filename encodings and fallbacks', t => {
  fields(disposition.ContentDisposition,pinDisposition.ContentDisposition,[
    'form-data; name=a; name="last"; filename=x; FILENAME=upper; filename="a;b\\\\c\\".txt"',
    "attachment; filename=plain; filename*=UTF-8'en'%E9%9B%AA%20%2B.txt",
    "inline; filename*=iso-8859-1''caf%E9.txt; filename=plain",
    "inline; filename*=UTF-8''x%zz%10%FF; name; NAME=q",
    "attachment; filename*=utf-8'en'; filename=fallback",
    "attachment; filename*=broken; filename=fallback",
    ' ; ; inline; filename=first; filename; filename*; name=name',
    {type:'form-data',name:'field name',filename:'a "quote";.txt',filenameSplat:"utf-8''%EF%BB%BF"},
    {filename:'orphan'}
  ])
  const warnings = []
  t.mock.method(console,'warn',(message,error) => warnings.push([message,error.name]))
  const input = "attachment; filename=backup; filename*=no-such-encoding''a%20b"
  const value = new disposition.ContentDisposition(input)
  assert.equal(value.preferredFilename,new pinDisposition.ContentDisposition(input).preferredFilename)
  assert.equal(warnings.length,2)
  assert.deepEqual(warnings[0],warnings[1])
})

test('Set-Cookie preserves date and integer parsing, duplicate precedence and canonical attribute order', () => {
  fields(setCookie.SetCookie,pinSetCookie.SetCookie,[
    'id="a; \\"b\\""; Secure; PartitIoned; path=/; HTTPONLY=0; domain=.Example.com; max-age=0; SameSite=lAx; Expires=Wed, 21 Oct 2015 07:28:00 GMT',
    'x; Max-Age=10seconds; max-age=bad; SameSite=none; sameSite=invalid; Expires=1970-01-01; expires=broken; extension=1',
    'a=1; domain=a; DOMAIN=b; path=/first; path; sameSite; max-age; expires; secure=false',
    'x=y; max-age=-123.45; expires=invalid; samesite=STRICT; path="/semi;colon"',
    'name=; ;', ' =value; ;', {domain:'only'}, {name:'session',value:'\\; "one"',maxAge:0,secure:true,sameSite:'strict',
      partitioned:true,expires:new Date(0),domain:'example.test',path:'/',httpOnly:true},
    {name:'invalid',expires:new Date(NaN)}
  ])
  const invalid = Type => new Type({name:'id',expires:'not a date'}).toString()
  assert.deepEqual(rejection(() => invalid(setCookie.SetCookie)),rejection(() => invalid(pinSetCookie.SetCookie)))
})

test('Cookie treats semicolons as delimiters, preserves malformed quotes, duplicates and own record names', () => {
  const record = Object.create({inherited:'ignore'})
  Object.defineProperty(record,'hidden',{value:'yes'})
  Object.defineProperty(record,'__proto__',{value:'held'})
  record.constructor = 'ordinary'
  function read(Type,input) {
    const field = new Type(input)
    return [field.names,field.values,field.size,field.get('a'),field.getAll('a'),field.get('missing'),field.has('a'),
      [...field],String(field),[...Type.from(field)],[...Type.from(String(field))]]
  }
  for (const input of [
    '  a=one; a=two; A=UP; flag; a=; empty= ; junk ignored=1;  =bad; q="unterminated; inside"; end=last ',
    'q = "x\\"y"trailing; pair=x=y; other="  spaces  "; q=\\x ; tail=ends\\',
    ' ;; q="a\\\nb"; x="b;c"; a=bare\\ value; a="\\\\\\"";  ',record,
    [['a','a;b;c'],['a','last'],['b','two words']],new Map([['k','v'],['q','\\']])
  ]) assert.deepEqual(read(cookie.Cookie,input),read(pinCookie.Cookie,input))
  const invalid = Type => new Type({name:4}).toString()
  assert.deepEqual(rejection(() => invalid(cookie.Cookie)),rejection(() => invalid(pinCookie.Cookie)))
})

test('Cookie iterators expose copies, forEach sees live appends and observers receive only effective mutations', () => {
  function trace(Type) {
    const field = new Type('start=1; x=2; y=3; x=4')
    const names = field.names, values = field.values, all = field.getAll('x')
    names.pop()
    values.pop()
    all.pop()
    const iterator = field.entries()
    iterator.next().value[0] = 'ignored'
    field.set('x','new')
    const remaining = [...iterator]
    const calls = []
    field.forEach(function(name,value,source) {
      assert.equal(this,calls)
      assert.equal(source,field)
      calls.push([name,value])
      if (name === 'start') source.append('end','5')
    },calls)
    const copy = Type.from(field)
    field.delete('x')
    field.set('added','a;b')
    return [remaining,calls,String(copy),String(field)]
  }
  assert.deepEqual(trace(cookie.Cookie),trace(pinCookie.Cookie))
  const field = new cookie.Cookie()
  const changes = []
  observe(field,() => changes.push(String(field)))
  field.clear()
  field.delete('missing')
  field.append('a','1')
  field.set('a','1')
  field.append('a','2')
  field.delete('a')
  field.set('b','3')
  field.clear()
  observe(field,undefined)
  field.append('x','detached')
  assert.deepEqual(changes,['a=1','a=1','a=1; a=2','','b=3',''])
})

test('CSP uses the first textual occurrence, canonicalises object keys and copies directive arrays', () => {
  const init = {defaultSrc:["'self'"],scriptSrcElem:['https:'],styleSrcAttr:[],upgradeInsecureRequests:true,
    reportTo:'endpoint',reportUri:['/report'],trustedTypes:['trusted'],sandbox:false,fontSrc:undefined}
  function trace(Type,input) {
    const field = new Type(input)
    const initial = String(field)
    const sources = ['a','b']
    field.set('ScRiPt-SrC',sources)
    sources.push('caller mutation')
    const copy = Type.from(field)
    field.get('SCRIPT-SRC').push('ignored')
    const before = String(field)
    field.delete('script-SRC')
    field.set('script-SRC',[])
    return [initial,before,field.get('missing'),field.get('DEFAULT-SRC'),copy.get('script-src'),String(copy),String(field)]
  }
  for (const input of [init,'DEFAULT-src; default-SRC ignored; Script-src\tdata:\nhttps:; report-to abc; report-to ignored second',
    '   ; ; ;', 'frame-ancestors \'none\'; sandbox allow-downloads; report-uri /csp; upgrade-insecure-requests',
    "worker-src 'self' blob:; x-experimental + / ; trusted-types foo bar"]) {
    assert.deepEqual(trace(csp.ContentSecurityPolicy,input),trace(pinCsp.ContentSecurityPolicy,input))
  }
})

test('CSP rejects lists, forbidden separators and malformed endpoints atomically', () => {
  for (const input of ["default-src 'none', script-src 'self'",'bad_name x','report-to','report-to a b',
    'report-to x/y','img-src x\u0000y','default-src café',{reportTo:'bad:name'},{defaultSrc:['two words']}]) {
    assert.deepEqual(rejection(() => new csp.ContentSecurityPolicy(input)),rejection(() => new pinCsp.ContentSecurityPolicy(input)))
  }
  const value = new csp.ContentSecurityPolicy('default-src a; report-to origin')
  const pin = new pinCsp.ContentSecurityPolicy(String(value))
  for (const [key,list] of [['',[]],['x:y',[]],['report-to',[]],['Report-To',['bad@name']],['X',['']],
    ...['a,b','a;b','a\tb','a\u007fb','\u0001'].map(s => ['default-src',[s]])]) {
    assert.deepEqual(rejection(() => value.set(key,list)),rejection(() => pin.set(key,list)))
    assert.equal(String(value),String(pin))
  }
  for (const code of [33,43,45,58,60,126]) {
    const list = [String.fromCharCode(code)]
    value.set('x',list)
    pin.set('x',list)
    assert.equal(String(value),String(pin))
  }
})

test('Plasma stores the exact CSP array it validated, even for stateful getters', () => {
  function set(Type) {
    let reads = 0
    const list = Object.defineProperty([],'0',{get:() => ++reads === 1 ? 'initial' : 'changed'})
    const header = new Type()
    header.set('default-src',list)
    return [reads,header.get('default-src')]
  }
  assert.deepEqual(set(pinCsp.ContentSecurityPolicy),[2,['changed']])
  assert.deepEqual(set(csp.ContentSecurityPolicy),[1,['initial']])
})

test('strict consumers retain init shapes, optional values, iteration and read-only properties', () => {
  const files = new Map()
  for (const pin of [true,false]) {
    const path = resolve(import.meta.dirname,pin ? 'pin.mts' : 'local.mts').replaceAll('\\','/')
    const lines = paths.map(([suffix,module]) => {
      const [name] = Object.keys(module)
      const specifier = pin ? 'remix/headers/' + suffix : '../src/header-' + suffix + '.js'
      const extra = name === 'SetCookie' ? ',type CookieProperties' : ''
      return 'import {' + name + ',type ' + name + 'Init' + extra + "} from '" + specifier + "'"
    })
    lines.push(
      'const cache:CacheControlInit={maxAge:0,sMaxage:1,public:true,noCache:true,staleIfError:5}',
      'const policy = CacheControl.from(cache)',
      'const flag:true|undefined=policy.noCache, ttl:number|undefined=policy.staleIfError',
      'const mime:ContentTypeInit={mediaType:"text/plain",charset:"UTF-8",boundary:"x"}',
      'new ContentType(mime).charset = "ascii"',
      'const download:ContentDispositionInit={type:"attachment",filename:"file",filenameSplat:"filename",name:"file"}',
      'const filename:string|undefined=new ContentDisposition(download).preferredFilename',
      'const directives:ContentSecurityPolicyInit={scriptSrcElem:["https:"] as const, reportTo:"x", upgradeInsecureRequests:true}',
      'const csp=ContentSecurityPolicy.from(new ContentSecurityPolicy(directives))',
      'csp.set("x",["https:"] as const); csp.delete("x")',
      'const tokens:string[]|undefined=csp.get("x")',
      'const cookies:CookieInit = new Map<string,string>()',
      'const header = Cookie.from(cookies); header.append("id","x"); header.set("id","second")',
      'const val:string|null=header.get("x"), values:string[]=header.getAll("x")',
      'header.forEach((name,value,source) => {const check:Cookie=source; check.has(name+value)})',
      'const pairs:[string,string][]=[...header]; new Cookie(pairs); header.clear()',
      'const opts:CookieProperties={sameSite:"none",expires:new Date(),partitioned:true,maxAge:5,secure:true,httpOnly:true}',
      'const output:SetCookieInit={...opts,name:"cookie",value:"token"}',
      'const site:"None"|"Strict"|"Lax"|undefined=new SetCookie(output).sameSite',
      'ContentType.from(null); SetCookie.from(null); Cookie.from(null); ContentDisposition.from(null)',
      '// @ts-expect-error Cache flags only allow true when present',
      'policy.private=false',
      '// @ts-expect-error Max age must be numeric',
      'CacheControl.from({maxAge:"60"})',
      '// @ts-expect-error Unknown MIME parameters are not options',
      'new ContentType({name:"file"})',
      '// @ts-expect-error Preferred filename is computed',
      'new ContentDisposition().preferredFilename="x"',
      '// @ts-expect-error CSP source lists take arrays',
      'new ContentSecurityPolicy({defaultSrc:"x"})',
      '// @ts-expect-error Only one endpoint is accepted',
      'new ContentSecurityPolicy({reportTo:["a","b"]})',
      '// @ts-expect-error Cookie values are strings',
      'header.append("name",2)',
      '// @ts-expect-error A cookie count cannot be assigned',
      'header.size=0',
      '// @ts-expect-error Invalid SameSite value',
      'new SetCookie({sameSite:"automatic"})',
      '// @ts-expect-error Only inputs allow lowercase SameSite values',
      'new SetCookie().sameSite="none"',
      '// @ts-expect-error The factory accepts null and the constructor does not',
      'new Cookie(null)'
    )
    files.set(path,lines.join('\n'))
  }
  const options = {strict:true,noEmit:true,types:[],target:ts.ScriptTarget.ESNext,
    module:ts.ModuleKind.NodeNext,lib:['lib.esnext.d.ts','lib.dom.d.ts','lib.dom.iterable.d.ts']}
  const host = ts.createCompilerHost(options)
  const {fileExists,readFile} = host
  host.fileExists = path => files.has(path) || fileExists(path)
  host.readFile = path => files.get(path) ?? readFile(path)
  const program = ts.createProgram([...files.keys()],options,host)
  assert.deepEqual(ts.getPreEmitDiagnostics(program).map(d => ts.formatDiagnostic(d,host)),[])
})
