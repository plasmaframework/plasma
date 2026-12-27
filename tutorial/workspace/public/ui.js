import { address, asset, send } from './transport.js'
import { iconOf, nameOf, pageUrl, emoji } from './model.js'
import { menu as commandMenu, popover } from './menus.js'
import { select } from './choices.js'
import { createToastManager, toastRegion, tooltip, tooltipGroup } from './notices.js'

export const $ = (selector, host = document) => host.querySelector(selector)
export const $$ = (selector, host = document) => [...host.querySelectorAll(selector)]
export const small = () => matchMedia('(max-width: 800px)').matches
export const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl '
export function el(tag, props, ...children) {
  const node = document.createElement(tag)
  if (typeof props === 'string') node.className = props
  else if (props) for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue
    if (key === 'class') node.className = value
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value)
    else if (key === 'href' && typeof value === 'string' && value.startsWith('/p/')) node.setAttribute(key, address(value))
    else node.setAttribute(key, value === true ? '' : String(value))
  }
  node.append(...children.flat().filter(child => child !== undefined && child !== null && child !== false))
  return node
}

export function svg(name, size = 18) {
  const ns = 'http://www.w3.org/2000/svg'
  const node = document.createElementNS(ns, 'svg')
  for (const [key, value] of Object.entries({
    width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': 'true', class: 'icon',
    'stroke-linecap': 'round', 'stroke-linejoin': 'round', stroke: 'currentColor',
    'stroke-width': 1.8, fill: 'none',
  })) node.setAttribute(key, value)
  const use = document.createElementNS(ns, 'use')
  use.setAttribute('href', asset('symbols.svg') + '#' + name)
  node.append(use)
  return node
}

const colours = {
  compass: 'blue', layers: 'blue', 'notebook-pen': 'orange', sailboat: 'blue',
  palette: 'violet', 'panels-top-left': 'violet', package: 'orange', 'pen-tool': 'blue',
  'book-open': 'green', 'list-checks': 'green', 'columns-3': 'blue', lightbulb: 'orange',
  'swatch-book': 'rose', 'calendar-days': 'orange', leaf: 'green', heart: 'rose',
}
export function pageIcon(page, size = 18) {
  const symbol = page?.icon?.startsWith('emoji-') && page.icon.slice(6)
  if (symbol && Object.hasOwn(emoji, symbol)) {
    const icon = el('span', { class: 'page-icon emoji', 'aria-hidden': 'true' }, emoji[symbol])
    icon.style.fontSize = size + 'px'
    return icon
  }
  const name = iconOf(page)
  const colour = Object.hasOwn(colours, name) ? colours[name] : 'ink'
  return el('span', 'page-icon ' + colour, svg(name, size))
}
export function pageLink(page, cls = '') {
  return el('a', { class: 'page-link ' + cls, href: pageUrl(page.id) },
    pageIcon(page), el('span', 'ellipsis', nameOf(page)))
}
export function avatar(name, size = 22) {
  const initials = name.trim().split(/\s+/u).slice(0, 2).map(word => [...word][0]).join('').toUpperCase()
  const node = el('span', { class: 'avatar tone-' + (name.codePointAt(0) % 6), 'aria-hidden': 'true' }, initials)
  node.style.setProperty('--size', size + 'px')
  return node
}

export function dateTime(ms) {
  return new Intl.DateTimeFormat('en-AU', { dateStyle: 'medium', timeStyle: 'short' }).format(ms)
}
export function dateOnly(value) {
  if (!/^\d{4}-\d\d-\d\d$/.test(value)) return value
  const parsed = new Date(value + 'T12:00:00')
  return Number.isNaN(parsed.getTime()) ? value :
    new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }).format(parsed)
}

const regions = new WeakMap()

function noticeManager(host) {
  if (regions.has(host)) return regions.get(host)
  const manager = createToastManager()
  const region = toastRegion(host, {
    manager, label: 'Notifications', limit: 1, inlineAnnouncements: true,
    render({ title, data: { type, follow } }) {
      const dismiss = btn('x', 'Dismiss')
      dismiss.dataset.toastClose = ''
      return el('div', 'notice ' + type, svg(type === 'error' ? 'circle-alert' : 'check', 17),
        el('span', { 'data-toast-title': '' }, title), follow, dismiss)
    },
  })
  regions.set(host, manager)
  const dialog = host.closest('dialog')
  dialog?.addEventListener('close', () => {
    region.dispose()
    manager.closeAll()
    regions.delete(host)
    host.remove()
  }, { once: true })
  return manager
}

export function toast(text, type = '', follow) {
  const box = $$('dialog[open]').at(-1)
  let host = box ? $('.dialog-notices', box) : $('#notices')
  if (!host) {
    host = el('div', 'dialog-notices')
    box.append(host)
  }
  noticeManager(host).add({
    id: 'folio', title: String(text), timeout: type === 'error' || follow ? 8500 : 3200,
    data: { type, follow },
  })
}

export function toolbarHints(bar) {
  const group = tooltipGroup({ delay: 550, closeDelay: 80, timeout: 350 })
  const handles = $$('button[title]', bar).map(trigger => {
    const popup = el('div', { class: 'bar-hint', hidden: true }, trigger.title)
    trigger.removeAttribute('title')
    document.body.append(popup)
    const hint = tooltip(trigger, popup, { group, side: 'bottom', offset: 7 })
    return () => { hint.dispose(); popup.remove() }
  })
  return () => { for (const stop of handles) stop() }
}

export function guard(fn) {
  return (...args) => {
    try { return Promise.resolve(fn(...args)).catch(report) }
    catch (error) { report(error) }
  }
}
function report(error) {
  if (error?.name === 'AbortError') return
  toast(error?.message || 'Something went wrong. Try again.', 'error')
}

export function btn(icon, label, fn, cls = '', text = '') {
  return el('button', { type: 'button', class: (text ? 'btn ' : 'ib ') + cls,
    'aria-label': label, title: text === label ? undefined : label, onclick: fn && guard(fn) },
  icon && svg(icon, 17), text || undefined)
}
export const action = (label, fn, cls = '') => btn('', label, fn, cls, label)
export function item(icon, label, fn, hint = '', cls = '') {
  return el('button', { type: 'button', class: 'item ' + cls, 'data-label': label, onclick: guard(event => {
    const button = event.currentTarget
    if (active?.box.contains(button)) closeMenu(active.portal)
    return fn(event, button)
  }) }, icon && svg(icon, 17), el('span', 'ellipsis', label), hint && el('span', 'item-end', hint))
}
export const separator = () => el('hr', 'separator')
export const section = text => el('div', 'group-label', text)
export const field = (label, input, note) => el('label', 'field', el('span', '', label), input,
  note && el('small', '', note))
export function kvSelect(label, values, selected) {
  return el('select', { 'aria-label': label }, Object.entries(values).map(([value, name]) =>
    el('option', { value, selected: value === selected }, name)))
}

export function place(box, anchor, { align = 'left', offset = 6, above = false } = {}) {
  const rect = typeof anchor.getBoundingClientRect === 'function' ? anchor.getBoundingClientRect() : anchor
  const margin = 9
  const width = document.documentElement.clientWidth
  const height = window.visualViewport?.height || window.innerHeight
  const topEdge = window.visualViewport?.offsetTop || 0
  box.style.maxHeight = ''
  const bottom = height + topEdge - rect.bottom - offset - margin
  const top = rect.top - topEdge - offset - margin
  const flip = (above && (top >= box.offsetHeight || top > bottom)) ||
    (box.offsetHeight > bottom && top > bottom && !above)
  box.style.maxHeight = Math.max(84, Math.min(box.offsetHeight + 2, flip ? top : bottom)) + 'px'
  const x = align === 'right' ? rect.right - box.offsetWidth :
    align === 'centre' ? (rect.right + rect.left - box.offsetWidth) / 2 : rect.left
  const y = flip ? rect.top - box.offsetHeight - offset : rect.bottom + offset
  box.style.left = Math.round(Math.max(margin, Math.min(x, width - box.offsetWidth - margin))) + 'px'
  box.style.top = Math.round(Math.max(topEdge + margin, y)) + 'px'
  return rect
}

let active
export function closeMenu(focus = false) {
  if (!active) return
  const { box, anchor, dismiss, handle, redraw, watcher, form } = active
  active = undefined
  watcher?.disconnect()
  handle.dispose()
  box.remove()
  dismiss?.()
  if (focus && anchor.isConnected) {
    anchor.focus({ preventScroll: true })
    if (form) reveal(anchor)
  }
  if (anchor.isConnected) redraw?.()
}

// A live update can replace a whole view, including the popup's owner.
// Keep an editor alive until dismissal, coalescing updates to the newest view.
export function redrawAfterMenu(host, draw) {
  if (active?.anchor instanceof Element && host.contains(active.anchor)) {
    if (active.form) {
      active.redraw = draw
      return
    }
    closeMenu(active.box.contains(document.activeElement))
  }
  draw()
}

export function menu(anchor, content, options = {}) {
  closeMenu()
  const box = el('div', { class: 'menu popup ' + (options.cls || ''), role: 'group',
    'aria-label': options.label || 'Actions' }, content)
  const outlet = $$('dialog[open]').at(-1) || document.body
  // The portal's declaration marker belongs next to the trigger. This keeps
  // Tab in the local toolbar even though the surface floats above the editor.
  const portal = options.portal && anchor instanceof Element
  if (portal) anchor.after(box)
  else outlet.append(box)
  // Keep an in-progress edit mounted. The popover follows its trigger as
  // the table scrolls or the on-screen keyboard changes the visual viewport.
  const form = !!(portal && box.querySelector('form'))
  const config = {
    anchor, manual: true, position: form, lockScroll: false,
    placement: options.align === 'right' ? 'bottom-end' : 'bottom-start', offset: 6,
    stopOutsideClickPropagation: false, closeOnFocusOut: true,
    onClose(change) { if (active?.box === box) closeMenu(form && change?.reason === 'escape-key') },
  }
  if (portal) config.portal = outlet
  let handle
  try {
    if (options.choices) handle = select(anchor, box, { ...config, ...options.choices })
    else if (options.commands) handle = commandMenu(box, config)
    else handle = popover(box, { ...config, initialFocus: options.focus ||
      $('input,select,textarea,button:not(:disabled),a[href]', box) })
    const panel = { box, anchor, dismiss: options.dismiss, handle, portal, form }
    active = panel
    fitForm()
    // A collaborator can remove a linked database or its parent block
    // outright. The panel lives outside that subtree and needs releasing.
    if (anchor instanceof Element) {
      panel.watcher = new MutationObserver(() => {
        if (active?.box === box && (!anchor.isConnected || !box.isConnected)) closeMenu()
      })
      panel.watcher.observe(document.body, { childList: true, subtree: true })
    }
    if (options.commands) handle.open({ strategy: options.strategy })
    else handle.open()
    if (!form) panel.bounds = place(box, anchor, options)
    return box
  } catch (error) {
    if (active?.box === box) closeMenu()
    else box.remove()
    throw error
  }
}
document.addEventListener('scroll', event => {
  // Focusing a cell can queue a scroll event before the menu opens. Only
  // dismiss if the trigger has actually moved since we placed the panel.
  if (active?.bounds && active.anchor instanceof Element && event.target instanceof Element &&
    event.target.contains(active.anchor) && !active.box.contains(event.target)) {
    const { top, left } = active.anchor.getBoundingClientRect()
    if (top !== active.bounds.top || left !== active.bounds.left) closeMenu()
  }
}, true)
function reveal(anchor) {
  anchor.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

function fitForm() {
  const view = window.visualViewport
  if (!active?.form || !view) return
  // Keep the popover's 16px edge clearance even on a short visible viewport.
  active.box.style.maxHeight = Math.max(0, view.height - 32) + 'px'
  active.box.style.maxWidth = Math.max(0, view.width - 32) + 'px'
}

window.visualViewport?.addEventListener('resize', fitForm)
window.addEventListener('resize', () => {
  if (active?.form) reveal(active.anchor)
  else if (active) closeMenu(active.box.contains(document.activeElement))
})

export function dialog(heading, { cls = '', label = heading, onClose } = {}) {
  closeMenu()
  const box = el('dialog', { class: 'modal ' + cls, 'aria-label': label })
  const body = el('div', 'modal-body')
  const close = value => { if (box.open) box.close(value) }
  if (heading) box.append(el('div', 'modal-top', el('h2', '', heading), btn('x', 'Close', () => close())))
  box.append(body)
  document.body.append(box)
  box.onclose = () => {
    if (active && box.contains(active.box)) closeMenu()
    box.remove()
    onClose?.(box.returnValue)
  }
  box.onclick = event => {
    if (event.target !== box) return
    const rect = box.getBoundingClientRect()
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close()
  }
  box.showModal()
  return { box, body, close }
}

export function ask(heading, label, value = '', { submit = 'Save', placeholder = '', validate, note } = {}) {
  return new Promise(resolve => {
    let answer = null
    const { body, close } = dialog(heading, { cls: 'compact', onClose: () => resolve(answer) })
    const input = el('input', { type: 'text', value, placeholder, autocomplete: 'off' })
    const form = el('form', '', field(label, input, note), el('div', 'buttons',
      action('Cancel', () => close()), el('button', { type: 'submit', class: 'btn primary' }, submit)))
    form.onsubmit = event => {
      event.preventDefault()
      const error = validate?.(input.value)
      if (error) { toast(error, 'error'); input.focus(); return }
      answer = input.value
      close()
    }
    body.append(form)
    input.select()
    input.focus()
  })
}
export function confirmChoice(heading, message, submit, danger = false) {
  return new Promise(resolve => {
    const { body, close } = dialog(heading, { cls: 'compact', onClose: answer => resolve(answer === 'yes') })
    const cancel = action('Cancel', () => close())
    body.append(el('p', 'muted', message), el('div', 'buttons', cancel,
      action(submit, () => close('yes'), danger ? 'danger-fill' : 'primary')))
    cancel.focus()
  })
}

let workspace, onWorkspaceChanged
export function bindWorkspace(space, onChange) {
  workspace = space
  onWorkspaceChanged = onChange
}

export async function request(path, { body, name = 'Guest', signal, onHeaders } = {}) {
  const headers = {}
  if (workspace) headers['X-Folio-Space'] = workspace
  const options = { cache: 'no-store', redirect: 'error', signal: signal || AbortSignal.timeout(20000), headers }
  if (body !== undefined) {
    options.method = 'POST'
    headers['X-Folio'] = '1'
    headers['X-Folio-Name'] = encodeURIComponent(name)
    if (body instanceof FormData) options.body = body
    else {
      headers['Content-Type'] = 'application/json'
      options.body = JSON.stringify(body)
    }
  }
  let response
  try { response = await send(path, options) }
  catch (err) {
    if (err.name === 'AbortError') throw err
    throw new Error('Folio can’t reach this workspace. Check your connection and try again.')
  }
  if (response.status === 412 && workspace) onWorkspaceChanged?.()
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) {
    const error = new Error(data?.error || (response.status === 409 ?
      'This changed in another window. Check the latest version and try again.' : 'Couldn’t complete that request.'))
    error.status = response.status
    error.data = data
    throw error
  }
  onHeaders?.(response.headers)
  return data
}

export async function copyText(value, message = 'Link copied') {
  try {
    await navigator.clipboard.writeText(value)
    toast(message)
  } catch {
    // Clipboard access can be unavailable over HTTP, including a phone preview.
    const { body, close } = dialog('Copy link', { cls: 'compact' })
    const field = el('textarea', { rows: 3, 'aria-label': 'Page link', readonly: true }, value)
    body.append(field, el('div', 'buttons', action('Done', () => close(), 'primary')))
    field.focus()
    field.select()
  }
}
export function download(filename, data, mime) {
  const url = URL.createObjectURL(new Blob([data], { type: mime }))
  const link = el('a', { href: url, download: filename.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_'), hidden: true })
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}

export function pickFile(accept) {
  return new Promise(resolve => {
    const input = el('input', { type: 'file', accept })
    input.onchange = () => resolve(input.files[0] || null)
    input.oncancel = () => resolve(null)
    input.click()
  })
}
export const imageTypes = 'image/png,image/jpeg,image/webp'
export async function upload(file, name) {
  if (!file) return null
  if (!imageTypes.split(',').includes(file.type) || !file.size || file.size > 4194304)
    throw new Error('Choose a PNG, JPEG or WebP image up to 4 MiB.')
  const image = new Image()
  image.src = URL.createObjectURL(file)
  try { await image.decode() }
  catch { throw new Error('This image could not be opened.') }
  finally { URL.revokeObjectURL(image.src) }
  const { naturalWidth: w, naturalHeight: h } = image
  if (w > 8192 || h > 8192 || w * h > 24000000) throw new Error('Choose a smaller image, up to 24 megapixels.')
  const form = new FormData()
  form.set('file', file, 'upload.' + file.type.split('/')[1])
  return (await request('/api/media', { name, body: form })).id
}
