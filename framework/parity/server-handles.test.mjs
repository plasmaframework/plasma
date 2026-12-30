import assert from 'node:assert/strict'
import {test} from 'node:test'
import {local, pinned, requireAt} from './ui-fixture.mjs'

function load(root) {
  const from = requireAt(root), name = root === pinned ? 'remix/component' : 'plasma/component'
  return {...from(name), ...from(name + '/server'), h: from(name + '/jsx-runtime').jsx}
}

function failure(fn) {
  try { fn() } catch (e) { return [e.name,e.message] }
  assert.fail('An interactive operation unexpectedly succeeded on a server handle')
}

async function view({TypedEventTarget, Frame, createMixin, h, renderToStream, renderToString}, options, retained) {
  const log = [], mixins = []
  let parent
  const inspect = (key, frame) => {
    let calls = 0
    frame.addEventListener('reloadStart', event => {
      assert.equal(event.target, frame)
      event.preventDefault()
      calls++
    }, {once:true})
    const send = () => frame.dispatchEvent(new Event('reloadStart',{cancelable:true}))
    log.push([key,frame.src,frame instanceof TypedEventTarget,Object.keys(frame),send(),send(),calls,
      failure(() => frame.reload()), failure(() => frame.replace('new'))])
  }
  const probe = createMixin(handle => () => {
    inspect('mixin',handle.frame)
    const cache = handle.frame.$runtime?.styleCache
    log.push(['cache',cache instanceof Map,cache===mixins[0]?.$runtime?.styleCache,handle.frame===parent.frame,
      mixins.includes(handle.frame),handle.context.get(Parent)])
    mixins.push(handle.frame)
    return h(handle.element, {'data-src':handle.frame.src})
  })
  function Child(handle) {
    log.push(['child',Object.keys(handle),handle.frame===parent.frame,handle.frames===parent.frames,
      handle.context.get(Parent),handle.context.get(Child),handle.frames.get('details')])
    const {update} = handle
    return () => {
      log.push(['render',failure(update)])
      return h('p',{mix:[probe(),probe()],children:handle.frame.src})
    }
  }
  function Parent(handle) {
    parent=handle
    retained.push(handle)
    inspect('current',handle.frame)
    inspect('top',handle.frames.top)
    log.push(['parent',Object.keys(handle),handle.frame===handle.frames.top,
      handle.signal===handle.signal,handle.update===handle.update,handle.context===handle.context,
      handle.context.get(Parent),handle.frames.get('top')])
    handle.context.set('shared')
    if(options?.edit) handle.frame.src='/rewritten'
    handle.queueTask(()=>log.push(['unexpected commit']))
    return () => [h(Child,{}), options && h(Frame,{src:'/lookup',name:'details'})]
  }
  const node=h(Parent,{})
  let html
  if (!options) html=await renderToString(node)
  else html=await new Response(renderToStream(node,{...options,nonce:'nonce',resolveFrame(src,name,ctx){
    log.push(['resolve',src,name,ctx.currentFrameSrc,ctx.topFrameSrc,ctx.nonce])
    return 'result'
  }})).text()
  log.push(['after',failure(parent.update),parent.frames.get('details'),html.split('<!--')[0]])
  return log
}

test('installed server handles share one frame registry per render and isolate mixin targets', async () => {
  const cases = [undefined,{}, {topFrameSrc:'/top'}, {frameSrc:'/same',topFrameSrc:'/same',edit:true},
    {frameSrc:new URL('https://example.test/inner'),topFrameSrc:'/top',edit:true}, {frameSrc:'',topFrameSrc:'/top'}]
  async function batch(root) {
    const api=load(root), retained=[]
    const results=await Promise.all(cases.map(options=>view(api,options,retained)))
    assert.equal(new Set(retained.map(h=>h.frames)).size,cases.length)
    assert.equal(new Set(retained.map(h=>h.frame)).size,cases.length)
    assert.equal(new Set(retained.map(h=>h.frames.top)).size,cases.length)
    for(const rows of results) {
      assert.equal(rows.filter(row=>row[0]==='mixin').length,2)
      assert.equal(rows.some(row=>row[0]==='unexpected commit'),false)
    }
    return results
  }
  const expected=await batch(pinned)
  assert.equal(expected[3].find(r=>r[0]==='resolve')[4],'/rewritten')
  assert.equal(expected[4].find(r=>r[0]==='resolve')[4],'/top')
  assert.deepEqual(await batch(local),expected)
})

test('each response collects its own ordered style rules, including nested mixin results', async () => {
  async function render(root) {
    const {renderToStream,h,createMixin,css}=load(root)
    const stores=new Set()
    const pages=await Promise.all(['navy','maroon','navy','teal'].map(async colour=>{
      const log=[]
      const observe=createMixin(handle => label => {
        const cache=handle.frame.$runtime.styleCache
        stores.add(cache)
        log.push([label,[...cache.entries()].map(([key,{selector,css}])=>[key,selector,css])])
        return h(handle.element,{'data-check':label})
      })
      const foreground={color:colour}
      const supply=createMixin(()=>()=>[css(foreground),css({padding:4}),observe('after')])
      const node=[h('p',{mix:[observe('before'),css(foreground),observe('middle')]}),
        h('h3',{mix:[supply()]}),h('b',{mix:[css(foreground),observe('last')]})]
      const html=await new Response(renderToStream(node,{nonce:colour})).text()
      assert.equal((html.match(/<style /g)??[]).length,2)
      assert.equal((html.match(new RegExp('nonce="'+colour+'"','g'))??[]).length,2)
      return {html,log}
    }))
    assert.equal(stores.size,pages.length)
    for(const page of pages)assert.deepEqual(page.log.map(([,r])=>r.length),[0,1,2,2])
    return pages
  }
  assert.deepEqual(await render(local),await render(pinned))
})

test('standalone composition still appends to a caller-owned style collection', async () => {
  const {composeServer}=await import('../src/mixins.js')
  const {css}=await import('../src/styles.js')
  const context={styles:[],styleSelectors:new Set(),collectOnly:true}
  for (const colour of ['navy','navy','orange']) {
    const mix=[css({color:colour})]
    const result=composeServer('span',{mix},context)
    assert.equal(result.styles,context.styles)
    assert.equal(result.head,'')
    assert.equal(context.styleSelectors.has(result.props.className),true)
  }
  assert.equal(context.styles.length,2)
  const {head}=composeServer('span',{}, {...context,collectOnly:false})
  assert.equal((head.match(/<style /g)??[]).length,2)
})

function normaliseIds(chunk,ids){
  return chunk.replace(/\b[hefs][a-f0-9]{8}\b/g,id=>{
    if(!ids.has(id))ids.set(id,id[0]+ids.size)
    return ids.get(id)
  })
}

async function selection({h,Frame,clientEntry,renderToString,renderToStream},mode,stream){
  const events=[],chunks=[],ids=new Map(),stop=new AbortController()
  const gate=Promise.withResolvers()
  let value='pending'
  function Label(){
    events.push('setup')
    value='new'
    return ()=>'New'
  }
  const Choice=clientEntry('/choice.js#Choice',function Choice(){
    return ()=>h('select',{value:'new',children:[
      h('option',Object.freeze({
        get title(){
          events.push('title '+value)
          if(mode==='invalid')throw Error('title failed')
          return value
        },
        get value(){events.push('value '+value);return value},
        get children(){events.push('label');return h(Label,{})},
      })),
      h('option',{value:'new',children:'Duplicate'}),
    ]})
  })
  const fallback=h(Choice,{name:'next'})
  const options={
    signal:stop.signal,
    resolveFrame(){events.push('fetch');return gate.promise},
    onError(error){events.push('report '+error.message)},
  }
  try{
    if(stream){
      const node=h(Frame,{src:'/choices',fallback})
      for await(const chunk of renderToStream(node,options)){
        chunks.push(normaliseIds(Buffer.from(chunk).toString('latin1'),ids))
        if(chunks.length>1)continue
        if(mode==='abort'){
          stop.abort(Error('cancelled'))
          gate.reject(stop.signal.reason)
        }else if(mode==='failed')gate.reject(Error('load failed'))
        else gate.resolve('<p>Ready</p>')
      }
    }else chunks.push(normaliseIds(await renderToString(fallback),ids))
  }catch(error){events.push('fail '+error.message)}
  return {events,chunks}
}

test('option labels settle before selection in hydrated, rejected and cancelled frame fallbacks',{timeout:5000},async()=>{
  for(const stream of [false,true])for(const mode of stream?['ready','invalid','failed','abort']:['ready','invalid']){
    const expected=await selection(load(pinned),mode,stream)
    assert.deepEqual(await selection(load(local),mode,stream),expected,mode)
    const {events,chunks}=expected
    assert.equal(events.filter(e=>e==='setup').length,1)
    if(mode==='invalid'){
      assert.deepEqual(chunks,[])
      assert.equal(events.at(-1),'fail title failed')
      assert.ok(!events.includes('fetch'))
      continue
    }
    assert.match(chunks[0],/<option title="new" value="new" selected>New<\/option><option value="new">Duplicate/)
    assert.match(chunks[0],/"exportName":"Choice"/)
    if(stream)assert.match(chunks[0],/"status":"pending","src":"\/choices"/)
    assert.equal(chunks.length,stream&&mode==='ready'?2:1)
    if(mode==='failed')assert.equal(events.at(-1),'report load failed')
    if(mode==='abort')assert.equal(events.at(-1),'fetch')
  }
})

test('void input skips children unless defaults require a prop copy and preserves value errors',async()=>{
  async function input({h,renderToString},mode){
    const reads=[]
    const props=Object.freeze({
      get children(){reads.push('children');throw Error('ignored child')},
      get value(){reads.push('value');if(mode==='invalid')throw Error('value failed');if(mode==='direct')return 'a'},
      get checked(){reads.push('checked');if(mode==='direct')return false},
      get defaultValue(){reads.push('defaultValue');return 'b'},
      get defaultChecked(){reads.push('defaultChecked');return true},
    })
    try{return {html:await renderToString(h('input',props)),reads}}
    catch(error){return {error:error.message,reads}}
  }
  for(const mode of ['direct','defaults','invalid']){
    const expected=await input(load(pinned),mode)
    assert.deepEqual(await input(load(local),mode),expected)
    if(mode==='direct')assert.equal(expected.html,'<input value="a" />')
    else assert.equal(expected.error,mode==='defaults'?'ignored child':'value failed')
  }
})

async function nestedFrames({h,Frame,renderToStream,clientEntry},scope,outer,inner){
  const events=[],ids=new Map(),chunks=[]
  const current='https://app.test/request/start'
  const top=scope==='same'?current:'https://app.test/root'
  let reads=0
  const Panel=clientEntry('/panel.js',function Panel(){return ()=>'panel'})
  function Fallback(handle){
    events.push(['provider',handle.context.get(Parent)])
    handle.frame.src='https://app.test/edited/source'
    if(handle.frame!==handle.frames.top)handle.frames.top.src='https://app.test/edited/top'
    return ()=>h(Frame,{src:'from-fallback',name:'inline'})
  }
  function Parent(handle){
    handle.context.set('outer')
    return ()=>h('html',{children:[h('head',{}),h('body',{children:[
      h(Frame,{src:'requested',name:'view',loading:outer==='lazy'?'lazy':'eager',
        fallback:outer==='blocking'?undefined:h(Fallback,{})}),
      h(Frame,{src:'after',name:'next'}),
      h(Panel,{}),
    ]})]})
  }
  function Child(handle){
    events.push(['destination',handle.frame.src,handle.frames.top.src,handle.context.get(Parent)])
    return ()=>[
      h(Panel,{}),
      h(Frame,{src:'details',name:'info',fallback:'pending',loading:inner==='lazy'?'lazy':'eager'}),
    ]
  }
  function resolveClientEntry(id){
    events.push(['entry',id])
    return {href:id,exportName:'Panel',preloads:[id]}
  }
  const options={
    frameSrc:new URL(current),topFrameSrc:top,
    get nonce(){return 'page-'+(++reads)},
    resolveClientEntry,
    onError:error=>events.push(['outer error',error.message]),
    resolveFrame(src,name,context){
      events.push(['frame',src,name,context])
      if(src!=='requested')return src
      // The resolver owns redirects. Give the nested stream the destination
      // URL without any network dependency or mutable response object.
      const destination=new URL('redirected',context.currentFrameSrc)
      return renderToStream(h(Child,{}),{
        frameSrc:destination,topFrameSrc:context.topFrameSrc,nonce:context.nonce,
        resolveClientEntry,
        onError:error=>events.push(['child error',error.message]),
        resolveFrame(src,name,context){
          events.push(['detail',src,name,context])
          if(inner==='throw')throw Error('invalid child')
          if(inner==='reject')return Promise.reject(Error('failed child'))
          return 'detail'
        },
      })
    }
  }
  try{
    for await(const bytes of renderToStream(h(Parent,{}),options)){
      const chunk=Buffer.from(bytes).toString('latin1')
      chunks.push(normaliseIds(chunk,ids))
    }
  }catch(error){events.push(['failed',error.message])}
  return {events,chunks,reads}
}

test('fallback edits affect later lookups while each active request retains its frame URLs and nonce',async()=>{
  for(const scope of ['same','nested']){
    for(const outer of ['blocking','deferred','lazy']){
      for(const inner of outer==='lazy'?['unused']:['success','lazy','throw','reject']){
        const expected=await nestedFrames(load(pinned),scope,outer,inner)
        assert.deepEqual(await nestedFrames(load(local),scope,outer,inner),expected,[scope,outer,inner].join('/'))
        assert.equal(expected.reads,1)
        const frame=expected.events.find(e=>e[0]==='frame'&&e[1]==='requested')
        const detail=expected.events.find(e=>e[0]==='detail')
        assert.equal(Boolean(frame),outer!=='lazy')
        if(frame)assert.equal(frame[3].currentFrameSrc,'https://app.test/request/start')
        assert.equal(Boolean(detail),outer!=='lazy'&&inner!=='lazy')
        if(detail)assert.equal(detail[3].currentFrameSrc,'https://app.test/request/redirected')
        if(inner==='throw'){
          assert.ok(expected.events.some(e=>e[0]==='outer error'&&e[1]==='invalid child'))
          assert.equal(expected.chunks.length,outer==='blocking'?0:1)
        }
        if(outer==='deferred'&&inner==='reject'){
          assert.ok(expected.chunks.some(c=>c.includes('<template')))
          assert.ok(expected.events.some(e=>e[0]==='child error'&&e[1]==='failed child'))
        }
      }
    }
  }
})

test('the installed stream renderer supports finite replay without changing the default',async()=>{
  async function replay({h,Frame,renderToStream},profile){
    const pending=Promise.withResolvers(),started=Promise.withResolvers()
    const abort=new AbortController(),failure=Error('lookup failed'),events=[]
    const reader=renderToStream(h(Frame,{src:'/finite'}),{
      ...profile,signal:abort.signal,
      resolveFrame(){started.resolve();return pending.promise},
      onError(error){events.push(error===failure?'reported':'unexpected')}
    }).getReader()
    const result=reader.read().then(({done})=>done?'end':'bytes',error=>error===failure?'failure':'unknown')
    await started.promise
    abort.abort(Error('disconnect'))
    pending.reject(failure)
    const outcome=await result
    await new Promise(resolve=>setImmediate(resolve))
    return {events,outcome}
  }
  const expected=await replay(load(pinned))
  assert.deepEqual(expected,{events:['reported'],outcome:'failure'})
  const installed=load(local)
  assert.deepEqual(await replay(installed,{compatibility:'remix-3.5.0'}),expected)
  assert.deepEqual(await replay(installed),{...expected,outcome:'end'})
  assert.throws(()=>installed.renderToStream(null,{compatibility:'unknown'}),TypeError)
})
