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
  window.referenceApp = app
}

export async function refresh(src) {
  const frame = (window.referenceApp?.frames ?? window.plasmaFrames).top
  const form = window.early.form, href = location.href
  const signal = await frame.reload({src})
  if (signal.aborted || location.href !== href || window.early.form !== form)
    throw Error('Shelf refresh changed the address or replaced the form')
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
  for (const key of ['first','last',...process.argv.slice(2)]) {
    const query = new URLSearchParams(key)
    const props = {
      title:query.get('title') ?? '<Reading> & "notes" ☁', reverse:key==='last',
      books:[
        {id:'bay',title:'Low tide & fog',note:query.get('bay') ?? 'The "Bay"'},
        {id:'coast',title:'海岸',note:query.get('coast') ?? '<img src=x>'},
        {id:'sun',title:"Solstice's end",note:''}
      ],
    }
    const page = jsx('html',{children:[
      jsx('head',{children:jsx('title',{children:'Shelf'})}),
      jsx('body',{children:jsx('main',{children:jsx(Shelf,props,'desk')})})
    ]})
    docs[key] = await new Response(renderToStream(page)).text()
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
  expect(sent === 1,'early input did not reach the listener exactly once')
  sent = 0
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

// Exercise identical browser-owned drafts against each public renderer.
export async function fields(local, focus='note') {
  const {entry,element,createRoot,jsx,on} = local ? await import('/views.js') :
    {...await import('/reference/index.js'), ...await import('/reference/jsx-runtime.js')}
  const h = (tag,{on:events,key,...props},...children) => {
    if (local) return element(tag,{...props,key,on:events},...children)
    if (events) props.mix = Object.entries(events).map(([type,handler])=>on(type,handler))
    if (children.length) props.children = children
    return jsx(tag,props,key)
  }
  const root = document.body.appendChild(document.createElement('div'))
  const options = '<option value="a">A</option><option value="b" selected>B</option><option value="c">C</option>'
  root.innerHTML = '<form><p data-view-key="info">Details</p><fieldset data-view-key="card">' +
    '<input name="title" value="Start"><textarea name="note">Note</textarea>' +
    '<textarea name="story">Story</textarea><select name="choice">'+options+'</select>' +
    '<select name="book">'+options+'</select><select name="same">'+options+'</select>' +
    '<input type="checkbox" name="read"><input type="range" name="normalised">' +
    '<input name="fixed" value="Initial">' +
    '<input name="radio" type="radio" value="one" checked><input name="radio" type="radio" value="two">' +
    '<select multiple name="pick">'+options+'</select>' +
    '<select name="manual">'+options+'</select></fieldset></form>'
  const form = root.firstElementChild
  const field = name => form.elements.namedItem(name)
  const original = field('note')
  field('title').value='Typed early'
  field('story').value='Before\nload'
  field('choice').value='c'
  field('book').value='a'
  field('radio')[1].checked=true
  field('pick').options[0].selected=true
  field('read').checked=true
  field('fixed').value='Transient'
  original.value='An early draft'
  field(focus).focus()
  field(focus).setSelectionRange(2,7,'backward')
  let api, dispose, moved=false, key='card', note='Note'
  const state = {title:'Start',story:'Story',choice:'b',read:false}
  const steps = [], events = []
  let beforeTask
  function Form(handle) {
    api = handle
    handle.queueTask(() => { beforeTask=events.length })
    function edit({type,currentTarget:node}) {
      const {name} = node
      const value = name==='read' ? node.checked : node.value
      events.push([type,name,value])
      if (Object.hasOwn(state,name)) {
        state[name] = value
        handle.update()
      }
    }
    const handlers = {input:edit,change:edit}
    function choice(name,props) {
      return h('select',{name,on:handlers,...props},
        ...['a','b','c'].map(value=>h('option',{value},value.toUpperCase())))
    }
    return () => {
      const info = h('p',{key:'info'},'Details')
      const card = h('fieldset',{key},
        h('input',{name:'title',value:state.title,on:handlers}),
        h('textarea',{name:'note',defaultValue:note,on:handlers}),
        h('textarea',{name:'story',value:state.story,on:handlers}),
        choice('choice',{value:state.choice}),
        choice('book',{defaultValue:'b'}),
        choice('same',{defaultValue:'b'}),
        h('input',{type:'checkbox',name:'read',checked:state.read,on:handlers}),
        h('input',{type:'range',name:'normalised',on:handlers}),
        h('input',{name:'fixed',value:'Initial',on:handlers}),
        h('input',{type:'radio',name:'radio',value:'one',defaultChecked:true,on:handlers}),
        h('input',{type:'radio',name:'radio',value:'two',on:handlers}),
        choice('pick',{multiple:!moved,defaultValue:moved?'c':['b']}),
        key==='next' && h('select',{name:'fallback',defaultValue:'missing'},
          h('option',{value:'a',disabled:true},'A'),h('option',{value:'b'},'B')),
        h('select',{name:'manual',on:handlers},
          ...['a','b','c'].map(value=>h('option',{value,selected:value===(moved?'c':'b')},value.toUpperCase())))
      )
      return h('form',{},...(moved?[card,info]:[info,card]))
    }
  }
  if (local) {
    const controller = new AbortController()
    entry(Form)({root,props:{},signal:controller.signal})({})
    dispose = () => controller.abort()
  } else {
    const app = createRoot(root)
    app.render(jsx(Form,{}))
    app.flush()
    dispose = () => app.dispose()
  }
  function capture() {
    const active=document.activeElement
    steps.push({
      form:[...new FormData(form)], same:original===field('note'),
      defaults:['title','story','note'].map(name=>field(name).defaultValue),
      choices:['choice','book','same','manual','pick'].map(name=>Array.from(field(name).options,i=>i.defaultSelected)),
      active:[active.name??'',active.selectionStart,active.selectionEnd,active.selectionDirection],
      events:events.splice(0),beforeTask,
    })
  }
  await api.update()
  capture()
  const edits = [['title','New title'],['note','Late draft'],['story','Revised\nstory'],['book','c'],['choice','a']]
  for (const [name,value] of edits) {
    const node=field(name)
    node.value=value
    node.dispatchEvent(new Event('input',{bubbles:true}))
    if (node.localName==='select') node.dispatchEvent(new Event('change',{bubbles:true}))
  }
  field('title').focus()
  field('title').setSelectionRange(1,5,'backward')
  note='Reset'
  moved=true
  await api.update()
  capture()
  original.focus()
  original.setSelectionRange(0,4,'forward')
  moved=false
  await api.update()
  capture()
  const fixed=field('fixed')
  fixed.value='Unaccepted'
  fixed.dispatchEvent(new Event('input',{bubbles:true}))
  await Promise.resolve()
  capture()
  form.reset()
  capture()
  key='next'
  await api.update()
  capture()
  dispose()
  root.remove()
  return steps
}
