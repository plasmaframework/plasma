import test from 'node:test'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import * as remixServer from 'remix/component/server'
import * as remix from 'remix/component'
import { jsx } from 'remix/component/jsx-runtime'
import * as plasmaServer from '../src/component-server.js'
import * as plasma from '../src/component.js'
import { jsx as h } from '../src/jsx-runtime.js'

const reference = { ...remixServer, ...remix, h: jsx }
const local = { ...plasmaServer, ...plasma, h }
const bytes = value => new TextEncoder().encode(value)

// Record when callbacks run relative to the return of the public API. Keep
// every chunk, marker and payload byte except per-render random identifiers.
async function observe(lib, build, string) {
  const events = [], chunks = [], ids = new Map()
  const stop = new AbortController()
  const { node, abort, ...options } = build(lib, events, stop)
  const error = console.error, warn = console.warn
  console.error = reason => events.push(['console', reason?.message ?? String(reason)])
  console.warn = reason => events.push(['warning', reason?.message ?? String(reason)])
  try {
    if (string) chunks.push(await lib.renderToString(node, options))
    else {
      const stream = lib.renderToStream(node, {
        signal: stop.signal, onError: reason => events.push(['reported', reason.message]), ...options,
      })
      events.push('returned')
      if (abort) stop.abort(Error('after return'))
      for await (const chunk of stream) {
        assert.ok(chunk instanceof Uint8Array)
        chunks.push(Buffer.from(chunk).toString('latin1'))
      }
    }
  } catch (reason) {
    events.push(['failed', reason.name, reason.message])
  } finally {
    console.error = error
    console.warn = warn
  }
  return { events, chunks: chunks.map(chunk => chunk.replace(/\b[hefs][a-f0-9]{8}\b/g, id => {
    if (!ids.has(id)) ids.set(id, id[0] + ids.size)
    return ids.get(id)
  })) }
}
async function compare(label, build, string = false) {
  const expected = await observe(reference, build, string)
  const actual = await observe(local, build, string)
  assert.deepEqual(actual, expected, label)
  return expected
}

test('manifest invocation, shell commitment and cancellation retain synchronous boundaries', async () => {
  for (const mode of ['plain', 'lazy', 'sync', 'invalid', 'throw', 'deferred', 'thenable', 'reject', 'conflict']) {
    for (const abort of [false, true]) {
      const build = ({ h, Frame, clientEntry }, events) => {
        const A = clientEntry('one', function A() { return () => 'A' })
        const B = clientEntry('two', function B() { return () => 'B' })
        const C = clientEntry('three', function C() { return () => 'C' })
        const node = mode === 'plain' ? 'ready' : mode === 'lazy'
          ? h(Frame, { loading: 'lazy', src: './later' })
          : [h(A, { child: h(C, {}) }), h(B, {}), h(A, {})]
        return {
          node, abort,
          resolveClientEntry(id, component) {
            events.push([id, component.$entryId, component.name])
            const entry = {
              href: '/' + id + '.js', exportName: component.name, preloads: ['/shared', '/' + id],
              importMap: { imports: { shared: mode === 'conflict' ? id : '/shared' } },
            }
            if (id === 'two') {
              if (mode === 'invalid') return { ...entry, preloads: [null] }
              if (mode === 'throw') throw Error('sync manifest')
              if (mode === 'reject') return Promise.reject(Error('async manifest'))
              if (mode === 'deferred') return Promise.resolve(entry)
              if (mode === 'thenable') return { then(resolve) { resolve(entry) } }
            }
            return entry
          },
        }
      }
      if (abort && mode === 'reject') {
        // Remix waits for a pending lookup even after an abort. Plasma closes
        // promptly, including when this hook will never settle.
        const expected = await observe(reference, build)
        const actual = await observe(local, build)
        assert.deepEqual(expected.events.slice(-2), [['reported', 'async manifest'], ['failed', 'Error', 'async manifest']])
        assert.deepEqual(actual.events, expected.events.slice(0, -2))
        assert.deepEqual(actual.chunks, [])
        assert.deepEqual(expected.chunks, [])
      } else await compare(mode + ' abort=' + abort, build)
    }
  }
})

test('an aborted manifest cannot hold a response open or report a late failure', { timeout: 2000 }, async () => {
  for (const cancel of [true, false]) {
    const stop = new AbortController(), gate = Promise.withResolvers(), events = []
    const Card = local.clientEntry('card', function Card() { return () => 'never sent' })
    const reader = local.renderToStream(h(Card, {}), {
      signal: stop.signal,
      onError: error => events.push(error),
      resolveClientEntry: () => gate.promise,
    }).getReader()
    if (cancel) await reader.cancel('disconnected')
    else stop.abort('disconnected')
    assert.deepEqual(await reader.read(), { done: true, value: undefined })
    gate.reject(Error('too late'))
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(events, [])
  }
})

test('a pending manifest suspends each subsequent lookup, including when a frame also gates the shell', async () => {
  for (const frame of ['none', 'deferred', 'blocking']) {
    for (const pending of [true, false]) {
      for (const abort of [true, false]) {
        await compare(JSON.stringify({ frame, pending, abort }), ({ h, clientEntry, Frame }, events) => {
          const node = ['a', 'b', 'c'].map(id => h(clientEntry(id, function Entry() { return () => id }), {}))
          if (frame !== 'none') node.push(h(Frame, { src: '/', fallback: frame === 'deferred' ? 'wait' : undefined }))
          return {
            node, abort,
            resolveFrame: () => 'frame',
            resolveClientEntry(id) {
              events.push(id)
              queueMicrotask(() => events.push('after ' + id))
              const entry = { href: '/' + id, exportName: 'Entry' }
              return pending && id === 'a' ? Promise.resolve(entry) : entry
            },
          }
        })
      }
    }
  }
  for (const fail of ['invalid', 'throw']) {
    await compare(fail, ({ h, clientEntry, Frame }) => ({
      node: [h(clientEntry('card', function Card() { return () => 'ready' }), {}), h(Frame, { src: '/', fallback: 'wait' })],
      resolveFrame: () => 'frame',
      resolveClientEntry() {
        if (fail === 'throw') throw Error('manifest')
        return null
      },
      abort: true,
    }))
  }
})

test('a throwing error hook has the same synchronous or asynchronous boundary as the failed work', async () => {
  for (const mode of ['component', 'frame', 'async-frame', 'entry', 'async-entry']) {
    await compare(mode, ({ h, Frame, clientEntry }, events) => {
      function fail() {
        if (mode.startsWith('async-')) return Promise.reject(Error(mode))
        throw Error(mode)
      }
      const Card = clientEntry('/entry', function Card() { return () => 'ready' })
      return {
        node: mode.includes('frame') ? h(Frame, { src: '/x' }) : h(mode === 'component' ? fail : Card, {}),
        resolveFrame: fail,
        resolveClientEntry: fail,
        onError(error) { events.push(error.message); throw Error('error hook') },
      }
    })
  }
})

test('hydration retains per-visit getters, cycle errors, invalid nodes and entry identity', async () => {
  for (const mode of ['dynamic', 'circular', 'invalid', 'entry', 'disguised']) {
    await compare(mode, ({ h, clientEntry }, events) => {
      let index = 0
      const item = { $rmx: 'app', get count() { return ++index } }
      const Card = clientEntry('/card.js#Card', function Card() { return () => 'card' })
      function Change() { Card.$entryId = '/new.js#Card'; return () => null }
      function Disguised() { return () => 'ordinary' }
      Disguised.$entry = 'truthy'
      if (mode === 'circular') item.child = item
      if (mode === 'invalid') return { node: h(Card, { child: h({}, {}) }) }
      if (mode === 'disguised') return { node: [h(Disguised, {}), h(Card, { child: h(Disguised, {}) })] }
      if (mode === 'entry') return {
        node: [h(Card, {}), h(Change, {}), h(Card, {})],
        resolveClientEntry(id, component) {
          events.push([id, component.$entryId])
          return { href: id, exportName: 'Card' }
        },
      }
      return { node: h(Card, { one: item, two: [item] }) }
    })
  }
})

test('hydration preserves the original JSON tokens and escapes script data once', async () => {
  for (const string of [false,true]) {
    for (const invalid of [false,true]) {
      const result = await compare('prop serialisation', ({h,clientEntry,Frame},events) => {
        const Item = clientEntry('/item.js#Item',function Item(){ return () => 'item' })
        const Child = clientEntry('/child.js#Child',function Child(){ return () => null })
        const data = {toJSON(){
          events.push('serialised')
          if (invalid) throw TypeError('cannot encode item')
          return [JSON.rawJSON('9007199254740993'),JSON.rawJSON('-0'),
            JSON.rawJSON('1.2300'),JSON.rawJSON('"</script>"')]
        }}
        return {
          node:[h(Item,{data,child:h(Child,{text:'</script>'})}),h(Frame,{loading:'lazy',src:'/details'})],
          async resolveClientEntry(id){
            events.push(id)
            return {href:'/<item>.js',exportName:'Entry'}
          }
        }
      },string)
      assert.equal(result.events.filter(event=>event==='serialised').length,1)
      if (invalid) {
        assert.equal(result.chunks.length,0)
        assert.ok(result.events.some(event=>event.at(-1)==='cannot encode item'))
      } else {
        const body=result.chunks.join('')
        assert.ok(body.includes('[9007199254740993,-0,1.2300,"\\u003c/script>"]'))
        assert.equal(body.split('</script>').length,2)
      }
    }
  }
})

test('hydration reads each descriptor key once and ignores symbol fields on escaped records', async () => {
  for (const string of [false,true]) for (const mode of ['keys','private','public','portal']) {
    const result = await compare(mode, ({ h, clientEntry, Frame, Fragment, Portal }, events) => {
      const Card = clientEntry('/card#Card', function Card() { return () => 'shell' })
      const Badge = clientEntry('/badge#Badge', function Badge() { return () => 'badge' })
      function Label() { return () => 'static' }
      function keyed(name,type,props) {
        let reads = 0
        return Object.defineProperty(h(type,props),'key',{get() {
          events.push(name)
          if (name === 'static' || mode === 'portal') throw Error('unexpected key lookup')
          return name + '-' + ++reads
        }})
      }
      const data = {
        $rmxFrame:'customer data',
        get [Symbol('private')]() { throw Error('private metadata') },
        get label() {
          if (mode === 'public') throw Error('cannot encode label')
          return '</script>'
        },
      }
      const child = mode === 'keys' ? [
        keyed('frame',Frame,{src:'/details',fallback:'waiting'}),
        keyed('host','button',{children:'open'}),keyed('fragment',Fragment,{children:'text'}),
        keyed('portal',Portal,{}),keyed('badge',Badge,{}),keyed('static',Label,{}),
      ] : mode === 'portal' ? keyed('portal',Portal,{container:{}}) : data
      return {
        node:[h(Card,{child}),h(Frame,{loading:string?'lazy':undefined,src:'/child',fallback:'pending'})],
        resolveFrame:async () => 'ready',
      }
    },string)
    if (mode === 'public' || mode === 'portal') {
      assert.equal(result.chunks.length,0)
      assert.match(result.events.at(-1).at(-1),mode === 'public' ? /cannot encode label/ : /custom containers/)
      continue
    }
    assert.equal(result.chunks.length,string ? 1 : 2)
    const html = result.chunks[0]
    if (mode === 'keys') {
      assert.deepEqual(result.events.filter(x=>x!=='returned'),['frame','host','fragment','portal','badge'])
      assert.match(html,/"\$rmxFrame":true,.*"key":"frame-1"/)
    } else {
      assert.match(html,/"\$rmxObject":\{"\$rmxFrame":"customer data","label":"\\u003c\/script>"/)
    }
  }
})

test('document head and managed map checks precede children and script attributes', async () => {
  for (const string of [false,true]) for (const mode of ['ready','invalid','duplicate','head error']) {
    const result = await compare(mode, ({ h, ImportMap }, events) => {
      let lookups = 0
      const map = h(ImportMap,{
        get value() {
          events.push('map')
          return mode === 'invalid' ? {imports:1} : {imports:{app:'/app-' + ++lookups + '.js'}}
        },
        get title() {
          events.push('script')
          if (mode !== 'ready') throw Error('unexpected script attribute')
          return 'playlist'
        },
      })
      const head = h('head',Object.freeze({
        get children() {
          events.push('children')
          return [mode === 'duplicate' ? h(ImportMap,{value:{}}) : null,map]
        },
        get title() {
          events.push('head')
          if (mode === 'head error') throw Error('cannot render head')
          return 'library'
        },
      }))
      return { node:h('html',{children:head}),nonce:'outer' }
    },string)
    if (mode === 'ready') {
      assert.deepEqual(result.events.filter(x=>x!=='returned'),['head','children','children','map','map','script'])
      assert.match(result.chunks[0],/data-rmx-import-map type="importmap" title="playlist" nonce="outer"/)
      assert.ok(result.chunks[0].includes('"app":"/app-1.js"'))
    } else {
      assert.equal(result.chunks.length,0)
      assert.ok(!result.events.includes('script'))
      if (mode === 'head error') assert.ok(!result.events.includes('children'))
      if (mode === 'duplicate') assert.ok(!result.events.includes('map'))
    }
  }
})

test('managed map script attributes follow the same class rules as host elements', async () => {
  for (const attrs of [{ class: 'a', id: 'x' }, { class: 'a', className: 'b' }, { className: '', class: 'x' }]) {
    await compare(JSON.stringify(attrs), ({ h, ImportMap }) => ({
      node: h('html', { children: h('head', { children: h(ImportMap, { value: {}, ...attrs }) }) }),
      nonce: 'document',
    }))
  }
})

test('deferred descendants forward byte tails, resources and failures', async () => {
  for (const parentPending of [true, false]) {
    for (const childPending of [true, false]) {
      for (const mode of ['string', 'bytes', 'reject', 'throw', 'failFirst', 'failTail']) {
        await compare(JSON.stringify({ parentPending, childPending, mode }), (lib, events) => {
          const { h, Frame, css, clientEntry } = lib
          const Card = clientEntry('/card#Card', function Card() {
            return () => h('i', { mix: css({ color: 'red' }), children: 'card' })
          })
          const options = {
            nonce: 'document', frameSrc: '/outer', topFrameSrc: '/top',
            resolveClientEntry(id) {
              events.push(['entry', id])
              return { href: '/card.js', exportName: 'Card', preloads: ['/card.js'], importMap: { imports: { test: '/test' } } }
            },
            resolveFrame(src, name, context) {
              events.push(['frame', src, name, context])
              if (src === '/parent') {
                const child = h(Frame, { src: '/child', name: 'child', fallback: childPending ? 'child fallback' : undefined })
                return lib.renderToStream([h(Card, {}), child], {
                  ...options, frameSrc: '/parent', onError: reason => events.push(['inner', reason.message]),
                })
              }
              if (mode === 'throw') throw Error('route threw')
              if (mode === 'reject') return Promise.reject(Error('route rejected'))
              if (mode === 'string') return '<!doctype html>child</template><!-- rmx:flush fragment -->'
              let index = 0
              return new ReadableStream({
                pull(controller) {
                  if (mode === 'failFirst' || (mode === 'failTail' && index > 0)) controller.error(Error(mode))
                  else if (index++ === 0) controller.enqueue(Uint8Array.from([...bytes('child'), 0xf0, 0x9f]))
                  else if (index === 2) controller.enqueue(Uint8Array.of(0x98, 0x80))
                  else controller.close()
                },
              })
            },
          }
          return { node: h(Frame, { src: '/parent', name: 'outer', fallback: parentPending ? 'outer fallback' : undefined }), ...options }
        })
      }
    }
  }
})

test('frame first reads distinguish end markers, bad chunks and decoder boundaries', async () => {
  for (const pending of [false, true]) {
    for (const value of [undefined, null, false, 0, '', 'text', {}, [], new Uint8Array(), Uint8Array.of(0xf0)]) {
      await compare('chunk ' + JSON.stringify(value) + ' pending=' + pending, ({ h, Frame }) => ({
        node: h(Frame, { src: '/', fallback: pending ? 'pending' : undefined }),
        resolveFrame: () => new ReadableStream({
          start(controller) {
            controller.enqueue(value)
            controller.enqueue(bytes('body'))
            controller.close()
          },
        }),
      }))
    }
  }
})

test('bad frame tails stay out of byte responses and do not suppress sibling updates', async () => {
  const plan = invalid => ({ h, Frame }, events) => ({
    node: [h(Frame, { src: '/invalid' }), h(Frame, { src: '/valid', fallback: 'wait' })],
    resolveFrame(src) {
      return new ReadableStream({
        start(controller) {
          controller.enqueue(bytes(src))
          if (src === '/valid') controller.enqueue(bytes('update'))
          else controller.enqueue(invalid)
          controller.close()
        },
      })
    },
    onError: reason => events.push([reason.name, reason.message]),
  })
  for (const invalid of ['not bytes', '', false, 0, undefined, null, {}, [], new Uint8ClampedArray()]) {
    const build = plan(invalid)
    const events = [], chunks = []
    const { node, ...options } = build(reference, events)
    for await (const value of reference.renderToStream(node, options)) chunks.push(value)
    assert.ok(chunks.includes(invalid))
    assert.deepEqual(events, [])
    const migrated = plan(invalid)(local, events)
    const source = local.renderToStream(migrated.node, {...migrated, compatibility: 'remix-3.5.0'})
    const values = []
    for await (const value of source) values.push(value)
    assert.ok(values.includes(invalid))
    assert.deepEqual(events, [])
    assert.equal(values.length, chunks.length)
    const actual = await observe(local, build)
    assert.deepEqual(actual.events, ['returned', ['TypeError', 'Frame stream must yield Uint8Array chunks']])
    assert.equal(actual.chunks.length, 3)
    assert.ok(actual.chunks.includes('update'))
    assert.ok(actual.chunks.some(chunk => chunk.includes('/valid<!--rmx:template-end-->')))
  }
  for (const valid of [new Uint8Array(), Buffer.from('node'), runInNewContext('Uint8Array.of(65)')]) {
    const collect = async lib => {
      const events = [], tails = []
      const { node, ...options } = plan(valid)(lib, events)
      for await (const chunk of lib.renderToStream(node, options)) {
        if (chunk === valid) tails.push(chunk)
      }
      assert.deepEqual(events, [])
      assert.deepEqual(tails, [valid])
    }
    await collect(reference)
    await collect(local)
  }
})

test('invalid frame streams cancel and unlock without awaiting a stalled or failing cleanup', { timeout: 2000 }, async () => {
  for (const mode of ['malformed', 'tail', 'limit']) {
    for (const stalls of [true, false]) {
      const cancelled = [], errors = []
      const source = new ReadableStream({
        start(controller) {
          if (mode !== 'malformed') controller.enqueue(bytes('😃'))
          controller.enqueue('not bytes')
        },
        cancel(reason) {
          cancelled.push(reason)
          if (stalls) return new Promise(() => {})
          throw Error('cleanup must not mask the original error')
        },
      })
      const output = local.renderToStream(h(local.Frame, { src: '/failed' }), {
        maxFrameBytes: mode === 'limit' ? 3 : 4,
        resolveFrame: () => source,
        onError: reason => errors.push(reason),
      })
      if (mode === 'tail') assert.match(await new Response(output).text(), /😃/)
      else await assert.rejects(new Response(output).text(), mode === 'limit' ? /Frame byte limit exceeded/ : TypeError)
      assert.equal(errors.length, 1)
      assert.equal(cancelled.length, 1)
      assert.equal(source.locked, false)
    }
  }
})

test('string and streamed frame budgets count UTF-8 bytes through the first useful chunk', async () => {
  for (const streamed of [true, false]) {
    for (const maxFrameBytes of [4, 5]) {
      const errors = []
      const output = local.renderToStream(h(local.Frame, { src: '/budget' }), {
        maxFrameBytes,
        resolveFrame: () => !streamed ? ' 😃' : new ReadableStream({
          start(controller) {
            for (const chunk of [' ', '😃', 'permitted tail']) controller.enqueue(bytes(chunk))
            controller.close()
          },
        }),
        onError: reason => errors.push(reason.message),
      })
      if (maxFrameBytes === 4) {
        await assert.rejects(new Response(output).text(), /Frame byte limit exceeded/)
        assert.deepEqual(errors, ['Frame byte limit exceeded'])
      } else {
        const text = await new Response(output).text()
        assert.ok(text.includes(' 😃'))
        assert.equal(text.endsWith('permitted tail'), streamed)
        assert.deepEqual(errors, [])
      }
    }
  }
})

test('server styles, setup diagnostics and mixin failures stay scoped to the render', async () => {
  for (const string of [true, false]) {
    for (const mode of ['style', 'nested', 'setup', 'runner', 'script', 'name', 'handle']) {
      await compare(mode, ({ h, css, createMixin }, events) => {
        const rule = css({ color: 'red', '&:hover': { color: 'green' } })
        const custom = createMixin(handle => {
          if (mode === 'setup') throw Error('setup')
          if (mode === 'handle') events.push([handle.frame.src, typeof handle.frame.reload, typeof handle.element, handle.element.__rmxMixinElementType])
          return () => {
            if (mode === 'runner') throw Error('runner')
            return h(handle.element, { title: 'nested', mix: [rule] })
          }
        })
        function Named(handle) {
          return () => handle.update()
        }
        Named.displayName = 'Other'
        const node = mode === 'script' ? h('script', { children: ['one', 'two'] })
          : mode === 'name' ? h(Named, {})
          : [h('p', { children: 'text', mix: mode === 'style' ? rule : custom() }), h('b', { mix: rule })]
        return { node, nonce: "it's<&>" }
      }, string)
    }
  }
})

test('raw HTML is checked before running any server mixin on the host', async () => {
  for (const string of [true,false]) {
    for (const prop of ['innerHTML','srcDoc','srcdoc','outerHTML']) {
      for (const accepted of [true,false]) {
        if (accepted && prop==='outerHTML') continue
        const {events,chunks} = await compare(prop, ({ h, createMixin, unsafeHTML }, events) => {
          const decorate = createMixin(handle => {
            events.push('setup')
            return () => {
              events.push('render')
              return h(handle.element, {title:'Preview'})
            }
          })
          const html = '<p>Preview</p>'
          const node = h(/^src/i.test(prop) ? 'iframe' : 'article', {
            mix:decorate(), [prop]:accepted ? unsafeHTML(html) : html,
          })
          return {node}
        },string)
        assert.deepEqual(events.filter(event => event==='setup'||event==='render'),accepted ? ['setup','render'] : [])
        if (accepted) assert.match(chunks.join(''),/title="Preview"/)
        else {
          assert.deepEqual(chunks,[])
          assert.match(JSON.stringify(events),new RegExp('Invalid '+prop+' prop'))
        }
      }
    }
  }
})

test('class aliases retain empty, boolean, scalar and combined values in markup order', async () => {
  for (const tag of ['div', 'svg', 'input']) {
    for (const value of ['', false, true, 0, 1, null, 'a']) {
      for (const props of [{ className: value, id: 'one' }, { class: value, id: 'two' },
        { class: value, id: 'three', className: 'b' }, { className: value, id: 'four', class: 'c' }]) {
        await compare(tag + JSON.stringify(props), ({ h }) => ({ node: h(tag, props) }), true)
      }
    }
  }
})

test('head uses authored children only and preserves direct document resources', async () => {
  for (const string of [true, false]) for (const mode of ['raw','text','mix','css','outer','frozen']) {
    const row = await compare(mode, ({ h, unsafeHTML, createMixin, css, ImportMap }, events) => {
      const props = { id: 'site', children: [h('title', { children: 'Music' }), h(ImportMap, { value: { imports: { app: '/entry' } } })] }
      if (mode === 'raw') props.innerHTML = unsafeHTML('<title>incorrect</title>')
      if (mode === 'text') props.innerHTML = 'incorrect'
      if (mode === 'outer') props.outerHTML = unsafeHTML('<body>incorrect</body>')
      if (mode === 'css') props.mix = css({ color: 'red' })
      if (mode === 'mix') props.mix = createMixin(() => {
        events.push('head mixin invoked')
        return () => { throw Error('incorrect') }
      })()
      if (mode === 'frozen') Object.freeze(props)
      return { node: h('html', { children: h('head', props) }), nonce: 'safe' }
    }, string)
    assert.match(row.chunks.join(''), /<head id="site"><title>Music<\/title>/)
    assert.doesNotMatch(row.chunks.join(''), /incorrect|data-rmx-style/)
    assert.ok(!row.events.includes('head mixin invoked'))
  }
})

test('SVG void elements ignore children and foreignObject restores HTML props', async () => {
  for (const string of [true, false]) {
    for (const tag of ['area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr']) {
      const row = await compare(tag, ({ h }) => {
        function Child() { throw Error('void element visited a child') }
        const item = h(tag, Object.freeze({ id: 'empty', children: h(Child, {}) }))
        return { node: h('svg', { children: [item, h('foreignObject', { children: item }), h('g', { children: item })] }) }
      }, string)
      assert.equal(row.chunks.join('').split('id="empty" />').length, 4)
    }
  }
})

test('class and style use escaped scalar strings and array style declarations', async () => {
  for (const tag of ['div', 'input', 'svg', 'head']) {
    for (const value of [0, 3n, true, false, Symbol('a"b'), ['one', 2], ['<&>', null], { margin: 3 }]) {
      await compare(tag + String(value), ({ h }) => ({
        node: h(tag, Object.freeze({ class: value, style: value }))
      }), true)
    }
  }
})
