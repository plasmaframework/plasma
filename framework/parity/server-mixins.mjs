import { createMixin, attrs, css, link, toMixin } from '@remix-run/component'
import { jsx } from '@remix-run/component/jsx-runtime'
import { renderToString } from '@remix-run/component/server'

function cases(api, h, trace) {
  const patch = api.createMixin((handle, type) => (name, props) => {
    trace.push(['patch', handle.id, type, name, props.title, props.children, props.mix])
    return h(handle.element, { 'data-name': name, 'data-type': type })
  })
  const first = api.createMixin(handle => props =>
    h(handle.element, { 'data-first': props.title }))
  const second = api.createMixin(handle => props =>
    h(handle.element, { 'data-second': props['data-first'] }))
  const nested = api.createMixin(() => value => [
    api.attrs({ 'data-default': 'nested' }),
    patch(value),
  ])
  const content = api.createMixin(handle => () =>
    h(handle.element, { children: 'replaced', innerHTML: '<b>bad</b>', 'data-safe': 'yes' }))
  const wrong = api.createMixin(() => () => h('span', { 'data-wrong': 'yes' }))
  const browser = api.createMixin(() => () => {
    trace.push(['browser-ran'])
    return h('button', { 'data-browser': 'yes' })
  }, { ssr: false })
  const setupError = api.createMixin(() => { throw new Error('setup failed') })
  const renderError = api.createMixin(() => () => { throw new Error('render failed') })
  const invalid = api.createMixin(() => () => ({ invalid: true }))
  const identity = api.createMixin(handle => () => handle.element)
  const noRunner = api.createMixin(() => undefined)
  const inspect = api.createMixin(handle => props => {
    let update
    try { handle.update() } catch (error) { update = error.message }
    handle.queueTask(() => trace.push(['queued']))
    return h(handle.element, {
      'data-id': handle.id,
      'data-signal': String(handle.signal.aborted),
      'data-context': String(handle.context.get('theme')),
      'data-src': String(handle.frame.src),
      'data-update': update,
      'data-current': props.title,
    })
  })
  const inspectEvents = api.createMixin(handle => () => {
    handle.on('commit', () => {})
    handle.addEventListener('commit', () => {})
    handle.removeEventListener('commit', () => {})
    return h(handle.element, {
      'data-events': String(handle.dispatchEvent(new Event('probe'))),
    })
  })
  let sharedSignal
  const rememberSignal = api.createMixin(handle => {
    sharedSignal ??= handle.signal
    return () => h(handle.element, { 'data-shared-signal': String(sharedSignal === handle.signal) })
  })
  const behavior = { [api.toMixin]() { return [api.attrs({ 'data-protocol': 'yes' }), patch('protocol')] } }
  return [
    ['defaults', 'button', { title: 'explicit', mix: api.attrs({ title: 'default', disabled: true }), children: 'Save' }],
    ['ordered patches', 'button', { title: 'start', mix: [first(), second()], children: 'Order' }],
    ['nested descriptors', 'div', { mix: nested('deep'), children: 'Nested' }],
    ['content isolation', 'section', { mix: content(), children: 'Original' }],
    ['wrong host', 'button', { mix: [wrong(), patch('after')], children: 'Wrong' }],
    ['browser only', 'button', { mix: [browser(), patch('server')], children: 'Browser' }],
    ['error isolation', 'button', { mix: [setupError(), renderError(), patch('survived')], children: 'Errors' }],
    ['return filtering', 'button', { mix: [invalid(), identity(), noRunner(), patch('after')], children: 'Returns' }],
    ['handle surface', 'button', { title: 'current', mix: inspect(), children: 'Handle' }],
    ['shared server signal', 'button', { mix: [rememberSignal(), rememberSignal()], children: 'Signal' }],
    ['mixin protocol', 'button', { mix: behavior, children: 'Protocol' }],
    ['anchor link', 'a', { mix: api.link('/records', { target: 'edit', src: '/partial', history: 'replace', resetScroll: false, resetFocus: true }), children: 'Open' }],
    ['button link', 'button', { disabled: true, mix: api.link('/records'), children: 'Open' }],
    ['handle events', 'button', { mix: inspectEvents(), children: 'Events' }],
    ['css class and nonce', 'div', { className: 'base', mix: api.css({ color: 'red', padding: 4 }), children: 'Styled' }, { nonce: 'n&"' }],
    ['css ordering and deduplication', 'div', { mix: [api.css({ color: 'red' }), api.css({ color: 'red' }), api.css({ backgroundColor: 'blue' })], children: 'Styles' }],
    ['nested css descriptors', 'div', { mix: api.createMixin(() => () => [api.css({ color: 'red' }), api.css({ '@media (min-width: 1px)': { display: 'grid' } })])(), children: 'Nested styles' }],
    ['empty css descriptor', 'div', { mix: api.css({}), children: 'Empty style' }],
    ['css text escaping', 'div', { mix: api.css({ content: '"</STYLE><b>kept</b>"', '@media (width < 600px)': { margin: 7 } }), children: 'Escaped style' }],
  ]
}

export function contextCase(api, h) {
  function Provider(handle) {
    handle.context.set({ tone: 'dark' })
    return () => h('section', { children: handle.props.children })
  }
  const read = api.createMixin(handle => () => {
    const value = handle.context.get(Provider)
    return h(handle.element, { 'data-tone': value?.tone })
  })
  return {
    name: 'provider context',
    Provider,
    value: { tone: 'dark' },
    type: 'button',
    props: { mix: read(), children: 'Context' },
    root: h(Provider, { children: h('button', { mix: read(), children: 'Context' }) }),
  }
}

const message = value => value instanceof Error ? value.message : String(value)

export async function serverMixins() {
  const trace = []
  const output = []
  for (const [name, type, props, options = {}] of cases({ createMixin, attrs, css, link, toMixin }, jsx, trace)) {
    const errors = []
    const before = trace.length
    const original = console.error
    console.error = value => errors.push(message(value))
    try {
      const html = await renderToString(jsx(type, props), options)
      output.push({ name, html, trace: trace.slice(before), errors })
    } finally {
      console.error = original
    }
  }
  const context = contextCase({ createMixin }, jsx)
  output.push({ name: context.name, html: await renderToString(context.root), trace: [], errors: [] })
  return output
}

export { cases }
