import test from 'node:test'
import assert from 'node:assert/strict'
import * as upstream from 'remix/component/server'
import * as api from 'remix/component'
import {jsx} from 'remix/component/jsx-runtime'
import * as server from '../src/component-server.js'
import * as local from '../src/component.js'
import {jsx as h} from '../src/jsx-runtime.js'
import cases from './boundaries.json' with {type:'json'}
import authored from './authored-maps.json' with {type:'json'}
import managed from './managed-maps.json' with {type:'json'}

const reference={...upstream,...api,h:jsx}
const plasma={...server,...local,h}
const encode=text=>new TextEncoder().encode(text)

// Compare chunk boundaries and bytes, renaming only the actual random IDs.
function normalise(chunks){
  const ids=new Map()
  return chunks.map(chunk=>{
    const raw=Buffer.from(chunk).toString('latin1')
    for(const [,id] of raw.matchAll(/<!-- rmx:[hf]:([hf][a-f0-9]{8}) -->/g)){
      assert(!ids.has(id))
      ids.set(id,id[0]+ids.size)
    }
    for(const [,id] of raw.matchAll(/"\$rmxEntry":"(e[a-f0-9]{8})"/g)){
      if(!ids.has(id))ids.set(id,'e'+ids.size)
    }
    return raw.replace(/[hef][a-f0-9]{8}/g,id=>ids.get(id)??id)
  })
}
async function collect(lib,create){
  const errors=[],calls=[],chunks=[]
  const {node,...options}=create(lib,calls)
  let failure
  try{
    const output=lib.renderToStream(node,{...options,onError:e=>errors.push(e.message)})
    assert.ok(output instanceof ReadableStream)
    for await(const bytes of output){
      assert.ok(bytes instanceof Uint8Array)
      chunks.push(bytes)
    }
  }catch(error){failure=error.message}
  return {calls,errors,chunks:normalise(chunks),failure}
}
async function compare(create){
  const expected=await collect(reference,create)
  const actual=await collect(plasma,create)
  assert.deepEqual(actual,expected)
  return actual
}

test('the stream API matches the complete 190-input shell matrix at byte boundaries',async()=>{
  assert.equal(cases.shells.length,190)
  for(const {input} of cases.shells){
    const {mode,doc,nonce,parts,initial,fail,name,client,mime}=input
    await compare(({h,Frame,clientEntry},calls)=>{
      const Vote=clientEntry('/vote.js#Vote',function Vote(handle){
        return ()=>h('button',{children:handle.props.title})
      })
      const children=[h('i',{children:'Before'})]
      if(mode!=='none')children.push(h(Frame,{name,src:'/data?x=1&y=2',
        loading:mode==='lazy'?'lazy':undefined,fallback:initial?h('em',{children:'Wait & see'}):undefined}))
      if(client)children.push(h(Vote,{title:'Vote & see',count:1}))
      children.push(h('i',{children:'After'}))
      const node=doc?h('html',{children:[h('head',{children:h('title',{children:'Test'})}),h('body',{children})]}):children
      return {node,nonce,frameSrc:new URL('https://fixture.test/current'),topFrameSrc:'https://fixture.test/',
        async resolveClientEntry(id,fn){
          calls.push([id,fn.name])
          return {...cases.entry,exportName:'Vote'}
        },
        async resolveFrame(src,target,context){
          calls.push([src,target,context])
          if(fail==='request')throw Error('route failed')
          if(mime!=='text/html')return ''
          let offset=0
          return new ReadableStream({pull(controller){
            if(offset<parts.length)controller.enqueue(Uint8Array.from(parts[offset++]))
            else if(fail==='read')controller.error(Error('read failed'))
            else controller.close()
          }})
        }}
    })
  }
})

test('authored and managed import maps compose with hydration, CSP and conflicting entries',async()=>{
  for(const row of [...authored,...managed]){
    const {input}=row
    const props={value:input.value}
    if(input.id!==undefined)props.id=input.id
    if(input.nonce!==undefined)props.nonce=input.nonce
    Object.assign(props,input.attributes)
    const head=input.authored?input.authored.map(({text,type,src})=>h('script',{type:type??'importmap',src,children:text})):h(server.ImportMap,props)
    const Card=local.clientEntry('/card.js#Card',function Card(handle){return ()=>h('div',{children:handle.props.label})})
    const node=h('html',{children:[h('head',{children:head}),h('body',{children:h(Card,{label:'Card'})})]})
    const output=server.renderToStream(node,{
      nonce:input.authored?input.nonce:input.renderNonce,
      onError(){},onWarning(){},
      resolveClientEntry(){return {href:'/card.js',exportName:'Card',importMap:input.discovered}}
    })
    if(row.error)await assert.rejects(new Response(output).text(),{message:row.error})
    else assert.equal((await new Response(output).text()).replaceAll(/h[0-9a-f]{8}/g,'h_ID'),row.html)
  }
})

test('import map warnings preserve literal addresses without changing script escaping',async()=>{
  const literal='path/"quoted"\\part'
  const authored={imports:{one:literal,two:null,same:literal},scopes:{'/scope/':{three:literal}},integrity:{'/x':literal}}
  const discovered={imports:{one:null,two:literal,same:literal,extra:'</script><b>added</b>'},
    scopes:{'/scope/':{three:'new"\\value'}},integrity:{'/x':'sha-"a"\\b'}}
  function create({h,clientEntry}){
    const Card=clientEntry('/card.js#Card',function Card(){return ()=>'Card'})
    return {
      node:h('html',{children:[
        h('head',{children:h('script',{type:'importmap',children:JSON.stringify(authored)})}),
        h('body',{children:h(Card,{})}),
      ]}),
      resolveClientEntry:()=>({href:'/card.js',exportName:'Card',importMap:discovered}),
    }
  }
  async function inspect(lib,custom=false){
    const warnings=[]
    const warn=console.warn
    try{
      console.warn=message=>custom?assert.fail(message):warnings.push(message)
      const output=await collect(lib,api=>({...create(api),...(custom?{onWarning:message=>warnings.push(message)}:{})}))
      return {warnings,...output}
    }finally{console.warn=warn}
  }
  const expected=await inspect(reference)
  assert.equal(expected.warnings.length,4)
  assert.ok(expected.warnings[0].includes('"'+literal+'" is already authored'))
  assert.ok(expected.warnings[1].includes('null is already authored'))
  assert.ok(expected.chunks.join('').includes('\\u003c/script>\\u003cb>added\\u003c/b>'))
  assert.deepEqual(await inspect(plasma),expected)
  assert.deepEqual(await inspect(plasma,true),expected)
})

test('select and SVG attributes run before descendant setup, mutation and getter errors',async()=>{
  for(const type of ['select','textarea','svg','g','foreignObject'])for(const mode of ['mutate','throw','empty']){
    const create=({h},calls)=>{
      let colour='red'
      const style={get color(){
        calls.push('style '+colour)
        if(mode==='throw')throw Error('style failed')
        return colour
      }}
      function Child(){
        calls.push('setup')
        colour='blue'
        return ()=>h('option',{children:'match'})
      }
      const props={
        get children(){calls.push('children');return mode==='empty'?null:h(Child,{})},
        style,
        get title(){calls.push('title');return '<tag>'},
        get value(){calls.push('value');return {toString(){calls.push('coerce');return 'match'}}},
      }
      const host=h(type,Object.freeze(props))
      return {node:['g','foreignObject'].includes(type)?h('svg',{children:host}):host}
    }
    const result=await compare(create)
    if(mode==='throw'){
      assert.deepEqual(result.calls,['style red'])
      assert.equal(result.failure,'style failed')
    }else{
      assert.match(result.chunks.join(''),/style="color: red;" title="&lt;tag&gt;"/)
      if(type==='select'&&mode==='mutate')assert.match(result.chunks.join(''),/<option selected>match/)
    }
    async function string(lib){
      const calls=[]
      const {node}=create(lib,calls)
      try{return {calls,html:await lib.renderToString(node)}}
      catch(error){return {calls,failure:error.message}}
    }
    assert.deepEqual(await string(plasma),await string(reference))
  }
})

test('resolver validation, component identity, lazy and blocking errors, top and current frame handles',async()=>{
  for(const result of [undefined,null,{},false,{href:'/x'},{href:'/x',exportName:'Y',preloads:['']},
    {href:'/x',exportName:'Y',preloads:1},{href:'/x',exportName:'Y',importMap:{integrity:{x:null}}},
    {href:'/x',exportName:'Y',preloads:['/a','/a']}]){
    await compare(({clientEntry,h},calls)=>{
      const Card=clientEntry('/card.js#Card',function Card(handle){
        return ()=>h('b',{id:handle.id,children:handle.props.value})
      })
      return {node:[h(Card,{value:'</script>'}),h(Card,{value:2})],
        resolveClientEntry:async id=>{calls.push(id);return result}}
    })
  }
  for(const fallback of [false,'Hold'])for(const mode of ['throw','reject','missing','string']){
    await compare(({h,Frame},calls)=>{
      function Read(handle){
        return ()=>{
          calls.push([handle.frame.src,handle.frames.top.src,handle.frames.get('x'),handle.frame===handle.frames.top])
          return 'body'
        }
      }
      const node=[h(Read,{}),h(Frame,{src:'/x',fallback})]
      if(mode==='missing')return {node}
      return {node,topFrameSrc:'https://example.test/',resolveFrame(){
        if(mode==='throw')throw Error('sync')
        if(mode==='reject')return Promise.reject(Error('async'))
        return '<!doctype html>content<!-- rmx:flush fragment -->'
      }}
    })
  }
  assert.deepEqual(server.createVNode('b',{title:'abc'},0),upstream.createVNode('b',{title:'abc'},0))
  await assert.rejects(server.renderToString(h(local.Frame,{src:'/x'})),/No resolveFrame provided/)
})

test('siblings start together, blocking errors use document order and deferred templates settle independently',{timeout:3000},async()=>{
  for(const mode of ['failure','deferred','mixed'])await compare(({h,Frame},calls)=>{
    const first=Promise.withResolvers()
    const node=['/first','/next'].map((src,i)=>h(Frame,{src,fallback:mode==='deferred'||(i&&mode==='mixed')?'wait':undefined}))
    return {node,resolveFrame(src){
      calls.push(src)
      if(src==='/first')return first.promise
      if(mode==='failure'){
        setImmediate(()=>first.reject(Error('failed first')))
        return Promise.reject(Error('failed next'))
      }
      setImmediate(()=>first.resolve('first'))
      return 'next'
    }}
  })
})

test('abort before work, during the shell and after delivery cancels owned readers',{timeout:3000},async()=>{
  for(const step of ['before','blocking','pending','tail','cancel']){
    const stop=new AbortController()
    const errors=[],events=[]
    const started=Promise.withResolvers()
    if(step==='before')stop.abort()
    const output=server.renderToStream(h(local.Frame,{src:'/',fallback:step==='pending'?'wait':null}),{
      signal:stop.signal,onError:e=>errors.push(e),resolveFrame(){
        events.push('resolve')
        return new ReadableStream({
          start(c){if(step==='tail'||step==='cancel')c.enqueue(encode('shell'))},
          pull(){started.resolve();return new Promise(()=>{})},
          cancel(reason){events.push(reason)}
        })
      }
    })
    const reader=output.getReader()
    if(step!=='before'){
      if(step!=='blocking')assert.equal((await reader.read()).done,false)
      await started.promise
      if(step==='cancel')await reader.cancel('closed')
      else stop.abort('closed')
    }
    assert.equal((await reader.read()).done,true)
    assert.deepEqual(events,step==='before'?[]:['resolve','closed'])
    assert.deepEqual(errors,[])
  }
})

test('serialized JSX preserves context, escapes reserved keys and rejects opaque HTML misuse',async()=>{
  for(const scenario of ['nested','escaped','tagged','provider','mixin','portal','unsafe','script','host','doc','duplicate']){
    await compare(({h,Fragment,Portal,Frame,ImportMap,clientEntry,css,on,unsafeHTML})=>{
      function Theme(handle){
        handle.context.set(handle.props.tone)
        return ()=>handle.props.children
      }
      function Read(handle){return ()=>h('b',{children:handle.context.get(Theme)})}
      const Card=clientEntry('/card.js#Card',function Card(){return ()=>h('section',{children:'card'})})
      const Child=clientEntry('/child.js#Child',function Child(){return ()=>null})
      const entries={
        nested:{children:[h(Child,{id:'first'},1),h(Child,{id:'second'},2)],optional:h(Card,{})},
        escaped:{title:'</script>',item:{$rmx:true,type:'button',props:{id:1}},nested:{$rmxObject:{$rmxEntry:'x'}}},
        tagged:{children:h(Fragment,{children:[h('b',{children:'one'},'key'),h(Frame,{src:'/lazy'}),h(Portal,{children:'test'})]})},
        provider:{children:h(Theme,{tone:'blue',children:[h(Read,{}),h('i',{children:h(Read,{})})]})},
        mixin:{children:h('span',{mix:[css({color:'blue'}),on('click',()=>{})]})},
        portal:{children:h(Portal,{container:{}})}
      }
      if(scenario in entries)return {node:h(Card,entries[scenario])}
      if(scenario==='unsafe')return {node:h('p',{innerHTML:'<b>no</b>'})}
      if(scenario==='script')return {node:h('script',{children:'</head> if (x < y) { "</ScRiPt><script>" }'})}
      if(scenario==='host')return {node:h('div',{innerHTML:unsafeHTML('<b>ok</b>')})}
      if(scenario==='doc')return {nonce:'A&B',node:h('html',{children:h('body',{children:h(Card,{})})})}
      return {node:h('html',{children:h('head',{children:[h(ImportMap,{value:{}}),h(ImportMap,{value:{}})]})})}
    })
  }
})

test('the response applies backpressure to each unbounded frame and releases readers on sibling failure',{timeout:2500},async()=>{
  let reads=0,cancels=0
  const source=()=>new ReadableStream({
    pull(controller){controller.enqueue(encode('update '+(++reads)))},
    cancel(){cancels++}
  })
  const pair=['/one','/two'].map(src=>h(local.Frame,{src}))
  const reader=server.renderToStream(pair,{resolveFrame:source}).getReader()
  assert.equal((await reader.read()).done,false)
  await new Promise(resolve=>setImmediate(resolve))
  const start=reads
  assert.ok(start<12)
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(reads,start)
  await reader.cancel()
  assert.equal(cancels,2)
  const stream=server.renderToStream(pair,{onError(){},resolveFrame:src=>src==='/one'?source():Promise.reject(Error('bad sibling'))})
  await assert.rejects(new Response(stream).text(),/bad sibling/)
  assert.equal(cancels,3)
})

test('busy siblings cannot overtake an earlier queued template or tail',{timeout:3000},async()=>{
  for(let size=1;size<=4;size++)for(let mask=0;mask<2**size;mask++)for(let count=1;count<=8;count++){
    const paths=Array.from({length:size},(_,i)=>'/frame-'+i)
    const create=({h,Frame})=>({
      node:paths.map((src,i)=>h(Frame,{src,fallback:mask&(1<<i)?'wait':undefined})),
      resolveFrame(src){
        return new ReadableStream({start(controller){
          for(let i=0;i<count;i++)controller.enqueue(encode(src+'-'+i))
          controller.close()
        }})
      }
    })
    const expected=await collect(reference,create)
    const actual=await collect(plasma,create)
    assert.deepEqual(actual,expected,JSON.stringify({size,mask,count}))
    // Each source contributes one initial update before the next round.
    // After that, independent streams can progress at different rates.
    const first=paths.filter((_,i)=>count>1||mask&(1<<i)).length
    assert.deepEqual(actual.chunks.slice(0,1+first),expected.chunks.slice(0,1+first))
    assert.equal(actual.chunks.length,expected.chunks.length)
    assert.equal(actual.failure,undefined)
    assert.deepEqual(actual.errors,[])
    for(const path of paths){
      const belongs=chunk=>chunk.includes(path+'-')
      assert.deepEqual(actual.chunks.filter(belongs),expected.chunks.filter(belongs))
    }
  }
})

test('unbounded siblings share demand and cancellation releases every waiting writer',{timeout:2500},async()=>{
  const paths=['/one','/two','/three','/four']
  const cancelled=[]
  const reader=server.renderToStream(paths.map(src=>h(local.Frame,{src})),{
    resolveFrame(src){
      return new ReadableStream({
        pull(controller){controller.enqueue(encode(src))},
        cancel(reason){cancelled.push([src,reason])}
      })
    }
  }).getReader()
  await reader.read()
  for(let i=0;i<8;i++)for(const path of paths){
    const chunk=await reader.read()
    assert.equal(new TextDecoder().decode(chunk.value),path)
  }
  await reader.cancel('client left')
  assert.deepEqual(cancelled,paths.map(path=>[path,'client left']))
})

test('server setup and render never retain event handlers between requests',async()=>{
  async function exercise({h,renderToString,renderToStream}){
    const results=[]
    let previous,events=0
    function Entry({signal}){
      const fire=()=>events++
      signal.onabort=fire
      signal.addEventListener('abort',fire)
      signal.throwIfAborted()
      results.push([signal===previous,Object.isFrozen(signal),signal.aborted,signal.reason,signal.onabort])
      previous=signal
      return ()=>null
    }
    await renderToString(h(Entry,{}))
    await new Response(renderToStream(h(Entry,{}))).text()
    results.push(previous.dispatchEvent(new Event('abort')),events)
    return results
  }
  const expected=await exercise(reference)
  assert.equal(expected.at(-1),0)
  assert.deepEqual(await exercise(plasma),expected)
})

test('navigation flags, host attributes and raw HTML in controls',async()=>{
  for(const value of [true,false,'',null,'false']){
    await compare(({h,unsafeHTML})=>({node:[
      h('a',{'data-rmx-document':value,'data-rmx-preserve-dom':value,'aria-checked':value,'data-sample':value,animate:true,ref:'sample'}),
      h('input',{defaultValue:'x',defaultChecked:true,innerHTML:unsafeHTML('ignored')}),
    ]}))
  }
  for(const multiple of [undefined,true,false,'']){
    for(const key of ['value','defaultValue']){
      for(const selected of ['a',['b','a'],null]){
        for(const explicit of [true,false]){
          await compare(({h,unsafeHTML})=>({node:h('select',{multiple,[key]:selected,children:[
            h('option',{value:explicit?'a':undefined,innerHTML:unsafeHTML('<i>a</i>')}),
            h('optgroup',{children:['b','a','a'].map(children=>h('option',{children,selected:true}))})
          ]})}))
        }
      }
    }
  }
})

test('blocking resources and buffered tails follow completion order and shell fragments retain source order',async()=>{
  for(const delay of ['/first','/second'])for(const stream of [false,true]){
    await compare(({h,Frame})=>{
      const gate=Promise.withResolvers()
      return {node:['/first','/second'].map(src=>h(Frame,{src})),async resolveFrame(src){
        if(src===delay)await gate.promise
        else setImmediate(gate.resolve)
        const html='<head><link data-rmx-module-preload rel="modulepreload" href="'+src+'.js" /></head>'+src
        if(!stream)return html
        return new ReadableStream({start(controller){
          controller.enqueue(encode(html))
          controller.enqueue(encode(src+' tail'))
          controller.close()
        }})
      }}
    })
  }
})

test('a truncated preload leaves the entire child head intact, including earlier import maps and links',async()=>{
  const map='<script data-rmx-import-map type="importmap">{"imports":{"example":"/child.js"}}</script>'
  const link='<link data-rmx-module-preload rel="modulepreload" href="/first.js" nonce="child" />'
  const start='<link data-rmx-module-preload rel="modulepreload" href="'
  for(const extra of [start,start+'/partial.js',start+'/partial.js"',start+'/partial.js" nonce="child"',
    start+'/second.js" crossorigin="anonymous" />','<title>Child</title>']){
    const head='<head>'+map+link+extra+'</head>'
    const {chunks}=await compare(({h,Frame})=>({
      node:h(Frame,{src:'/child'}),nonce:'parent',resolveFrame:()=>head+'<img src="keep" />'
    }))
    assert.ok(chunks[0].includes('<img src="keep" />'))
    if(extra.startsWith(start)&&!extra.endsWith(' />'))assert.ok(chunks[0].includes(head))
  }
})

test('completed string siblings do not expand a stalled reader’s window',{timeout:2500},async()=>{
  let pulls=0,cancelled
  const nodes=Array.from({length:96},(_,i)=>h(local.Frame,{src:'/eager/'+i}))
  nodes.push(h(local.Frame,{src:'/live',fallback:'loading'}))
  const reader=server.renderToStream(nodes,{
    resolveFrame(src){
      if(src!=='/live')return 'finished'
      return new ReadableStream({
        pull(c){c.enqueue(encode(String(++pulls)))},
        cancel(reason){cancelled=reason}
      })
    }
  }).getReader()
  assert.equal((await reader.read()).done,false)
  for(let i=0;i<5;i++){
    await new Promise(resolve=>setImmediate(resolve))
    const paused=pulls
    assert.ok(paused>i && paused<=i+6, String(paused))
    await new Promise(resolve=>setImmediate(resolve))
    assert.equal(pulls,paused)
    const bytes=(await reader.read()).value
    const text=new TextDecoder().decode(bytes)
    if(!i)assert.match(text,/>1<!--rmx:template-end-->/)
    else assert.equal(text,String(i+1))
  }
  await reader.cancel('stop')
  assert.equal(cancelled,'stop')
})
