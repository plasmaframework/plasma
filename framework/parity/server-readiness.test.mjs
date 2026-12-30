import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as turn } from 'node:timers/promises'
import * as remixServer from 'remix/component/server'
import * as remix from 'remix/component'
import { jsx } from 'remix/component/jsx-runtime'
import * as plasmaServer from '../src/component-server.js'
import * as plasma from '../src/component.js'
import { jsx as h } from '../src/jsx-runtime.js'

const reference = { ...remixServer, ...remix, h: jsx }
const local = { ...plasmaServer, ...plasma, h }
const bytes = value => new TextEncoder().encode(value)

function buffered(chunks) {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(bytes(chunk))
      controller.close()
    },
  })
}

// Preserve chunk boundaries, frame references and hook timing. Only generated
// identifiers vary between runs. Reading with for-await also exercises demand.
async function observe(stream, events) {
  const ids = new Map()
  try {
    for await (const chunk of stream) {
      const text = Buffer.from(chunk).toString('latin1')
      events.push(['read', text.replace(/\b[hefs][a-f0-9]{8}\b/g, id => {
        if (!ids.has(id)) ids.set(id, id[0] + ids.size)
        return ids.get(id)
      })])
    }
  } catch (error) {
    events.push(['failed', error.message])
  }
  return events
}

function siblings({ h, Frame, renderToStream }, plans) {
  const events = []
  const node = plans.map(({ pending }, index) => h(Frame, {
    src: String(index), fallback: pending ? 'loading' : undefined,
  }))
  const onError = error => events.push(['reported', error.message])
  return observe(renderToStream(node, {
    onError,
    resolveFrame(src) {
      const { kind, delay } = plans[Number(src)]
      function start() {
        if (kind === 'string') return 'text' + src
        if (kind === 'error') return Promise.reject(Error('failure' + src))
        if (kind === 'nested') {
          return renderToStream([src, h(Frame, { src: '/child', fallback: 'nested' })], {
            onError, resolveFrame: () => 'updated' + src,
          })
        }
        const chunks = ['initial' + src]
        for (let i = 1; i <= kind; i++) chunks.push('tail' + src + '-' + i)
        return buffered(chunks)
      }
      // Vary when each source becomes readable without relying on wall clocks.
      if (!delay) return start()
      const source = start()
      if (kind === 'error') source.catch(() => {})
      return (async () => {
        for (let i = 0; i < delay; i++) await Promise.resolve()
        return source
      })()
    },
  }), events)
}

const plans = []
for (const pending of [false, true]) {
  for (const delay of [0, 1, 2, 4, 6]) {
    for (const kind of ['string', 'error', 'nested', 1, 2]) plans.push({pending, delay, kind})
  }
}

async function compare(group) {
  const expected = await siblings(reference, group)
  assert.deepEqual(await siblings(local, group), expected, JSON.stringify(group))
}

test('mixed blocking and deferred siblings emit templates, nested tails and errors in readiness order', async () => {
  for (const first of plans) {
    for (const second of plans) await compare([first, second])
  }
})

test('staggered groups preserve sibling order across nested templates and stream tails', async () => {
  // Each sequence varies the number of siblings and delays in promise turns.
  // Numeric kinds specify how many updates arrive after the first chunk.
  for (const lengths of [null, [1, 2, 3], [1, 2, 3, 4, 6, 9]]) {
    let seed = lengths ? 37 : 0x5a4efc21
    const draw = limit => {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
      return Math.floor(seed / 2**32 * limit)
    }
    const kinds = ['string', 'nested', 'error', ...(lengths ?? [])]
    const next = lengths
      ? () => ({pending: Boolean(draw(2)), delay: draw(7), kind: kinds[draw(kinds.length)]})
      : () => plans[draw(plans.length)]
    for (let i = 0; i < 5000; i++) await compare(Array.from({length: 3 + draw(3)}, next))
  }
})

async function failure({ Frame, h, renderToStream }, pending, first, failures) {
  const events = []
  const node = h(Frame, { src: '/child', fallback: pending ? 'loading' : undefined })
  let writer
  const reader = renderToStream(node, {
    resolveFrame: () => new ReadableStream({
      start(controller) {
        writer = controller
        if (first) controller.error(Error('first read'))
        else controller.enqueue(bytes('child'))
      },
    }),
    onError(error) {
      events.push('reported ' + error.message)
      if (failures > 0) throw Error('hook' + --failures)
    },
  }).getReader()
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) return [...events, 'done']
      const text = new TextDecoder().decode(value)
      const template = text.startsWith('<template')
      events.push(template ? 'template' : 'shell')
      if (!first && (!pending || template)) writer.error(Error('tail'))
    }
  } catch (error) {
    return [...events, 'read ' + error.message]
  } finally {
    reader.releaseLock()
  }
}

test('failed error handlers are recoverable at a deferred update boundary', { timeout: 2000 }, async () => {
  for (const pending of [true, false]) {
    for (const first of [true, false]) {
      for (const throws of [0, 1, 2, 3]) {
        const expected = await failure(reference, pending, first, throws)
        assert.deepEqual(await failure(local, pending, first, throws), expected)
        if (pending && !first && throws === 1) {
          assert.deepEqual(expected, ['shell', 'template', 'reported tail', 'reported hook0', 'done'])
        }
      }
    }
  }
})

test('repeated whitespace and doctype chunks stop at the first renderable chunk, including partial tags', async () => {
  for (const item of [' ', '\ufeff', '\u0085', '<!doct', '<!DOCTYPE\ufeffhtml>', '<!-- rmx:flush fragment -->']) {
    const chunks = [...Array(128).fill(' \t<!doctype html>\n'), item, 'body', 'tail']
    for (const fallback of [undefined, 'loading']) {
      function run({ Frame, h, renderToStream }) {
        return observe(renderToStream(h(Frame, { src: '/child', fallback }), {
          resolveFrame: () => buffered(chunks),
        }), [])
      }
      assert.deepEqual(await run(local), await run(reference), JSON.stringify({ item, fallback }))
    }
  }
})

test('cancelling nested and unresolved siblings releases stalled producers and forwards the reason', { timeout: 2000 }, async () => {
  for (const method of ['abort', 'cancel']) {
    const controller = new AbortController()
    const late = Promise.withResolvers()
    const reason = Error('client left')
    const errors = [], cancellations = []
    const onError = error => errors.push(error)
    const source = label => new ReadableStream({
      start(writer) { writer.enqueue(bytes(label)) },
      pull() { return new Promise(() => {}) },
      cancel(value) {
        cancellations.push([label, value])
        return new Promise(() => {})
      },
    })
    const inner = source('nested')
    const child = local.renderToStream(h(local.Frame, { src: '/nested' }), {
      onError, resolveFrame: () => inner,
    })
    const reader = local.renderToStream([
      h(local.Frame, { src: '/child' }),
      h(local.Frame, { src: '/late', fallback: 'loading' }),
    ], {
      signal: controller.signal, onError,
      resolveFrame: src => src === '/child' ? child : late.promise,
    }).getReader()
    assert.match(new TextDecoder().decode((await reader.read()).value), /nested/)
    if (method === 'abort') controller.abort(reason)
    else await reader.cancel(reason)
    assert.equal((await reader.read()).done, true)
    const last = source('late')
    late.resolve(last)
    await turn()
    assert.deepEqual(cancellations, [['nested', reason], ['late', reason]])
    assert.deepEqual(errors, [])
    for (const stream of [child, inner, last]) assert.equal(stream.locked, false)
    reader.releaseLock()
  }
})

test('shell-only streams cannot increase read-ahead on a stalled tail', async () => {
  for (const liveFirst of [true, false]) {
    let pulls = 0, cancelled = false
    const nodes = Array.from({length: 96}, (_, i) => h(local.Frame, {src: '/short/' + i}))
    const live = h(local.Frame, {src: '/live'})
    if (liveFirst) nodes.unshift(live)
    else nodes.push(live)
    const reader = local.renderToStream(nodes, {
      resolveFrame(src) {
        if (src !== '/live') return buffered(['done'])
        return new ReadableStream({
          pull(controller) {controller.enqueue(bytes(String(++pulls)))},
          cancel() {cancelled = true},
        })
      },
    }).getReader()
    try {
      assert.equal((await reader.read()).done, false)
      await turn()
      const paused = pulls
      assert.ok(paused > 1 && paused <= 6, String(paused))
      await turn()
      assert.equal(pulls, paused)
    } finally {
      await reader.cancel()
    }
    assert.equal(cancelled, true)
  }
})

async function optionTrace({h,renderToStream,clientEntry,Frame},mode) {
  const events=[],stop=new AbortController(),another=new AbortController()
  let signals=0
  if(mode==='aborted')stop.abort()
  const Entry=clientEntry('/entry.js',function Entry(){return ()=>'entry'})
  function Page(){
    events.push('setup')
    if(mode==='abort reason'||mode==='abort error'){
      stop.abort(Error('cancelled'))
      throw mode==='abort reason'?stop.signal.reason:Error('independent failure')
    }
    return ()=>[
      ['deferred','manifest','both','cancel deferred'].includes(mode)&&h(Frame,{src:'child',fallback:'loading'}),
      ['blocking','cancel blocking'].includes(mode)&&h(Frame,{src:'child'}),
      mode==='lazy'&&h(Frame,{src:'child',loading:'lazy'}),
      ['entry','both','bad entry'].includes(mode)&&h(Entry,{}),
    ]
  }
  const options={
    get onError(){events.push('hook');return error=>events.push(['reported',error.message])},
    get signal(){events.push('signal');return signals++===0?stop.signal:another.signal},
    get frameSrc(){events.push('current');return '/inner'},
    get topFrameSrc(){events.push('top');return '/top'},
    get nonce(){
      events.push('nonce')
      if(mode==='nonce')throw Error('invalid nonce')
      return 'token'
    },
    get resolveFrame(){
      events.push('resolver')
      if(mode==='resolver')throw Error('missing resolver')
      return ()=>{events.push('resolved');return 'child'}
    },
    get resolveClientEntry(){
      events.push('manifest')
      if(mode==='manifest'||mode==='bad entry')throw Error('no manifest')
      return ()=>{events.push('entry');return {href:'/entry.js',exportName:'Entry'}}
    },
  }
  try {
    const stream=renderToStream(h(Page,{}),options)
    events.push('returned')
    if(mode.startsWith('cancel '))stop.abort()
    return await observe(stream,events)
  }catch(error){
    events.push(['threw',error.message])
    return events
  }
}

test('stream options are observed once at the right phase, including aborted setup and unused frame manifests',async()=>{
  for(const mode of ['aborted','abort reason','abort error','cancel blocking','cancel deferred',
    'plain','lazy','blocking','deferred','entry','both','bad entry','manifest','resolver','nonce']){
    const expected=await optionTrace(reference,mode)
    assert.deepEqual(await optionTrace(local,mode),expected,mode)
    if(mode==='manifest')assert.equal(expected.includes('manifest'),false)
    if(mode==='cancel blocking')assert.equal(expected.some(e=>e[0]==='read'),false)
    if(mode==='abort error')assert.deepEqual(expected.slice(-3),[
      ['reported','independent failure'],'returned',['failed','independent failure'],
    ])
  }
})

test('string rendering with hydration metadata yields at the same manifest boundary',async()=>{
  async function timing({h,Frame,clientEntry,renderToString},mode){
    const events=[]
    const Item=clientEntry('/item.js',function Item(){return ()=>'ready'})
    const node=mode==='entry'?h(Item,{}):mode==='lazy'?h(Frame,{src:'later',loading:'lazy'}):'body'
    const done=renderToString(node,{get nonce(){events.push('nonce');return 'page'}}).then(()=>events.push('ready'))
    const turns=Promise.resolve().then(()=>events.push('first')).then(()=>events.push('second'))
    await Promise.all([turns,done])
    return events
  }
  for(const mode of ['entry','lazy','plain']){
    const expected=await timing(reference,mode)
    assert.deepEqual(await timing(local,mode),expected)
    assert.equal(expected.indexOf('ready'),mode==='entry'?2:1)
  }
})

test('a child lookup rejection after reader cancellation is reported once without reopening the body',async()=>{
  for(const deferred of [false,true]){
    for(const api of [reference,local]){
      const gate=Promise.withResolvers(),log=[]
      const reader=api.renderToStream(api.h(api.Frame,{src:'/child',...deferred?{fallback:'pending'}:{}}),{
        resolveFrame:()=>gate.promise,onError:reason=>log.push(reason)
      }).getReader()
      const first=reader.read()
      if(deferred)assert.equal((await first).done,false)
      await reader.cancel('replaced')
      const error=Error('late failure')
      gate.reject(error)
      if(!deferred)assert.equal((await first).done,true)
      await turn()
      assert.equal((await reader.read()).done,true)
      assert.equal(log.length,1)
      assert.equal(log[0],error)
    }
  }
})
