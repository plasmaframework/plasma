// The server and the browser load the same client entry definitions.
// Only the comparison harness imports the reference packages.
function entries({ clientEntry }, jsx) {
  const Inner = clientEntry('/app.js#Inner', function Inner(handle) {
    return () => jsx('output', {
      id: handle.props.id,
      children: handle.props.label,
    })
  })
  const Outer = clientEntry('/app.js#Outer', function Outer(handle) {
    return () => jsx('section', {
      id: 'outer', 'data-label': handle.props.label,
      children: jsx(Inner, { id: 'inner', label: handle.props.label }, 'inner'),
    })
  })
  return { Inner, Outer }
}

export async function reference() {
  const api = await import('/reference/index.js')
  const { jsx } = await import('/reference/jsx-runtime.js')
  const components = entries(api, jsx)
  const app = api.run({loadModule(url, name) {
    if (!Object.hasOwn(components, name)) throw Error('Unexpected module')
    return components[name]
  }})
  await app.ready()
  app.flush()
  window.referenceApp = app
}

// Exercise the actual public frame object. The test driver supplies responses.
export async function exercise(which) {
  const frames = which === 'remix' ? window.referenceApp.frames : window.plasmaFrames
  const panel = frames.get('panel')
  const field = document.querySelector('#draft')
  field.value = 'my notes'
  field.focus()
  const events = [], results = [], signals = [], failures = []
  const read = () => document.querySelector('#readout').textContent
  function record() {
    results.push([read(), frames.get('panel') === panel, field.value, document.activeElement === field,
      location.pathname])
  }
  panel.addEventListener('reloadStart', event => {
    events.push([event.type, event.method, event.encType, event.formData?.get('q') ?? null])
    event.finished.then(signal => signals.push(signal.aborted), () => signals.push('error'))
  })
  panel.addEventListener('reloadComplete', event => events.push(event.type))
  record()
  const first = await panel.reload({src:'/next'})
  record()
  await panel.replace('<strong id="readout">Local</strong>')
  record()
  const source = panel.src
  const data = new FormData()
  data.append('q', 'a & b')
  data.append('q', 'two\nlines')
  data.append('photo', new File(['ok'], 'two words.txt'))
  await panel.reload({src:'/echo?ignored', method:'GET', body:data})
  record()
  await panel.reload({src:'/echo', method:'post', body:data})
  record()
  await panel.reload({src:'/unavailable', method:'post', encType:'text/plain', body:data})
  record()
  for (const src of ['/error', '/json']) {
    try { await panel.reload({src}) }
    catch (error) { failures.push(error.message.match(/500|409/)?.[0]) }
    record()
  }
  let delayed = panel.reload({src:'/delayed'})
  let latest = panel.reload({src:'/latest'})
  const [a,b] = await Promise.all([delayed,latest])
  record()
  return {results,events,signals,source,failures,aborted:[first.aborted,a.aborted,b.aborted],
    absent:frames.get('missing')===undefined}
}

if (typeof window === 'undefined') {
  const {readFileSync} = await import('node:fs')
  const pkg = name => JSON.parse(readFileSync(new URL('./node_modules/'+name+'/package.json', import.meta.url)))
  if (pkg('remix').version !== '3.5.0' || pkg('@remix-run/ui').version !== '0.16.0') {
    throw Error('Install the pinned development comparison')
  }
  const api = await import('remix/component')
  const { jsx } = await import('remix/component/jsx-runtime')
  const { renderToStream } = await import('remix/component/server')
  const { Inner, Outer } = entries(api,jsx)
  const documents = {}
  for (const label of ['A','B','C','D']) {
    const node = jsx('html', { children: [
      jsx('head', { children: [
        jsx('title', {children:label}),
        jsx('meta', {name:'description',content:label}),
      ]}),
      jsx('body', { children: [
        jsx('input',{id:'draft'}),
        jsx('main',{children:[
          jsx(Outer,{label},'outer'),
          jsx(Inner,{id:'sibling',label},'sibling'),
          jsx('a',{id:'next',href:'/next',children:'Next'}),
          jsx('a',{id:'invalid',href:'/invalid',children:'Invalid'}),
          jsx('form',{method:'post',action:'/post',children:[
            jsx('input',{name:'v',defaultValue:'hello'}),jsx('button',{id:'send',children:'Send'}),
          ]}),
          jsx('a',{id:'target',href:'/piece','data-rmx-target':'panel',children:'Target'}),
          jsx('form',{method:'post',action:'/piece','data-rmx-target':'panel',children:[
            jsx('input',{name:'v',defaultValue:'hello'}),jsx('button',{id:'save',children:'Save'}),
          ]}),
          jsx(api.Frame,{name:'panel',src:'/start'}),
          jsx('div',{style:{height:'4000px'}}),
          jsx(api.Frame,{name:'later',src:'/lazy',loading:'lazy',
            fallback:jsx('p',{id:'pending',children:'Pending'})}),
        ]}),
      ]}),
    ]})
    documents[label] = await new Response(renderToStream(node,{
      resolveFrame(src) {
        if (src !== '/start') throw Error('Lazy frame fetched while rendering')
        return '<strong id="readout">Initial</strong>'
      },
    })).text()
  }
  console.log(JSON.stringify(documents))
}

// Additional checks specific to Plasma's SSR, module allowlist and ownership
// rules. Mutate the same live tree and verify node identity, not just text.
export async function nested() {
  const {top, get} = window.plasmaFrames
  const panel = get('panel')
  const find = id => document.getElementById(id)
  const outer = find('outer')
  const inner = find('inner')
  const note = find('note')
  const focus = () => [note.isConnected, note.value, document.activeElement === note,
    note.selectionStart, note.selectionEnd]
  note.value = 'draft'
  note.focus()
  note.setSelectionRange(1,4)
  await top.reload({src:'/next'})
  const first = [panel === get('panel'), find('outer') === outer, find('inner') === inner,
    inner.textContent, outer.dataset.label, find('sibling').textContent,
    document.querySelector('link[rel=canonical]').getAttribute('href').endsWith('/B'), ...focus()]

  function child(key, value) {
    const node = find('sibling').parentElement.cloneNode(true)
    node.dataset.plasmaProps = JSON.stringify(value)
    node.dataset.plasmaKey = key
    node.querySelector('output').id = key + '-output'
    return node
  }
  async function update(edit) {
    const view = document.querySelector('[data-plasma-view]').cloneNode(true)
    edit(view.querySelector('#outer'))
    await top.replace(view.outerHTML)
  }
  await update(container => {
    const original = container.querySelector('[data-plasma-key=inner]')
    original.dataset.plasmaProps = '"C"'
    container.prepend(child('alternative', 'New'))
  })
  const fresh = find('alternative-output')
  const ordered = () => Array.from(outer.querySelectorAll('output'), n => n.textContent)
  const second = [ordered(), find('inner') === inner, ...focus()]
  await update(container => container.append(container.firstElementChild))
  const third = [ordered(), find('alternative-output') === fresh, ...focus()]
  await update(container => {
    container.querySelector('[data-plasma-key="inner"]').remove()
    container.querySelector('[data-plasma-key=alternative]').dataset.plasmaProps = '"First"'
  })
  const fourth = [ordered(), inner.isConnected, find('alternative-output') === fresh, ...focus()]
  const sibling = find('sibling')
  await panel.replace(child('sibling', 'Panel').outerHTML)
  const inside = find('sibling-output')
  await panel.replace(child('sibling', 'Changed').outerHTML)
  const scoped = [inside === find('sibling-output'), inside.textContent,
    sibling === find('sibling'), sibling.textContent]
  await panel.replace('<i>Gone</i>')
  return [first, second, third, fourth, scoped, window.lifecycle]
}

export async function transfers() {
  const { top, get } = window.plasmaFrames
  const prior = get('panel')
  prior.src = new URL(prior.src, location.href).href
  await top.reload({ src:'/next' })
  const same = prior === get('panel')
  prior.src = '/start?different'
  await top.reload({ src:'/' })
  const panel = get('panel')
  return [same, panel !== prior, (await prior.reload()).aborted, panel.src]
}

export async function documents() {
  const panel = window.plasmaFrames.get('panel')
  const read = () => document.querySelector('[data-plasma-frame="panel"]').textContent.trim()
  const errors = [], failures = []
  addEventListener('plasma:error', event => errors.push(event.detail.message))
  await panel.replace('<!-- cached snippet --><span>Current</span>')
  const states = [read()]
  try { await panel.replace(' \n<!-- hint -->\n<!-- another --> <HTML><body>Wrong</body></HTML>') }
  catch (error) { failures.push(error.message) }
  states.push(read())
  try { await panel.reload({ src:'/commented?wrong' }) }
  catch (error) { failures.push(error.message) }
  states.push(read())
  await panel.reload({ src:'/commented' })
  states.push(read())
  return [states, failures, errors, !!document.getElementById('outside')]
}

// Keep a request pending without relying on service latency. Reproduce the two
// persisted lifecycle events even when a particular browser evicts the page.
export async function interruptedLazy(action) {
  const root = document.querySelector('[data-plasma-frame="later"]')
  const frame = window.plasmaFrames.get('later')
  const attempts = [], finished = []
  const original = window.fetch
  const transition = name => dispatchEvent(new PageTransitionEvent(name, { persisted:true }))
  const tick = () => new Promise(resolve => requestAnimationFrame(resolve))
  frame.addEventListener('reloadStart', event => finished.push(event.finished))
  window.fetch = (src, init) => {
    if (new URL(src, location.href).pathname === '/lazy') {
      attempts.push(init.method)
      if (attempts.length === 1) return new Promise((_, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason), { once:true })
      })
    }
    return original(src, init)
  }
  try {
    if (action === 'post') frame.reload({ method:'post', body:new FormData() })
    root.scrollIntoView()
    await until(() => attempts.length === 1, 'lazy request')
    transition('pagehide')
    const aborted = (await finished[0]).aborted
    if (action === 'replace') await frame.replace('<b>Chosen</b>')
    if (action === 'immediate') window.IntersectionObserver = undefined
    transition('pageshow')
    if (action === 'resume' || action === 'immediate') {
      await until(() => root.querySelector('#loaded'), 'resumed lazy request')
      await finished[1]
      // A completed load is never restarted on a later restoration.
      transition('pagehide')
      transition('pageshow')
    }
    await tick()
    await tick()
    return [attempts, aborted, root.textContent]
  } finally {
    window.fetch = original
  }
}

function until(probe, label) {
  return new Promise((resolve, reject) => {
    const end = performance.now() + 10000
    function poll() {
      if (probe()) resolve()
      else if (performance.now() >= end) reject(Error('Timed out waiting for ' + label))
      else requestAnimationFrame(poll)
    }
    poll()
  })
}

export async function streams() {
  const {get} = window.plasmaFrames
  const panel = get('panel')
  const root = document.querySelector('[data-plasma-frame=panel]')
  let release, cancelled = 0
  const bytes = new TextEncoder()
  const flush = '<!-- rmx:flush fragment -->'
  const marker = '<p><!-- rmx:f:f00000001 -->Wait<!-- /rmx:f --></p>' +
    '<script type="application/json" id="rmx-data">{"f":{"f00000001":{"status":"pending"}}}</script>' + flush
  const template = '<template id="f00000001">Café<!--rmx:template-end--></template>'
  const read = () => root.querySelector('p')?.textContent
  const response = () => new ReadableStream({
    start(controller) { release = controller },
    cancel() { cancelled++ },
  })
  const incoming = panel.replace(response())
  for (const byte of bytes.encode(marker)) release.enqueue(Uint8Array.of(byte))
  await until(() => read() === 'Wait', 'the first shell')
  const stages = [read()]
  for (const byte of bytes.encode(template)) release.enqueue(Uint8Array.of(byte))
  await until(() => read() === 'Café', 'the split UTF-8 packet')
  stages.push(read())
  release.close()
  await incoming
  const pending = panel.replace(response())
  release.enqueue(bytes.encode(marker))
  await until(() => read() === 'Wait', 'the superseded shell')
  await panel.replace('<p>Current</p>')
  await pending
  const failures = []
  for (const value of ['x'.repeat(262145), '<base href="/other/">', '<html><body>Wrong</body></html>']) {
    try { await panel.replace(value) }
    catch (error) { failures.push(error.message) }
  }
  const unsafe = []
  for (const src of ['https://elsewhere.invalid/', 'javascript:alert(1)', '//bad.invalid/', 'http://x:y@'+location.host+'/']) {
    try { await panel.reload({src}) }
    catch (error) { unsafe.push(error.message) }
  }
  const duplicate = root.cloneNode(true)
  root.after(duplicate)
  const ambiguous = get('panel') === undefined
  duplicate.remove()
  const last = read()
  root.remove()
  const stopped = await panel.reload()
  return [stages, cancelled, failures, unsafe, last, ambiguous, get('panel') === undefined, stopped.aborted]
}
