// The development fixture runs in a blank document on each side. The reference
// imports the installed public UI modules. The candidate loads only Plasma.
const labels = ['One & two', 'Quiet', '葉']
const pause = async () => {
  await Promise.resolve()
  await new Promise(resolve => requestAnimationFrame(resolve))
}

async function oracle(host, implicit) {
  const { createRoot, createElement: h } = await import('@remix-run/component')
  const [button, toggle, tabs, accordion] = await Promise.all([
    import('@remix-run/ui/button'), import('@remix-run/ui/toggle'),
    import('@remix-run/ui/tabs'), import('@remix-run/ui/accordion')
  ])
  const root = createRoot(host)
  return {
    draw(kind, tag, options) {
      if (kind === 'tabs') {
        root.render(h(tabs.Context, options, h('section', { mix: tabs.root() },
          h('nav', { mix: tabs.list() }, labels.map((name, i) =>
            h('button', { key: name, mix: tabs.tab({ name, disabled: i === 1 }) }, name))),
          labels.map(name => h('article', { key: name, mix: tabs.panel({ name }) }, name)))))
      } else if (kind === 'accordion') {
        root.render(h(accordion.Context, options, h('section', { mix: accordion.root() },
          labels.map((value, i) => h(accordion.ItemContext, { key: value, value, disabled: i === 1 },
            h('article', { mix: accordion.item() },
              h('button', { mix: accordion.trigger(), ...(implicit ? {} : { type: 'button' }) }, value),
              h('aside', { mix: accordion.content() }, value)))))))
      } else {
        const mix = kind === 'button' ? button.button(options) : toggle.toggle(options)
        const attrs = tag === 'a' ? { href: '#target' } : {}
        root.render(h(tag, { mix, ...attrs }, tag === 'input' ? null : 'Press'))
      }
    },
    dispose() { root.dispose() }
  }
}

function markup(kind, tag, implicit, plainDisabled) {
  if (kind === 'tabs' || kind === 'accordion') {
    const tabs = kind === 'tabs'
    const labelsFor = labels.map((name, i) => {
      const disabled = i === 1 ? (plainDisabled ? 'disabled' : 'data-item-disabled disabled') : ''
      const role = tabs ? 'role="tab"' : ''
      const typeAttr = !tabs && implicit ? '' : 'type="button" '
      const button = '<button ' + typeAttr + 'id="t' + i + '" aria-controls="p' + i +
        '" data-key="' + name + '" ' + disabled + ' ' + role + '>' + name + '</button>'
      const type = tabs ? 'article' : 'aside'
      const panelRole = tabs ? 'role="tabpanel"' : ''
      const panel = '<' + type + ' id="p' + i + '" ' + panelRole + ' aria-labelledby="t' + i +
        '">' + name + '</' + type + '>'
      return { button, panel }
    })
    const body = tabs
      ? '<nav role="tablist">' + labelsFor.map(t => t.button).join('') + '</nav>' +
        labelsFor.map(t => t.panel).join('')
      : labelsFor.map(t => '<article>' + t.button + t.panel + '</article>').join('')
    return '<section data-plasma-ui="' + kind + '">' + body + '</section>'
  }
  if (tag === 'input') return '<input type="checkbox">'
  return '<' + tag + (tag === 'a' ? ' href="#target"' : '') + '>Press</' + tag + '>'
}

async function application(host, implicit, plainDisabled) {
  const api = await import('/controls.js')
  let controller
  return {
    draw(kind, tag, options) {
      if (controller) return controller.update(options)
      host.innerHTML = markup(kind, tag, implicit, plainDisabled)
      controller = api[kind](host.firstElementChild, options)
    },
    dispose() { controller?.destroy() }
  }
}

const attr = (el, key) => el.getAttribute(key)
function group(host) {
  const buttons = [...host.querySelectorAll('button')]
  const panels = [...host.querySelectorAll('aside,[role=tabpanel]')]
  return {
    focus: buttons.indexOf(document.activeElement),
    disabled: attr(host.querySelector('nav') ?? host.firstElementChild, 'aria-disabled'),
    buttons: buttons.map((el, index) => [
      el.textContent, el.disabled, el.tabIndex, el.dataset.state, attr(el, 'role'),
      attr(el, 'aria-selected'), attr(el, 'aria-expanded'), attr(el, 'aria-disabled'),
      !!el.id && el.id === attr(panels[index], 'aria-labelledby'),
      !!panels[index].id && panels[index].id === attr(el, 'aria-controls')
    ]),
    panels: panels.map(el => [el.textContent, el.hidden, el.inert, el.dataset.state,
                             attr(el, 'aria-hidden'), attr(el, 'role')])
  }
}

function leaf(el) {
  return {
    role: attr(el, 'role'), type: attr(el, 'type'), tabIndex: el.tabIndex,
    disabled: !!el.disabled, marked: el.hasAttribute('data-disabled'),
    checked: el.checked ?? null, required: !!el.required, readOnly: !!el.readOnly,
    state: el.dataset.state ?? null,
    aria: ['checked', 'disabled', 'readonly', 'required'].map(key => attr(el, 'aria-' + key)),
    submitted: [...new FormData(document.querySelector('form'))]
  }
}

export async function open(which, kind, tag, initial) {
  const log = []
  const host = document.querySelector('main')
  const { implicit, plainDisabled, ...options } = initial
  const view = which === 'remix' ? await oracle(host, implicit) : await application(host, implicit, plainDisabled)
  const callback = { toggle: 'onCheckedChange', tabs: 'onActiveTabChange', accordion: 'onValueChange' }[kind]
  if (callback) options[callback] = value => log.push(['request', value])
  const report = event => log.push([event.type, event.bubbles, event.target === host.firstElementChild,
    event.activeTab, event.previousActiveTab, event.checked, event.value, event.itemValue, event.accordionType])
  if (callback) host.addEventListener('rmx:' + kind + '-change', report)
  if (kind === 'button') host.addEventListener('click', event => {
    event.preventDefault()
    log.push(['click', event.detail, event.shiftKey, event.composed])
  })
  document.querySelector('form').addEventListener('submit', event => {
    event.preventDefault()
    log.push(['submit'])
  })
  view.draw(kind, tag, options)
  await pause()
  const first = host.firstElementChild
  const isGroup = kind === 'tabs' || kind === 'accordion'
  async function read() {
    await pause()
    if (first !== host.firstElementChild) throw Error('Lost the mounted element')
    const state = isGroup ? group(host) : leaf(first)
    return { ...state, log: log.splice(0) }
  }
  window.test = {
    read,
    update(patch) {
      Object.assign(options, patch)
      view.draw(kind, tag, { ...options })
      return read()
    },
    dispose() {
      view.dispose()
      first.remove()
      const target = isGroup ? [...first.querySelectorAll('button')].at(-1) : first
      target.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }))
      target.click()
      return log.splice(0)
    }
  }
  return read()
}
// Plasma exposes DOM controllers directly. Check ownership and listener
// cleanup separately from the pinned interaction comparison.
export async function lifecycle() {
  const ui = await import('/controls.js')
  function check(test, detail) {
    if (!test) throw Error(detail)
  }
  const host = document.querySelector('main')
  host.innerHTML = '<input type="checkbox" name="news" data-plasma-ui="toggle">' +
    '<span data-plasma-ui="button">Send</span>' + markup('tabs', '', false, true)
  const [input, button, tabs] = host.children
  // An edit between document load and the module resolving is intentional.
  input.checked = true
  const widgets = ui.mount(host)
  check(widgets.size === 3 && ui.mount(host).get(input) === widgets.get(input), 'duplicate mount')
  check(input.checked && input.dataset.state === 'checked', 'lost the first edit')
  const calls = []
  const owner = new AbortController()
  ui.onToggleChange(host, (event, signal) => {
    calls.push(event.checked)
    signal.addEventListener('abort', () => calls.push(signal.reason.name))
  }, { signal: owner.signal })
  input.click()
  input.click()
  owner.abort()
  input.click()
  check(JSON.stringify(calls) === '[false,"EventReentry",true,"AbortError"]', 'overlapping subscriptions')
  let ref
  const replacement = ui.toggle(input, { inputRef: (_, signal) => { ref = signal } })
  widgets.get(input).update({ disabled: true })
  check(!input.disabled && !ref.aborted, 'stale owner retained the input')
  replacement.destroy()
  replacement.destroy()
  check(ref.aborted, 'input ref after destroy')

  let clicks = 0
  button.addEventListener('click', () => { clicks++ })
  const key = type => button.dispatchEvent(new KeyboardEvent(type, { key: ' ', bubbles: true, cancelable: true }))
  key('keydown')
  widgets.get(button).update({ disabled: true })
  widgets.get(button).update({ disabled: false })
  key('keyup')
  check(clicks === 0, 'Space remained armed across disable')
  key('keydown')
  key('keyup')
  check(clicks === 1, 'Space activation')
  widgets.get(button).destroy()
  key('keydown')
  key('keyup')
  check(clicks === 1, 'button listener remained attached')

  const panel = tabs.querySelector('article')
  const holder = document.createElement('div')
  holder.innerHTML = markup('accordion', '', false, false)
  const nested = holder.firstElementChild
  for (const [i, trigger] of [...nested.querySelectorAll('button')].entries()) {
    trigger.id = 'inner-t' + i
    trigger.setAttribute('aria-controls', 'inner-p' + i)
    const region = nested.querySelectorAll('aside')[i]
    region.id = 'inner-p' + i
    region.setAttribute('aria-labelledby', trigger.id)
  }
  panel.append(nested)
  const inner = ui.accordion(nested)
  nested.querySelector('button').click()
  await pause()
  check(nested.querySelector('button').getAttribute('aria-expanded') === 'true' &&
    !panel.hidden && tabs.querySelector('nav button').dataset.state === 'active', 'nested ownership')
  // New controls are discovered without remounting or duplicating listeners.
  const more = document.createElement('button')
  more.type = 'button'
  more.dataset.key = 'More'
  more.setAttribute('aria-controls', 'more')
  const body = document.createElement('article')
  body.id = 'more'
  body.role = 'tabpanel'
  tabs.querySelector('nav').append(more)
  tabs.append(body)
  await pause()
  check(body.hidden && more.tabIndex === -1, 'late control discovery')
  more.click()
  check(!body.hidden && more.tabIndex === 0 && panel.hidden, 'late control activation')
  widgets.get(tabs).destroy()
  inner.destroy()
  tabs.querySelector('nav button').click()
  check(!body.hidden, 'tab listener remained attached')
  host.replaceChildren()
  return true
}
