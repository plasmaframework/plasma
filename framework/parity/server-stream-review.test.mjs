import assert from 'node:assert/strict'
import {getEventListeners} from 'node:events'
import {test} from 'node:test'
import {setImmediate as turn} from 'node:timers/promises'
import * as upstream from 'remix/component/server'
import * as api from 'remix/component'
import {jsx} from 'remix/component/jsx-runtime'
import * as server from '../src/component-server.js'
import * as local from '../src/component.js'
import {jsx as h} from '../src/jsx-runtime.js'

const reference={...upstream,...api,h:jsx}
const plasma={...server,...local,h}
const migration={...plasma,renderToStream(node,options){
  return server.renderToStream(node,{...options,compatibility:'remix-3.5.0'})
}}

async function interrupted({renderToStream,Frame,h},stage,pending,method,order,same){
  const signal=new AbortController(),lookup=Promise.withResolvers()
  const reason=Error('interrupted'),failure=same?reason:Error(reason.message)
  const log=[],cancelled=[]
  let source,emit
  const reader=renderToStream(h(Frame,{src:'/child',fallback:pending?'fallback':null}),{
    signal:signal.signal,
    onError(error){log.push(error)},
    resolveFrame(){
      if(stage==='lookup')return lookup.promise
      source=new ReadableStream({
        start(c){
          emit=c
          c.enqueue(Buffer.from(' \t'))
          c.enqueue(new Uint8Array())
          if(stage==='tail')c.enqueue(Buffer.from('head'))
        },
        cancel(value){cancelled.push(value)}
      })
      return source
    }
  }).getReader()
  if(pending)assert.match(Buffer.from((await reader.read()).value).toString(),/fallback/)
  if(stage==='tail')assert.match(Buffer.from((await reader.read()).value).toString(),/head/)
  await turn()
  const done=reader.read().then(({done})=>done?'end':'unexpected bytes',
    error=>error===failure?'failure':'unexpected error')
  const reject=()=>stage==='lookup'?lookup.reject(failure):emit.error(failure)
  if(order!=='after'){
    reject()
    if(order==='tick')await Promise.resolve()
  }
  if(method==='abort')signal.abort(reason)
  else await reader.cancel(reason)
  if(order==='after')reject()
  const result=await done
  await turn()
  for(const error of log)assert.equal(error,failure)
  for(const value of cancelled)assert.equal(value,reason)
  return {reported:log.length,result,cancelled:cancelled.length,locked:source?.locked}
}

test('only the exact cancellation reason silences a pending frame lookup or read',{timeout:5000},async()=>{
  for(const stage of ['lookup','first','tail'])for(const pending of [false,true]){
    for(const method of ['abort','cancel'])for(const order of ['before','tick','after'])for(const same of [true,false]){
      const args=[stage,pending,method,order,same]
      const expected=await interrupted(reference,...args)
      const actual=await interrupted(plasma,...args)
      const label=args.join('/')
      assert.equal(expected.reported,same?0:1,label)
      const blocking=!pending&&stage!=='tail'
      assert.equal(expected.result,blocking&&!same&&method==='abort'?'failure':'end',label)
      // Plasma releases active byte readers and closes the response right
      // away. Remix waits for the source, even when no further bytes can
      // reach the consumer. A cancelled producer cannot fail afterwards.
      const stoppedFirst=order==='after'&&stage!=='lookup'
      assert.equal(expected.cancelled,0,label)
      assert.equal(actual.cancelled,stoppedFirst?1:0,label)
      assert.equal(actual.locked??false,false,label)
      assert.equal(actual.result,'end',label)
      assert.equal(actual.reported,stoppedFirst?0:expected.reported,label)
    }
  }
})

test('request abort observes blocking failures in document order and deferred ones after the shell',async()=>{
  async function run({renderToStream,Frame,h},modes,first){
    const signal=new AbortController(),reason=Error('stopped'),errors=[]
    const slots=Array.from(modes,()=>Promise.withResolvers())
    const tree=Array.from(modes,(mode,i)=>h(Frame,{src:String(i),fallback:mode==='d'?'wait':undefined}))
    const reader=renderToStream(tree,{
      signal:signal.signal,resolveFrame:src=>slots[Number(src)].promise,
      onError:error=>errors.push(error.message)
    }).getReader()
    if(!modes.includes('b'))await reader.read()
    signal.abort(reason)
    // A later blocking failure cannot supersede a still pending earlier one.
    slots[2].reject(Error('last'))
    slots[1].reject(Error('middle'))
    await turn()
    if(first==='ok')slots[0].resolve('ok')
    else slots[0].reject(first==='abort'?reason:Error('first'))
    const outcome=await reader.read().then(({done})=>done?'end':'bytes',error=>error.message)
    await turn()
    return {errors,outcome}
  }
  for(const modes of ['bdb','bdd','ddd'])for(const first of ['ok','abort','failure']){
    const {errors,outcome}=await run(reference,modes,first)
    assert.deepEqual(await run(migration,modes,first),{errors,outcome},modes+' '+first)
    assert.deepEqual(await run(plasma,modes,first),{errors,outcome:'end'},modes+' '+first)
    assert.equal(outcome,modes==='ddd'?'end':errors[0]??'end')
    if(modes==='ddd')assert.deepEqual(errors.slice(0,2),['last','middle'])
    else if(first==='abort')assert.deepEqual(errors,[])
    else if(first==='failure')assert.deepEqual(errors,['first'])
    else assert.deepEqual(errors,modes==='bdb'?['last']:[])
  }
})

// Work on Latin-1 byte strings so that invalid UTF-8 and split code points
// survive comparison. Rename only IDs declared in server framing comments.
async function packets(stream){
  const ids=new Map(),chunks=[]
  for await(const chunk of stream){
    const bytes=Buffer.from(chunk).toString('latin1')
    for(const [,id] of bytes.matchAll(/<!-- rmx:[hf]:([hf][a-f0-9]{8}) -->/g)){
      if(!ids.has(id))ids.set(id,id[0]+String(ids.size).padStart(8,'0'))
    }
    chunks.push(bytes.replace(/[hf][a-f0-9]{8}/g,id=>ids.get(id)??id))
  }
  return chunks
}

async function liveChildren({renderToStream,Frame,clientEntry,h},fail){
  const lookups=[],errors=[]
  const failure=Error('appended frame failed')
  const Card=clientEntry('/card.js#Card',function Card(handle){
    return ()=>h('i',{children:handle.props.name})
  })
  const children=[h(Frame,{src:'/first'})]
  const stream=renderToStream(h('main',{children}),{
    resolveFrame(src){
      lookups.push(src)
      if(src==='/first'){
        children.push(h(Frame,{src:'/next',fallback:h(Card,{name:'waiting'})}))
        return 'initial'
      }
      return fail?Promise.reject(failure):'replacement'
    },
    resolveClientEntry(id){
      lookups.push(id)
      return {href:'/card.js',exportName:'Card'}
    },
    onError(error){errors.push(error===failure?'original':error.message)}
  })
  return {chunks:await packets(stream),lookups,errors}
}

test('live children append a deferred frame with hydration and report its failure once',async()=>{
  for(const fail of [false,true]){
    const expected=await liveChildren(reference,fail)
    assert.deepEqual(expected.lookups,['/first','/next','/card.js#Card'])
    assert.deepEqual(expected.errors,fail?['original']:[])
    assert.match(expected.chunks[0],/waiting/)
    assert.match(expected.chunks[0],/\/card\.js/)
    assert.equal(expected.chunks.length,fail?1:2)
    if(!fail)assert.match(expected.chunks[1],/replacement/)
    for(const renderer of [plasma,migration])assert.deepEqual(await liveChildren(renderer,fail),expected)
  }
})

test('string and stream renderers visit live array entries without calling a custom map',async()=>{
  for(const api of [reference,plasma,migration]){
    for(const mode of ['string','stream']){
      const list=[]
      function First(){
        return ()=>{
          list.push('last')
          return 'first'
        }
      }
      list.push(api.h(First,{}))
      list.map=()=>{throw Error('unexpected map')}
      const output=mode==='stream'?(await packets(api.renderToStream(list))).join(''):await api.renderToString(list)
      assert.equal(output,mode==='stream'?'firstlast<!-- rmx:flush fragment -->':'firstlast')
    }
  }
})

function payload({renderToStream,clientEntry,Frame,h}){
  const Card=clientEntry('/card.js#Card',function Card(handle){
    return ()=>h('b',{children:handle.props.title})
  })
  const fallback=h(Card,{title:'<&é☕🦘',children:h('i',{children:h(Frame,{src:'/inner'})})})
  return packets(renderToStream(h(Frame,{src:'/sub',fallback}),{
    resolveClientEntry:()=>({href:'/card.js',exportName:'Card'}),
    resolveFrame:()=>'<span>🦘</span></TeMPLate><!-- rmx:flush fragment -->'
  }))
}

test('nested hydration, flush and template bytes survive every possible frame cut',async()=>{
  const nested=await payload(reference)
  assert.deepEqual(await payload(plasma),nested)
  assert.match(nested[0],/"\$rmxFrame":true/)
  assert.match(nested[1],/rmx:template-end/)
  const bytes=Buffer.concat([
    Buffer.from('\ufeff \t<!doctype html>\n'),
    Buffer.from(nested.join(''),'latin1'),
    Buffer.from([0xf0,0x9f,0x90]) // a truncated code point in the raw tail
  ])
  for(const fallback of [undefined,'pending']){
    for(let cut=0;cut<=bytes.length;cut++){
      const split=({Frame,h,renderToStream})=>packets(renderToStream(h(Frame,{src:'/child',fallback}),{
        resolveFrame:()=>new ReadableStream({
          start(c){
            c.enqueue(bytes.subarray(0,cut))
            c.enqueue(new Uint8Array())
            c.enqueue(bytes.subarray(cut))
            c.close()
          }
        })
      }))
      assert.deepEqual(await split(plasma),await split(reference),'cut '+cut+' '+fallback)
    }
  }
})

// Resolve at controlled microtask boundaries. Real sleeps make the order of
// outstanding head resources, tails and pending templates nondeterministic.
async function raced({renderToStream,Frame,h,clientEntry},parts,manifest,holdShell=false){
  const errors=[],lookups=[]
  const Card=clientEntry('/card#Card',function Card(){return ()=>h('b',{children:'ready'})})
  const children=parts.map(([,,pending],i)=>{
    const fallback=pending==='lazy'?h(Frame,{src:'/lazy',loading:'lazy',fallback:'later'}):pending?'wait':undefined
    return h(Frame,{src:'/'+i,fallback})
  })
  if(manifest)children.push(h(Card,{}))
  if(manifest==='mixed'){
    const Badge=clientEntry('/badge#Badge',function Badge(){return ()=>h('strong',{children:'two'})})
    children.push(h(Badge,{}),h(Card,{}))
  }
  const page=h('html',{children:[h('head',{}),h('body',{children})]})
  function resolveFrame(src){
    lookups.push(src)
    const [kind,delay,,tailCount=3]=parts[Number(src.slice(1))]
    const html='<head><link data-rmx-module-preload rel="modulepreload" href="'+src+'.js" /></head><i>'+src+'</i>'
    const resolve=()=>{
      if(kind==='html')return html
      if(kind==='reject')return Promise.reject(Error(src+' lookup'))
      return new ReadableStream({
        start(c){
          if(kind==='empty')return c.close()
          if(kind==='skip')c.enqueue(Buffer.from('<!doctype html>'))
          c.enqueue(Buffer.from(html))
          for(let i=0;i<tailCount;i++)c.enqueue(Buffer.from(src+' tail '+i))
          c.close()
        }
      })
    }
    if(!delay)return resolve()
    let wait=Promise.resolve()
    for(let i=1;i<delay;i++)wait=wait.then(()=>{})
    return wait.then(resolve)
  }
  const stream=renderToStream(page,{
    nonce:'parent',resolveFrame,onError:error=>errors.push(error.message),
    resolveClientEntry(id){
      lookups.push(id)
      const record={href:id,exportName:id.split('#')[1]}
      return manifest==='sync'||id==='/badge#Badge'?record:Promise.resolve(record)
    }
  })
  if(holdShell)await turn()
  return {chunks:await packets(stream),errors,lookups}
}

test('a deferred template cannot overtake an already prefetched tail under backpressure',async()=>{
  // The unread shell can saturate the response after a single tail. A live
  // consumer can hit the same boundary when several frames are ready at once.
  for(const [lengths,holdShell,boundary] of [[[2],true,3],[[6,6,7],false,15]]){
    for(const delay of [boundary-1,boundary,boundary+1]){
      const parts=lengths.map(count=>['stream',0,false,count])
      parts.push(['html',delay,true])
      const expected=await raced(reference,parts,false,holdShell)
      const label=JSON.stringify({lengths,holdShell,delay})
      assert.equal(expected.chunks.length,2+lengths.reduce((a,b)=>a+b),label)
      assert.match(expected.chunks.at(delay<boundary?-2:-1),/^<template /,label)
      assert.deepEqual(await raced(plasma,parts,false,holdShell),expected,label)
    }
  }
})

test('a live consumer frees tail slots before the response queue drains',async()=>{
  // Cross the shared window in the middle of a round. The previous and
  // following turns put the template on opposite sides of the last round.
  for(const [width,count,boundary] of [[3,8,17],[3,9,19],[4,7,16],[6,6,16]]){
    for(const delay of [boundary-1,boundary,boundary+1]){
      const parts=Array.from({length:width},()=>['stream',0,false,count])
      parts.push(['html',delay,true])
      const expected=await raced(reference,parts,false)
      const label=JSON.stringify({width,count,delay})
      assert.equal(expected.chunks.length,width*count+2,label)
      assert.match(expected.chunks.at(delay<boundary?-width-1:-1),/^<template /,label)
      assert.deepEqual(await raced(plasma,parts,false),expected,label)
    }
  }
})

test('pausing a live response preserves the tail window, sibling order and cancellation',{timeout:2000},async()=>{
  const width=3,reason=Error('paused then cancelled'),cancelled=[],sources=[]
  const children=Array.from({length:width},(_,i)=>h(local.Frame,{src:String(i)}))
  let pulls=0,consumed=0
  const reader=server.renderToStream(children,{
    resolveFrame(src){
      const source=new ReadableStream({
        start(c){c.enqueue(Buffer.from('head'))},
        pull(c){pulls++;c.enqueue(Buffer.from(src))},
        cancel(error){cancelled.push([src,error])}
      },{highWaterMark:0})
      sources.push(source)
      return source
    }
  }).getReader()
  try{
    assert.equal((await reader.read()).done,false)
    for(const stop of [13,32]){
      while(consumed<stop){
        const chunk=await reader.read()
        assert.equal(Buffer.from(chunk.value).toString(),String(consumed%width))
        consumed++
      }
      await turn()
      const paused=pulls
      // Three slots per reader, the remaining siblings in the current
      // round, and a single prefetched chunk for each reader.
      assert.ok(paused-consumed<=3*width+(width-1)+width)
      await turn()
      assert.equal(pulls,paused)
    }
  }finally{
    await reader.cancel(reason)
    reader.releaseLock()
  }
  assert.deepEqual(cancelled.map(([src])=>src),['0','1','2'])
  for(const [,error] of cancelled)assert.equal(error,reason)
  for(const source of sources)assert.equal(source.locked,false)
})

test('an unread shell only permits the current and prefetched tail, even across cancellation',{timeout:2000},async()=>{
  for(const method of ['abort','cancel']){
    const stop=new AbortController(),reason=Error('client left'),errors=[],cancellations=[]
    let pulls=0
    const source=new ReadableStream({
      start(c){c.enqueue(Buffer.from('head'))},
      pull(c){
        // No producer-side buffer. A third pull would enlarge the read window.
        if(++pulls>2)throw Error('read past the prefetched chunk')
        c.enqueue(Buffer.from('update'))
      },
      cancel(error){cancellations.push(error)}
    },{highWaterMark:0})
    const reader=server.renderToStream(h(local.Frame,{src:'/feed'}),{
      resolveFrame:()=>source,signal:stop.signal,onError:error=>errors.push(error)
    }).getReader()
    await turn()
    assert.equal(pulls,2)
    if(method==='abort')stop.abort(reason)
    else await reader.cancel(reason)
    await turn()
    assert.equal(pulls,2)
    assert.deepEqual(cancellations,[reason])
    assert.equal(source.locked,false)
    assert.deepEqual(errors,[])
    reader.releaseLock()
  }
})

test('mixed frame resources, pending failures and tail order under simultaneous settlement',async()=>{
  for(const manifest of [false,'sync','async','mixed'])for(const delay of [0,1,2,3,5,8])for(const kind of ['html','stream','skip','empty','reject']){
    for(const parts of [
      [['stream',0,false],[kind,delay,'lazy'],['html',1,true]],
      [['html',2,false],['skip',delay,false],['stream',0,true],[kind,delay,true]],
      [[kind,delay,true],['stream',0,true],['skip',1,true]],
      [['stream',delay,false],['stream',0,false],[kind,0,true],['reject',delay,true]],
    ]){
      const expected=await raced(reference,parts,manifest)
      assert.equal(expected.lookups.length,parts.length+(manifest==='mixed'?2:manifest?1:0))
      assert.equal(expected.errors.length,parts.filter(([kind])=>kind==='reject').length)
      assert.match(expected.chunks[0],/rmx:flush document/)
      assert.deepEqual(await raced(plasma,parts,manifest),expected,JSON.stringify({parts,manifest}))
    }
  }
})

// A manifest lookup can finish in the same turn as a disconnect. Record the
// lookup, failure notice and first read separately. An extra promise reaction
// can otherwise turn an already established error into an empty response.
async function manifestTurn({renderToStream,Frame,h,clientEntry,ImportMap},frame,mode,method,delay){
  const controller=new AbortController(),lookup=Promise.withResolvers(),entry=Promise.withResolvers()
  const failure=Error('manifest failure'),hook=Error('report failed'),reason=Error('disconnected')
  const Card=clientEntry('/card#Card',function Card(){return ()=>'ready'})
  const map={imports:{pkg:'/authored'}}
  const head=mode==='conflict'?h(ImportMap,{value:map}):
    h('script',{type:'importmap',children:JSON.stringify(map)})
  const child=frame==='none'?null:h(Frame,{src:'/child',fallback:frame==='deferred'?'wait':undefined,
    loading:frame==='lazy'?'lazy':undefined})
  const page=h('html',{children:[h('head',{children:head}),h('body',{children:[child,h(Card,{})]})]})
  const events=[],warn=console.warn
  let reported
  console.warn=message=>events.push(['warn',message])
  try{
    const reader=renderToStream(page,{
      signal:controller.signal,resolveFrame:()=>'<b>child</b>',
      resolveClientEntry(id){events.push(['lookup',id]);lookup.resolve();return entry.promise},
      onError(error){
        reported=error
        events.push(['report',error.message,error===failure])
        if(mode==='hook')throw hook
      }
    }).getReader()
    const read=reader.read().then(
      ({done})=>events.push([done?'end':'shell']),
      error=>events.push(['failed',error.message,error===reported,error===hook]))
    await lookup.promise
    if(mode==='reject'||mode==='hook')entry.reject(failure)
    else entry.resolve(mode==='invalid'?{}:{href:'/card.js',exportName:'Card',importMap:{imports:{pkg:'/found'}}})
    for(let i=0;i<delay;i++){
      await Promise.resolve()
      events.push(['turn',i])
    }
    if(method==='abort')controller.abort(reason)
    if(method==='cancel')await reader.cancel(reason).catch(error=>events.push(['cancel',error.message]))
    await read
    await turn()
    return events
  }finally{console.warn=warn}
}

test('manifest failures and conflict warnings settle in the shell continuation',async()=>{
  for(const frame of ['none','lazy','blocking','deferred'])for(const mode of ['reject','invalid','conflict','hook','warning']){
    for(const method of ['normal','abort','cancel'])for(const delay of [2,6]){
      const args=[frame,mode,method,delay],label=args.join('/')
      const expected=await manifestTurn(reference,...args)
      assert.deepEqual(expected[0],['lookup','/card#Card'],label)
      assert.equal(expected[2][0],mode==='warning'?'warn':'report',label)
      assert.equal(expected.filter(([kind])=>kind==='report'||kind==='warn').length,1,label)
      assert.deepEqual(await manifestTurn(plasma,...args),expected,label)
    }
  }
})

async function lateManifest({renderToStream,Frame,h,clientEntry},frame,method,mode){
  const controller=new AbortController(),lookup=Promise.withResolvers(),entry=Promise.withResolvers()
  const reason=Error('disconnected'),failure=Error('disconnected')
  const errors=[],warnings=[],cancelled=[]
  const Card=clientEntry('/card#Card',function Card(){return ()=>'never sent'})
  const head=h('head',{children:h('script',{type:'importmap',children:'{"imports":{"pkg":"/authored"}}'})})
  const child=frame==='none'?null:h(Frame,{src:'/child',fallback:frame==='deferred'?'wait':undefined})
  const page=h('html',{children:[head,h('body',{children:[child,h(Card,{})]})]})
  let source,producer,result='pending'
  const warn=console.warn
  console.warn=message=>warnings.push(message)
  try{
    const reader=renderToStream(page,{
      signal:controller.signal,
      resolveFrame(){
        return source=new ReadableStream({
          start(c){producer=c;c.enqueue(Buffer.from('ready'))},
          cancel(value){cancelled.push(value);throw Error('cleanup failed')}
        })
      },
      resolveClientEntry(){
        lookup.resolve()
        if(method==='inside')controller.abort(reason)
        return entry.promise
      },
      onError:error=>errors.push(error)
    }).getReader()
    const read=reader.read().then(({done})=>{result=done?'end':'shell'},error=>{result=error===failure?'failure':'unexpected error'})
    await lookup.promise
    await turn()
    if(method==='abort')controller.abort(reason)
    if(method==='cancel')await reader.cancel(reason)
    await turn()
    const before=result
    if(mode==='success')entry.resolve({href:'/card.js',exportName:'Card',importMap:{imports:{pkg:'/found'}}})
    else entry.reject(mode==='reason'?reason:failure)
    await read
    await turn()
    for(const value of cancelled)assert.equal(value,reason)
    for(const error of errors)assert.equal(error,failure)
    return {before,result,errors:errors.length,warnings,cancelled:cancelled.length,locked:source?.locked??false}
  }finally{
    console.warn=warn
    if(producer&&!cancelled.length)producer.close()
  }
}

test('a late manifest never reopens a cancelled shell or retains its frame readers',{timeout:3000},async()=>{
  for(const frame of ['none','blocking','deferred'])for(const method of ['abort','cancel','inside']){
    for(const mode of ['success','failure','reason']){
      const args=[frame,method,mode],label=args.join('/')
      const expected=await lateManifest(reference,...args)
      const actual=await lateManifest(plasma,...args)
      // Remix can keep the first read pending and report an unrelated
      // rejection. Aborting inside a synchronous lookup before start()
      // prevents it from observing the pending manifest at all.
      const early=method==='inside'&&frame==='none'
      const disconnected=method==='cancel'||early
      const reports=mode==='failure'&&!early
      assert.deepEqual(expected,{
        before:disconnected?'end':'pending',result:reports&&!disconnected?'failure':'end',
        errors:Number(reports),warnings:[],cancelled:0,locked:frame!=='none'
      },label)
      // Plasma releases the stream immediately. Even a failing producer
      // cleanup must not replace the cancellation reason or emit a notice.
      assert.deepEqual(actual,{
        before:'end',result:'end',errors:0,warnings:[],cancelled:Number(frame!=='none'),locked:false
      },label)
    }
  }
})

test('trusted finite frame replay preserves eager ordering under queue pressure',async()=>{
  for(const [width,count,delay] of [[3,10,21],[4,8,18],[5,16,25],[2,24,32],[1,150,291],[3,50,95]]){
    for(const held of [false,true])for(const delta of [-1,0,1]){
      const parts=Array.from({length:width},()=>['stream',0,false,count])
      parts.push(['html',delay+delta,true])
      const expected=await raced(reference,parts,false,held)
      assert.equal(expected.chunks.length,width*count+2)
      assert.deepEqual(await raced(migration,parts,false,held),expected,JSON.stringify({width,count,held,delta}))
    }
  }
  assert.throws(()=>server.renderToStream(null,{compatibility:'unknown'}),TypeError)
  const parts=[['stream',0,false,10],['html',24,true]]
  const inherited={...plasma,renderToStream(node,opts){
    return server.renderToStream(node,Object.assign(Object.create({compatibility:'remix-3.5.0'}),opts))
  }}
  assert.deepEqual(await raced(inherited,parts,false,true),await raced(plasma,parts,false,true))
})

test('trusted finite frame replay observes the in-flight operation before closing',{timeout:4000},async()=>{
  for(const stage of ['lookup','first','tail'])for(const pending of [false,true]){
    for(const method of ['abort','cancel'])for(const order of ['before','tick','after'])for(const same of [true,false]){
      const args=[stage,pending,method,order,same]
      const expected=await interrupted(reference,...args)
      const actual=await interrupted(migration,...args)
      // Never retain the pin's errored reader lock.
      assert.deepEqual(actual,{...expected,locked:stage==='lookup'?undefined:false},args.join('/'))
    }
  }
})

test('trusted finite frame replay settles manifest failures and releases unused readers',{timeout:4000},async()=>{
  for(const frame of ['none','blocking','deferred'])for(const method of ['abort','cancel','inside']){
    for(const mode of ['success','failure','reason']){
      const args=[frame,method,mode]
      const expected=await lateManifest(reference,...args)
      const actual=await lateManifest(migration,...args)
      assert.deepEqual(actual,{...expected,locked:false},args.join('/'))
    }
  }
})

test('migration input remains subject to the Fetch byte contract and the shell byte limit',async()=>{
  for(const lib of [reference,migration]){
    const frames=lib.h(lib.Frame,{src:'/raw'})
    const render=()=>lib.renderToStream(frames,{
      resolveFrame:()=>new ReadableStream({
        start(c){c.enqueue(Buffer.from('body'));c.enqueue('not bytes');c.close()}
      })
    })
    await assert.rejects(new Response(render()).arrayBuffer(),TypeError)
  }
  const errors=[]
  const stream=migration.renderToStream(h(local.Frame,{src:'/limit'}),{
    maxFrameBytes:2,resolveFrame:()=>'big',onError:error=>errors.push(error)
  })
  await assert.rejects(new Response(stream).text(),/Frame byte limit exceeded/)
  assert.equal(errors.length,1)
})

test('a sibling can resolve to an exhausted stream before the parent shell commits',async()=>{
  async function reuse({h,Frame,renderToStream},fallback,empty){
    const locks=[],errors=[]
    const source=new ReadableStream({
      start(c){
        if(!empty)c.enqueue(Buffer.from('only once'))
        c.close()
      }
    })
    const tree=[h(Frame,{src:'/first',fallback}),h(Frame,{src:'/later'})]
    const chunks=await packets(renderToStream(tree,{
      onError:error=>errors.push(error.message),
      resolveFrame(src){
        if(src==='/first')return source
        return turn().then(()=>{locks.push(source.locked);return source})
      }
    }))
    return {locks,errors,chunks}
  }
  for(const fallback of [undefined,'pending'])for(const empty of [false,true]){
    const expected=await reuse(reference,fallback,empty)
    assert.deepEqual(expected.locks,[false])
    assert.deepEqual(expected.errors,[])
    assert.equal(expected.chunks.join('').split('only once').length,empty?1:2)
    for(const impl of [plasma,migration])assert.deepEqual(await reuse(impl,fallback,empty),expected)
  }
})

test('an eager frame hook failure preserves reports from outstanding siblings',{timeout:3000},async()=>{
  async function fail({renderToStream,h,Frame},kind,method,same){
    const ctrl=new AbortController(),reason=Error('disconnect'),events=[]
    const sources=[],writers=[],requests=[Promise.withResolvers(),Promise.withResolvers()]
    const tree=[0,1].map(i=>h(Frame,{src:String(i),fallback:kind==='lookup'?'later':undefined}))
    const reader=renderToStream(tree,{
      signal:ctrl.signal,
      onError(error){
        events.push(error.message)
        if(events.length===1)throw Error('hook failed')
      },
      resolveFrame(src){
        if(kind==='lookup')return requests[Number(src)].promise
        const source=new ReadableStream({
          start(c){writers.push(c);c.enqueue(Buffer.from(src))},
          cancel(){events.push('producer cancelled')}
        })
        sources.push(source)
        return source
      }
    }).getReader()
    assert.equal((await reader.read()).done,false)
    const done=reader.read().then(({done})=>done?'end':'bytes',error=>error.message)
    await turn()
    if(method==='abort')ctrl.abort(reason)
    if(method==='cancel')await reader.cancel(reason)
    function reject(i,error){
      if(kind==='lookup')requests[i].reject(error)
      else writers[i].error(error)
    }
    reject(0,Error('first'))
    await turn()
    if(kind==='write'){
      writers[1].enqueue(Buffer.from('late'))
      await turn()
      writers[1].close()
    }else reject(1,same?reason:Error('second'))
    const outcome=await done
    await turn()
    if(renderToStream===migration.renderToStream)for(const source of sources)assert.equal(source.locked,false)
    return {events,outcome}
  }
  for(const kind of ['tail','lookup','write'])for(const method of ['normal','abort','cancel'])for(const same of kind==='write'?[false]:[true,false]){
    const args=[kind,method,same]
    const expected=await fail(reference,...args)
    if(kind==='write'){
      assert.deepEqual(expected.events.slice(0,2),['first','hook failed'])
      assert.equal(expected.events.length,method==='normal'?3:2)
    }else assert.deepEqual(expected.events,['first','hook failed',...(same?method==='normal'?['disconnect']:[]:['second'])])
    assert.deepEqual(await fail(migration,...args),expected,args.join('/'))
  }
})

test('frame metadata precedes the fallback but the resolver sees current frame props',async()=>{
  async function render({h,Frame,renderToStream},mode){
    const trace=[]
    function Change(handle){
      handle.frame.src='/next'
      config.src='/new'
      config.name='after'
      return ()=>'loading'
    }
    const config={name:'before',src:'/old',loading:mode==='lazy'?'lazy':'eager',
      fallback:mode==='blocking'?undefined:h(Change,{})}
    const props=new Proxy(config,{
      get(target,key){
        if(Object.hasOwn(target,key))trace.push(key)
        if(key==='src'&&mode==='failure'&&target.src==='/new')throw Error('source changed')
        return target[key]
      }
    })
    const stream=renderToStream(h(Frame,props),{
      frameSrc:'/parent',topFrameSrc:'/top',nonce:'n',
      resolveFrame(...args){trace.push(args);return 'contents'},
      onError(error){trace.push(error.message)}
    })
    try{return {trace,chunks:await packets(stream)}}catch(error){return {trace,error:error.message}}
  }
  for(const mode of ['blocking','lazy','pending','failure']){
    const expected=await render(reference,mode)
    if(mode==='pending'){
      assert.match(expected.chunks[0],/"name":"before","src":"\/old"/)
      assert.deepEqual(expected.trace.at(-1),['/new','after',{currentFrameSrc:'/parent',topFrameSrc:'/top',nonce:'n'}])
    }
    if(mode==='failure')assert.equal(expected.error,'source changed')
    for(const impl of [plasma,migration])assert.deepEqual(await render(impl,mode),expected,mode)
  }
})

test('cancelling the response immediately detaches its signal during a lookup',async()=>{
  async function inspect({h,Frame,renderToStream},fallback){
    const source=Promise.withResolvers(),{signal}=new AbortController()
    const reader=renderToStream(h(Frame,{src:'/waiting',fallback}),{
      signal,resolveFrame:()=>source.promise
    }).getReader()
    if(fallback)assert.equal((await reader.read()).done,false)
    const count=()=>getEventListeners(signal,'abort').length
    const events=[count()]
    await reader.cancel()
    events.push(count())
    source.resolve('late')
    await turn()
    events.push(count())
    return events
  }
  for(const fallback of [undefined,'pending']){
    const expected=await inspect(reference,fallback)
    assert.deepEqual(expected,[1,0,0])
    for(const impl of [plasma,migration])assert.deepEqual(await inspect(impl,fallback),expected)
  }
})
