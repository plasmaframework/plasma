import { address, asset, sharing } from './transport.js'
import { $, $$, el, svg, btn, action, item, menu, closeMenu, dialog, section, field, separator, kvSelect,
  pageIcon, pageLink, dateTime, avatar, ask, confirmChoice, guard, toast, copyText, download, pickFile,
  upload, imageTypes, request, mod } from './ui.js'
import { key, bytes, page, clone, nameOf, icons, emoji, templates, covers, coverUrl, imageUrl, pageId, pageUrl,
  safeLink, plain } from './model.js'
import { autocomplete, combobox } from './choices.js'
import { rowsFor } from './tables.js'

const pagePath = id => '/api/pages/' + id
const wholeLink = id => new URL(address(pageUrl(id)), location.origin).href
const checkTitle = title => bytes(title) > 240 ? 'Keep the title under 240 bytes.' : null
const titleWith = (title, suffix) => {
  let short = title.trim()
  while (bytes(short + suffix) > 240) short = [...short].slice(0, -1).join('')
  return short + suffix
}
function pageInfo(app, p) {
  return app.index.ancestors(p.id).map(nameOf).join(' / ') || app.prefs.spaceName
}
function pageResult(app, p, onClick, excerpt) {
  return el('button', { type: 'button', class: 'item page-result', 'data-value': p.id,
    'data-label': nameOf(p), onclick: guard(onClick) },
    pageIcon(p, 20), el('span', 'words', el('strong', 'ellipsis', nameOf(p)),
      el('small', 'ellipsis', excerpt || pageInfo(app, p))))
}
// Preserve the browser's search editing keys. The dialog hint promises that
// Escape dismisses the whole picker, including when a phrase is present.
function pagePicker(controller, input, list, close) {
  const picker = controller(input, list, { inline: true, activate: true })
  input.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault()
      close()
    }
  })
  return picker
}

export function search(app, recent = false) {
  let timer, pending, sequence = 0
  const { body, close } = dialog('', {
    cls: 'omnibox', label: recent ? 'Recently edited' : 'Search pages',
    onClose: () => { ++sequence; clearTimeout(timer); pending?.abort(); picker.dispose() },
  })
  const input = el('input', { placeholder: 'Search pages and content…', 'aria-label': 'Search pages and content',
    type: 'search', autocomplete: 'off' })
  const list = el('div', { class: 'result-list', 'aria-label': 'Page results' })
  const result = (p, text) => pageResult(app, p, () => { close(); return app.go(p.id) }, text)
  const display = (title, rows, preserveHighlight = false) => {
    list.replaceChildren(section(title), ...rows)
    if (!preserveHighlight) list.scrollTop = 0
    picker.refresh({ preserveHighlight })
    if (!rows.length) list.append(el('p', 'quiet', input.value ? 'No matching pages' : 'No pages yet'))
  }
  const showRecent = () => {
    if (recent) display('Recently edited', [...app.index.pages].sort((a,b) => b.updated - a.updated)
      .slice(0, 50).map(p => result(p, p.author + ' · ' + dateTime(p.updated))))
    else display('Jump to a page', [...new Set([...app.prefs.recents, ...app.index.pages.map(p => p.id)])]
      .filter(app.index.visible).slice(0, 20).map(id => result(app.index.find(id))))
  }
  input.oninput = () => {
    const id = ++sequence
    clearTimeout(timer)
    pending?.abort()
    const query = input.value.trim()
    if (!query) { showRecent(); return }
    if (bytes(query) > 256) {
      list.replaceChildren(el('p', 'quiet', 'Use a shorter phrase.'))
      picker.refresh()
      return
    }
    const titles = app.index.pages.filter(p => nameOf(p).toLocaleLowerCase().includes(query.toLocaleLowerCase()))
    display('Matching titles', titles.map(p => result(p)))
    timer = setTimeout(guard(async () => {
      pending = new AbortController()
      const hits = await request('/api/search?q=' + encodeURIComponent(query), { signal: pending.signal })
      if (sequence !== id || !list.isConnected) return
      const ids = new Set(titles.map(p => p.id))
      const extra = hits.filter(h => app.index.visible(h.id) && !ids.has(h.id))
      display('Search results', [...titles.map(p => result(p)),
        ...extra.map(h => result(app.index.find(h.id), h.snippet.replace(/\s+/g, ' ').trim()))], true)
    }), 130)
  }
  body.append(el('div', 'search-line', svg('search', 20), input, btn('x', 'Close', () => close())), list,
    el('div', 'search-hint', '↑ ↓  Choose', '   ↵  Open', '   Esc  Close'))
  const picker = pagePicker(autocomplete, input, list, close)
  showRecent()
  input.focus()
}

export function choosePage(app, { heading = 'Choose a page', filter = () => true, root = false } = {}) {
  return new Promise(resolve => {
    let value = null
    const { body, close } = dialog(heading, {
      cls: 'page-selector', onClose: () => { picker.dispose(); resolve(value) },
    })
    const input = el('input', { type: 'search', placeholder: 'Find a page…', 'aria-label': 'Find a page' })
    const list = el('div', { class: 'result-list', 'aria-label': 'Page results' })
    const select = id => { value = id; close() }
    const pages = app.index.pages.filter(filter)
    input.oninput = () => {
      list.scrollTop = 0
      const term = input.value.trim().toLocaleLowerCase()
      list.replaceChildren()
      if (root && !term) {
        const home = item('house', 'Workspace level', () => select(''))
        home.dataset.value = ''
        list.append(home)
      }
      for (const p of pages) if (nameOf(p).toLocaleLowerCase().includes(term))
        list.append(pageResult(app, p, () => select(p.id)))
      picker.refresh()
      if (!list.children.length) list.append(el('p', 'quiet', term ? 'No matching pages' : 'No eligible pages yet'))
    }
    body.append(input, list)
    const picker = pagePicker(combobox, input, list, close)
    input.oninput()
    input.focus()
  })
}

export function link(app, href = '') {
  return new Promise(resolve => {
    let answer = null
    const { body, close } = dialog('Link', { cls: 'compact', onClose: () => resolve(answer) })
    const input = el('input', { value: href, placeholder: 'https://…', autocomplete: 'off' })
    const select = value => { answer = value; close() }
    const form = el('form', '', field('Web address or email link', input),
      item('file-text', 'Choose a page', async () => {
        const id = await choosePage(app)
        if (id) select(pageUrl(id))
      }), el('div', 'buttons',
        href && action('Remove link', () => select(''), 'danger push-left'),
        action('Cancel', () => close()), el('button', { type: 'submit', class: 'btn primary' }, 'Apply link')))
    form.onsubmit = event => {
      event.preventDefault()
      const href = safeLink(input.value)
      if (!href) { toast('Use an http, https or mailto address, or choose a local page.', 'error'); return }
      select(href)
    }
    body.append(form)
    input.focus()
    input.select()
  })
}

export function chooseTemplate(app, parent = '') {
  const { body, close } = dialog('Templates')
  const cards = templates.map(t => el('button', { type: 'button', class: 'template',
    onclick: guard(async event => {
      const button = event.currentTarget
      button.disabled = true
      try {
        const state = t.make()
        const id = await app.create({ ...state, parent }, { open: false })
        close()
        await app.go(id, { focusTitle: true })
      } finally { button.disabled = false }
    }) }, pageIcon(t, 25), el('strong', '', t.name), el('small', '', t.description)))
  body.append(el('div', 'template-grid', cards))
}

export async function newDatabase(app, parent = '', open = true) {
  const title = await ask('New database', 'Name', 'Projects', { validate: checkTitle, submit: 'Create' })
  if (title === null) return null
  const state = templates[1].make()
  return app.create({ ...state, title, parent }, { open })
}
export const selectImage = async app => upload(await pickFile(imageTypes), app.prefs.name)

export function iconMenu(app, anchor) {
  const id = app.id
  const grid = el('div', 'icon-grid')
  let pictorial = app.state.icon.startsWith('emoji-')
  const tabs = el('div', 'icon-tabs', ['Icons', 'Emoji'].map((label, i) => action(label, () => {
    pictorial = i === 1
    input.value = ''
    input.oninput()
    input.focus()
  })))
  const input = el('input', { type: 'search', placeholder: 'Find an icon…', 'aria-label': 'Find an icon' })
  function set(icon) {
    closeMenu()
    if (id === app.id) app.update({ icon })
  }
  input.oninput = () => {
    const match = input.value.trim().toLowerCase().replace(/\s+/g, '-')
    ;[...tabs.children].forEach((tab, i) => tab.setAttribute('aria-pressed', String(i === Number(pictorial))))
    const symbols = pictorial ? Object.keys(emoji) : icons
    grid.replaceChildren(...symbols.filter(i => i.includes(match)).map(i => {
      const key = pictorial ? 'emoji-' + i : i
      const button = btn('', i.replaceAll('-', ' '), () => set(key), app.state.icon === key ? 'active' : '')
      button.append(pageIcon({ icon: key }, 20))
      return button
    }))
    if (!grid.children.length) grid.append(el('p', 'quiet', 'No icons found'))
  }
  input.oninput()
  menu(anchor, [tabs, input, grid, app.state.icon && item('x', 'Remove icon', () => set(''))],
    { cls: 'picker', label: 'Page icon' })
}
export function coverMenu(app, anchor) {
  const id = app.id
  function set(cover) {
    closeMenu()
    if (id === app.id) app.update({ cover })
  }
  const grid = el('div', 'cover-grid', Object.entries(covers).map(([key, label]) =>
    el('button', { type: 'button', onclick: () => set(key), 'aria-label': label },
      el('img', { src: coverUrl(key), alt: label }), el('span', '', label))))
  menu(anchor, [section('Covers'), grid, item('upload', 'Upload image', async () => {
    const key = await selectImage(app)
    if (key) set(key)
  }), app.state.cover && item('x', 'Remove cover', () => set(''))],
  { cls: 'cover-picker', align: app.state.cover ? 'right' : 'left', label: 'Page cover' })
}
export function settings(app) {
  const { body, close } = dialog('Settings', { cls: 'compact' })
  const name = el('input', { value: app.prefs.name, required: true, autocomplete: 'name' })
  if (app.member) name.readOnly = true
  const workspace = el('input', { value: app.prefs.spaceName, required: true })
  const theme = kvSelect('Appearance', { light: 'Light', dark: 'Dark', system: 'Follow device' }, app.prefs.theme)
  const form = el('form', '', field('Display name', name, app.member
    ? 'Your workspace owner sets this name. Access level · ' + app.member.role
    : 'Shown beside your comments and edits. Anyone here can choose a name.'),
    field('Workspace label', workspace, app.member
      ? 'Preferences last until you close or reload this tab.'
      : 'Saved in this browser, along with favourites and view settings.'),
    field('Appearance', theme), separator(),
    item('keyboard', 'Keyboard shortcuts', () => shortcuts()),
    app.member?.role === 'admin' && el('a', { href: '/admin', class: 'item', target: '_blank', rel: 'noopener' }, 'Workspace access'),
    app.member?.recovery && el('a', { href: '/recovery', class: 'item', target: '_blank', rel: 'noopener' }, 'Account recovery'),
    app.member ? item('lock', 'Sign out', () => { close(); return app.signOut() })
      : item('history', 'Recover local drafts', () => recovery(app)),
    el('div', 'buttons', action('Cancel', () => close()), el('button', { type: 'submit', class: 'btn primary' }, 'Save settings')))
  form.onsubmit = guard(async event => {
    event.preventDefault()
    const values = [name.value.trim(), workspace.value.trim()]
    if (values.some(v => !v || bytes(v) > 120)) throw new Error('Use names of up to 120 bytes.')
    if (await app.profile({ name: values[0], spaceName: values[1], theme: theme.value })) {
      close()
      toast('Settings saved')
    } else throw new Error('Save the current page before changing your profile.')
  })
  body.append(form, el('div', 'about', el('img', { src: asset('folio.svg'), width: 21, height: 21, alt: '' }),
    el('span', '', 'Folio · Built with Plasma'), el('a', { href: asset('third-party.txt'), target: '_blank', rel: 'noopener' }, 'Licences')))
}
function shortcuts() {
  const { body } = dialog('Keyboard shortcuts', { cls: 'compact' })
  for (const [keys, description] of [
    [mod + 'K', 'Search or link selected text'], [mod + 'S', 'Save now'], [mod + '\\', 'Toggle sidebar'],
    ['/', 'Insert a block'], ['@', 'Mention a page'], ['Tab', 'Indent a block'], ['Shift Tab', 'Outdent a block'],
    [mod + 'D', 'Duplicate a block'], [mod + 'Enter', 'Complete a task or fold a toggle'],
    [mod + 'Shift M', 'Comment on text'], [mod + 'B / I / U', 'Bold, italic or underline'],
    [mod + 'Z', 'Undo'], [mod + 'Shift Z', 'Redo'], ['Shift Enter', 'Insert a line break'],
  ]) body.append(el('div', 'shortcut', description, el('kbd', '', keys)))
}

export function share(app) {
  const { body, close } = dialog('Share page', { cls: 'compact' })
  const url = wholeLink(app.id)
  const input = el('input', { readonly: true, value: url, 'aria-label': 'Page link', onclick: () => input.select() })
  body.append(pageLink({ ...app.state, id: app.id }, 'share-page'), el('p', 'muted', sharing),
  input, el('div', 'buttons', navigator.share && action('Share…', () => navigator.share({ url, title: nameOf(app.state) })),
    btn('link', 'Copy link', () => { close(); return copyText(url) }, 'primary', 'Copy link')))
}

// The sidebar index can lag a successful save. Use the active draft’s
// acknowledged values and pin the revision before asking for confirmation.
async function savedPage(app, id) {
  if (id !== app.id || !app.session) return app.index.find(id)
  const session = app.session
  if (!await app.flush() || app.session !== session)
    throw new Error('Save or resolve your changes before continuing.')
  return { ...app.state, revision: app.revision }
}

export function more(app, anchor, id) {
  const p = app.index.find(id)
  if (!p) return
  const active = id === app.id && app.state
  const title = nameOf(active || p)
  const starred = app.prefs.stars.includes(id)
  const contents = []
  if (active) {
    const fonts = el('div', 'fonts', ['sans', 'serif', 'mono'].map((font, i) =>
      el('button', { type: 'button', class: active.font === font ? 'selected' : '',
        'data-font': font, 'aria-pressed': String(active.font === font),
        onclick: () => { closeMenu(); app.update({ font }) } },
      el('span', '', 'Aa'), ['Default', 'Serif', 'Mono'][i])))
    contents.push(fonts, item('expand', 'Full width', () => app.update({ wide: !active.wide }),
      el('span', 'switch' + (active.wide ? ' on' : ''))), separator(),
    item('history', 'Version history', () => history(app)),
    item('message-square', 'Comments', () => comments(app)))
  }
  contents.push(item('star', starred ? 'Remove from favourites' : 'Add to favourites', () => app.pin(id)),
    item('link', 'Copy link', () => copyText(wholeLink(id))),
    item('pencil', 'Rename', async () => {
      const before = await savedPage(app, id)
      const value = await ask('Rename page', 'Title', before.title, { validate: checkTitle })
      if (value !== null && value !== before.title)
        await app.mutate(id, state => { state.title = value }, before.revision)
    }),
    item('file-plus', 'New subpage', () => app.add(id)),
    item('layout-template', 'Add from template', () => chooseTemplate(app, id)),
    item('folder-input', 'Move to', () => movePage(app, id)),
    item('copy', 'Duplicate', () => duplicate(app, id)))
  if (anchor.closest('.nav-tools')) {
    const siblings = app.index.children(p.parent)
    const at = siblings.findIndex(s => s.id === id)
    if (at > 0) contents.push(item('arrow-up', 'Move page up', () => placePage(app, id, p.parent, at - 1)))
    if (at + 1 < siblings.length)
      contents.push(item('arrow-down', 'Move page down', () => placePage(app, id, p.parent, at + 1)))
  }
  if (active) {
    contents.push(item('file-down', 'Export Markdown', () => exportPage(app)))
    if (active.kind === 'database') contents.push(item('file-spreadsheet', 'Export view as CSV', () => exportCSV(app, id, active)))
    contents.push(item('keyboard', 'Keyboard shortcuts', () => shortcuts()))
  }
  contents.push(separator(), item('trash', 'Move to trash', () => removePage(app, id), '', 'danger'),
    el('div', 'edit-stamp', 'Edited by ' + p.author, el('br'), dateTime(p.updated)))
  menu(anchor, contents, { align: 'right', label: 'Actions for ' + title, cls: 'page-menu' })
}

async function movePage(app, id) {
  const current = app.index.find(id)
  const parent = await choosePage(app, { heading: 'Move to', root: true,
    filter: p => p.id !== id && !app.index.ancestors(p.id).some(a => a.id === id) })
  if (parent === null || current.parent === parent) return
  return placePage(app, id, parent)
}

// Persist one rank so that rearranging a page never rewrites its neighbours.
// The server rechecks the complete parent chain in the save transaction.
export async function placePage(app, id, parent, position) {
  const current = await savedPage(app, id)
  if (!current || parent === id || app.index.ancestors(parent).some(p => p.id === id))
    throw new Error('A page cannot sit inside itself.')
  const peers = app.index.children(parent).filter(page => page.id !== id)
  const at = position ?? peers.length
  if (parent === current.parent && app.index.children(parent).findIndex(p => p.id === id) === at) return
  const before = peers[at - 1]?.rank
  const after = peers[at]?.rank
  const rank = before == null ? (after ?? 2048) - 1024 : after == null ? before + 1024 : (before + after) / 2
  if (rank === before || rank === after || Math.abs(rank) > 1e12)
    throw new Error('No space between these pages. Move a neighbouring page first.')
  if (current.parent !== parent && current.values.length && !await confirmChoice('Move this record?',
    'The new location may have different properties. The previous version stays in page history.', 'Move')) return
  await app.mutate(id, state => {
    if (state.parent !== parent) state.values = []
    state.parent = parent
    state.rank = rank
  }, current.revision)
  if (parent && !app.prefs.open.includes(parent)) app.preferences({ open: [...app.prefs.open, parent] })
  app.renderNav()
  toast('Page moved')
}

async function duplicate(app, id) {
  if (!await app.flush()) return
  const order = []
  function collect(root) {
    order.push(root)
    for (const child of app.index.children(root)) collect(child.id)
  }
  collect(id)
  if (order.length > 201) throw new Error('Choose a smaller branch with at most 201 pages.')
  const ids = new Map(order.map(original => [original, key()]))
  const pages = []
  for (const original of order) {
    const { state } = await app.load(original)
    if (state.trashed || state.parent !== app.index.find(original)?.parent)
      throw new Error('A page moved during duplication. Try again.')
    if (original === id) {
      state.title = titleWith(nameOf(state), ' (copy)')
      state.rank = app.index.rank(state.parent)
    } else state.parent = ids.get(state.parent)
    for (const block of state.blocks) {
      if (['page', 'database'].includes(block.type) && ids.has(block.target)) block.target = ids.get(block.target)
      for (const run of block.runs) {
        const linked = pageId(run.href)
        if (linked && ids.has(linked)) run.href = pageUrl(ids.get(linked))
      }
    }
    pages.push({ id: ids.get(original), state })
  }
  await app.batch(pages)
  toast('Page duplicated')
}

async function removePage(app, id) {
  const item = await savedPage(app, id)
  if (!await confirmChoice('Move “' + nameOf(item) + '” to the trash?',
    'This hides the page and its subpages. Restore it from Trash at any time.', 'Move to trash', true)) return
  await app.mutate(id, page => { page.trashed = true }, item.revision)
  toast('Moved to trash', '', action('Undo', () => restorePage(app, id)))
}
async function restorePage(app, id) {
  const parent = app.index.ancestors(id).find(p => p.trashed)
  if (parent) throw new Error('Restore “' + nameOf(parent) + '” first.')
  await app.mutate(id, page => { page.trashed = false }, app.index.find(id).revision)
}

export function trash(app) {
  const { body } = dialog('Trash')
  const render = () => {
    const pages = app.index.trash
    body.replaceChildren()
    if (!pages.length) body.append(el('div', 'empty-panel', svg('trash', 25), 'Trash is empty'))
    else for (const p of pages) {
      body.append(el('div', 'trash-row', pageIcon(p), el('div', 'words',
        el('strong', 'ellipsis', nameOf(p)), el('small', 'ellipsis', pageInfo(app, p))),
      btn('rotate-ccw', 'Restore ' + nameOf(p), async () => {
        await restorePage(app, p.id)
        render()
        toast('Page restored')
        if (!app.state && app.index.visible(app.id)) await app.go(app.id, { replace: true })
      }, 'subtle', 'Restore')))
    }
  }
  render()
}

export async function exportPage(app) {
  const { pageMarkdown } = await import('./transfers.js')
  download(nameOf(app.state) + '.md', pageMarkdown(app.state, app.index.pages), 'text/markdown;charset=utf-8')
}
export async function exportCSV(app, id, state) {
  const { tableCSV } = await import('./transfers.js')
  download(nameOf(state) + '.csv', tableCSV(state, rowsFor(app, id, state)), 'text/csv;charset=utf-8')
}
export function importData(app) {
  const { body, close } = dialog('Import', { cls: 'compact' })
  let working = false
  async function choose(csv) {
    if (working) return
    const file = await pickFile(csv ? '.csv,text/csv' : '.md,.markdown,.txt,text/markdown,text/plain')
    if (!file || working) return
    if (file.size > 512000) throw new Error('Choose a file smaller than 500 KiB.')
    working = true
    const title = titleWith(file.name.replace(/\.[^.]+$/, '') || 'Imported page', '')
    try {
      const { parseCSV, parseMarkdown } = await import('./transfers.js')
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      if (csv) {
        const { fields, rows } = parseCSV(text)
        const id = key()
        const state = page({ title, fields, kind: 'database', icon: 'table-2', wide: true, rank: app.index.rank('') })
        const pages = [{ id, state }, ...rows.map((p, i) =>
          ({ id: key(), state: page({ ...p, parent: id, rank: (i + 1) * 1024 }) }))]
        await app.batch(pages)
      } else {
        const parsed = parseMarkdown(text)
        await app.create(page({ blocks: parsed.blocks, title: parsed.title || title }))
      }
      close()
      toast('Import complete')
    } finally { working = false }
  }
  body.append(el('p', 'muted', 'Import a UTF-8 file into a new page. Existing pages stay unchanged.'),
    item('file-text', 'Markdown or plain text', () => choose(false), '.md'),
    item('table-2', 'CSV database', () => choose(true), '.csv'),
    el('small', 'limit-note', 'Up to 500 KiB. CSV uses column one as the page name and accepts up to 200 records and 16 properties.'))
}

function preview(state) {
  const text = el('div', 'version-content', el('h2', '', nameOf(state)))
  if (state.cover) text.append(el('img', { src: coverUrl(state.cover), alt: '', class: 'version-cover' }))
  if (state.fields.length) text.append(el('p', 'muted', 'Properties · ' + state.fields.map(f => f.label).join(', ')))
  if (state.values.length) text.append(el('p', 'muted', state.values.map(c => c.value).join(' · ')))
  for (const block of state.blocks) {
    const prefix = ({ bullet: '• ', number: '1. ', todo: block.checked ? '☑ ' : '☐ ', toggle: '▸ ', callout: '✳ ' })[block.type]
    if (block.type === 'divider') { text.append(el('hr')); continue }
    if (block.type === 'image') text.append(el('img', { src: imageUrl(block.target), alt: plain(block), loading: 'lazy' }))
    const tag = ['h1', 'h2', 'h3'].includes(block.type) ? 'h3' : block.type === 'code' ? 'pre' : 'p'
    const line = el(tag, '', prefix || '')
    line.style.paddingLeft = (block.depth * 12) + 'px'
    if (['database', 'page'].includes(block.type)) line.append((block.type === 'database' ? 'Database' : 'Page') + ' · ' + block.target)
    for (const run of block.runs) {
      let part = document.createTextNode(run.text)
      for (const [mark, tag] of Object.entries({ bold: 'b', italic: 'i', underline: 'u', strike: 's', code: 'code', highlight: 'mark' }))
        if (run[mark]) part = el(tag, '', part)
      line.append(part)
    }
    text.append(line)
  }
  return text
}

export async function history(app) {
  const id = app.id
  if (!await app.flush() || app.id !== id) return
  const { box, body, close } = dialog('Version history', { cls: 'version-dialog' })
  const entries = await request(pagePath(id) + '/history')
  if (!box.open) return
  const list = el('div', 'version-list')
  const viewer = el('div', 'version-view')
  let selected
  async function inspect(entry) {
    selected = entry
    for (const button of $$('button', list)) button.classList.toggle('selected', Number(button.dataset.revision) === entry.revision)
    const snapshot = await app.load(id, entry.revision)
    if (entry !== selected) return
    viewer.replaceChildren(preview(snapshot.state))
    if (entry !== entries[0]) viewer.append(el('div', 'buttons', action('Restore this version', async () => {
      if (!await confirmChoice('Restore version ' + entry.revision + '?',
        'A new version will be saved. The current version stays in history. Comments and linked records keep their own history.', 'Restore')) return
      await app.mutate(id, page => Object.assign(page, snapshot.state, { trashed: false }), entries[0].revision)
      close()
      toast('Version restored')
    }, 'primary')))
  }
  for (const entry of entries) list.append(el('button', { type: 'button', 'data-revision': entry.revision,
    onclick: guard(() => inspect(entry)) },
  el('strong', '', 'Version ' + entry.revision + (entry === entries[0] ? ' · Current' : '')),
  el('small', '', dateTime(entry.updated)), el('small', 'ellipsis', entry.author)))
  body.append(el('div', 'version-layout', list, viewer))
  if (entries.length) await inspect(entries[0])
}

export function conflict(app) {
  const session = app.session
  const { draft, id } = session
  const view = draft.view
  const conflict = view.status === 'conflict'
  const { body, close } = dialog(conflict ? 'Review changes' : 'Unsaved changes', { cls: 'version-dialog' })
  function unchanged() {
    const now = draft.view
    if (session !== app.session || now.revision !== view.revision || now.status !== view.status) {
      close()
      toast('The page has changed again. Review the latest copy.', 'error')
      return false
    }
    return true
  }
  async function fromServer() {
    if (conflict) draft.acceptServer()
    else {
      const latest = await app.load(id)
      if (!unchanged()) return
      draft.dispose()
      app.journal.forget(id)
      app.startDraft(latest)
      app.renderPage()
      app.backlinks()
    }
    close()
    await app.refresh()
  }
  const copy = async () => {
    if (!unchanged()) return
    const state = { ...view.state, parent: '', values: [], trashed: false,
      title: titleWith(nameOf(view.state), ' (my edits)') }
    const copyId = await app.create(state, { open: false })
    if (!unchanged()) return
    await fromServer()
    await app.go(copyId)
  }
  body.append(el('p', 'muted', conflict ? 'Both copies changed in the same place. Choose which page to keep, or save your edits on a separate page.' :
    view.error || 'Your changes have not reached the server.'),
  el('div', 'compare', el('div', '', section('Your edits'), preview(view.state)),
    el('div', '', section('Server · version ' + view.revision), preview(view.confirmed))),
  el('div', 'buttons', action('Download edits', () => exportPage(app), 'push-left'),
    action('Use server copy', async () => {
      if (await confirmChoice('Discard your unsaved edits?', 'The latest saved page will replace your local edits.', 'Discard', true) && unchanged())
        await fromServer()
    }), action('Save a copy', copy), action(conflict ? 'Keep mine' : 'Retry', async () => {
      if (!unchanged()) return
      close()
      const ok = await (conflict ? draft.keepMine() : draft.retry())
      if (ok) toast('Changes saved')
    }, 'primary')))
}

function recovery(app) {
  const { body, close } = dialog('Local drafts')
  function render() {
    body.replaceChildren(el('p', 'muted',
      'These edits may still be open in another tab. Recover a draft as a separate page to keep the saved version intact.'))
    const entries = app.recoverable()
    if (!entries.length) body.append(el('p', 'quiet', 'No other drafts on this device.'))
    for (const draft of entries) {
      body.append(el('details', 'recover-entry', el('summary', '', nameOf(draft.state),
        el('small', '', dateTime(draft.updated) + ' · based on version ' + draft.revision)),
      preview(draft.state), el('div', 'buttons',
        action('Discard', async () => {
          if (!await confirmChoice('Discard this local draft?', 'This removes the unsaved copy from this device.', 'Discard', true)) return
          if (!app.journal.discard(draft)) toast('That draft has changed. Review the new version.', 'error')
          render()
        }, 'danger'),
        action('Recover a copy', async () => {
          const entry = app.recoverable().find(e => e.token === draft.token)
          if (!entry) { render(); toast('This copy is out of date.', 'error'); return }
          const copied = { ...entry.state, parent: '', trashed: false, values: [],
            title: titleWith(nameOf(entry.state), ' (recovered)') }
          const id = await app.create(copied, { open: false })
          app.journal.discard(entry)
          close()
          for (const modal of $$('dialog[open]')) modal.close()
          await app.go(id)
        }, 'primary'))))
    }
  }
  render()
}

export function comments(app, selection = {}) {
  const panel = $('#panel')
  if (!panel.hidden && !selection.block) { app.closePanel(); return }
  const id = app.id
  const path = pagePath(id) + '/comments'
  const input = el('textarea', { rows: 3, 'aria-label': 'Add a comment', placeholder: 'Write a comment…' })
  const messages = el('div', 'threads')
  const context = el('div', 'comment-context')
  const submit = el('button', { type: 'submit', class: 'btn primary' }, 'Comment')
  let parent = '', block = selection.block || '', quote = selection.quote || ''
  let resolved = false, sequence = 0
  const toggle = action('Resolved', () => {
    resolved = !resolved
    toggle.textContent = resolved ? 'Open threads' : 'Resolved'
    refresh()
  })
  function reply(thread) {
    parent = thread?.id || ''
    block = ''
    quote = ''
    context.replaceChildren()
    if (thread) context.append(el('span', 'ellipsis', 'Reply to ' + thread.author),
      btn('x', 'Cancel reply', () => reply(null)))
    submit.textContent = parent ? 'Reply' : 'Comment'
    input.focus()
  }
  if (block) context.append(el('span', 'ellipsis', quote || 'Selected block'), btn('x', 'Remove quote', () => reply(null)))
  const form = el('form', 'composer', context, input,
    el('div', 'buttons', avatar(app.prefs.name), el('span', 'ellipsis push-left', app.prefs.name), submit))
  form.onsubmit = guard(async event => {
    event.preventDefault()
    if (submit.disabled) return
    const body = input.value.trim()
    if (!body || bytes(body) > 4096) throw new Error('Enter a comment up to 4 KiB.')
    submit.disabled = true
    const author = app.prefs.name
    try {
      await request(path, { name: author, body: { revision: 0, state: { quote, block, author, body, parent } } })
      input.value = ''
      reply(null)
      resolved = false
      toggle.textContent = 'Resolved'
      await refresh()
      messages.scrollTop = 0
      app.commentCount()
    } finally { submit.disabled = false }
  })
  input.onkeydown = event => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); form.requestSubmit() }
  }
  function message(c) {
    return el('div', 'comment' + (c.parent ? ' reply' : ''), el('div', 'comment-heading',
      avatar(c.author, 23), el('strong', 'ellipsis', c.author), el('time', '', dateTime(c.created))),
    c.block && el('button', { type: 'button', class: 'quoted', onclick: () => {
      if (!app.editor?.reveal(c.block)) toast('The original block was removed.')
    } }, c.quote || 'Show block'), el('p', '', c.body))
  }
  const refresh = guard(async () => {
    const ticket = ++sequence
    const { comments } = await request(path)
    if (ticket !== sequence || !messages.isConnected) return
    const top = messages.scrollTop
    messages.replaceChildren()
    const roots = comments.filter(c => !c.parent && c.resolved === resolved).reverse()
    if (!roots.length) messages.append(el('div', 'empty-panel', svg('messages-square', 28),
      resolved ? 'No resolved threads' : 'No open comments',
      !resolved && el('small', '', 'Select text to comment on a passage.')))
    for (const root of roots) {
      const change = async () => {
        try {
          await request(path + '/' + root.id, { name: app.prefs.name, body: { revision: root.revision,
            state: { resolved: !root.resolved } } })
        } finally { await refresh(); app.commentCount() }
      }
      messages.append(el('section', 'thread', message(root), ...comments.filter(c => c.parent === root.id).map(message),
        el('div', 'thread-buttons', !root.resolved && action('Reply', () => reply(root)),
          btn(root.resolved ? 'rotate-ccw' : 'circle-check', root.resolved ? 'Reopen' : 'Resolve', change, '',
            root.resolved ? 'Reopen' : 'Resolve'))))
    }
    messages.scrollTop = top
  })
  app.panelRefresh = refresh
  panel.setAttribute('aria-label', 'Comments')
  panel.replaceChildren(el('div', 'panel-bar', el('h2', '', 'Comments'), toggle,
    btn('x', 'Close comments', () => app.closePanel())), messages, form)
  panel.hidden = false
  app.measureTitle()
  refresh()
  input.focus()
}
