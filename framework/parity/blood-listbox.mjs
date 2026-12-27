// The two documents share only stimuli and observations. Each owns its renderer.
const delay = () => new Promise(resolve => requestAnimationFrame(resolve))
const check = (condition, message) => { if (!condition) throw Error(message) }
const items = () => [
  { value: 'p', label: 'Pear' },
  { value: 'off', label: 'Apple (unavailable)', disabled: true },
  { value: 'gone', label: 'Apple (hidden)', hidden: true },
  { value: 'a', label: 'Apple' },
  { value: 'b', label: 'Apricot' },
  { value: 't', label: '東京', textValue: ['Tokyo', 'Tōkyō', '東京'] },
  { value: 'c', label: 'Café', textValue: 'Coffee' },
  { value: 'k', label: 'Kiwi' },
  { value: 'z', label: 'Zest' }
]

function parts() {
  const main = document.querySelector('main')
  main.innerHTML = '<input id="before" aria-label="Before"><section></section><input id="after" aria-label="After">'
  const css = document.createElement('style')
  css.textContent = 'section>div{height:100px;overflow:auto} [data-value]{height:25px;line-height:25px}'
  document.head.append(css)
  return main.querySelector('section')
}

async function oracle(host, callbacks, register, tabIndex) {
  const { createRoot, createElement: h } = await import('@remix-run/component')
  const { Context, list, option } = await import('@remix-run/ui/listbox')
  const root = createRoot(host)
  return {
    draw(rows, state) {
      root.render(h(Context, { ...state, ...callbacks, ref: register },
        h('div', { 'aria-label': 'Fruit', tabIndex, mix: list() },
          rows.map(({ hidden, ...item }) => h('div', {
            key: item.value, hidden, 'data-value': item.value, mix: option(item)
          }, h('span', null, item.label))))))
    },
    destroy() { root.dispose() }
  }
}

async function candidate(host, callbacks, register, tabIndex) {
  const { listbox } = await import('/listbox.js')
  const list = document.createElement('div')
  list.setAttribute('aria-label', 'Fruit')
  if (tabIndex !== undefined) list.tabIndex = tabIndex
  host.append(list)
  const children = new Map()
  let control
  return {
    draw(rows, state) {
      const search = new Map()
      const nodes = rows.map(row => {
        if (!children.has(row.value)) {
          const el = document.createElement('div')
          el.dataset.value = row.value
          el.append(document.createElement('span'))
          children.set(row.value, el)
        }
        const el = children.get(row.value)
        if (el.textContent !== row.label) el.firstChild.textContent = row.label
        el.hidden = !!row.hidden
        el.setAttribute('aria-disabled', String(!!row.disabled))
        search.set(row.value, row.textValue)
        return el
      })
      // Normal controlled updates leave the option nodes and their focus alone.
      for (const child of [...list.children]) if (!nodes.includes(child)) child.remove()
      nodes.forEach((node,i) => {
        if (list.children[i] !== node) list.insertBefore(node, list.children[i] || null)
      })
      const config = { ...state, ...callbacks, textValue: node => search.get(node.dataset.value) }
      if (control) control.update(config)
      else register(control = listbox(list, config))
    },
    destroy() { control.destroy() }
  }
}

const describe = o => o ? {
  value: o.value, label: o.label, disabled: !!o.disabled,
  hidden: o.hidden, textValue: o.textValue ?? null,
  linked: o.node.id === o.id && o.node.dataset.value === o.value
} : null

export async function open(mode, { start=null, selected=null, hold=false, implicit=false }={}) {
  const host = parts()
  let rows = items(), api, pending = {}, events = [], keys = [], matches = []
  const state = { value: selected, activeValue: start }
  const capture = key => (value, item) => {
    events.push([key, value, describe(item)])
    if (!hold) pending[key] = value
  }
  const draw = mode === 'remix' ? oracle : candidate
  const ui = await draw(host, { onHighlight:capture('activeValue'), onSelect:capture('value') },
    ref => { api = ref }, implicit ? undefined : 0)
  ui.draw(rows, state)
  await delay()
  const list = host.firstElementChild
  function keydown(event) {
    if (event.target !== list || event.key === 'Shift') return
    keys.push([event.key, event.defaultPrevented])
    // Record the mixin's decision before keeping WebKit on this reference page.
    // The Plasma page has no such guard and must handle the real key itself.
    if (mode === 'remix' && event.key === 'Backspace') event.preventDefault()
  }
  document.addEventListener('keydown', keydown)
  const selectRow = value => rows.find(row => row.value === value)

  function command(action) {
    const { op, key, arg } = action
    if (op === 'change') {
      Object.assign(state, key)
      ui.draw(rows, state)
    } else if (op === 'edit') {
      Object.assign(selectRow(key), arg)
      ui.draw(rows, state)
    } else if (op === 'remove') {
      rows = rows.filter(item => item.value !== key)
      ui.draw(rows, state)
    } else if (op === 'insert') {
      rows.unshift(key)
      ui.draw(rows, state)
    } else if (op === 'empty') {
      rows = []
      ui.draw(rows, state)
    } else if (op === 'match') {
      matches.push(describe(api.matchSearchText(key, arg)))
    } else if (op === 'modified') {
      list.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles:true, cancelable:true, ...arg }))
    } else if (op === 'call') {
      api[key](arg)
    } else throw Error('Unknown list action')
  }

  async function read() {
    if (Object.keys(pending).length) {
      Object.assign(state, pending)
      pending = {}
      ui.draw(rows, state)
    }
    await delay()
    const options = [...list.children]
    const optionsById = new Set(options.map(n => n.id))
    check(optionsById.size === options.length && !optionsById.has(''), 'Missing or duplicate IDs')
    check(api.options.length === options.length, 'Unexpected registration count')
    const active = api.active
    const link = list.getAttribute('aria-activedescendant')
    const expectedLink = mode === 'plasma' && active && !active.hidden ? active.id : null
    check(link === expectedLink, 'Incorrect active descendant relationship')
    const result = {
      role: list.getAttribute('role'), tabIndex: list.tabIndex, label: list.getAttribute('aria-label'),
      focus: document.activeElement === list ? 'list' : document.activeElement.id || 'other',
      scrolled: list.scrollTop > 0,
      active:describe(active), selected:describe(api.selected),
      options:api.options.map(describe),
      elements:options.map(n => [n.dataset.value, n.textContent, n.getAttribute('role'),
        n.getAttribute('aria-selected'), n.getAttribute('aria-disabled'), n.dataset.highlighted,
        n.hidden, document.getElementById(n.id) === n]),
      events, keys, matches
    }
    events = []; keys = []; matches = []
    return result
  }

  async function dispose() {
    const retained = list.firstElementChild
    document.removeEventListener('keydown', keydown)
    ui.destroy()
    await delay()
    if (!list.isConnected) host.append(list)
    if (retained && retained.parentElement !== list) list.append(retained)
    retained?.dispatchEvent(new MouseEvent('mousemove', { bubbles:true }))
    retained?.click()
    const event = new KeyboardEvent('keydown', { bubbles:true, cancelable:true, key:'Home' })
    list.dispatchEvent(event)
    await delay()
    check(!event.defaultPrevented && !events.length, 'Disposed controller still interactive')
    return true
  }
  window.probe = { command, read, dispose }
  return read()
}

// The native extension deliberately has no single-value reference.
export async function lifecycle() {
  const { listbox, mount } = await import('/listbox.js')
  const host = parts()
  const markup = '<div data-plasma-ui="listbox" tabindex="0" aria-label="First">' +
    '<div data-value="a" aria-selected="true">Apple</div><div data-value="b">Berry</div></div>'
  host.innerHTML = markup + markup.replace('First','Second')
  const [first, second] = host.children
  first.setAttribute('aria-multiselectable','true')
  const controls = mount(host)
  const many = controls.get(first), single = controls.get(second)
  check(controls.size === 2 && mount(host).get(first) === many, 'Duplicate controller')
  const ids = [...host.querySelectorAll('[role=option]')].map(n => n.id)
  check(new Set(ids).size === 4 && ids.every(Boolean), 'Option IDs must be unique across lists')
  const histories = []
  many.update({ onSelect(next, item) { histories.push([next.join(),item.value]); next.length = 0 } })
  many.navigateLast(); many.selectActive()
  check(many.value.join() === 'a,b' && single.value === 'a', 'Independent selections')
  many.select('a')
  check(many.selected.length === 1 && many.selected[0].value === 'b', 'Toggle selected option')
  many.select('b')
  check(many.value.length === 0 && histories.length === 3, 'Empty selection')
  many.update({value:['a']})
  many.select('b')
  check(many.value.join() === 'a' && histories.at(-1).join() === 'a,b,b', 'Controlled selection')
  many.update({value:['a','b']})
  check(first.querySelectorAll('[aria-selected=true]').length === 2, 'Accepted selection')

  const send = (list, key, extras={}) => {
    const e = new KeyboardEvent('keydown', { key, bubbles:true, cancelable:true, ...extras })
    list.dispatchEvent(e)
    return e.defaultPrevented
  }
  send(first,'a'); send(second,'b')
  check(many.active.value === 'a' && single.active.value === 'b', 'Shared typeahead state')
  check(!send(second,'Home',{isComposing:true}) && single.active.value === 'b', 'Composing')
  const original = single.active.node
  original.remove()
  single.selectActive()
  check(single.value === 'a', 'Selected a detached option')
  single.update()
  check(!single.active && !second.hasAttribute('aria-activedescendant'), 'Active option removed')

  const fail = fn => {
    try { fn() } catch (e) { if (e instanceof TypeError || e instanceof RangeError) return; throw e }
    throw Error('Expected rejected list configuration')
  }
  fail(() => many.update({multiple:false}))
  fail(() => many.update({value:['b','b']}))
  fail(() => many.update({value:null}))
  fail(() => listbox(second, {value:['b']}))
  const duplicate = first.firstElementChild.cloneNode(true)
  first.append(duplicate)
  fail(() => many.update())
  duplicate.dataset.value = 'c'
  fail(() => many.update())
  duplicate.remove()
  check(many.options.length === 2 && mount(host).get(second) === single, 'Lost a previous owner')
  const large = document.createElement('div')
  for (let i=0; i<1025; i++) {
    const item = document.createElement('div')
    item.dataset.value = String(i)
    large.append(item)
  }
  host.append(large)
  fail(() => listbox(large))
  check(!large.hasAttribute('role'), 'Partially mounted a rejected list')
  large.lastElementChild.remove()
  const full = listbox(large)
  full.navigateLast(); full.selectActive()
  check(full.options.length === 1024 && full.selected.value === '1023', 'Last of 1024 choices')
  full.navigateNext(); full.selectActive()
  check(full.selected.value === '0' && large.querySelectorAll('[aria-selected=true]').length === 1,
    'Wrap from the final option of a full list')
  full.destroy()
  large.remove()

  first.remove()
  many.select('b'); many.navigateLast()
  check(histories.length === 4, 'Detached list emitted events')
  host.append(first)
  const newer = listbox(first, {multiple:true, defaultValue:[]})
  many.destroy(); many.update({value:['a']}); many.select('a')
  first.firstElementChild.click()
  check(histories.length === 4 && newer.value.join() === 'a', 'Stale controller changed replacement')
  check(mount(host).get(first) === newer, 'Stale destroy detached the replacement')
  newer.destroy(); newer.destroy(); single.destroy()
  check(!send(first,'ArrowDown'), 'Stale event handlers survived teardown')
  return true
}
