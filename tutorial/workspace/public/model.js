import { address, asset, media, pathOf } from './transport.js'
// Data exchanged with app/model.blood. Keep constructors complete, including
// empty arrays. A page can be opened over plain HTTP on a trusted LAN.
export const key = () => [...crypto.getRandomValues(new Uint8Array(12))]
  .map(byte => byte.toString(16).padStart(2, '0')).join('')
export const bytes = text => new TextEncoder().encode(text).length
export const clone = value => structuredClone(value)
export const validId = value => /^[a-zA-Z0-9_-]{1,64}$/.test(value)
export const pageUrl = id => '/p/' + id
export const pageId = url => /^\/p\/([a-zA-Z0-9_-]{1,64})$/.exec(url)?.[1] || ''
export const imageUrl = media
export const covers = { coast: 'Headland', dusk: 'Twilight', ridge: 'Alpine lake', grove: 'Rainforest' }
export const coverUrl = id => Object.hasOwn(covers, id) ? asset(id + '.svg') : imageUrl(id)

export const icons = `compass house notebook-pen panels-top-left layers library bookmark folder-open map
  flag clipboard-list list-checks calendar-days presentation messages-square palette pen-tool pencil ruler
  swatch-book brush camera image box package shopping-bag coffee leaf sprout flower-2 trees sailboat
  waves mountain sun moon cloud-sun umbrella orbit globe plane rocket feather sparkles star heart
  smile lightbulb bolt flame target alarm-clock calendar clock-3 timer check-check book-open graduation-cap
  newspaper files archive table-2 chart-no-axes-combined chart-pie columns-3 briefcase-business
  wallet music headphones mic clapperboard gamepad-2 guitar drama trophy gift party-popper
  users-round contact mail send radio bell shield-check key-round lock
  code-xml terminal cpu monitor smartphone settings-2 puzzle wrench hammer file-text`.split(/\s+/)
export const iconOf = page => icons.includes(page?.icon) ? page.icon : page?.kind === 'database' ? 'table-2' : 'file-text'
// Store stable names on the wire so changing a platform font cannot change
// a page identifier or make an icon unusable on another device.
export const emoji = {
  wave: '🌊', sunrise: '🌅', island: '🏝️', sunset: '🌇', anchor: '⚓', boat: '⛵', surf: '🏄',
  shell: '🐚', whale: '🐋', coral: '🪸', dolphin: '🐬', turtle: '🐢', fish: '🐠', octopus: '🐙',
  star: '⭐', sun: '☀️', moon: '🌙', globe: '🌏', mountain: '🏔️', planet: '🪐', rainbow: '🌈',
  palm: '🌴', tree: '🌲', fern: '🌿', sprout: '🌱', flower: '🌻', mushroom: '🍄', leaf: '🍁',
  memo: '📝', folder: '📁', books: '📚', notebook: '📓', paperclip: '📎', calendar: '📅', mail: '💌',
  palette: '🎨', camera: '📷', headphones: '🎧', video: '🎬', guitar: '🎸', piano: '🎹', tickets: '🎟️',
  lightbulb: '💡', rocket: '🚀', flag: '🚩', trophy: '🏆', compass: '🧭', tools: '🛠️', pin: '📌',
  check: '✅', target: '🎯', heart: '🧡', coffee: '☕', smile: '😊', fire: '🔥', sparkles: '✨',
}
export const nameOf = page => page?.title?.trim() || 'Untitled'
export const cell = (row, id) => row.values.find(item => item.id === id)?.value ?? ''
export function putCell(row, id, value) {
  const values = row.values.filter(item => item.id !== id)
  if (value !== '') values.push({ id, value })
  if (bytes(value) > 512 || bytes(JSON.stringify(values)) > 2500 || values.length > 16)
    throw new Error('Shorten this value. Each row holds up to 2,500 bytes of properties and 512 per cell.')
  row.values = values
}

export function safeLink(raw) {
  const href = raw.trim()
  if (pageId(href)) return href
  const prefix = address('/p/')
  if (href.startsWith(prefix)) {
    const path = pageUrl(href.slice(prefix.length))
    if (pageId(path)) return path
  }
  if (bytes(href) > 2048 || /[\\\u0000-\u0020\u007f]/.test(href) || !/^(?:https?:\/\/|mailto:).+/i.test(href)) return ''
  try {
    const uri = new URL(href)
    if (uri.origin === globalThis.location?.origin && pageId(pathOf(uri)) && !uri.search &&
        address(pathOf(uri)) === uri.pathname + uri.hash)
      return pathOf(uri)
    if (uri.username || uri.password || bytes(uri.href) > 2048) return ''
    return uri.href
  } catch { return '' }
}

export const run = (text, marks = {}) => ({
  text, bold: false, italic: false, strike: false, underline: false, code: false, highlight: false, href: '', ...marks,
})
export const block = (type = 'paragraph', content = '', props = {}) => ({
  id: key(), type, depth: 0, checked: false, tone: 'default', target: '',
  runs: typeof content === 'string' ? content ? [run(content)] : [] : content, ...props,
})
export const plain = block => block.runs.map(part => part.text).join('')
export const column = (label, type = 'text', options = [], id = key()) => ({ id, label, type, options })
export const defaultFields = () => [
  column('Status', 'status', ['Not started', 'In progress', 'Done']),
  column('Owner'), column('Due date', 'date'),
]
export const page = (props = {}) => ({
  title: '', icon: '', cover: '', parent: '', rank: 0, trashed: false, wide: false, font: 'sans',
  kind: 'page', fields: [], values: [], blocks: [block()], ...props,
})

export const orderPages = (a, b) => a.rank - b.rank || a.id.localeCompare(b.id)
// The index is bounded by the server. A row belongs to one database, and
// trashing a branch hides it as a unit without rewriting its descendants.
export function library(items) {
  const byId = new Map(items.map(item => [item.id, item]))
  function ancestors(id) {
    const path = []
    let current = byId.get(id)
    while (current?.parent && path.length < byId.size) {
      current = byId.get(current.parent)
      if (current) path.push(current)
    }
    return path.reverse()
  }
  const hidden = new Set(items.filter(item => item.trashed || ancestors(item.id).some(p => p.trashed))
    .map(p => p.id))
  const pages = items.filter(item => !hidden.has(item.id)).sort(orderPages)
  // Build the tree once. Asking about every expanded row should not
  // require filtering the entire workspace again for each child.
  const groups = new Map()
  for (const page of pages) {
    if (!groups.has(page.parent)) groups.set(page.parent, [])
    groups.get(page.parent).push(page)
  }
  const children = parent => groups.get(parent)?.slice() ?? []
  const rank = parent => (children(parent).at(-1)?.rank ?? 0) + 1024
  const find = id => byId.get(id)
  const visible = id => byId.has(id) && !hidden.has(id)
  const trash = items.filter(p => p.trashed)
  const home = visible('home') ? find('home') : children('')[0]
  return { items, pages, find, visible, children, ancestors, rank, trash, home }
}

export const templates = [
  { name: 'Blank page', description: 'Start writing with an empty page.', icon: 'file-text', make: () => page() },
  { name: 'Project tracker', description: 'A collection with table and board views.', icon: 'columns-3',
    make: () => page({ title: 'Projects', kind: 'database', icon: 'columns-3', fields: defaultFields(), wide: true }) },
  { name: 'Meeting notes', description: 'Keep decisions and actions together.', icon: 'notebook-pen',
    make: () => page({ icon: 'notebook-pen', title: 'Meeting notes', blocks: [
      block('h2', 'Agenda'), block('bullet'), block('h2', 'Decisions'), block(), block('h2', 'Actions'), block('todo'),
    ] }) },
  { name: 'Creative brief', description: 'Set the audience, idea and next steps.', icon: 'pen-tool',
    make: () => page({ icon: 'pen-tool', title: 'Creative brief', cover: 'ridge', blocks: [
      block('callout', 'Describe the idea in one sentence.', { tone: 'blue' }), block('h2', 'Audience'), block(),
      block('h2', 'Deliverables'), block('todo'), block('h2', 'Milestones'), block('number'),
    ] }) },
  { name: 'Weekly plan', description: 'Pick a focus and track a short to-do list.', icon: 'list-checks',
    make: () => page({ icon: 'list-checks', title: 'Weekly plan', blocks: [
      block('h2', 'This week'), block('todo'), block('todo'), block('todo'), block('h2', 'Next week'), block('bullet'),
    ] }) },
  { name: 'Reading list', description: 'Collect links and notes in a database.', icon: 'library',
    make: () => page({ title: 'Reading list', icon: 'library', kind: 'database', wide: true, fields: [
      column('Status', 'status', ['Saved', 'Reading', 'Finished']), column('Link', 'url'),
      column('Recommended', 'checkbox'),
    ] }) },
]
