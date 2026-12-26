// Three complete snapshots of the same Folio page. Only combine changes
// where the result is unambiguous. The server still validates every save.
const encoder = new TextEncoder()
const id = s => typeof s === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(s)
const text = (s, limit) => typeof s === 'string' && s.length <= limit && !s.includes('\0') &&
  (s.length * 3 <= limit || encoder.encode(s).length <= limit)
const types = new Set('paragraph h1 h2 h3 bullet number todo quote code callout toggle divider image page database'.split(' '))
const tones = new Set('default blue orange green rose violet grey'.split(' '))
const columns = new Set('text status select date checkbox number url'.split(' '))
const marks = ['bold', 'italic', 'strike', 'underline', 'code', 'highlight']

// Match the server's closed wire format. Do not drop a field from a newer
// client just because this copy of Folio has no merge rule for it.
function shape(names) {
  const keys = names.split(' ')
  return value => value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k))
}
const pageShape = shape('title icon cover parent rank trashed wide font kind fields values blocks')
const blockShape = shape('id type depth checked tone target runs')
const runShape = shape('text href ' + marks.join(' '))
const columnShape = shape('id label type options')
const cellShape = shape('id value')

function rows(items, limit, valid) {
  if (!Array.isArray(items) || items.length > limit) return false
  const seen = new Set()
  for (const row of items) {
    if (!id(row?.id) || seen.has(row.id) || !valid(row)) return false
    seen.add(row.id)
  }
  return true
}

function validRun(r) {
  return runShape(r) && text(r.text, 1048576) && marks.every(k => typeof r[k] === 'boolean') &&
    text(r.href, 2048) && !/[\\\x00-\x20\x7f]/.test(r.href) &&
    (!r.href || /^(?:https?:\/\/|mailto:).+/i.test(r.href) || (r.href.startsWith('/p/') && id(r.href.slice(3))))
}

function validColumn(c) {
  return columnShape(c) && text(c.label, 80) && c.label.trim() && columns.has(c.type) &&
    Array.isArray(c.options) && c.options.length <= 24 &&
    (!c.options.length || c.type === 'status' || c.type === 'select') &&
    new Set(c.options).size === c.options.length && !c.options.includes(undefined) &&
    c.options.every(s => text(s, 80) && s.trim())
}

function validBlock(b) {
  return blockShape(b) && types.has(b.type) && Number.isInteger(b.depth) && b.depth >= 0 && b.depth <= 6 &&
    typeof b.checked === 'boolean' && tones.has(b.tone) && text(b.target, 80) &&
    (!['image','database','page'].includes(b.type) || id(b.target)) &&
    Array.isArray(b.runs) && b.runs.length <= 16000 && !b.runs.includes(undefined) && b.runs.every(validRun)
}

export function validPage(p) {
  return pageShape(p) && p.trashed === false && text(p.title, 240) && !/[\r\n]/.test(p.title) &&
    [p.icon,p.cover,p.parent].every(v => v === '' || id(v)) && Number.isFinite(p.rank) && Math.abs(p.rank) <= 1e12 &&
    typeof p.wide === 'boolean' && ['sans','serif','mono'].includes(p.font) &&
    rows(p.fields, 16, validColumn) && (p.kind === 'database' || (p.kind === 'page' && !p.fields.length)) &&
    rows(p.values, 16, c => cellShape(c) && text(c.value, 512)) && text(JSON.stringify(p.values), 2500) &&
    rows(p.blocks, 2000, validBlock) && p.blocks.length > 0 &&
    p.blocks.reduce((n,b) => n + b.runs.length, 0) <= 16000
}

// Object property order may differ between SQLite, Blood and the browser.
function same(a, b) {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b, k) && same(a[k], b[k]))
}

// All actual values are non-null. An absent id is undefined (a deletion).
function choose(base, mine, theirs) {
  if (same(base, mine)) return theirs
  if (same(base, theirs) || same(mine, theirs)) return mine
  return null
}

function byId(pages, key) {
  const [base, mine, theirs] = pages.map(p => new Map(p[key].map(row => [row.id, row])))
  const result = new Map()
  for (const k of new Set([...base.keys(), ...mine.keys(), ...theirs.keys()])) {
    const row = choose(base.get(k), mine.get(k), theirs.get(k))
    if (row === null) return null
    if (row !== undefined) result.set(k, row)
  }
  return result
}

// Project each editor's order onto the surviving original ids. Refuse a
// deletion if the other editor moved the deleted block across a neighbour.
function survivors(blocks, original, kept) {
  const ids = []
  let highest = -1, removed = -1
  for (const {id} of blocks) {
    if (!original.has(id)) continue
    const index = original.get(id)
    if (index < removed) return null
    if (!kept.has(id)) {
      if (index < highest) return null
      removed = index
    } else ids.push(id)
    highest = Math.max(highest, index)
  }
  return ids
}

function orderBlocks(pages, kept) {
  const original = new Map(pages[0].blocks.map((b,i) => [b.id, i]))
  const orders = pages.map(p => survivors(p.blocks, original, kept))
  if (orders.includes(null)) return null
  const order = choose(...orders)
  if (!order) return null
  const position = new Map(order.map((key,i) => [key,i]))
  const gaps = new Map()
  // A run of new blocks needs exactly one surviving gap between its
  // original neighbours. Never break a tie by sorting ids or favouring a tab.
  for (const {blocks} of pages.slice(1)) {
    let left = -1
    for (let i = 0; i < blocks.length;) {
      if (original.has(blocks[i].id)) {
        left = position.get(blocks[i++].id)
        continue
      }
      const added = []
      while (i < blocks.length && !original.has(blocks[i].id)) added.push(blocks[i++].id)
      const right = i === blocks.length ? order.length : position.get(blocks[i].id)
      if (left === undefined || right !== left + 1 || (gaps.has(right) && !same(gaps.get(right), added))) return null
      gaps.set(right, added)
    }
  }
  const result = []
  for (let i = 0; i <= order.length; i++) {
    for (const key of gaps.get(i) ?? []) result.push(kept.get(key))
    if (i < order.length) result.push(kept.get(order[i]))
  }
  // A shared new id appearing in different gaps would be emitted twice.
  return result.length === kept.size ? result : null
}

function parents({blocks}) {
  const path = [], result = new Map()
  for (const {id, depth} of blocks) {
    if (depth > path.length) return null
    path.length = depth
    result.set(id, path.at(-1) ?? '')
    path.push(id)
  }
  return result
}

// Pass states from one page and a known common ancestor, without the
// snapshot wrapper. Returns an independent Page or null for manual review.
// Never merge text within a block, infer a page move or choose a schema.
// The 1 MiB POST check reserves room for a maximal safe revision number.
export function mergePage(base, mine, theirs) {
  const pages = [base, mine, theirs]
  if (!pages.every(validPage)) return null
  // Never auto-restore, move a page or reconcile two schemas. Keep text
  // runs, formatting, indentation and atom properties together per block.
  for (const key of ['parent','rank','kind','fields']) {
    if (!same(base[key], mine[key]) || !same(base[key], theirs[key])) return null
  }
  const layout = choose(...pages.map(p => ({wide:p.wide, font:p.font})))
  if (!layout) return null
  const result = {...base, ...layout}
  for (const key of ['title','icon','cover']) {
    result[key] = choose(base[key], mine[key], theirs[key])
    if (result[key] === null) return null
  }
  result.values = choose(...pages.map(p => p.values))
  if (!result.values) {
    const cells = byId(pages, 'values')
    if (!cells || cells.size > 16) return null
    const existing = new Set(base.values.map(c => c.id))
    const added = [...cells.keys()].filter(k => !existing.has(k)).sort()
    result.values = [...existing, ...added].filter(k => cells.has(k)).map(k => cells.get(k))
    if (!text(JSON.stringify(result.values), 2500)) return null
  }
  const blocks = byId(pages, 'blocks')
  if (!blocks || !blocks.size || blocks.size > 2000) return null
  result.blocks = orderBlocks(pages, blocks)
  if (!result.blocks || result.blocks.reduce((n,b) => n + b.runs.length, 0) > 16000) return null

  // Replaying a valid order with different depths can silently move a
  // child under an unrelated toggle. Check the resulting parent of each id.
  const ancestry = pages.map(parents)
  const actual = parents(result)
  if (!actual || ancestry.includes(null)) return null
  for (const key of new Set([...ancestry[0].keys(), ...actual.keys()])) {
    if (choose(...ancestry.map(index => index.get(key))) !== actual.get(key)) return null
  }
  const body = JSON.stringify({revision:Number.MAX_SAFE_INTEGER, state:result})
  return text(body, 1048576) ? structuredClone(result) : null
}
