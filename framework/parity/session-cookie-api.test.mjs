import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {test} from 'node:test'
import ts from 'typescript'
import * as pinCookie from 'remix/cookie'
import * as pinStorage from 'remix/session-storage/cookie'
import * as pinMiddleware from 'remix/middleware/session'
import {Session as PinSession} from 'remix/session'
import {RequestContext as PinContext} from 'remix/router'
import {createMemorySessionStorage as pinMemory} from 'remix/session-storage/memory'
import {createFsSessionStorage as pinFs} from 'remix/session-storage/fs'
import * as cookie from '../src/cookie.js'
import * as storage from '../src/session-storage-cookie.js'
import * as middleware from '../src/session-middleware.js'
import {Session} from '../src/session.js'
import {RequestContext} from '../src/package-router.js'
import {createMemorySessionStorage as memory} from '../src/session-storage-memory.js'
import {createFsSessionStorage as fs} from '../src/session-storage-fs.js'

const local = {...cookie,...storage,...middleware,Session,RequestContext,memory,fs}
const pin = {...pinCookie,...pinStorage,...pinMiddleware,Session:PinSession,RequestContext:PinContext,memory:pinMemory,fs:pinFs}
const secrets = ['current-fixture-🌏','former-fixture']
const pair = text => text.split(';')[0]
const signed = (api,options) => api.createCookie('sid',{secrets,...options})
const uuid = /^[0-9a-f-]{36}$/
const context = (api,raw,protocol='https:') => new api.RequestContext(new Request(protocol+'//example.test/',{
  headers:raw ? {cookie:raw} : {}
}))

test('public cookie paths, defaults and signed UTF-8 wire values interoperate in both directions', async () => {
  for (const [module,reference] of [[cookie,pinCookie],[storage,pinStorage],[middleware,pinMiddleware]]) {
    const shape = api => Object.entries(api).map(([name,fn]) => [name,fn.length])
    assert.deepEqual(shape(module),shape(reference))
  }
  const shape = Type => Object.getOwnPropertyNames(Type.prototype).map(name => {
    const {get,value} = Object.getOwnPropertyDescriptor(Type.prototype,name)
    return [name,get?.name,value?.length]
  })
  assert.deepEqual(shape(cookie.Cookie),shape(pinCookie.Cookie))
  const settings = c => [c.name,c.domain,c.expires,c.maxAge,c.httpOnly,c.path,c.partitioned,c.secure,c.sameSite,c.signed]
  for (const options of [undefined,{secrets},{secrets,maxAge:60,expires:new Date(1700000000123),httpOnly:true,
    path:'/profile',domain:'example.test',sameSite:'none',partitioned:true,secure:false},
    {secrets,encode:v=>'prefix.'+v,decode:v=>v.slice(7),path:'/custom',sameSite:'strict'}]) {
    const ours = cookie.createCookie('sid',options)
    const theirs = new pinCookie.Cookie('sid',options)
    assert.ok(ours instanceof cookie.Cookie)
    assert.deepEqual(settings(ours),settings(theirs))
    for (const input of options?.encode ? ['','a.b','a=b'] : ['','a','\ufeffA','café 🌏 +/%','{"x":2}']) {
      const expected = await theirs.serialize(input)
      const actual = await ours.serialize(input)
      assert.equal(actual,expected)
      assert.equal(await ours.parse('a=1; '+pair(expected)+'; sid=invalid'),input)
      assert.equal(await theirs.parse(pair(actual)),input)
      const override = {maxAge:0,path:'/other',sameSite:'lax',httpOnly:false}
      assert.equal(await ours.serialize(input,override),await theirs.serialize(input,override))
    }
  }
})

test('signature rotation, duplicate selection, malformed values and codec failures preserve the public result', async () => {
  const former = pin.createCookie('sid',{secrets:secrets.slice(1)})
  const previous = pair(await former.serialize('before'))
  const current = pair(await signed(pin).serialize('after'))
  assert.equal(await signed(local).parse(previous),'before')
  assert.equal(await former.parse(current),null)
  for (const options of [{},{secrets}]) {
    const a = local.createCookie('sid',options), b = pin.createCookie('sid',options)
    for (const input of [null,'','other=a','sid=','sid=YQ','sid=YQ=','sid=/w==','sid=YQ==.!!!','sid=***',
      previous,current,'sid=; '+current,'sid=bad; '+current,current+'=',current+'==',current.slice(0,-5),
      current.replace('sid=','sid=X'),'sid="'+current.slice(4)+'"','sid= '+current.slice(4)]) {
      assert.equal(await a.parse(input),await b.parse(input),input)
    }
    for (const c of [a,b]) await assert.rejects(c.serialize('\ud800'),URIError)
  }
  for (const api of [pin,local]) {
    let decodes = 0
    const failure = new Error('codec failed')
    const c = signed(api,{encode(){throw failure},decode(){decodes++;throw failure}})
    assert.equal(await c.parse('sid=bad'),null)
    assert.equal(await c.parse('sid='),'')
    assert.equal(decodes,0)
    assert.equal(await c.parse(current),null)
    assert.equal(decodes,1)
    await assert.rejects(c.serialize('x'),error => error === failure)
    assert.match(await c.serialize(''),/^sid=;/)
  }
})

test('cookie configuration rejects unsafe names, credentials and field injection, with a stable signing policy', async () => {
  for (const [name,options] of [[''],['bad name'],['sid;other'],['sid=bad'],['sid',{secrets:['']}],
    ['sid',{sameSite:'sometimes'}],['sid',{path:'/; Secure'}],['sid',{domain:'example.test\nextra'}]]) {
    assert.doesNotThrow(() => new pin.Cookie(name,options))
    assert.throws(() => new local.Cookie(name,options),TypeError)
  }
  const options = {secrets:[...secrets],expires:new Date(1000),partitioned:true}
  const a = local.createCookie('sid',options), b = pin.createCookie('sid',options)
  options.secrets.length = 0
  options.expires.setTime(0)
  a.expires.setTime(500)
  assert.deepEqual([a.signed,a.expires.getTime()],[true,1000])
  assert.deepEqual([b.signed,b.expires.getTime()],[false,0])
  assert.match(await a.serialize('x',{secure:false}),/; Secure$/)
  assert.doesNotMatch(await b.serialize('x',{secure:false}),/; Secure$/)
  const injected = {encode:() => 'v\r\nOther: wrong'}
  assert.match(await pin.createCookie('sid',injected).serialize('x'),/\r\n/)
  await assert.rejects(local.createCookie('sid',injected).serialize('x'),TypeError)
  await assert.rejects(a.serialize('x',{path:'/; Other'}),TypeError)
  assert.equal(await signed(pin).parse(pair(await a.serialize('x',{name:'other',value:'bad'}))),'x')
})

test('cookie storage accepts named records and map slots, clears incoming flash and rejects malformed claims', async () => {
  const view = s => [s.id === 'known',s.dirty,s.size,s.data,s.get('notice'),s.get('user')]
  for (const raw of [null,'','broken','null','[]','false','{}','{"i":"known"}','{"i":"known","d":null}',
    '{"i":"known","d":[null,{"notice":"flash"}]}','{"d":[{"user":"Å"},null,42],"i":"known"}',
    '{"i":"known","d":[{"__proto__":1,"user":false},{"notice":true}]}']) {
    const a = local.createCookieSessionStorage(), b = pin.createCookieSessionStorage()
    const ours = await a.read(raw), theirs = await b.read(raw)
    assert.deepEqual(view(ours),view(theirs))
    assert.equal(await a.save(ours),await b.save(theirs))
    ours.destroy()
    theirs.destroy()
    assert.equal(await a.save(ours),await b.save(theirs))
  }
  for (const raw of ['{"d":[{"user":"claimed"}]}','{"i":1,"d":[{"user":"claimed"}]}',
    '{"i":"known","d":{"0":{"user":1}}}','{"i":"known","d":[[],{}]}','{"i":"known","d":[{},false]}']) {
    const ours = await local.createCookieSessionStorage().read(raw)
    const theirs = await pin.createCookieSessionStorage().read(raw)
    assert.match(ours.id,uuid)
    assert.equal(ours.size,0)
    assert.notDeepEqual(view(ours),view(theirs))
  }
})

test('cookie storage reports JSON failures, and warns about rotation without exposing the previous ID', async t => {
  const warnings = []
  t.mock.method(console,'warn',message => warnings.push(message))
  for (const api of [pin,local]) {
    const store = api.createCookieSessionStorage()
    const state = new api.Session('private-fixture')
    state.set('n',1n)
    await assert.rejects(store.save(state),TypeError)
    const cycle = {}
    cycle.self = cycle
    state.set('n',cycle)
    await assert.rejects(store.save(state),TypeError)
    state.unset('n')
    state.flash('notice','once')
    state.regenerateId(true)
    const text = await store.save(state)
    assert.deepEqual(JSON.parse(text),{i:state.id,d:[{},{notice:'once'}]})
    assert.equal((await store.read(text)).get('notice'),'once')
    state.destroy()
    assert.equal(await store.save(state),'')
  }
  assert.equal(warnings.length,2)
  assert.match(warnings[0],/private-fixture/)
  assert.doesNotMatch(warnings[1],/private-fixture/)
  assert.match(warnings[1],/cannot revoke/)
})

test('Fetch context ownership, HTTPS defaults, explicit settings, response identity and repeated Set-Cookie headers', async t => {
  const warnings = []
  t.mock.method(console,'warn',text => warnings.push(text))
  async function exchange(api,protocol,options,mode) {
    const cookie = signed(api,options)
    const ctx = context(api,undefined,protocol)
    const store = api.createCookieSessionStorage()
    const manage = api.session(cookie,{...store, read:async () => new api.Session('known')})
    const response = mode === 'redirect' ? Response.redirect('https://example.test/next',307) :
      new Response('streamed',{status:201,statusText:'Saved',headers:[['Set-Cookie','a=1'],['Set-Cookie','b=2']]})
    const result = await manage(ctx,async () => {
      assert.equal(ctx.get(api.Session),ctx.session)
      assert.equal(ctx.has(api.Session),true)
      if (mode === 'destroy') ctx.session.destroy()
      else if (mode !== 'clean') ctx.session.set('name','Δ')
      return response
    })
    assert.equal(result === response,mode === 'clean')
    assert.equal(result.body,response.body)
    return [result.status,result.statusText,result.headers.get('location'),result.headers.getSetCookie(),await result.text()]
  }
  for (const [protocol,options,mode] of [['https:',{},'set'],['http:',{},'set'],['https:',{secure:false,httpOnly:false},'set'],
    ['http:',{secure:true},'redirect'],['https:',{},'clean'],['https:',{},'destroy']]) {
    assert.deepEqual(await exchange(local,protocol,options,mode),await exchange(pin,protocol,options,mode))
  }
  assert.equal(warnings.length,2)
  assert.equal(warnings[0],warnings[1])
})

test('unsigned, duplicate, replaced and failed requests never save a different session', async () => {
  for (const api of [pin,local]) {
    assert.throws(() => api.session(api.createCookie('sid'),api.memory()),/Session cookie must be signed/)
    for (const mode of ['existing','read','next','replace','save','encode']) {
      const calls = []
      const failure = new Error(mode)
      const ctx = context(api)
      const manage = api.session(signed(api,{encode(){throw failure}}),{
        async read() {
          calls.push('read')
          if (mode === 'read') throw failure
          return new api.Session('known')
        },
        async save() {
          calls.push('save')
          if (mode === 'save') throw failure
          return 'data'
        }
      })
      if (mode === 'existing') ctx.set(api.Session,new api.Session())
      await assert.rejects(manage(ctx,async () => {
        calls.push('next')
        if (mode === 'next') throw failure
        if (mode === 'replace') ctx.set(api.Session,new api.Session())
        return new Response()
      }),mode === 'existing' ? /Existing session found/ : mode === 'replace' ? /Cannot save session/ : error => error === failure)
      assert.deepEqual(calls,['read','next','save'].slice(0,{existing:0,read:1,next:2,replace:2,save:3,encode:3}[mode]))
    }
  }
})

test('signed expiration is checked before storage, including fractional, exact, old-key and malformed envelopes', async t => {
  let now
  t.mock.method(Date,'now',() => now)
  async function exchange(api,options) {
    now = 1700000000123
    const cookie = signed(api,options)
    let input
    const manage = api.session(cookie,{
      async read(value){input = value; return new api.Session(value ?? 'known')},
      async save(state){return state.destroyed ? '' : state.dirty ? state.id : null}
    })
    const write = context(api)
    const result = await manage(write,() => {
      write.session.set('x',1)
      return new Response()
    })
    const header = result.headers.get('set-cookie')
    const record = await cookie.parse(pair(header))
    const deadline = JSON.parse(record).expires
    const reads = []
    for (now of [Math.floor(deadline)-1,Math.floor(deadline),Math.ceil(deadline),Math.ceil(deadline)+1]) {
      await manage(context(api,pair(header)),() => new Response())
      assert.equal(input,now < deadline ? 'known' : null)
      reads.push(input)
    }
    const clear = context(api)
    const cleared = await manage(clear,() => {clear.session.destroy(); return new Response()})
    return [header,record,reads,cleared.headers.get('set-cookie')]
  }
  for (const options of [{maxAge:0},{maxAge:-1},{maxAge:1.0005},{maxAge:3,expires:new Date(0)},
    {expires:new Date(-1)},{expires:new Date(1700000000999)}]) {
    assert.deepEqual(await exchange(local,options),await exchange(pin,options))
  }
  now = 1000
  const old = pin.createCookie('sid',{secrets:secrets.slice(1)})
  for (const [raw,expected] of [['{"value":"known","expires":1000.5}','known'],['{"value":"","expires":1001}',''],
    ['{"value":"known","expires":1000}',null],['{"value":"known","expires":"2000"}',null],
    ['{"value":"known","expires":9e999}',null],['{"value":1,"expires":2000}',null],
    ['["known",2000]',null],['null',null],['known',null],['',null]]) {
    const request = pair(await old.serialize(raw))
    for (const api of [pin,local]) {
      const reads = []
      const manage = api.session(signed(api,{maxAge:10}),{
        async read(id){reads.push(id);return new api.Session()},
        async save(){return null}
      })
      await manage(context(api,request),() => new Response())
      assert.deepEqual(reads,[expected])
    }
  }
})

test('invalid lifetime configurations fail synchronously before a store can rotate or delete', () => {
  for (const options of [{maxAge:NaN},{maxAge:Infinity},{maxAge:Number.MAX_VALUE},{expires:new Date(NaN)}]) {
    assert.doesNotThrow(() => pin.session(signed(pin,options),pin.memory()))
    assert.throws(() => local.session(signed(local,options),local.memory()),/Invalid session lifetime/)
  }
})

test('signed memory and filesystem requests suppress stale edits and flash saves after rotation or deletion', async t => {
  const root = await mkdtemp(join(tmpdir(),'plasma-signed-session-'))
  t.after(() => rm(root,{recursive:true,force:true}))
  async function overlap(api,backend,mode,reuse) {
    const options = {useUnknownIds:reuse}
    const store = backend === 'fs' ? api.fs(join(root,(api===pin?'pin':'local')+mode+reuse),options) : api.memory(options)
    const cookie = signed(api)
    const manage = api.session(cookie,store)
    const seed = context(api)
    const first = await manage(seed,() => {
      seed.session.set('user','before')
      if (mode === 'flash') seed.session.flash('once','message')
      return new Response()
    })
    const id = seed.session.id
    const raw = pair(first.headers.get('set-cookie'))
    assert.equal(await cookie.parse(raw),id)
    const late = context(api,raw), early = context(api,raw)
    const ready = Promise.withResolvers(), resume = Promise.withResolvers()
    const pending = manage(late,async () => {
      ready.resolve()
      await resume.promise
      if (mode !== 'flash') late.session.set('late',true)
      return new Response()
    })
    await Promise.race([ready.promise,pending])
    let change
    try {
      change = await manage(early,() => {
        assert.equal(early.session.id,id)
        if (mode === 'destroy' || mode === 'flash') early.session.destroy()
        else {
          early.session.set('user','changed')
          if (mode !== 'edit') early.session.regenerateId(mode === 'rotate')
        }
        return new Response()
      })
    } finally { resume.resolve() }
    const completed = await pending
    const next = await cookie.parse(pair(change.headers.get('set-cookie')))
    const lateHeader = completed.headers.get('set-cookie')
    const after = await store.read(id)
    return [next === id,next === '',lateHeader == null ? null : await cookie.parse(pair(lateHeader)) === id,
      after.get('user'),after.get('late'),next && next !== id ? (await store.read(next)).get('user') : null]
  }
  for (const backend of ['memory','fs']) for (const [mode,reuse] of [
    ['edit',false],['retain',false],['rotate',false],['destroy',false],['flash',false],['destroy',true]
  ]) {
    const actual = await overlap(local,backend,mode,reuse)
    const expected = await overlap(pin,backend,mode,reuse)
    if (reuse || mode === 'edit' || mode === 'retain') assert.deepEqual(actual,expected)
    else {
      assert.deepEqual(expected,[false,mode!=='rotate',true,'before',mode==='flash'?undefined:true,mode==='rotate'?'changed':null])
      assert.deepEqual(actual,[false,mode!=='rotate',null,undefined,undefined,mode==='rotate'?'changed':null])
    }
  }
})

test('strict consumers match cookie options, context.session inference and invalid contracts', () => {
  const files = new Map()
  for (const pinned of [true,false]) {
    const path = resolve(import.meta.dirname,pinned ? 'pin.mts' : 'local.mts').replaceAll('\\','/')
    const spec = (name,local=name) => pinned ? 'remix/'+name : '../src/'+local+'.js'
    files.set(path,[
      "import {Cookie,createCookie,type CookieOptions} from '" + spec('cookie') + "'",
      "import {Session,type SessionStorage} from '" + spec('session') + "'",
      "import {createCookieSessionStorage} from '" + spec('session-storage/cookie','session-storage-cookie') + "'",
      "import {session} from '" + spec('middleware/session','session-middleware') + "'",
      "import {createMiddleware,type MiddlewareContext,type RequestContext} from '" + spec('router','package-router') + "'",
      'const options:CookieOptions={secrets:["key"],sameSite:"strict",partitioned:true,encode:x=>x,decode:x=>x}',
      'const cookie:Cookie=createCookie("id",options)',
      'const site:"Strict"|"Lax"|"None"=cookie.sameSite, signed:boolean=cookie.signed',
      'const expiry:Date|undefined=cookie.expires, path:string=cookie.path, secure:boolean|undefined=cookie.secure',
      'const parsed:string|null=await cookie.parse(null), header:string=await cookie.serialize("x",{maxAge:0})',
      'const storage:SessionStorage=createCookieSessionStorage()',
      'const stack=createMiddleware(session(cookie,storage))',
      'declare const ctx:MiddlewareContext<typeof stack>, base:RequestContext',
      'const state:Session=ctx.session, lookup:Session=ctx.get(Session)',
      'state.flash("notice",true)',
      '// @ts-expect-error Secrets must be strings',
      'new Cookie("id",{secrets:[1]})',
      '// @ts-expect-error Only cookie attributes can be overridden',
      'cookie.serialize("x",{name:"different"})',
      '// @ts-expect-error Custom decoders return strings',
      'createCookie("id",{decode:value=>42})',
      '// @ts-expect-error Lifetime is read-only',
      'cookie.maxAge=1',
      '// @ts-expect-error Cookie storage accepts no options',
      'createCookieSessionStorage({maxAge:1})',
      '// @ts-expect-error Plain cookies are not middleware',
      'session("id",storage)',
      '// @ts-expect-error The session property requires installation',
      'base.session',
      '// @ts-expect-error The middleware binding is read-only',
      'ctx.session = new Session()'
    ].join('\n'))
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
