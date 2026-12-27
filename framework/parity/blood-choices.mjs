// Each document loads exactly one implementation. The observations come from
// the DOM, form, and the events a consumer receives, never internal state.
const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
const check = (ok, reason) => { if (!ok) throw Error(reason) }
const routes = [
  { value: 'akl', label: 'Auckland' },
  { value: 'off', label: 'Adelaide closed', disabled: true },
  { value: 'adl', label: 'Adelaide' },
  { value: 'aus', label: 'Austin' },
  { value: 'tok', label: '東京', alias: ['Tokyo', '東京'] },
  { value: 'cbr', label: 'Canberra' }
]

async function mountedReference(kind, host, props, rows) {
  const { createRoot, createElement: h } = await import('@remix-run/component')
  const lib = kind === 'select' ? await import('@remix-run/ui/select') :
    kind === 'combobox' ? await import('@remix-run/ui/combobox') : await import('@remix-run/ui/autocomplete')
  const root = createRoot(host)
  function Label(handle) {
    const context = handle.context.get(lib.Context)
    return () => context.displayedLabel
  }
  const button = kind === 'select'
  const free = kind === 'autocomplete'
  function draw(options) {
    const prompt = button
      ? h('button', {id:'prompt', type:'button', 'aria-label':'Port', mix:lib.trigger()}, h(Label))
      : h('input', {id:'prompt', 'aria-label':'Port', name:free ? 'port' : undefined, mix:lib.input(),
        readOnly:props.readOnly})
    const cells = options.map(({value,label,disabled,alias}) => {
      const choice = free ? {value,disabled} :
        {value,label,disabled,[button ? 'textValue' : 'searchValue']:alias}
      return h('div', {key:value,'data-value':value, mix:lib.option(choice)}, h('span', null, label))
    })
    const list = h('div', {'aria-label':'Ports', mix:lib.list()}, cells)
    const panel = h(lib.PopoverContext, null, h('div', {id:'panel',mix:lib.popover()}, list))
    root.render(h(lib.Context, {...props, name:'port'}, prompt,
      free ? h('button',{id:'clear', mix:lib.clear()}, 'Clear') : h('input', {mix:lib.hiddenInput()}),
      props.portal ? h(lib.Portal, null, panel) : panel))
  }
  draw(rows)
  return { draw, update(next) { Object.assign(props,next); draw(rows) }, dispose:() => root.dispose() }
}

function page() {
  const main = document.querySelector('main')
  main.innerHTML = '<button type="button" id="before">Before</button><div id="mount"></div>' +
    '<button type="button" id="after">After</button>'
  const style = document.createElement('style')
  style.textContent = 'body{padding:80px}#mount{margin:12px 0}#panel{background:Canvas}' +
    '#prompt,[role=listbox]{min-width:190px}[data-value]{line-height:30px}[data-value] span{display:block}'
  document.head.append(style)
  return main.querySelector('#mount')
}

export async function trace(peer, kind, config={}) {
  const host = page()
  let callbacks = []
  const props = {defaultLabel:'Choose', ...config}
  if (config.report) Object.assign(props,{
    onQueryChange: (query,signal) => callbacks.push(['query',query,signal.aborted]),
    onValueChange: (value,reason) => callbacks.push(['value',value,reason]),
    onOpenChange: (open,reason) => callbacks.push(['open',open,reason]),
    onHighlightChange: (value,reason) => callbacks.push(['highlight',value,reason])
  })
  const form = host.closest('form')
  const free = kind === 'autocomplete'
  const button = kind === 'select'
  const initial = free ? routes.map(row => ({...row,value:row.label})) : routes
  const rows = config.empty ? [] : initial
  const mount = peer === 'remix' ? mountedReference : mountedCandidate
  const current = await mount(kind, host, props, rows)
  const signals = []
  let events = [], submits = 0
  const prefix = peer === 'remix' ? 'rmx:' : 'plasma:'
  const record = (type, read) => document.addEventListener(prefix+type, e => {
    check(e.bubbles && e.target.id === 'prompt','Change event must bubble from its control')
    events.push(read(e))
  })
  if (free) {
    record('autocomplete-value-change', e => ['value', e.value,e.reason])
    record('autocomplete-query-change', e => {
      check(e.signal instanceof AbortSignal,'Expected an abortable query')
      signals.push(e.signal)
      return ['query',e.query]
    })
  } else {
    record(kind+'-change', e => ['select',e.value,e.label,
      e.optionId === null ? null : document.getElementById(e.optionId)?.dataset.value])
  }
  form.addEventListener('submit', e => { e.preventDefault(); submits++ })
  const trigger = () => document.querySelector('#prompt')
  const byId = id => id ? document.getElementById(id)?.dataset.value ?? 'invalid' : null
  async function read() {
    // Wait for rendering and the reference's two-frame transition check.
    for (let i=0; i<4; i++) await frame()
    const input = trigger()
    const list = document.querySelector('[role=listbox]')
    const clear = document.querySelector('#clear')
    const expanded = input.getAttribute('aria-expanded') === 'true'
    const cells = [...list.querySelectorAll('[data-value]')]
    const desc = (button ? list : input).getAttribute('aria-activedescendant')
    check(cells.every(cell => !!cell.id && document.getElementById(cell.id) === cell),
      'Expected unique option IDs')
    check(!!list.id && document.getElementById(input.getAttribute('aria-controls')) === list,
      'List connection is missing')
    const state = {
      focus: document.activeElement === list ? 'list' : document.activeElement.id || 'body',
      expanded,
      visible: !!list.getClientRects().length,
      text: button ? input.textContent : input.value,
      submitted: new FormData(form).getAll('port'), submits,
      role: input.getAttribute('role'), popup: input.getAttribute('aria-haspopup'),
      label: input.getAttribute('aria-label'), disabled:input.disabled, readOnly:!!input.readOnly,
      auto: input.getAttribute('aria-autocomplete'),
      linked: byId(desc), selected: byId(input.getAttribute('aria-describedby')),
      clear: clear && [clear.hidden,clear.disabled],
      options:cells.map(cell => [cell.dataset.value,cell.getAttribute('role'),cell.hidden,
        cell.getAttribute('aria-disabled'),cell.getAttribute('aria-selected'),cell.dataset.highlighted]),
      events, queries:signals.map(s => s.aborted)
    }
    if (config.report) state.callbacks = callbacks
    callbacks = []
    events = []
    return state
  }
  async function call([action,arg]) {
    const input = trigger()
    if (action === 'reset') form.reset()
    else if (action === 'update') current.update(arg)
    else if (action === 'edit') current.draw(arg === 'empty' ? [] : initial)
    else if (action === 'ime') {
      input.dispatchEvent(new KeyboardEvent('keydown',{key:arg,isComposing:true,bubbles:true,cancelable:true}))
      input.dispatchEvent(new KeyboardEvent('keydown',{key:arg,keyCode:229,bubbles:true,cancelable:true}))
    } else if (action === 'start' || action === 'end') {
      input.dispatchEvent(new CompositionEvent('composition'+action,{bubbles:true}))
    } else if (action === 'reject') {
      document.querySelector('[aria-disabled=true]').click()
    } else if (action === 'click') input.click()
    else if (action === 'move') {
      document.querySelector('[data-value="'+arg+'"]').dispatchEvent(new MouseEvent('mousemove',{bubbles:true}))
    } else throw Error('Unsupported command')
  }
  async function dispose() {
    const input = trigger()
    current.dispose()
    await frame()
    check(signals.every(signal => signal.aborted),'Unmount must cancel all requests')
    const event = new KeyboardEvent('keydown', {key:'ArrowDown',bubbles:true,cancelable:true})
    input.dispatchEvent(event)
    check(!event.defaultPrevented && !events.length,'Disposed control still active')
    return true
  }
  window.choiceTrace = {read,call,dispose}
  return read()
}

async function mountedCandidate(kind, host, props, rows) {
  const lib = await import('/choices.js')
  const free = kind === 'autocomplete'
  const panel = document.createElement('div')
  panel.id = 'panel'
  const list = document.createElement('div')
  list.setAttribute('aria-label','Ports')
  panel.append(list)
  if (kind === 'select') host.innerHTML = '<button id="prompt" aria-label="Port"></button>'
  else host.innerHTML = '<input id="prompt" aria-label="Port">'
  const trigger = host.firstElementChild
  const controls = {...props,surface:panel}
  if (free) {
    trigger.name = 'port'
    const clear = controls.clearButton = document.createElement('button')
    clear.id = 'clear'
    clear.textContent = 'Clear'
    host.append(clear)
  } else {
    const field = controls.hiddenInput = document.createElement('input')
    field.type = 'hidden'
    field.name = 'port'
    host.append(field)
  }
  const parent = props.portal ? document.body : host
  parent.append(panel)
  let widget
  const aliases = new Map()
  controls.searchValue = node => aliases.get(node.dataset.value)
  function draw(options) {
    aliases.clear()
    list.replaceChildren(...options.map(({value,label,disabled,alias}) => {
      const node = document.createElement('div')
      node.dataset.value = value
      node.dataset.label = label
      if (alias) aliases.set(value,alias)
      if (disabled) node.setAttribute('aria-disabled','true')
      const span = document.createElement('span')
      span.textContent = label
      node.append(span)
      return node
    }))
    if (widget) widget.refresh()
    else widget = lib[kind](trigger,list,controls)
  }
  draw(rows)
  return {draw,update:next => widget.update(next),dispose:() => widget.dispose()}
}

// The mounted DOM API and application-owned rows have no component equivalent.
export async function local() {
  const {select, combobox, autocomplete} = await import('/choices.js')
  const host = page()
  const form = host.closest('form')
  const press = (node,key,init={}) => {
    const event = new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...init})
    node.dispatchEvent(event)
    return event.defaultPrevented
  }
  const type = (node,value) => {
    node.value = value
    node.dispatchEvent(new Event('input',{bubbles:true}))
  }
  function rejects(attempt) {
    try { attempt() } catch (e) { if (e instanceof TypeError) return }
    throw Error('Invalid choice configuration accepted')
  }
  host.innerHTML = '<button aria-describedby="before"><span data-choice-label>Choose</span></button>' +
    '<div hidden><div data-value="">None</div><button disabled data-value="b">B</button>' +
    '<div hidden data-value="c">C</div><div data-value="d">D</div></div><input name="id" type="hidden">'
  const [anchor,panel,hiddenInput] = host.children
  const [none,disabled,hidden,last] = panel.children
  let submits = 0
  form.addEventListener('submit',event => { event.preventDefault(); submits++ })
  panel.style.marginLeft = '15px'
  const submitted = () => new FormData(form).get('id')
  const changes = []
  const picker = select(anchor,panel,{hiddenInput, defaultValue:'', label:'Status',
    onSelect:(value,node) => changes.push([value,node])})
  check(anchor.textContent === 'None' && panel.getAttribute('aria-label') === 'Status','Missing label')
  check(anchor.getAttribute('aria-describedby') === 'before '+none.id,'Lost button description')
  check(picker.value === '' && picker.label === 'None','Empty string is a valid selection')
  rejects(() => select(anchor,panel,{searchValue:() => [1]}))
  rejects(() => combobox(anchor,panel))
  rejects(() => select(anchor,panel,{hiddenInput:anchor}))
  rejects(() => select(anchor,panel,{disabled:'false'}))
  rejects(() => picker.update({value:false}))
  rejects(() => picker.update({disabled:'false'}))
  const bad = panel.appendChild(last.cloneNode(true))
  rejects(() => picker.refresh())
  bad.dataset.value = 'e'
  rejects(() => picker.refresh())
  bad.id = 'two words'
  rejects(() => picker.refresh())
  bad.remove()
  picker.open()
  picker.select('c')
  picker.select('b')
  check(!changes.length && picker.isOpen && document.activeElement === panel,'Rejected option changed state')
  check(press(panel,'ArrowDown') && picker.activeOptionId === last.id,'Hidden or disabled choice was visited')
  check(press(panel,'Enter') && picker.label === 'D' && submitted() === 'd','Selection failed')
  check(changes.length === 1 && changes[0][1] === last,'Selection lost its row')
  form.reset()
  await Promise.resolve()
  check(picker.value === '' && submitted() === '' && anchor.textContent === 'None','Reset missed the empty string')
  disabled.disabled = false
  picker.update({open:true})
  picker.select('b')
  check(picker.value === 'b' && submitted() === 'b','Re-enabled row rejected')
  picker.update({value:'d',open:true})
  disabled.click()
  check(picker.value === 'b' && submitted() === 'b','Implicit button choice rejected')
  check(!submits && panel.style.marginLeft === '15px','Option submitted form or changed inline margins')
  picker.update({value:'d', disabled:true})
  picker.open()
  check(!picker.isOpen && submitted() === null,'Disabled input leaked into form')
  picker.update({disabled:false})
  const replacement = select(anchor,panel,{hiddenInput,defaultValue:'d'})
  picker.open()
  check(!picker.isOpen && replacement.value === 'd','Previous owner survived replacement')
  panel.remove()
  replacement.open()
  check(!replacement.isOpen,'Detached panel opened')
  host.append(panel)
  panel.style.top = '7px'
  replacement.dispose()
  replacement.dispose()
  check(panel.style.top === '7px' && !disabled.hasAttribute('type'),'An unopened picker changed authored styles or types')
  check(!none.id && !hidden.id && hidden.hidden && panel.hidden,'Authored visibility or IDs changed')
  check(!anchor.hasAttribute('aria-controls') && anchor.getAttribute('aria-describedby') === 'before',
    'Authored trigger attributes lost')

  panel.style.cssText = 'position:fixed;left:16px;top:20px'
  const style = panel.style.cssText
  anchor.textContent = 'Status'
  const dismissals = []
  const manual = select(anchor,panel,{manual:true,position:false,defaultValue:'d',
    onClose:reason => dismissals.push(reason)})
  anchor.click()
  check(!manual.isOpen,'Manual select intercepted the trigger')
  manual.open()
  press(panel,'Escape')
  check(dismissals.join() === 'escape-key' && document.activeElement === anchor,'Failed to restore focus')
  manual.open()
  manual.select('')
  check(dismissals.join() === 'escape-key,option-select' && manual.value === '','Manual clear failed')
  manual.open()
  manual.dispose()
  check(anchor.textContent === 'Status' && panel.style.cssText === style && dismissals.length === 2,
    'Manual controller claimed labels, positioning or a teardown callback')

  for (const make of [combobox,autocomplete]) {
    host.innerHTML = '<input type="search" aria-label="Find"><div aria-label="Results"></div>'
    const [input,results] = host.children
    const hits = []
    function row(value) {
      const node = document.createElement('button')
      node.type = 'button'
      node.dataset.value = value
      node.dataset.label = value || 'Home'
      node.textContent = node.dataset.label
      node.onclick = () => hits.push(value)
      return node
    }
    const first = row(''), off = row('never')
    off.setAttribute('aria-disabled','true')
    results.append(document.createElement('strong'),first,off,...Array.from({length:2048},(_,i) => row(String(i))))
    const inline = make(input,results,{inline:true,activate:true})
    input.focus()
    off.click()
    input.dispatchEvent(new CompositionEvent('compositionstart'))
    check(!press(input,'Enter') && !press(input,'ArrowDown'),'IME intercepted')
    input.dispatchEvent(new CompositionEvent('compositionend'))
    check(!press(input,'Enter',{keyCode:229}) && !hits.length,'Composition confirmation activated a row')
    check(press(input,'ArrowUp') && inline.activeOptionId === results.lastElementChild.id,'Last row missing')
    press(input,'Enter')
    press(input,'ArrowDown')
    press(input,'Enter')
    press(input,'ArrowDown')
    press(input,'Enter')
    check(hits.join('|') === '2047||0','Inline activation fired incorrectly')
    const old = results.lastElementChild
    const kept = row('0')
    const preserve = {preserveHighlight:true}
    results.replaceChildren(row('new'),kept)
    inline.refresh(preserve)
    check(inline.activeOptionId === kept.id && input.getAttribute('aria-activedescendant') === kept.id,
      'Async replacement lost the active value')
    check(!old.id && !old.hasAttribute('role'),'Retired result still managed')
    const locked = row('0')
    locked.disabled = true
    results.replaceChildren(row('new'),locked)
    inline.refresh(preserve)
    check(!inline.activeOptionId && !input.hasAttribute('aria-activedescendant'),'Replaced disabled row still active')
    press(input,'ArrowDown')
    results.replaceChildren(row('other'))
    inline.refresh(preserve)
    check(!inline.activeOptionId,'Disappearing value still highlighted')
    press(input,'ArrowDown')
    results.replaceChildren(row('other'))
    inline.refresh()
    check(!inline.activeOptionId,'A new search inherited a stale highlight')
    results.replaceChildren()
    inline.refresh()
    check(!results.hidden && !press(input,'Escape'),'Empty results hid or claimed dialog dismissal')
    type(input,'phrase')
    const target = row('result')
    results.append(target)
    inline.refresh()
    press(input,'Enter')
    target.click()
    check(hits.join('|') === '2047||0|result|result' && input.value === 'phrase','Explicit activation failed')
    inline.dispose()
    check(!press(input,'ArrowDown') && !input.hasAttribute('aria-controls'),'Inline listeners leaked')
  }

  host.innerHTML = '<input aria-label="Find"><div aria-label="Results" hidden></div>'
  const [input,list] = host.children
  const queries = []
  const lookup = autocomplete(input,list,{
    autoHighlight:true, inlinePreview:true,
    onQueryChange(query,signal) {
      queries.push(signal)
      if (query === 'first') type(input,'latest')
    }
  })
  input.focus()
  type(input,'first')
  check(lookup.value === 'latest' && input.value === 'latest','A stale input overwrote its successor')
  check(queries.length === 2 && queries[0].aborted && !queries[1].aborted,'Stale query still active')
  list.innerHTML = '<div data-value="Result">Result</div>'
  lookup.refresh()
  check(lookup.isOpen && lookup.activeOptionId === list.firstChild.id,'Delayed results stayed hidden')
  press(input,'ArrowDown')
  press(input,'ArrowDown')
  check(input.value === 'Result','Keyboard preview unavailable')
  lookup.refresh()
  check(input.value === 'Result','Refreshing an unchanged option lost keyboard preview')
  lookup.dispose()
  check(queries[1].aborted && input.value === 'latest','Unmount left a query or keyboard preview running')
  return true
}
