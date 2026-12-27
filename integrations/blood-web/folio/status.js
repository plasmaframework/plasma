import { cell, nameOf } from './model.js'

// Keep the compiled code, never the instance or the workspace data. A failed
// download can be retried without refreshing the editor.
function stylesheet() {
  if (document.querySelector('link[href="/status.css"]')) return
  return new Promise((resolve, reject) => {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = '/status.css'
    link.onload = resolve
    link.onerror = () => { link.remove(); reject(new Error('Status stylesheet unavailable')) }
    document.head.append(link)
  })
}

let code
function load() {
  if (!code) {
    code = Promise.all([
      import('./blood-dom.js'),
      WebAssembly.compileStreaming(fetch('/components.wasm')),
      stylesheet(),
    ]).catch(error => {
      code = undefined
      throw error
    })
  }
  return code
}

const selections = new Map()
const active = host => host.querySelector('.plasma-filters [aria-pressed=true]')?.dataset.filter

class FolioStatus extends HTMLElement {
  visibleRows(rows) {
    const filter = active(this)
    return filter === undefined ? rows : rows.filter(row => cell(row, this.group) === filter)
  }

  async connectedCallback() {
    const controller = this.controller = new AbortController()
    const { signal } = controller
    const slot = document.createElement('div')
    this.setAttribute('aria-busy', 'true')
    this.textContent = 'Loading status view…'
    try {
      const [{ mountWasm }, module] = await load()
      if (signal.aborted) return
      const state = JSON.stringify({ ...this.props, filter: selections.get(this.key) })
      const app = await mountWasm(module, slot, { entry: 'status', state, signal })
      if (signal.aborted) return app?.close()
      this.app = app
      if (!slot.querySelector('.plasma-status')) throw new Error('Invalid status view')
      this.replaceChildren(slot)
      this.remember()
    } catch {
      if (signal.aborted) return
      this.app?.close()
      this.app = null
      const warning = document.createElement('p')
      warning.setAttribute('role', 'status')
      warning.textContent = 'Status unavailable. Showing the editable table.'
      this.replaceChildren(warning, this.fallback())
    }
    this.removeAttribute('aria-busy')
    this.keys?.(this)
    if (this.restore && document.activeElement === document.body) {
      const { row, label } = this.restore
      const target = row ? this.querySelector('[data-row="' + CSS.escape(row) + '"] [data-link-focus], ' +
        '[data-row="' + CSS.escape(row) + '"] a') : this.querySelector('button[aria-label="' + CSS.escape(label) + '"]')
      const next = target || this.querySelector('button[aria-pressed=true]') ||
        this.closest('.collection').querySelector('.view-tab.selected')
      next?.focus({ preventScroll: true })
    }
    this.restore = null
  }

  remember() {
    const filter = active(this)
    if (filter === undefined) selections.delete(this.key)
    else selections.set(this.key, filter)
  }

  disconnectedCallback() {
    this.controller.abort()
    if (this.app) {
      this.remember()
      this.app.close()
      this.app = null
    }
  }
}

customElements.define('folio-status', FolioStatus)

export function statusView(id, state, rows, group, fallback, keys) {
  const host = document.createElement('folio-status')
  host.style.display = 'block'
  host.style.paddingBlock = '16px'
  host.key = id + '/' + group.id
  host.group = group.id
  host.fallback = fallback
  host.keys = keys
  host.props = {
    label: nameOf(state),
    links: true,
    rows: rows.map(row => ({ id: row.id, title: nameOf(row), status: cell(row, group.id) })),
  }
  // New links added by the reducer also need Folio's linked-block tab stops.
  if (keys) host.addEventListener('click', () => queueMicrotask(() => keys(host)))
  return host
}
