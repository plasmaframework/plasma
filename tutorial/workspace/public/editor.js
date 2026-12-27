import {
  EditorState, EditorView, Selection, TextSelection, NodeSelection, keymap, history, undo, redo,
  closeHistory, inputRules, InputRule, undoInputRule, toggleMark, baseKeymap, dropCursor, gapCursor,
} from './editor-engine.js'
import { schema, fromBlocks, fromBlock, toBlocks, toBlock, currentBlock, blockAt, groupEnd,
  changeType, textKinds, atomKinds, tones, structure, makeObjectDOM, freshLine, blockSlice } from './blocks.js'
import { $, $$, el, svg, pageLink, pageIcon, btn, item, menu, separator, section, ask, place,
  toast, guard, upload, mod, small } from './ui.js'
import { key, block, run, nameOf, pageId, pageUrl, safeLink, plain, imageUrl } from './model.js'
import { drawTable } from './tables.js'

const choices = { ...textKinds, ...atomKinds,
  new: ['New page', 'file-plus', 'Create a subpage here'],
  create: ['New database', 'columns-3', 'Create a linked collection'],
}
const marks = {
  bold: ['Bold', 'bold', 'B'], italic: ['Italic', 'italic', 'I'], underline: ['Underline', 'underline', 'U'],
  strike: ['Strikethrough', 'strikethrough', 'Shift S'], inlineCode: ['Inline code', 'code', 'E'],
  highlight: ['Highlight', 'highlighter', 'Shift H'],
}
const commands = Object.keys(choices)
const prefixes = [
  [/^#\s$/, 'h1'], [/^##\s$/, 'h2'], [/^###\s$/, 'h3'], [/^[-*+]\s$/, 'bullet'],
  [/^1[.)]\s$/, 'number'], [/^\[ ?\]\s$/, 'todo'], [/^>\s$/, 'quote'],
  [/^```\s$/, 'code'], [/^---$/, 'divider'],
]

function shortcuts() {
  const rules = prefixes.map(([regex, kind]) => new InputRule(regex, (state, _, from, to) => {
    const active = currentBlock(state)
    if (active?.node.type.name !== 'paragraph') return null
    const tr = state.tr.delete(from, to)
    if (kind === 'divider') {
      if (tr.doc.nodeAt(active.pos).content.size) return null
      tr.replaceWith(active.pos, active.pos + 2, [fromBlock(block('divider')), fromBlock(block())])
      return tr.setSelection(TextSelection.create(tr.doc, active.pos + 2))
    }
    return changeType(tr, active.pos, kind)
  }))
  for (const [re, name] of [[/\*\*([^*\n]+)\*\*$/, 'bold'], [/`([^`\n]+)`$/, 'inlineCode'],
    [/~~([^~\n]+)~~$/, 'strike'], [/==([^=\n]+)==$/, 'highlight']]) {
    rules.push(new InputRule(re, (state, match, from, to) => {
      const mark = schema.marks[name]
      const tr = state.tr.insertText(match[1], from, to)
      return tr.addMark(from, from + match[1].length, mark.create()).removeStoredMark(mark)
    }))
  }
  return inputRules({ rules })
}

function split(state, dispatch, force = false) {
  const tr = state.tr.deleteSelection()
  const { $from } = tr.selection
  if (!$from.depth) {
    const pos = $from.pos
    tr.insert(pos, fromBlock(block()))
    dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + 1)).scrollIntoView())
    return true
  }
  const node = $from.parent
  const kind = node.type.name
  const { depth } = node.attrs
  const start = $from.before()
  if (kind === 'code' && !force) dispatch(tr.insertText('\n').scrollIntoView())
  else if (kind !== 'paragraph' && node.content.size === 0) {
    dispatch(changeType(tr, start, 'paragraph').scrollIntoView())
  } else if (!node.content.size && depth && $from.index(0) > 0) {
    dispatch(tr.setNodeMarkup(start, null, { ...node.attrs, depth: depth - 1 }).scrollIntoView())
  } else {
    const next = kind === 'toggle' ?
      freshLine(node, { depth: Math.min(6, depth + 1) }) : freshLine(node)
    if (kind === 'toggle' && node.attrs.checked) tr.setNodeMarkup(start, null, { ...node.attrs, checked: false })
    if (force || kind === 'code') {
      const pos = start + node.nodeSize
      tr.insert(pos, next).setSelection(TextSelection.create(tr.doc, pos + 1))
    } else {
      tr.split($from.pos, 1, [{ type: next.type, attrs: next.attrs }])
      tr.setSelection(TextSelection.create(tr.doc, $from.pos + 2))
    }
    dispatch(tr.scrollIntoView())
  }
  return true
}

function backspace(state, dispatch) {
  if (undoInputRule(state, dispatch)) return true
  const { $from, empty } = state.selection
  if (!empty || !$from.depth || $from.parentOffset) return false
  const { attrs, type } = $from.parent
  if (attrs.depth) dispatch(state.tr.setNodeMarkup($from.before(), null, { ...attrs, depth: attrs.depth - 1 }))
  else if (type.name !== 'paragraph') dispatch(changeType(state.tr, $from.before(), 'paragraph'))
  else return false
  return true
}

function indent(state, dispatch, delta) {
  const { from, to } = state.selection
  const tr = state.tr
  state.doc.forEach((node, pos) => {
    if (pos > to || pos + node.nodeSize <= from) return
    const depth = Math.min(6, Math.max(0, node.attrs.depth + delta))
    if (depth !== node.attrs.depth) tr.setNodeMarkup(pos, null, { ...node.attrs, depth })
  })
  if (tr.docChanged) dispatch(tr)
  return true
}

function blockControl(node, getPos, view) {
  const kind = node.type.name
  const dom = makeObjectDOM(node)
  const { checked } = node.attrs
  let control
  if (kind === 'callout') control = el('span', 'callout-icon', svg('lightbulb', 20))
  else {
    const isTodo = kind === 'todo'
    const label = isTodo ? (checked ? 'Mark incomplete' : 'Mark complete') : (checked ? 'Expand block' : 'Collapse block')
    control = btn(isTodo ? checked ? 'square-check' : 'square' : checked ? 'chevron-right' : 'chevron-down',
      label, () => {
        const pos = getPos()
        if (pos == null) return
        const tr = view.state.tr.setNodeMarkup(pos, null, { ...node.attrs, checked: !checked })
        if (!isTodo) tr.setSelection(TextSelection.create(tr.doc, pos + 1))
        view.dispatch(tr)
      }, 'block-control')
    control.setAttribute(isTodo ? 'aria-pressed' : 'aria-expanded', String(isTodo ? checked : !checked))
    control.onmousedown = event => event.preventDefault()
  }
  control.contentEditable = 'false'
  const contentDOM = el('div', 'block-text')
  dom.append(control, contentDOM)
  return { dom, contentDOM, stopEvent: event => control.contains(event.target) }
}

// A remote edit can move an entire block. Resolve anchor and head
// separately by block ID to preserve the direction of the selection.
function followSelection(selection, tr) {
  const { doc } = tr
  if (selection instanceof NodeSelection) {
    const found = blockAt(doc, selection.node.attrs.id)
    return found?.node.eq(selection.node) ? NodeSelection.create(doc, found.pos) : null
  }
  if (!(selection instanceof TextSelection)) return selection.empty && tr.selection.empty ? tr.selection : null
  function point(previous) {
    const found = blockAt(doc, previous.parent.attrs.id)
    if (!found?.node.isTextblock) return null
    if (found.node.content.eq(previous.parent.content)) return found.pos + 1 + previous.parentOffset
    // A change inside the same block can shift its local offsets too.
    const bias = !selection.empty && previous.pos === selection.to ? -1 : 1
    const mapped = tr.mapping.map(previous.pos, bias)
    return doc.resolve(mapped).parent === found.node ? mapped : null
  }
  const anchor = point(selection.$anchor)
  const head = point(selection.$head)
  if (anchor === null || head === null) return null
  const next = TextSelection.create(doc, anchor, head)
  // A new block between the endpoints must not become selected for deletion.
  return selection.empty || next.content().eq(selection.content()) ? next : null
}

export function makeEditor(app, host, blocks) {
  const owner = app.id
  let view, hover, dragging, destroyed = false
  let suggestion, lastDismissed, chosen = 0, inline
  const controller = new AbortController()
  const { signal } = controller
  const valid = () => !destroyed && app.id === owner
  const focus = (end = false) => {
    if (!valid()) return
    const position = end ? Selection.atEnd(view.state.doc) : Selection.atStart(view.state.doc)
    view.dispatch(view.state.tr.setSelection(position).scrollIntoView())
    view.focus()
  }
  const select = (tr, pos) => {
    const target = tr.doc.nodeAt(pos)
    return tr.setSelection(target?.isTextblock ? TextSelection.create(tr.doc, pos + 1) : NodeSelection.create(tr.doc, pos))
  }
  function apply(tr, refocus = true) {
    if (!valid()) return
    view.dispatch(closeHistory(tr).scrollIntoView())
    if (refocus) view.focus()
    clearSuggest()
    hideHandles()
  }
  function find(id) {
    return valid() ? blockAt(view.state.doc, id) : null
  }
  function toggle(state, dispatch) {
    const active = currentBlock(state)
    if (!active) return false
    const { node, pos } = active
    if (!['toggle', 'todo'].includes(node.type.name)) return split(state, dispatch, true)
    dispatch(state.tr.setNodeMarkup(pos, null, { ...node.attrs, checked: !node.attrs.checked }))
    return true
  }
  function keys() {
    const map = {
      Enter: (state, dispatch) => split(state, dispatch),
      'Mod-Enter': toggle,
      'Shift-Enter': (state, dispatch) => {
        dispatch(state.tr.replaceSelectionWith(schema.nodes.hard_break.create()).scrollIntoView())
        return true
      },
      Backspace: backspace,
      Tab: (state, dispatch) => indent(state, dispatch, 1),
      'Shift-Tab': (state, dispatch) => indent(state, dispatch, -1),
      'Mod-z': undo, 'Mod-y': redo, 'Shift-Mod-z': redo,
      'Mod-k': state => {
        if (state.selection.empty) return false
        guard(editLink)()
        return true
      },
      'Mod-Shift-m': () => { app.tools.comments(app, selection()); return true },
      'Mod-d': state => {
        const active = currentBlock(state)
        if (active) duplicate(active.node.attrs.id)
        return true
      },
      ArrowUp: state => {
        if (state.selection.empty && state.selection.from === 1 && !state.selection.$from.parentOffset) {
          const title = $('.page-title')
          title.focus()
          title.setSelectionRange(title.value.length, title.value.length)
          return true
        }
        return false
      },
    }
    for (const [name, [, , shortcut]] of Object.entries(marks))
      map['Mod-' + shortcut.replace('Shift ', 'Shift-').replace(/.$/, char => char.toLowerCase())] = toggleMark(schema.marks[name])
    for (const [number, type] of ['paragraph', 'h1', 'h2', 'h3', 'todo', 'bullet', 'number', 'toggle', 'code', 'quote'].entries()) {
      map['Mod-Alt-' + number] = state => {
        const active = currentBlock(state)
        if (!active?.node.isTextblock) return false
        apply(changeType(state.tr, active.pos, type))
        return true
      }
    }
    return keymap(map)
  }

  function selection() {
    const { state } = view
    const { from, to } = state.selection
    const node = currentBlock(state)?.node
    return { block: node?.attrs.id || '', quote: state.doc.textBetween(from, to, '\n', '\n').slice(0, 240) }
  }

  function objectView(node) {
    const dom = makeObjectDOM(node)
    dom.contentEditable = 'false'
    const { target, id } = node.attrs
    const type = node.type.name
    if (type === 'divider') dom.append(el('hr'))
    if (type === 'image') {
      const caption = plain(toBlock(node))
      const image = el('img', { src: imageUrl(target), alt: caption || 'Uploaded image', loading: 'lazy',
        draggable: 'false', onerror: () => image.replaceWith(el('span', 'missing', svg('image-off'), 'Image unavailable')) })
      const edit = btn('pencil', 'Edit caption', async () => {
        const text = await ask('Image caption', 'Caption and alternative text', caption)
        const active = find(id)
        if (text === null || !active || !node.eq(active.node)) return
        const attrs = { ...node.attrs, runs: text ? [run(text)] : [] }
        apply(view.state.tr.setNodeMarkup(active.pos, null, attrs), false)
      }, 'caption-btn', caption || 'Add caption')
      dom.append(image, edit)
    }
    if (type === 'page' || type === 'database') {
      dom.dataset.target = target
      fillLink(dom)
    }
    return { dom, stopEvent: () => true, ignoreMutation: () => true }
  }
  function fillLink(dom) {
    const id = dom.dataset.target
    const target = app.index.find(id)
    if (!app.index.visible(id)) {
      dom.replaceChildren(el('span', 'missing', svg('file-text'), 'Page unavailable'))
    } else if (dom.dataset.type === 'database' && target.kind === 'database') {
      guard(drawTable)(app, dom, id, true)
    } else dom.replaceChildren(pageLink(target, 'linked-page'))
  }
  function linkView(mark) {
    const href = safeLink(mark.attrs.href)
    const id = pageId(href)
    const dom = el('a', id ? { href, class: 'internal-link', 'data-page': id } :
      { href, target: '_blank', rel: 'noopener noreferrer' })
    const contentDOM = el('span')
    if (id) {
      const icon = pageIcon(app.index.find(id), 16)
      icon.contentEditable = 'false'
      dom.append(icon)
    }
    dom.append(contentDOM)
    return { dom, contentDOM }
  }

  function makeState(blocks) {
    return EditorState.create({
      doc: fromBlocks(blocks),
      plugins: [structure, shortcuts(), keys(), keymap(baseKeymap), history(), dropCursor({ color: '#377bea', width: 2 }), gapCursor()],
    })
  }
  view = new EditorView(host, {
    state: makeState(blocks),
    attributes: { 'aria-label': 'Page content', role: 'textbox', 'aria-multiline': 'true',
      spellcheck: 'true', 'data-testid': 'editor' },
    nodeViews: {
      todo: (node, view, getPos) => blockControl(node, getPos, view),
      toggle: (node, view, getPos) => blockControl(node, getPos, view),
      callout: (node, view, getPos) => blockControl(node, getPos, view),
      image: objectView, divider: objectView, page: objectView, database: objectView,
    },
    markViews: { link: linkView },
    dispatchTransaction(tr) {
      const before = view.state
      const state = before.apply(tr)
      if (state.doc.childCount > 2000) {
        toast('Keep this page to 2,000 blocks. Move some text to another page.', 'error')
        return
      }
      view.updateState(state)
      if (before.doc !== state.doc) app.update({ blocks: toBlocks(state.doc) })
      syncControls()
    },
    handleKeyDown(_view, event) {
      if (event.isComposing || event.keyCode === 229) return false
      if (event.key === 'Escape' && (suggestion || inline)) {
        lastDismissed = signature()
        clearSuggest()
        clearInline()
        return true
      }
      if (!suggestion) return false
      const { options, box } = suggestion
      if (event.key === 'Enter' || event.key === 'Tab') {
        const option = options[chosen]
        if (!option) return false
        guard(choose)(option, suggestion)
        return true
      }
      if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return false
      const step = event.key === 'ArrowDown' ? 1 : -1
      chosen = (chosen + step + options.length) % options.length
      $$('.item', box).forEach((item, i) => item.classList.toggle('focused', chosen === i))
      $('.focused', box)?.scrollIntoView({ block: 'nearest' })
      return true
    },
    handlePaste(_view, event) {
      const data = event.clipboardData
      const image = Array.from(data.files || []).find(f => f.type.startsWith('image/'))
      if (image) { guard(insertImage)(image); return true }
      const text = data.getData('text/plain')
      const { state } = view
      const href = text && safeLink(text)
      if (href && !state.selection.empty && !(state.selection instanceof NodeSelection)) {
        const { from, to } = state.selection
        apply(state.tr.addMark(from, to, schema.marks.link.create({ href })))
        return true
      }
      if (data.getData('text/html') || state.selection.$from.parent.type.spec.code ||
        !/^([#>-] |##+ |[*+] |\d+\. |\[.\] |```)/m.test(text)) return false
      guard(pasteMarkdown)(text)
      return true
    },
    handleDrop(_view, event) {
      const file = event.dataTransfer.files[0]
      if (!file?.type.startsWith('image/')) return false
      const at = view.posAtCoords({ left: event.clientX, top: event.clientY })
      if (at) view.dispatch(view.state.tr.setSelection(Selection.near(view.state.doc.resolve(at.pos))))
      guard(insertImage)(file)
      return true
    },
  })

  async function pasteMarkdown(text) {
    const before = view.state
    const { parseMarkdown } = await import('./transfers.js')
    if (!valid() || view.state !== before) return
    const parsed = parseMarkdown(text)
    if (parsed.title) parsed.blocks.unshift(block('h1', parsed.title))
    apply(before.tr.replaceSelection(blockSlice(parsed.blocks)))
  }
  async function insertImage(file) {
    const active = currentBlock(view.state)
    if (!active) return
    const id = await upload(file, app.prefs.name)
    if (id) insertObject(active.node.attrs.id, block('image', '', { target: id }))
  }
  function insertObject(id, object) {
    const active = find(id)
    if (!active) return
    const { node, pos } = active
    const tr = view.state.tr
    const start = node.isTextblock && !node.content.size ? pos : pos + node.nodeSize
    const end = pos + node.nodeSize
    object.depth = node.attrs.depth
    const atom = fromBlock(object)
    const next = tr.doc.nodeAt(end)
    tr.replaceWith(start, end, next?.isTextblock ? atom : [atom, freshLine(atom)])
    tr.setSelection(TextSelection.create(tr.doc, start + atom.nodeSize + 1))
    apply(tr)
  }

  function signature() {
    const { from, to } = view.state.selection
    return from + ':' + to + ':' + view.state.doc.content.size
  }
  function clearSuggest() {
    suggestion?.box.remove()
    suggestion = undefined
    chosen = 0
  }
  function clearInline() {
    inline?.remove()
    inline = undefined
  }
  function recognise() {
    const { selection } = view.state
    const { $from } = selection
    if (!$from.depth || !selection.empty || $from.parent.type.spec.code) return
    const before = $from.parent.textBetween(0, $from.parentOffset, '\n', '\n')
    const match = before.match(/(?:^|\s)(\/|@|\[\[)([^\n/@[\]]{0,36})$/u)
    if (!match) return
    const [_, prefix, word] = match
    const text = word.trim().toLowerCase()
    const to = $from.pos
    const from = to - prefix.length - word.length
    const options = prefix === '/' ? commands.filter(type => {
      const label = choices[type][0]
      const alias = ({ todo: 'checkbox task check list', paragraph: 'plain p text', number: 'ordered', bullet: 'unordered',
        toggle: 'fold', image: 'photo picture upload', database: 'table board link', create: 'table board', page: 'mention reference' })[type]
      return (label + ' ' + type + ' ' + (alias || '')).toLowerCase().includes(text)
    }).map(type => ({ type, label: choices[type][0] })) :
      app.index.pages.filter(p => p.id !== owner && nameOf(p).toLowerCase().includes(text))
        .slice(0, 30).map(page => ({ page, label: nameOf(page) }))
    if (!options.length) return
    return { id: $from.parent.attrs.id, from, to, prefix, word, options }
  }
  function commandList(match) {
    if (suggestion?.from === match.from && suggestion.word === match.word && suggestion.prefix === match.prefix) return
    clearSuggest()
    const box = el('div', { class: 'popup menu commands', 'aria-label': match.prefix === '/' ? 'Block commands' : 'Mention page',
      role: 'listbox', onmousedown: event => event.preventDefault() })
    suggestion = { ...match, box }
    box.append(section(match.prefix === '/' ? 'Insert block' : 'Mention page'))
    match.options.forEach((option, i) => {
      const { type, page, label } = option
      const entry = el('button', { type: 'button', class: 'item command-option' + (i ? '' : ' focused'),
        role: 'option', onclick: guard(() => choose(option, match)) },
      page ? pageIcon(page) : el('span', 'command-glyph', svg(choices[type][1], 19)),
      el('span', 'command-words', el('strong', 'ellipsis', label),
        type && el('small', '', choices[type][2])))
      box.append(entry)
    })
    document.body.append(box)
    place(box, view.coordsAtPos(match.from), { offset: 9 })
  }

  async function choose(option, match) {
    clearSuggest()
    const { type, page } = option
    if (!valid()) return
    const active = find(match.id)
    if (!active) return
    const tr = view.state.tr
    if (match.from !== undefined) tr.delete(match.from, match.to)
    if (page) {
      const mark = schema.marks.link.create({ href: pageUrl(page.id) })
      const text = nameOf(page)
      tr.insertText(text + ' ', match.from)
      tr.addMark(match.from, match.from + text.length, mark).removeStoredMark(schema.marks.link)
      apply(tr)
      return
    }
    if (Object.hasOwn(textKinds, type)) {
      apply(changeType(tr, active.pos, type))
      return
    }
    if (tr.docChanged) apply(tr)
    let target = ''
    if (type === 'image') target = await app.tools.selectImage(app)
    if (type === 'new') target = await app.add(owner, 'page', false)
    if (type === 'create') target = await app.tools.newDatabase(app, owner, false)
    if (type === 'page' || type === 'database') {
      target = await app.tools.choosePage(app, {
        heading: type === 'database' ? 'Link a database' : 'Link to page',
        filter: page => page.id !== owner && (type !== 'database' || page.kind === 'database'),
      })
    }
    if (!valid() || (type !== 'divider' && !target)) return
    const kind = type === 'new' ? 'page' : type === 'create' ? 'database' : type
    insertObject(match.id, block(kind, '', { target }))
    if (type === 'new') await app.go(target, { focusTitle: true })
  }

  async function editLink() {
    if (!valid()) return
    const { state } = view
    const { from, to, $from } = state.selection
    const link = schema.marks.link
    const mark = link.isInSet($from.marks()) || link.isInSet($from.nodeAfter?.marks || [])
    const href = await app.tools.link(app, mark?.attrs.href || '')
    if (!valid() || href === null || view.state.doc !== state.doc) return
    const tr = state.tr.removeMark(from, to, link)
    if (href) tr.addMark(from, to, link.create({ href }))
    tr.setSelection(TextSelection.create(tr.doc, to))
    apply(tr)
  }
  function formatBar() {
    clearInline()
    const { state } = view
    const { from, to } = state.selection
    const bar = el('div', { class: 'popup format-bar', 'aria-label': 'Format selection', role: 'toolbar',
      onmousedown: event => event.preventDefault() })
    function formatButton(name, label, icon, fn) {
      const has = state.doc.rangeHasMark(from, to, schema.marks[name])
      const button = btn(icon, label, fn, has ? 'active' : '')
      button.setAttribute('aria-pressed', String(has))
      bar.append(button)
    }
    for (const [name, [title, icon, shortcut]] of Object.entries(marks)) {
      formatButton(name, title + ' (' + mod + shortcut + ')', icon, () => {
        const toggle = toggleMark(schema.marks[name])
        if (toggle(view.state, view.dispatch)) view.focus()
      })
    }
    formatButton('link', 'Link (' + mod + 'K)', 'link', editLink)
    bar.append(btn('message-square-plus', 'Comment on selection', () => app.tools.comments(app, selection())))
    document.body.append(bar)
    inline = bar
    const left = view.coordsAtPos(from)
    const right = view.coordsAtPos(to)
    const rect = { top: left.top, bottom: right.bottom, left: left.left, right: right.right }
    place(bar, rect, { above: true, align: 'centre', offset: 9 })
  }
  function syncControls() {
    if (!valid() || !view.hasFocus() || view.composing || signature() === lastDismissed) {
      clearInline()
      clearSuggest()
      return
    }
    lastDismissed = null
    const { selection } = view.state
    const match = recognise()
    if (match) commandList(match)
    else clearSuggest()
    if (selection instanceof TextSelection && !selection.empty) formatBar()
    else clearInline()
    if (small()) {
      const active = currentBlock(view.state)
      if (active) positionHandles(active.node.attrs.id)
    }
  }

  function insertLine(id, withCommands = false) {
    const active = find(id)
    if (!active) return
    const { node, pos } = active
    const at = pos + node.nodeSize
    const tr = view.state.tr.insert(at, fromBlock(block('paragraph', withCommands ? '/' : '', { depth: node.attrs.depth })))
    tr.setSelection(TextSelection.create(tr.doc, at + (withCommands ? 2 : 1)))
    view.dispatch(tr.scrollIntoView())
    view.focus()
    syncControls()
  }

  function deleteGroup(id) {
    const active = find(id)
    if (!active) return
    const { doc, tr } = view.state
    const end = groupEnd(doc, active.index)
    const to = end === doc.childCount ? doc.content.size : doc.resolve(0).posAtIndex(end)
    apply(tr.delete(active.pos, to))
  }
  function duplicate(id) {
    const active = find(id)
    if (!active) return
    const { doc, tr } = view.state
    const end = groupEnd(doc, active.index)
    const to = doc.resolve(0).posAtIndex(end)
    const copied = toBlocks(doc).slice(active.index, end).map(data => fromBlock({ ...data, id: key() }))
    tr.insert(to, copied)
    apply(select(tr, to))
  }
  function move(id, dest) {
    const active = find(id)
    if (!active) return
    const { doc, tr } = view.state
    const start = active.pos
    const end = doc.resolve(0).posAtIndex(groupEnd(doc, active.index))
    if (dest >= start && dest <= end) return
    const moving = doc.slice(start, end)
    const at = dest > start ? dest - (end - start) : dest
    tr.delete(start, end).replace(at, at, moving)
    apply(select(tr, at))
  }
  function shift(id, step) {
    const active = find(id)
    if (!active) return
    const { doc } = view.state
    const next = groupEnd(doc, active.index)
    if (step > 0 && next >= doc.childCount) return
    let index = step < 0 ? active.index - 1 : groupEnd(doc, next)
    if (index < 0) return
    while (step < 0 && index > 0 && doc.child(index).attrs.depth > active.node.attrs.depth) index--
    move(id, doc.resolve(0).posAtIndex(index))
  }
  function setAttr(id, changes) {
    const active = find(id)
    if (!active) return
    const tr = view.state.tr.setNodeMarkup(active.pos, null, { ...active.node.attrs, ...changes })
    apply(select(tr, active.pos))
  }
  function blockOptions(id, anchor) {
    const active = find(id)
    if (!active) return
    const { node, index } = active
    const pos = anchor.getBoundingClientRect()
    const contents = [
      section((textKinds[node.type.name] || atomKinds[node.type.name])[0]),
      item('plus', 'Insert below', () => insertLine(id, true)),
      item('copy', 'Duplicate', () => duplicate(id), mod + 'D'),
      item('message-square', 'Comment', () => app.tools.comments(app, { block: id,
        quote: plain(toBlock(node)).slice(0, 240) })),
    ]
    if (node.isTextblock) {
      contents.push(item('type', 'Turn into', () => menu(pos, Object.entries(textKinds).map(([type, [label, icon]]) =>
        item(icon, label, () => choose({ type }, { id }), type === node.type.name && svg('check', 15))),
      { commands: true, label: 'Turn into' })))
      contents.push(item('palette', 'Colour', () => menu(pos, Object.entries(tones).map(([tone, label]) =>
        item('', label, () => setAttr(id, { tone }), tone === node.attrs.tone && svg('check'), 'colour ' + tone)),
      { commands: true, label: 'Colour' })))
    }
    contents.push(separator())
    if (index) contents.push(item('arrow-up', 'Move up', () => shift(id, -1)))
    if (groupEnd(view.state.doc, index) < view.state.doc.childCount)
      contents.push(item('arrow-down', 'Move down', () => shift(id, 1)))
    const depth = node.attrs.depth
    if (index && depth < 6) contents.push(item('indent-increase', 'Indent', () => setAttr(id, { depth: depth + 1 }), 'Tab'))
    if (depth) contents.push(item('indent-decrease', 'Outdent', () => setAttr(id, { depth: depth - 1 }), 'Shift Tab'))
    contents.push(separator(), item('trash', 'Delete', () => deleteGroup(id), '', 'danger'))
    menu(anchor, contents, { commands: true, cls: 'block-menu', label: 'Block actions', dismiss: () => hideHandles() })
  }

  const add = btn('plus', 'Insert block below', () => insertLine(hover, true))
  let pointer, skipClick = false
  const grip = btn('grip-vertical', 'Block actions', event => {
    if (skipClick && event.detail) { skipClick = false; return }
    blockOptions(hover, grip)
  }, 'grip')
  const handles = el('div', { class: 'handles', hidden: true, onmousedown: event => event.preventDefault() }, add, grip)
  const line = el('div', { class: 'drop-line', hidden: true })
  host.append(handles, line)
  function hideHandles() {
    if ($('.block-menu') || pointer) return
    handles.hidden = true
    hover = null
  }
  function positionHandles(id) {
    if ($('.block-menu') || pointer) return
    const found = find(id)
    const dom = found && view.nodeDOM(found.pos)
    if (!dom || !dom.offsetHeight) return
    hover = id
    handles.hidden = false
    const bounds = dom.getBoundingClientRect()
    const outer = host.getBoundingClientRect()
    handles.style.top = (bounds.top - outer.top + (dom.matches('h1,h2,h3') ? 6 : 2)) + 'px'
    handles.style.left = (Math.min(bounds.left - outer.left, 0) - handles.offsetWidth - 3) + 'px'
  }
  host.addEventListener('mousemove', event => {
    if (dragging || handles.contains(event.target)) return
    const hovered = event.target.closest('[data-block]') || document.elementFromPoint(
      Math.max(host.getBoundingClientRect().left + 8, event.clientX), event.clientY)?.closest('[data-block]')
    if (hovered?.dataset.block && host.contains(hovered)) positionHandles(hovered.dataset.block)
  }, { signal })
  host.addEventListener('mouseleave', () => { if (!small()) hideHandles() }, { signal })
  // Keep the handle on the original block as the pointer crosses the
  // gutter. A short click still opens the keyboard-accessible menu.
  grip.onpointerdown = event => {
    if (event.button || !event.isPrimary || !find(hover)) return
    skipClick = false
    pointer = { x: event.clientX, y: event.clientY, id: event.pointerId, block: hover }
    grip.setPointerCapture(event.pointerId)
  }
  function dropPoint(y) {
    const { doc } = view.state
    for (const node of $$('.ProseMirror > [data-block]:not(.folded)', host)) {
      const bounds = node.getBoundingClientRect()
      if (y < bounds.top + bounds.height * .5) return { pos: find(node.dataset.block).pos, y: bounds.top }
    }
    return { pos: doc.content.size, y: view.dom.getBoundingClientRect().bottom }
  }
  function stopDrag() {
    pointer = null
    dragging = null
    line.hidden = true
    hideHandles()
  }
  grip.onpointermove = event => {
    if (event.pointerId !== pointer?.id) return
    if (!dragging && Math.hypot(pointer.x - event.clientX, pointer.y - event.clientY) < 5) return
    dragging = pointer.block
    const scroll = $('#scroll')
    const bounds = scroll.getBoundingClientRect()
    if (event.clientY < bounds.top + 28) scroll.scrollTop -= 18
    else if (event.clientY > bounds.bottom - 28) scroll.scrollTop += 18
    line.hidden = false
    line.style.top = dropPoint(event.clientY).y - host.getBoundingClientRect().top + 'px'
  }
  grip.onpointerup = event => {
    if (event.pointerId !== pointer?.id) return
    pointer = null
    if (!dragging) return
    skipClick = true
    move(dragging, dropPoint(event.clientY).pos)
    stopDrag()
  }
  grip.onlostpointercapture = event => { if (event.pointerId === pointer?.id) stopDrag() }
  grip.onpointercancel = stopDrag
  view.dom.addEventListener('focus', () => queueMicrotask(syncControls), { signal })
  view.dom.addEventListener('blur', () => {
    if (!view.hasFocus()) { clearSuggest(); clearInline() }
  }, { signal })
  view.dom.addEventListener('compositionend', () => requestAnimationFrame(syncControls), { signal })
  view.dom.addEventListener('click', event => {
    const anchor = event.target.closest('a')
    if (anchor?.target === '_blank') {
      event.preventDefault()
      window.open(anchor.href, '_blank', 'noopener,noreferrer')
    }
  }, { signal })
  $('#scroll').addEventListener('scroll', () => {
    clearInline()
    if (suggestion) place(suggestion.box, view.coordsAtPos(suggestion.from))
    if (!small()) hideHandles()
  }, { signal, passive: true })
  window.addEventListener('resize', () => { clearSuggest(); clearInline(); hideHandles() }, { signal })
  function reveal(id) {
    const active = find(id)
    if (!active) return false
    const tr = view.state.tr
    let depth = active.node.attrs.depth
    for (let i = active.index - 1; depth && i >= 0; i--) {
      const node = tr.doc.child(i)
      if (node.attrs.depth < depth) {
        depth = node.attrs.depth
        if (node.type.name === 'toggle' && node.attrs.checked) {
          tr.setNodeMarkup(tr.doc.resolve(0).posAtIndex(i), null, { ...node.attrs, checked: false })
        }
      }
    }
    apply(select(tr, active.pos), false)
    const dom = view.nodeDOM(active.pos)
    dom.scrollIntoView({ block: 'center' })
    dom.classList.add('spotlight')
    setTimeout(() => dom.classList.remove('spotlight'), 1700)
    return true
  }
  return {
    view, focus, selection, reveal,
    append() {
      const last = view.state.doc.lastChild
      if (last.type.name === 'paragraph' && !last.content.size) focus(true)
      else insertLine(last.attrs.id)
    },
    refresh(affected) {
      if (!valid()) return
      for (const link of $$('[data-type="page"], [data-type="database"]', view.dom)) {
        if (!affected || affected.has(link.dataset.target)) fillLink(link)
      }
      for (const link of $$('.internal-link', view.dom)) {
        if (affected && !affected.has(link.dataset.page)) continue
        const old = $('.page-icon', link)
        const next = pageIcon(app.index.find(link.dataset.page), 16)
        next.contentEditable = 'false'
        if (old && !old.isEqualNode(next)) old.replaceWith(next)
      }
    },
    replace(blocks) {
      const doc = fromBlocks(blocks)
      const { state } = view
      const start = state.doc.content.findDiffStart(doc.content)
      if (start == null) return
      // Replace only the changed slice. ProseMirror maps local undo history
      // through the remote change without making that change undoable.
      const { a, b } = state.doc.content.findDiffEnd(doc.content)
      const overlap = Math.max(0, start - Math.min(a, b))
      const tr = state.tr.replace(start, a + overlap, doc.slice(start, b + overlap))
      const next = followSelection(state.selection, tr)
      if (next) {
        tr.setSelection(next)
        if (next.empty && state.storedMarks && !view.composing) tr.setStoredMarks(state.storedMarks)
      } else {
        // The user's target was removed or rewritten. Stop typing until
        // they choose where to continue, without selecting a replacement.
        const at = tr.doc.resolve(tr.mapping.map(state.selection.head))
        tr.setSelection(TextSelection.between(at, at))
      }
      view.updateState(state.apply(closeHistory(tr).setMeta('addToHistory', false)))
      if (!next && view.hasFocus()) {
        view.dom.blur()
        const range = document.getSelection()
        if (view.dom.contains(range?.anchorNode)) range.removeAllRanges()
      }
      hideHandles()
      clearInline()
      clearSuggest()
    },
    history(direction) {
      if ((direction === 'undo' ? undo : redo)(view.state, view.dispatch)) view.focus()
    },
    destroy() {
      destroyed = true
      controller.abort()
      clearInline()
      clearSuggest()
      handles.remove()
      line.remove()
      view.destroy()
    },
  }
}
