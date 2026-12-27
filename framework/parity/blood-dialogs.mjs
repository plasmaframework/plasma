// Browser-only probes. Each side gets a fresh document and its own module graph.
const byId = id => document.getElementById(id)
const settle = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done())))
const markup = `
  <input id="before">
  <button id="show" aria-haspopup="dialog" aria-controls="edit">Edit</button>
  <button id="other" aria-haspopup="dialog" aria-controls="edit">Also edit</button>
  <button id="off" aria-disabled="true" aria-haspopup="dialog" aria-controls="edit">Unavailable</button>
  <div hidden id="edit-backdrop"></div>
  <section hidden id="edit" aria-labelledby="title" aria-describedby="about">
    <h2 id="title">Editor 葉</h2><p id="about">Edit name</p>
    <input disabled id="skip"><input id="first"><input id="target">
    <button id="ignored" aria-disabled="true" data-close>Disabled</button>
    <button id="close" data-close><span id="icon">Close</span></button>
  </section>
  <input id="after"><div id="live" role="status">Ready</div>`

async function oracle(host, config, focus, listener) {
  const { createElement:h, createRoot } = await import('@remix-run/component')
  const d = await import('@remix-run/ui/dialog')
  const root = createRoot(host)
  function draw() {
    const trigger = (id, text, props={}) => h('button', { id, mix:d.trigger(), ...props }, text)
    root.render(h(d.Context, { ...config },
      h('input', { id:'before' }),
      trigger('show', 'Edit'), trigger('other', 'Also edit'),
      trigger('off', 'Unavailable', { 'aria-disabled':'true' }),
      h('div', { id:'edit-backdrop', mix:d.backdrop() }),
      h(d.SurfaceContext, {},
        h('section', { mix:[d.surface(focus), d.onDialogChange(listener)] },
          h('h2', { mix:d.title() }, 'Editor 葉'), h('p', { mix:d.description() }, 'Edit name'),
          h('input', { disabled:true, id:'skip' }),
          h('input', { id:'first' }), h('input', { id:'target' }),
          h('button', { id:'ignored', 'aria-disabled':'true', mix:d.close() }, 'Disabled'),
          h('button', { id:'close', mix:d.close() }, h('span', { id:'icon' }, 'Close')))),
      h('input', { id:'after' }), h('div', { id:'live', role:'status' }, 'Ready')))
    root.flush()
  }
  draw()
  return { update:draw, destroy:() => root.dispose(), Event:d.DialogChangeEvent }
}

async function candidate(host, config, focus, listener) {
  const d = await import('/dialogs.js')
  host.innerHTML = markup
  const surface = byId('edit')
  const unsubscribe = d.onDialogChange(surface, listener)
  const api = d.dialog(surface, { ...config, ...focus })
  if (surface !== byId('edit')) throw Error('Mounted a copy of the authored surface')
  return {
    update:patch => api.update(patch),
    destroy() { api.destroy(); unsubscribe() },
    Event:d.DialogChangeEvent
  }
}

export async function mount(which, { initial, final, ...settings }) {
  const host = document.querySelector('main')
  let ref, veto = false, rejectClose = false, activeSignal, driver, animation
  const events = []
  const config = {
    ...settings, ref:api => { ref = api },
    onOpenChange(open, e) {
      if (rejectClose && !open) e.preventDefault()
      events.push(['request', open, e.reason, e.defaultPrevented])
    },
    onOpenChangeComplete(open) { events.push(['complete', open]) }
  }
  function listener(e, signal) {
    events.push(['event', e.open, e.reason, e.sourceEvent?.type, e.bubbles,
      e.cancelable, e instanceof driver.Event, e.currentTarget === e.target, activeSignal?.aborted])
    if (veto) e.preventDefault()
    activeSignal = signal
  }
  const resolve = id => id === false ? false : () => byId(id)
  const focus = {}
  if (initial !== undefined) focus.initialFocus = resolve(initial)
  if (final !== undefined) focus.finalFocus = resolve(final)
  driver = await (which === 'remix' ? oracle : candidate)(host, config, focus, listener)
  const panel = () => byId(byId('show').getAttribute('aria-controls'))
  const shade = () => byId('edit-backdrop')
  const outside = document.body.appendChild(document.createElement('aside'))
  outside.setAttribute('aria-hidden', 'false')
  const previous = document.body.appendChild(document.createElement('aside'))
  previous.setAttribute('inert', 'initial')
  previous.setAttribute('aria-hidden', 'true')
  const blocked = node => [node.getAttribute('inert'),node.getAttribute('aria-hidden')]
  const status = node => [node.dataset.state, node.hasAttribute('data-open'),
                          getComputedStyle(node).display !== 'none', node.style.getPropertyValue('--rmx-layer-order')]
  function state() {
    const el = panel()
    const title = byId(el.getAttribute('aria-labelledby'))
    const description = byId(el.getAttribute('aria-describedby'))
    return {
      events:events.splice(0), open:ref.open,
      active:document.activeElement === el ? 'panel' : document.activeElement.id || document.activeElement.tagName,
      triggers:['show','other','off'].map(id => {
        const node = byId(id)
        return [node.getAttribute('aria-controls') === el.id, node.getAttribute('aria-haspopup'),
                node.getAttribute('aria-expanded'), node.dataset.state, node.type]
      }),
      panel:[...status(el), el.getAttribute('role'), el.getAttribute('aria-modal'), el.tabIndex,
             title?.textContent, description?.textContent, byId('close').type],
      backdrop:[...status(shade()), shade().getAttribute('aria-hidden')],
      scroll:getComputedStyle(document.documentElement).overflow,
      background:[blocked(byId('before')), blocked(byId('live')), blocked(outside), blocked(previous)]
    }
  }
  async function step(action) {
    if (typeof action === 'object') {
      Object.assign(config, action)
      driver.update(action)
    } else {
      const [command, id] = action.split(':')
      const node = byId(id)
      switch (command) {
        case 'read': break
        case 'veto': veto = !veto; break
        case 'reject': rejectClose = !rejectClose; break
        case 'focus': node.focus(); break
        case 'click': node.click(); break
        case 'prevent':
          document.addEventListener('click', e => e.preventDefault(), { once:true, capture:true })
          node.click()
          break
        case 'show': ref.show(node ?? undefined); break
        case 'close': ref.close(); break
        case 'remove': node.remove(); break
        case 'repeat':
        case 'composing':
        case 'consumed': {
          const e = new KeyboardEvent('keydown', {
            key:'Escape', bubbles:true, cancelable:true,
            repeat:command === 'repeat', isComposing:command === 'composing'
          })
          if (command === 'consumed') e.preventDefault()
          document.dispatchEvent(e)
          break
        }
        case 'drag':
          panel().dispatchEvent(new PointerEvent('pointerdown', { bubbles:true }))
          shade().dispatchEvent(new PointerEvent('pointerup', { bubbles:true }))
          shade().click()
          break
        case 'alternate':
          shade().dispatchEvent(new MouseEvent('click', { bubbles:true, button:2 }))
          break
        case 'backdrop': shade().click(); break
        case 'insert': outside.after(Object.assign(document.createElement('input'), { id:'later' })); break
        case 'touch':
          node.dispatchEvent(new PointerEvent('click', { bubbles:true, cancelable:true, pointerType:'touch' }))
          break
        case 'empty':
          for (const input of panel().querySelectorAll('button,input')) input.disabled = true
          break
        case 'pause':
        case 'infinite':
          animation = panel().animate([{opacity:1},{opacity:0}], {
            duration:30000, iterations:command === 'infinite' ? Infinity : 1
          })
          animation.pause()
          break
        case 'finish': animation.finish(); break
        case 'cancel': animation.cancel(); break
        default: throw Error('Unknown action ' + action)
      }
    }
    await settle()
    const result = state()
    if (byId('later')) result.background.push(blocked(byId('later')))
    return result
  }
  async function dispose() {
    driver.destroy()
    ref.show()
    await settle()
    return [events.splice(0), activeSignal?.aborted ?? true, document.querySelectorAll('[data-rmx-focus-guard]').length,
      getComputedStyle(document.documentElement).overflow, blocked(outside), blocked(previous)]
  }
  globalThis.probe = { step, dispose }
  return step('read')
}

// The existing Blood controls can enhance a native opener. Does that also
// deliver a cancellable dialog request for applications to veto on Escape?
export async function baseline(which) {
  const host = document.querySelector('main')
  const reasons = []
  const listen = e => {
    reasons.push(e.reason)
    if (!e.open) e.preventDefault()
  }
  let isOpen
  if (which === 'remix') {
    let ref
    await oracle(host, { ref:api => { ref = api } }, {}, listen)
    isOpen = () => ref.open
  } else {
    const { button } = await import('/controls.js')
    host.innerHTML = '<button id="show" type="button">Edit</button><dialog><input id="first"></dialog>'
    const el = host.querySelector('dialog')
    button(byId('show'))
    byId('show').addEventListener('click', () => el.showModal())
    el.addEventListener('rmx:dialog-change', listen)
    isOpen = () => el.open
  }
  await settle()
  byId('show').focus()
  byId('show').click()
  await settle()
  globalThis.readBaseline = async () => { await settle(); return [isOpen(), reasons] }
  return [isOpen(), document.activeElement.id]
}

export async function lifecycle() {
  const { dialog } = await import('/dialogs.js')
  const host = document.querySelector('main')
  host.innerHTML = markup
  const surface = byId('edit')
  const old = dialog(surface)
  old.show()
  const current = dialog(surface)
  old.show()
  old.update({open:true})
  if (old.open || current.open) throw Error('Stale owner was retained')
  byId('show').click()
  await settle()
  if (!current.open || !byId('before').inert) throw Error('Replacement has no modal shield')
  surface.remove()
  await settle()
  if (current.open || byId('before').inert || getComputedStyle(document.documentElement).overflow === 'hidden')
    throw Error('Removing the surface leaked the modal lock')
  if (document.querySelector('[data-rmx-focus-guard]')) throw Error('Removed dialog left focus guards')
  current.destroy()
  current.destroy()
  function invalid(panel) {
    try { dialog(panel) } catch (e) {
      if (e instanceof TypeError) return
      throw e
    }
    throw Error('Mounted an invalid panel')
  }
  invalid(surface)
  const native = document.createElement('dialog')
  native.id = 'native'
  const unnamed = document.createElement('section')
  host.append(native, unnamed)
  invalid(native)
  invalid(unnamed)
  host.append(surface)
  unnamed.id = surface.id
  invalid(surface)
  unnamed.remove()
  const closed = dialog(surface)
  surface.remove()
  closed.show()
  closed.update({open:true})
  await settle()
  if (closed.open || byId('before').inert) throw Error('Detached controller blocked the page')
  closed.destroy()
  return true
}
