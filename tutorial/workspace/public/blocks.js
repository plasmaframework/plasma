import { address } from './transport.js'
// ProseMirror owns the text selection, marks, input methods and undo stack.
// Keep a flat block sequence on the wire, with explicit indentation levels.
import { Schema, Fragment, Slice, Plugin, Decoration, DecorationSet, TextSelection } from './editor-engine.js'
import { key, run, block, validId, safeLink, pageId } from './model.js'

export const textKinds = {
  paragraph: ['Text', 'text-align-start', 'Plain paragraph'],
  h1: ['Heading 1', 'heading-1', 'Large section heading'],
  h2: ['Heading 2', 'heading-2', 'Medium section heading'],
  h3: ['Heading 3', 'heading-3', 'Small section heading'],
  todo: ['To-do list', 'square-check', 'Track a task with a checkbox'],
  bullet: ['Bulleted list', 'list', 'A list of ideas'],
  number: ['Numbered list', 'list-ordered', 'Steps in order'],
  toggle: ['Toggle list', 'list-collapse', 'Fold indented blocks'],
  callout: ['Callout', 'lightbulb', 'Draw attention to a note'],
  quote: ['Quote', 'quote', 'A passage with a left rule'],
  code: ['Code', 'code-xml', 'Preformatted text'],
}
export const atomKinds = {
  divider: ['Divider', 'separator-horizontal', 'Separate sections'],
  page: ['Link to page', 'file-text', 'Connect this note to another page'],
  database: ['Linked database', 'table-2', 'Show an existing table or board'],
  image: ['Image', 'image', 'Upload a PNG, JPEG or WebP'],
}
export const tones = { default: 'Default', blue: 'Blue', orange: 'Orange', green: 'Green', rose: 'Rose', violet: 'Violet', grey: 'Grey' }
const attrs = { id: { default: '' }, depth: { default: 0 }, checked: { default: false },
  tone: { default: 'default' }, target: { default: '' } }
const tagFor = { paragraph: 'p', h1: 'h1', h2: 'h2', h3: 'h3', code: 'pre', quote: 'blockquote' }

function readAttrs(dom) {
  return {
    depth: Math.max(0, Math.min(6, parseInt(dom.dataset.depth, 10) || 0)),
    checked: dom.dataset.checked === 'true',
    tone: Object.hasOwn(tones, dom.dataset.tone) ? dom.dataset.tone : 'default',
  }
}
function blockDOM(kind, data) {
  return {
    class: 'block b-' + kind + ' tint-' + data.tone,
    'data-type': kind, 'data-block': data.id, 'data-depth': data.depth,
    'data-checked': String(data.checked), style: '--depth:' + data.depth,
  }
}

function textSpec(kind) {
  const tag = tagFor[kind] || 'div'
  const parseDOM = [{ tag: '[data-type="' + kind + '"]', priority: 80, getAttrs: readAttrs }]
  if (tagFor[kind]) parseDOM.push({ tag })
  if (kind === 'bullet') parseDOM.push({ tag: 'ul > li' })
  if (kind === 'number') parseDOM.push({ tag: 'ol > li' })
  return {
    attrs, group: 'block', content: 'inline*', code: kind === 'code',
    defining: kind !== 'paragraph', parseDOM,
    toDOM: node => [tag, blockDOM(kind, node.attrs), 0],
  }
}
function atomSpec(kind) {
  return {
    group: 'block', atom: true, attrs: { ...attrs, runs: { default: [] } },
    parseDOM: [{
      tag: '[data-object="' + kind + '"]',
      getAttrs(dom) {
        const target = dom.dataset.target || ''
        if (kind !== 'divider' && !validId(target)) return false
        return { ...readAttrs(dom), target, runs: dom.textContent ? [run(dom.textContent)] : [] }
      },
    }, ...(kind === 'divider' ? [{ tag: 'hr' }] : [])],
    toDOM(node) {
      const { runs, target } = node.attrs
      return ['div', { ...blockDOM(kind, node.attrs), 'data-object': kind, 'data-target': target },
        runs.map(r => r.text).join('')]
    },
  }
}
const mark = (tag, ...aliases) => ({ toDOM: () => [tag, 0], parseDOM: [tag, ...aliases].map(tag => ({ tag })) })
const nodes = { doc: { content: 'block+' } }
for (const name of Object.keys(textKinds)) nodes[name] = textSpec(name)
for (const name of Object.keys(atomKinds)) nodes[name] = atomSpec(name)
nodes.text = { group: 'inline' }
nodes.hard_break = { group: 'inline', inline: true, selectable: false, linebreakReplacement: true,
  parseDOM: [{ tag: 'br' }], toDOM: () => ['br'] }

export const schema = new Schema({
  nodes,
  marks: {
    link: {
      inclusive: false, attrs: { href: {} },
      parseDOM: [{ tag: 'a[href]', getAttrs: node => {
        const href = safeLink(node.getAttribute('href'))
        return href ? { href } : false
      } }],
      toDOM(mark) {
        const href = safeLink(mark.attrs.href)
        const internal = pageId(href)
        return ['a', internal ? { href: address(href), class: 'internal-link', 'data-page': internal } :
          { href, target: '_blank', rel: 'noopener noreferrer' }, 0]
      },
    },
    bold: { ...mark('strong'), parseDOM: [{ tag: 'strong' }, { tag: 'b', getAttrs: node =>
      node.style.fontWeight === 'normal' ? false : null },
    { style: 'font-weight', getAttrs: value => /^(bold(er)?|[6-9]00)$/.test(value) ? null : false }] },
    italic: { toDOM: () => ['em', 0], parseDOM: [{ tag: 'i' }, { tag: 'em' }, { style: 'font-style=italic' }] },
    underline: mark('u'), strike: mark('s', 'del', 'strike'), highlight: mark('mark'), inlineCode: mark('code'),
  },
})

function inlineContent(runs, isCode) {
  const content = []
  for (const part of runs) {
    const marks = Object.entries(schema.marks).flatMap(([name, type]) => {
      if (name === 'link') {
        const href = safeLink(part.href)
        return href ? [type.create({ href })] : []
      }
      return part[name === 'inlineCode' ? 'code' : name] ? [type.create()] : []
    })
    const lines = isCode ? [part.text] : part.text.split('\n')
    lines.forEach((text, index) => {
      if (index) content.push(schema.nodes.hard_break.create(null, null, marks))
      if (text) content.push(schema.text(text, marks))
    })
  }
  return content
}

export function fromBlock({ id, type, depth, checked, tone, target, runs }) {
  const data = { id, depth, checked, tone, target }
  return Object.hasOwn(atomKinds, type) ? schema.nodes[type].create({ ...data, runs }) :
    schema.nodes[type].create(data, inlineContent(runs, type === 'code'))
}
export const fromBlocks = blocks => schema.topNodeType.create(null, blocks.map(fromBlock))
export const blockSlice = blocks => new Slice(Fragment.fromArray(blocks.map(fromBlock)), 0, 0)

export function toBlock(node) {
  const { id, depth, checked, tone, target } = node.attrs
  const type = node.type.name
  const runs = []
  let previous
  node.forEach(child => {
    const content = child.isText ? child.text : '\n'
    if (previous && child.marks.length === previous.length && previous.every((m, i) => m.eq(child.marks[i]))) {
      runs.at(-1).text += content
    } else {
      const part = run(content)
      for (const mark of child.marks) {
        if (mark.type.name === 'link') part.href = mark.attrs.href
        else part[mark.type.name === 'inlineCode' ? 'code' : mark.type.name] = true
      }
      runs.push(part)
    }
    previous = child.marks
  })
  return { id, type, depth, checked, tone, target, runs: node.isAtom ? node.attrs.runs : runs }
}
export function toBlocks(doc) {
  const data = []
  doc.forEach(node => data.push(toBlock(node)))
  return data
}

export function blockAt(doc, id) {
  let found
  doc.forEach((node, pos, index) => {
    if (node.attrs.id === id) found = { node, pos, index }
  })
  return found
}
export function currentBlock(state) {
  const { $from, node } = state.selection
  if (node) return blockAt(state.doc, node.attrs.id)
  if (!$from.depth) return null
  return { node: $from.parent, pos: $from.before(), index: $from.index(0) }
}
export function groupEnd(doc, index) {
  const depth = doc.child(index).attrs.depth
  let end = index + 1
  while (end < doc.childCount && doc.child(end).attrs.depth > depth) end++
  return end
}

export function changeType(tr, pos, type) {
  const old = tr.doc.nodeAt(pos)
  const data = toBlock(old)
  data.type = type
  data.checked = false
  data.target = ''
  if (type === 'callout' && data.tone === 'default') data.tone = 'blue'
  if (old.type.name === 'callout' && type !== 'callout') data.tone = 'default'
  const next = fromBlock(data)
  const offset = Math.max(0, Math.min(tr.selection.from - pos - 1, next.content.size))
  const length = tr.selection.to - tr.selection.from
  tr.replaceWith(pos, pos + old.nodeSize, next)
  if (next.isTextblock) tr.setSelection(TextSelection.create(tr.doc, pos + 1 + offset,
    pos + 1 + Math.min(offset + length, next.content.size)))
  return tr
}

function decorate(doc, focused) {
  const decorations = []
  const numbers = []
  let collapsed = null
  doc.forEach((node, pos) => {
    const { depth, checked, id } = node.attrs
    const type = node.type.name
    const props = {}
    if (collapsed !== null && depth > collapsed) {
      props.class = 'folded'
      props['aria-hidden'] = 'true'
    } else {
      collapsed = type === 'toggle' && checked ? depth : null
      numbers.length = depth + 1
      numbers[depth] = type === 'number' ? (numbers[depth] || 0) + 1 : 0
      if (type === 'number') props['data-index'] = numbers[depth] + '.'
      if (id === focused && node.isTextblock && !node.content.size) {
        props['data-placeholder'] = type === 'paragraph' ? 'Type / for commands' : textKinds[type][0]
      }
    }
    if (Object.keys(props).length) decorations.push(Decoration.node(pos, pos + node.nodeSize, props))
  })
  return DecorationSet.create(doc, decorations)
}

// Pasting or splitting a block must never alias an existing block ID. This
// also gives the implicit paragraph created by Select All → Delete a new ID.
export const structure = new Plugin({
  appendTransaction(transactions, _old, state) {
    if (!transactions.some(t => t.docChanged)) return
    const known = new Set()
    let tr
    state.doc.forEach((node, pos) => {
      if (!node.attrs.id || known.has(node.attrs.id)) {
        tr ??= state.tr
        tr.setNodeMarkup(pos, null, { ...node.attrs, id: key() })
      } else known.add(node.attrs.id)
    })
    return tr
  },
  props: {
    decorations(state) { return decorate(state.doc, currentBlock(state)?.node.attrs.id) },
  },
})

export function makeObjectDOM(node) {
  const dom = document.createElement('div')
  for (const [name, value] of Object.entries(blockDOM(node.type.name, node.attrs))) dom.setAttribute(name, value)
  return dom
}

export function freshLine(after, settings = {}) {
  const continues = ['todo', 'bullet', 'number'].includes(after.type.name)
  return fromBlock(block(continues ? after.type.name : 'paragraph', '', {
    depth: after.attrs.depth, tone: continues ? after.attrs.tone : 'default', ...settings,
  }))
}
