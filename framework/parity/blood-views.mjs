// Public reference surface only. Browser and server load the same definition.
function definition({clientEntry, on}, h) {
  return clientEntry('/client.js#Shelf', function Shelf(handle) {
    const {props} = handle
    let reversed = props.reverse, read = new Set()
    function book(item) {
      return h('li', {'data-book': item.id, children: [
        h('label', {children: [
          h('input', {type:'checkbox', name:'read-'+item.id, value:item.id, checked:read.has(item.id),
            mix:on('change', e => {
              if (e.currentTarget.checked) read.add(item.id)
              else read.delete(item.id)
              handle.update()
            })}),
          h('span', {children:item.title}),
        ]}),
        h('input', {name:item.id, 'aria-label':'Note for '+item.title, defaultValue:item.note}),
      ]}, item.id)
    }
    return () => {
      handle.queueTask(() => { document.querySelector('article').dataset.ready = 'yes' })
      const books = reversed ? [...props.books].reverse() : props.books
      return h('article', {children: [
        h('h1', {children:props.title}),
        h('form', {method:'get', children: [
          h('button', {name:'order', value:reversed?'first':'last', type:'submit',
            mix:on('click', e => {
              e.preventDefault()
              reversed = !reversed
              handle.update()
            }), children:reversed?'Oldest first':'Newest first'}),
          h('output', {'aria-live':'polite',children:read.size+' of '+books.length+' read'}),
          h('ol', {children:books.map(book)}),
          h('button', {type:'button', disabled:!read.size, mix:on('click', () => {
            read.clear()
            handle.update()
          }), children:'Clear marks'}),
        ]}),
      ]})
    }
  })
}

export async function start() {
  const api = await import('/reference/index.js')
  const {jsx} = await import('/reference/jsx-runtime.js')
  const Shelf = definition(api,jsx)
  const app = api.run({loadModule(url, name) {
    if (name !== 'Shelf') throw Error('Unexpected module')
    return Shelf
  }})
  await app.ready()
  app.flush()
}

// No framework-specific DOM selectors in the comparison.
export function capture() {
  const el = document.querySelector('article')
  const field = el.querySelector('[name=bay]')
  return {
    title: el.querySelector('h1').textContent,
    command: el.querySelector('[type=submit]').textContent,
    value: el.querySelector('[type=submit]').value,
    summary: el.querySelector('output').textContent,
    disabled: el.querySelector('[type=button]').disabled,
    active: field === document.activeElement,
    selection: [field.selectionStart, field.selectionEnd, field.selectionDirection],
    originalField: field === window.early,
    originalItem: field.closest('li') === window.item,
    originalList: el.querySelector('ol') === window.list,
    rows: Array.from(el.querySelectorAll('li'), li => {
      const checkbox = li.querySelector('[type=checkbox]')
      const note = li.querySelector('[aria-label]')
      return [li.dataset.book,li.querySelector('span').textContent,checkbox.value,checkbox.checked,
        note.name,note.getAttribute('aria-label'),note.value,note.defaultValue]
    }),
    form: [...new FormData(el.querySelector('form'))],
    injected: !!el.querySelector('script,img'),
  }
}

export async function lifecycle(local) {
  const {entry,element,createRoot,jsx} = local ? await import('/views.js') :
    {...await import('/reference/index.js'), ...await import('/reference/jsx-runtime.js')}
  const root = document.body.appendChild(document.createElement('div'))
  let api, mount, cancelled = 0, renders = 0, events = [], signal
  function Counter(handle) {
    api = handle
    handle.signal.addEventListener('abort', () => {cancelled++})
    handle.queueTask(s => {
      signal = s
      events.push(['setup',s.aborted,root.textContent])
    })
    return () => {
      const text = String(++renders)
      try {
        handle.update()
      } catch (e) { events.push(['nested',e instanceof Error]) }
      handle.queueTask(s => events.push(['commit',s.aborted,root.textContent]))
      return local ? element('output',{},text) : jsx('output',{children:text})
    }
  }
  if (local) {
    const controller = new AbortController()
    const draw = entry(Counter)({root,props:{},signal:controller.signal})
    draw({})
    mount = () => controller.abort()
  } else {
    const app = createRoot(root)
    app.render(jsx(Counter,{}))
    app.flush()
    mount = () => app.dispose()
  }
  const initial = signal
  const tick = api.update(), same = tick === api.update()
  const result = await tick
  const aborts = [initial.aborted,result.aborted,api.signal.aborted]
  const next = await api.update()
  aborts.push(result.aborted,next.aborted)
  mount()
  const late = await api.update()
  aborts.push(next.aborted,api.signal.aborted,late.aborted)
  root.remove()
  return {cancelled,renders,same,events,aborts}
}

if (typeof window === 'undefined') {
  const {readFileSync} = await import('node:fs')
  for (const [name,version] of Object.entries({
      remix:'3.5.0','@remix-run/component':'1.5.0','@remix-run/ui':'0.16.0'
  })) {
    const manifest = new URL('./node_modules/'+name+'/package.json', import.meta.url)
    if (JSON.parse(readFileSync(manifest)).version !== version) throw Error('Check '+name)
  }
  const api = await import('remix/component')
  const {jsx} = await import('remix/component/jsx-runtime')
  const {renderToStream} = await import('remix/component/server')
  const Shelf = definition(api,jsx)
  const docs = {}
  for (const reverse of [false,true]) {
    const props = {
      title:'<Reading> & "notes" ☁', reverse,
      books:[
        {id:'bay',title:'Low tide & fog',note:'The "Bay"'},
        {id:'coast',title:'海岸',note:'<img src=x>'},
        {id:'sun',title:"Solstice's end",note:''}
      ],
    }
    const page = jsx('html',{children:[
      jsx('head',{children:jsx('title',{children:'Shelf'})}),
      jsx('body',{children:jsx('main',{children:jsx(Shelf,props,'desk')})})
    ]})
    docs[reverse?'last':'first'] = await new Response(renderToStream(page)).text()
  }
  console.log(JSON.stringify(docs))
}

// These are Plasma rules for authoring and failures, in a fresh browser page.
export async function boundaries() {
  const {entry,element:h} = await import('/views.js')
  const expect = (ok,detail) => { if (!ok) throw Error(detail) }
  let rejected = 0
  function invalid(fn) {
    try { fn() } catch (error) {
      if (!(error instanceof TypeError || error instanceof RangeError)) throw error
      rejected++
      return
    }
    throw Error('Invalid output was accepted')
  }
  for (const args of [
    ['script',{}],['a',{href:'//other.test/'}],['button',{onclick:'ignored'}],
    ['a',{href:'/\\other'}],['form',{action:'/a\nb'}],['p',{innerHTML:'<i>'}],
    ['li',{'data-view-key':'k'}],['div',{'data-plasma-frame':'f'}],
    ['input',{},'child'],['p',{},{}],['div',{on:{click:1}}],
    ['input',{type:'file',value:'not-a-file'}],
  ]) invalid(() => h(...args))
  const deep = []
  deep.push(deep)
  invalid(() => h('div',{},deep))
  const node = document.body.appendChild(document.createElement('div'))
  node.innerHTML = '<p>Older</p><input value="start"><textarea>earlier</textarea>'
  const early = node.querySelector('input'), note = node.querySelector('textarea')
  early.value = 'before'
  note.value = 'draft'
  const controller = new AbortController()
  let sent = 0, live, ref, reads = 0, disposed = false
  const setup = entry(handle => {
    ref = handle.props
    live = handle
    handle.signal.addEventListener('abort', () => {disposed = true})
    return () => {
      expect(handle.props === ref,'unstable props')
      const label = handle.props.label
      if (label === 'bad') return [h('div',{key:'dup'}),h('div',{key:'dup'})]
      if (label === 'remove') return h('p',{},'Gone')
      return [
        h('p',{title:label},label),
        h('input',{defaultValue:'start',on:{input:()=>{sent++}}}),
        h('textarea',{defaultValue:'earlier'}),
        h('button',{disabled:false,on:{click:()=>{sent++}}},'+'),
        h('input',{get value(){ reads++; return label }}),
        h('select',{value:label},['a','b'].map(value=>h('option',{value},value))),
      ]
    }
  })
  const draw = setup({root:node,props:{label:'a',first:true},signal:controller.signal})
  draw({label:'a',first:true})
  const button = node.querySelector('button')
  const controlled = node.querySelectorAll('input')[1]
  const choice = node.querySelector('select')
  expect(early.isConnected && early.value === 'before' && note.value === 'draft','overwrote early input')
  expect(reads === 1 && choice.value === 'a','initial control state')
  button.click()
  controlled.value = 'other'
  controlled.dispatchEvent(new Event('input'))
  choice.value = 'b'
  choice.dispatchEvent(new Event('input'))
  await Promise.resolve()
  expect(controlled.value === 'a' && choice.value === 'b','controlled input scheduling')
  choice.dispatchEvent(new Event('change'))
  await Promise.resolve()
  expect(choice.value === 'a','select restoration')
  draw({label:'b'})
  expect(!('first' in ref) && ref.label === 'b' && reads === 2 && choice.value === 'b','props update')
  invalid(()=>draw({label:'bad'}))
  expect(node.querySelector('p').textContent === 'b' && button.isConnected,'wrote invalid render')
  button.click()
  draw({label:'c'})
  button.click()
  early.dispatchEvent(new Event('input'))
  expect(sent === 4 && early.value === 'before' && note.value === 'draft','event retention')
  draw({label:'remove'})
  expect(!button.isConnected && !early.isConnected && node.textContent === 'Gone','node removal')
  button.click()
  early.dispatchEvent(new Event('input'))
  expect(sent === 4,'listener on detached node')
  const pending = live.update()
  controller.abort()
  expect((await pending).aborted && disposed && (await live.update()).aborted,'late update')
  node.remove()
  return rejected
}
