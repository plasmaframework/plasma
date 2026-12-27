import { $, el, svg, btn, action, item, menu, dialog, closeMenu, redrawAfterMenu, separator, section, field, kvSelect,
  pageLink, dateOnly, avatar, toast, guard, confirmChoice } from './ui.js'
import { nameOf, cell, putCell, page, column, bytes, safeLink, clone, pageUrl } from './model.js'

const types = { text: 'Text', status: 'Status', select: 'Select', date: 'Date', checkbox: 'Checkbox', number: 'Number', url: 'URL' }
const glyph = { text: 'text-align-start', status: 'circle-dashed', select: 'chevron-down', date: 'calendar',
  checkbox: 'square-check', number: 'hash', url: 'link' }
const isChoice = type => type === 'status' || type === 'select'
const pending = new WeakMap()
const sortOrder = new Intl.Collator('en-AU', { numeric: true, sensitivity: 'base' })
function valueOf(row, id) { return id ? cell(row, id) : row.title }

function statusTone(value, index) {
  if (/^(done|finished|completed?|published|ready|approved)$/i.test(value)) return 'green'
  if (/^(in progress|active|doing|reading|in flight)$/i.test(value)) return 'blue'
  if (/^(review|in review|pending|waiting)$/i.test(value)) return 'orange'
  if (/^(blocked|cancelled|urgent)$/i.test(value)) return 'rose'
  if (/^(not started|backlog|to do|saved|planned)$/i.test(value)) return 'grey'
  return ['violet', 'blue', 'green', 'orange', 'rose', 'grey'][Math.max(0, index) % 6]
}
function chip(property, value) {
  const colour = statusTone(value, property.options.indexOf(value))
  return el('span', 'chip ' + colour, property.type === 'status' && el('span', 'status-dot'), el('span', 'ellipsis', value))
}
function display(property, value, placeholder = '') {
  if (property.type === 'checkbox') return svg(value === 'true' ? 'square-check' : 'square', 17)
  if (!value) return el('span', 'empty-value', placeholder)
  if (isChoice(property.type)) return chip(property, value)
  if (property.type === 'date') return el('span', 'ellipsis', dateOnly(value))
  if (property.type === 'text' && /^(owner|assignee|lead|person)$/i.test(property.label)) {
    return el('span', 'person', avatar(value), el('span', 'ellipsis', value))
  }
  return el('span', 'ellipsis', value)
}

function viewFor(app, id) {
  return Object.hasOwn(app.prefs.views, id) ? app.prefs.views[id] : {}
}
function changeView(app, id, changes) {
  app.preferences({ views: { ...app.prefs.views, [id]: { ...viewFor(app, id), ...changes } } })
  app.refreshTables()
}

export function rowsFor(app, id, state) {
  const settings = viewFor(app, id)
  let rows = app.index.children(id)
  const filterField = state.fields.find(c => c.id === settings.field)
  if (settings.filter && (!settings.field || filterField)) {
    const needle = settings.filter.toLocaleLowerCase()
    rows = rows.filter(row => {
      const raw = valueOf(row, settings.field || '')
      // A newly added checkbox is unchecked even before its first edit.
      const value = filterField?.type === 'checkbox' ? String(raw === 'true') : raw.toLocaleLowerCase()
      return settings.exact ? value === needle : value.includes(needle)
    })
  }
  if (settings.sort && (settings.by === '' || state.fields.some(c => c.id === settings.by))) {
    const field = state.fields.find(c => c.id === settings.by)
    rows = rows.toSorted((a, b) => {
      const left = valueOf(a, settings.by)
      const right = valueOf(b, settings.by)
      if (!left || !right) return !left - !right
      const result = field?.type === 'number' ? Number(left) - Number(right) : sortOrder.compare(left, right)
      return (settings.sort === 'desc' ? -1 : 1) * result
    })
  }
  return rows
}

// Folio mounts the panel on demand. The button still needs to announce
// its purpose and accept arrow keys before the controller exists.
function popupButton(button, kind, open) {
  button.setAttribute('aria-haspopup', kind)
  button.setAttribute('aria-expanded', 'false')
  const show = guard(event => open(button, event.key === 'ArrowUp' ? 'last' : 'first'))
  button.addEventListener('click', show)
  button.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
        (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return
    event.preventDefault()
    event.stopPropagation()
    show(event)
  })
  return button
}

function sortMenu(app, anchor, id, state, strategy) {
  const settings = viewFor(app, id)
  const choices = [{ id: '', label: 'Name', type: 'text' }, ...state.fields]
  menu(anchor, [section('Sort by'), ...choices.map(c => {
    const active = settings.sort && settings.by === c.id
    return item(glyph[c.type], c.label, () =>
      changeView(app, id, { sort: active && settings.sort === 'asc' ? 'desc' : 'asc', by: c.id }),
    active && svg(settings.sort === 'desc' ? 'arrow-down' : 'arrow-up', 15))
  }), settings.sort && separator(), settings.sort && item('x', 'Clear sort', () => changeView(app, id, { sort: '' }))],
  { align: 'right', commands: true, portal: true, strategy, label: 'Sort by' })
}

function filterMenu(app, anchor, id, state) {
  const settings = viewFor(app, id)
  const select = el('select', { 'aria-label': 'Filter property' }, el('option', { value: '' }, 'Name'),
    state.fields.map(c => el('option', { value: c.id, selected: settings.field === c.id }, c.label)))
  const match = el('div', 'filter-value')
  let value, exact
  function refresh() {
    const property = state.fields.find(c => c.id === select.value)
    const previous = select.value === (settings.field || '') ? settings.filter || '' : ''
    const list = property?.type === 'checkbox' ? ['true', 'false'] : property?.options || []
    exact = !!list.length
    value = exact ? el('select', { 'aria-label': 'Filter value' },
      el('option', { value: '' }, 'Any value'),
      list.map(v => el('option', { value: v, selected: previous === v }, v))) :
      el('input', { value: previous, placeholder: 'Contains…', 'aria-label': 'Filter value', maxlength: 200 })
    match.replaceChildren(field(exact ? 'Is' : 'Contains', value))
  }
  select.onchange = refresh
  refresh()
  const form = el('form', 'menu-form', field('Filter by', select), match,
    el('div', 'buttons', action('Clear', () => { closeMenu(true); changeView(app, id, { filter: '' }) }),
      el('button', { type: 'submit', class: 'btn primary' }, 'Apply')))
  form.onsubmit = event => {
    event.preventDefault()
    closeMenu(true)
    changeView(app, id, { filter: value.value.trim(), field: select.value, exact })
  }
  menu(anchor, form, { label: 'Filter rows', align: 'right', focus: value, portal: true })
}

function propertyEditor(app, id, state, property) {
  if (!property && state.fields.length >= 16) throw new Error('A database can have up to 16 properties.')
  const revision = app.index.find(id)?.revision
  const { body, close } = dialog(property ? 'Edit property' : 'New property', { cls: 'compact' })
  const name = el('input', { value: property?.label || '', placeholder: 'Property name', required: true })
  const type = kvSelect('Property type', types, property?.type || 'text')
  const options = el('textarea', { rows: 5, placeholder: 'One option per line' }, property?.options.join('\n') || '')
  const list = field('Options', options, 'One per line, up to 24 options.')
  type.onchange = () => {
    list.hidden = !isChoice(type.value)
    if (type.value === 'status' && !options.value.trim()) options.value = 'Not started\nIn progress\nDone'
  }
  type.onchange()
  const submit = el('button', { type: 'submit', class: 'btn primary' }, 'Save property')
  const remove = property && action('Remove', async () => {
    if (!await confirmChoice('Remove property?', 'This hides the column. Existing values stay with each row in case you restore the schema from history.', 'Remove', true)) return
    await app.mutate(id, db => { db.fields = db.fields.filter(p => p.id !== property.id) }, revision)
    close()
  }, 'danger push-left')
  const form = el('form', '', field('Name', name), field('Type', type), list,
    el('div', 'buttons', remove, action('Cancel', () => close()), submit))
  form.onsubmit = guard(async event => {
    event.preventDefault()
    const label = name.value.trim()
    if (!label || bytes(label) > 80) throw new Error('Use a name of up to 80 bytes.')
    if (label.toLowerCase() === 'name' || state.fields.some(c =>
      c.id !== property?.id && c.label.toLowerCase() === label.toLowerCase()))
      throw new Error('A property with this name already exists.')
    const names = isChoice(type.value) ? options.value.split(/\r?\n/).map(s => s.trim()).filter(Boolean) : []
    if (isChoice(type.value) && (!names.length || names.length > 24 ||
      names.some(s => bytes(s) > 80) || new Set(names.map(s => s.toLowerCase())).size !== names.length))
      throw new Error('Enter 1–24 distinct options of up to 80 bytes each.')
    const updated = column(label, type.value, names, property?.id)
    submit.disabled = true
    try {
      await app.mutate(id, db => {
        if (property) db.fields = db.fields.map(col => col.id === property.id ? updated : col)
        else db.fields.push(updated)
      }, revision)
      close()
    } finally { submit.disabled = false }
  })
  body.append(form)
  name.focus()
  name.select()
}

function setValue(app, row, state, property, value) {
  if (cell(row, property.id) === value) return
  return app.mutate(row.id, page => {
    const ids = new Set(state.fields.map(f => f.id))
    if (page.parent !== row.parent) throw new Error('This record has moved.')
    if (page.values.length >= 16 && !page.values.some(c => c.id === property.id)) {
      const spare = page.values.find(c => !ids.has(c.id))
      if (spare) page.values.splice(page.values.indexOf(spare), 1)
    }
    putCell(page, property.id, value)
  }, row.revision)
}

function cellEditor(app, anchor, row, state, property) {
  const current = cell(row, property.id)
  const save = value => setValue(app, row, state, property, value)
  if (property.type === 'checkbox') return save(current === 'true' ? 'false' : 'true')
  if (isChoice(property.type)) {
    const choices = property.options.map(value => el('button', { type: 'button', class: 'item',
      'data-value': value, 'data-label': value, 'aria-label': value },
      chip(property, value), value === current && svg('check', 15)))
    const clear = el('button', { type: 'button', class: 'item', 'data-value': '', 'data-label': 'Clear value' },
      svg('x', 17), 'Clear value')
    menu(anchor, [section(property.label), ...choices, separator(), clear], {
      label: property.label,
      choices: {
        portal: true,
        defaultValue: property.options.includes(current) ? current : '',
        onSelect: guard(value => { closeMenu(true); return save(value) }),
      },
    })
    return
  }
  const text = property.type === 'text'
  const input = text
    ? el('textarea', { rows: 3, placeholder: property.label, 'aria-describedby': 'cell-keys' })
    : el('input', { type: property.type, step: 'any',
      placeholder: property.type === 'url' ? 'https://…' : property.label })
  input.value = current
  // Textareas normalise line endings. A date or number control can also
  // start blank after a type change, even when the cell still has data.
  const initial = input.value
  const submit = el('button', { class: 'btn primary', type: 'submit' }, 'Save')
  const href = property.type === 'url' && safeLink(current)
  const form = el('form', 'menu-form', field(property.label, input),
    text && el('small', { id: 'cell-keys', class: 'muted' }, 'Enter to save. Shift+Enter for a new line.'),
    href && el('a', { href, target: '_blank', rel: 'noopener noreferrer', class: 'btn' }, svg('external-link', 15), 'Open link'),
    el('div', 'buttons', action('Clear', () => { closeMenu(true); return save('') }), submit))
  form.onsubmit = guard(async event => {
    event.preventDefault()
    if (input.value === initial) { closeMenu(true); return }
    if (property.type === 'url' && input.value && !safeLink(input.value)) throw new Error('Enter a complete web address.')
    submit.disabled = true
    try {
      await save(input.value)
      if (form.isConnected) closeMenu(true)
    } finally { submit.disabled = false }
  })
  if (text) input.onkeydown = event => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return
    event.preventDefault()
    if (!submit.disabled) form.requestSubmit()
  }
  menu(anchor, form, { label: 'Edit ' + property.label, portal: true })
  if (text) input.select()
}

function valueButton(app, row, state, property, placeholder = '') {
  const value = cell(row, property.id)
  const node = el('button', { class: 'cell value-' + property.type, type: 'button',
    'data-column': property.id,
    'aria-label': property.label + ' for ' + nameOf(row) + (value ? ', ' + value : ''),
    'aria-pressed': property.type === 'checkbox' ? String(value === 'true') : undefined,
  }, display(property, value, placeholder))
  const edit = () => cellEditor(app, node, row, state, property)
  if (isChoice(property.type)) return popupButton(node, 'listbox', edit)
  node.addEventListener('click', guard(edit))
  return node
}

async function newRow(app, id, state, group, value) {
  const { body, close } = dialog('New record', { cls: 'compact' })
  const input = el('input', { placeholder: 'Untitled', autocomplete: 'off', required: true })
  const submit = el('button', { type: 'submit', class: 'btn primary' }, 'Create')
  const main = group || state.fields.find(c => c.type === 'status')
  const select = main && el('select', {}, el('option', { value: '' }, 'No value'),
    main.options.map((name, i) => el('option', {
      value: name, selected: value === undefined ? i === 0 : value === name,
    }, name)))
  const form = el('form', '', field('Name', input), select && field(main.label, select),
    el('div', 'buttons', action('Cancel', () => close()), submit))
  form.onsubmit = guard(async event => {
    event.preventDefault()
    const title = input.value.trim()
    if (!title || bytes(title) > 240) throw new Error('Choose a name of up to 240 bytes.')
    const row = page({ title, parent: id })
    if (main && select.value) putCell(row, main.id, select.value)
    submit.disabled = true
    try {
      const newId = await app.create(row, { open: false })
      close()
      toast('Record created', '', action('Open', () => app.go(newId)))
    } finally { submit.disabled = false }
  })
  body.append(form)
  input.focus()
}

function nameTable(title, rows) {
  const head = el('tr', '',
    el('th', { scope: 'col', class: 'primary-col' }, el('span', 'col-label', svg('type', 15), 'Name')))
  const body = el('tbody')
  for (const row of rows) {
    const name = pageLink(row, 'row-link')
    name.setAttribute('aria-label', 'Open ' + nameOf(row))
    body.append(el('tr', { 'data-row': row.id }, el('td', '', name)))
  }
  return el('table', { 'aria-label': title }, el('thead', '', head), body)
}

function fillColumns(app, id, state, rows, grid) {
  const head = grid.tHead.rows[0]
  for (const property of state.fields) {
    const label = el('button', { type: 'button', class: 'col-label', 'aria-label': 'Edit property ' + property.label,
      onclick: guard(() => propertyEditor(app, id, state, property)) },
    svg(glyph[property.type], 15), el('span', 'ellipsis', property.label))
    head.append(el('th', { scope: 'col', class: 'col-' + property.type }, label))
  }
  head.append(el('th', { scope: 'col', class: 'thin-col' },
    btn('plus', 'Add property', () => propertyEditor(app, id, state))))
  const body = grid.tBodies[0]
  const lines = [...body.rows]
  rows.forEach((row, i) => {
    lines[i].append(...state.fields.map(property => el('td', '', valueButton(app, row, state, property))),
      el('td', 'thin-col', btn('ellipsis', 'Options for ' + nameOf(row),
        event => app.tools.more(app, event.currentTarget, row.id), 'row-more')))
  })
  if (!rows.length) body.replaceChildren(el('tr', '', el('td', { colspan: state.fields.length + 2, class: 'empty-table' },
    viewFor(app, id).filter ? 'No matching records' : 'Create your first record below')))
}

function table(app, id, state, rows) {
  const grid = nameTable(nameOf(state), rows)
  fillColumns(app, id, state, rows, grid)
  return el('div', 'table-scroll', grid)
}

function board(app, id, state, rows, group) {
  if (!group) return el('div', 'board-empty', 'Choose a status or select property to group the board.',
    btn('plus', 'Add property', () => propertyEditor(app, id, state), 'subtle', 'Add property'))
  const lanes = el('div', { class: 'board', 'aria-label': 'Board grouped by ' + group.label })
  let moving
  const values = [...group.options]
  for (const row of rows) if (!values.includes(cell(row, group.id))) values.push(cell(row, group.id))
  if (!values.length) values.push('')
  for (const value of values) {
    const cards = rows.filter(row => cell(row, group.id) === value)
    const lane = el('section', { class: 'lane', 'aria-label': value || 'No value' },
      el('div', 'lane-heading', value ? chip(group, value) : el('strong', '', 'No value'),
        el('span', 'count', cards.length), btn('plus', 'New record in ' + (value || 'No value'),
          () => newRow(app, id, state, group, value))))
    lane.ondragover = event => {
      if (!moving) return
      event.preventDefault()
      event.stopPropagation()
      event.dataTransfer.dropEffect = 'move'
      lane.classList.add('over')
    }
    lane.ondragleave = event => { if (!lane.contains(event.relatedTarget)) lane.classList.remove('over') }
    lane.ondrop = guard(async event => {
      if (!moving) return
      event.preventDefault()
      event.stopPropagation()
      lane.classList.remove('over')
      const row = moving
      moving = null
      await setValue(app, row, state, group, value)
    })
    for (const row of cards) {
      const card = el('article', { class: 'record', 'data-row': row.id, draggable: 'true' },
        pageLink(row, 'record-name'),
        popupButton(btn('move-right', 'Move ' + nameOf(row), null, 'move-record'), 'listbox',
          anchor => cellEditor(app, anchor, row, state, group)))
      for (const field of state.fields) {
        if (field === group || !cell(row, field.id)) continue
        card.append(valueButton(app, row, state, field))
      }
      card.ondragstart = event => {
        event.stopPropagation()
        moving = row
        event.dataTransfer.setData('application/x-folio-row', row.id)
        event.dataTransfer.effectAllowed = 'move'
      }
      card.ondragend = () => {
        moving = null
        lanes.querySelectorAll('.over').forEach(c => c.classList.remove('over'))
      }
      lane.append(card)
    }
    lanes.append(lane)
  }
  return lanes
}
function controls(app, id, state, inline, settings, group) {
  const { sort, by, filter, field } = settings
  const fieldName = col => state.fields.find(c => c.id === col)?.label || 'Name'
  const current = settings.mode === 'board' ? 'board' : 'table'
  const tabs = el('div', 'view-options')
  for (const [value, label, icon] of [['table', 'Table', 'table-2'], ['board', 'Board', 'columns-3']]) {
    const tab = btn(icon, label, () => changeView(app, id, { mode: value }),
      'view-tab' + (current === value ? ' selected' : ''), label)
    tab.setAttribute('aria-pressed', String(current === value))
    tabs.append(tab)
  }
  const toolbar = el('div', 'table-tools', tabs)
  const command = (icon, label, open, cls = '') =>
    popupButton(btn(icon, label, null, 'table-tool' + cls), 'menu', open)
  if (current === 'board') {
    toolbar.append(command('group', 'Group by', (anchor, strategy) => {
      menu(anchor, [section('Group by'),
        ...state.fields.filter(c => isChoice(c.type)).map(c =>
          item(glyph[c.type], c.label, () => changeView(app, id, { group: c.id }), c === group && svg('check'))),
        item('plus', 'Add property', () => propertyEditor(app, id, state))],
      { align: 'right', commands: true, portal: true, strategy, label: 'Group by' })
    }))
  }
  toolbar.append(btn('list-filter', 'Filter', event => filterMenu(app, event.currentTarget, id, state),
    'table-tool' + (filter ? ' active' : '')),
  command('arrow-up-down', 'Sort', (anchor, strategy) => sortMenu(app, anchor, id, state, strategy),
    sort ? ' active' : ''),
  command('ellipsis', 'Database options', (anchor, strategy) => menu(anchor, [
    inline && item('arrow-up-right', 'Open database', () => app.go(id)),
    item('plus', 'Add property', () => propertyEditor(app, id, state)),
    item('file-down', 'Export view as CSV', () => app.tools.exportCSV(app, id, state)),
    item('settings-2', 'Reset view', () => changeView(app, id,
      { filter: '', sort: '', mode: 'table', group: '' })),
  ], { align: 'right', commands: true, portal: true, strategy, label: 'Database options' })),
  btn('plus', 'New record', () => newRow(app, id, state), 'primary new-row', 'New'))
  return el('div', '', toolbar, (filter || sort) && el('div', 'active-rules',
    filter && btn('x', 'Remove filter', () => changeView(app, id, { filter: '' }), 'subtle',
      fieldName(field) + (settings.exact ? ' is ' : ' contains ') + filter),
    sort && btn('x', 'Remove sort', () => changeView(app, id, { sort: '' }), 'subtle',
      fieldName(by) + (sort === 'desc' ? ' ↓' : ' ↑'))))
}

// Capture focus at commit time. A user may have moved on while a save was
// pending. Row and column IDs survive edited labels, values and sort order.
function redraw(host, body) {
  const ticket = pending.get(host)
  redrawAfterMenu(host, () => {
    if (!host.isConnected || pending.get(host) !== ticket) return
    const current = document.activeElement
    const owner = host.contains(current) && current.matches('a,button,[data-link-focus]') ? current : null
    const row = owner?.closest('[data-row]')?.dataset.row
    const fieldId = owner?.dataset.column
    const label = owner?.getAttribute('aria-label')
    const previous = $('.table-scroll,.board', host)?.scrollLeft || 0
    host.replaceChildren(body)
    const scroll = $('.table-scroll,.board', host)
    if (scroll && previous) scroll.scrollLeft = previous
    const link = row && owner.matches('a,[data-link-focus]')
    if (!fieldId && !label && !link) return
    const scope = row ? $('[data-row="' + CSS.escape(row) + '"]', host) : host
    const selector = link ? '[data-link-focus],a[href]' :
      fieldId ? '[data-column="' + CSS.escape(fieldId) + '"]' :
      '[aria-label="' + CSS.escape(label) + '"]'
    const target = scope?.matches(selector) ? scope : scope?.querySelector(selector) || $('.view-tab[aria-pressed="true"]', host)
    target?.focus()
  })
}

function linkedTitle(id, page) {
  return el('h2', 'collection-title',
    el('a', { href: pageUrl(id), 'aria-label': 'Open database ' + nameOf(page) },
      nameOf(page), svg('arrow-up-right', 18)))
}

// Gecko skips anchors under contenteditable, even inside a read-only
// object. Give their containers one keyboard stop and keep real hrefs for
// pointer navigation, link copying and opening records in another tab.
function linkedKeys(collection) {
  const gecko = CSS.supports('-moz-appearance', 'none')
  for (const link of collection.querySelectorAll('a[href]')) {
    if (!gecko) { link.tabIndex = 0; continue }
    const owner = link.parentElement
    owner.tabIndex = 0
    owner.dataset.linkFocus = ''
    owner.setAttribute('aria-label', link.getAttribute('aria-label') || link.textContent)
    link.tabIndex = -1
    owner.onkeydown = event => {
      if (event.target !== owner || event.key !== 'Enter' || event.isComposing || event.defaultPrevented) return
      event.preventDefault()
      if (event.metaKey || event.ctrlKey || event.shiftKey) window.open(link.href, '_blank', 'noopener')
      else link.click()
    }
  }
}

const previews = new WeakMap()
const showNames = view => view.mode !== 'board' && !view.filter && !view.sort

// An unrelated edit can replace the whole workspace index. Only compare the
// visible names, icons and order that the user can already interact with.
function sameNames(before, rows) {
  if (!before || !rows) return before === rows
  return before.length === rows.length && before.every((row, i) =>
    row.id === rows[i].id && row.title === rows[i].title && row.icon === rows[i].icon && row.kind === rows[i].kind)
}

// The index already has the names for a default linked table. Saved views
// need the column types before they can filter, sort or group the records.
function previewTable(id, page, rows) {
  const tools = el('div', 'table-tools')
  const root = el('div', 'collection', linkedTitle(id, page), tools)
  let grid
  if (rows) {
    grid = nameTable(nameOf(page) + ' names', rows)
    grid.tHead.rows[0].append(el('th', { scope: 'col' }, el('span', 'col-label', 'Properties')))
    for (const row of [...grid.tBodies[0].rows]) row.append(el('td'))
    if (!rows.length) grid.tBodies[0].append(el('tr', '', el('td', { colspan: 2, class: 'empty-table' }, 'No records')))
    root.append(el('div', 'table-scroll', grid), el('div', 'add-record'))
  }
  linkedKeys(root)
  const preview = { root, grid, tools, id, title: nameOf(page), rows }
  previews.set(root, preview)
  return preview
}

export async function drawTable(app, host, id, inline = false) {
  const previous = previews.get(host.firstElementChild)
  const ticket = {}
  pending.set(host, ticket)
  const page = app.index.find(id)
  if (!page || !app.index.visible(id)) { redraw(host, el('div', 'missing', 'Database unavailable')); return }
  let preview
  if (inline && (!host.firstChild || previous)) {
    const rows = showNames(viewFor(app, id)) ? app.index.children(id) : null
    if (previous?.id === id && previous.title === nameOf(page) && sameNames(previous.rows, rows)) {
      preview = previous
    } else {
      preview = previewTable(id, page, rows)
      if (previous) redraw(host, preview.root)
      else host.append(preview.root)
    }
    // Retry is about to leave the toolbar. Keep a keyboard user in this block.
    if (preview.tools.contains(document.activeElement)) {
      $('[data-link-focus],a', preview.root)?.focus({ preventScroll: true })
    }
    preview.root.setAttribute('aria-busy', 'true')
    preview.tools.replaceChildren(el('span', { role: 'status', class: 'muted' }, 'Loading properties…'))
  }
  // The editor keeps the block connected when a peer trashes its target.
  // A late success or error must leave the replacement in place.
  const current = () => pending.get(host) === ticket && host.isConnected &&
    app.index.visible(id) && app.index.find(id)?.kind === 'database' &&
    (!inline || host.dataset.target === id)
  let state
  try { state = await app.database(id) }
  catch (error) {
    if (!current()) return
    const retry = action('Retry', () => drawTable(app, host, id, inline))
    if (preview && (!error.status || error.status >= 500)) {
      preview.root.removeAttribute('aria-busy')
      preview.tools.replaceChildren(el('span', { role: 'alert', class: 'muted' }, 'Properties unavailable.'), retry)
    } else redraw(host, el('div', 'missing', error.message, retry))
    return
  }
  if (!state || !current()) return
  const settings = viewFor(app, id)
  const choices = state.fields.filter(c => isChoice(c.type))
  const group = choices.find(c => c.id === settings.group) || choices[0]
  const rows = rowsFor(app, id, state)
  const toolbar = controls(app, id, state, inline, settings, group)
  const add = btn('plus', 'New record below', () => newRow(app, id, state), 'add-record', 'New record')
  // Keep each link in the document, even between pointerdown and click.
  if (preview?.grid && showNames(settings) && preview.title === nameOf(state) && sameNames(preview.rows, rows)) {
    previews.delete(preview.root)
    const { grid, root, tools } = preview
    grid.setAttribute('aria-label', nameOf(state))
    for (const cell of grid.querySelectorAll('tr > :nth-child(2)')) cell.remove()
    fillColumns(app, id, state, rows, grid)
    tools.replaceWith(toolbar)
    root.lastElementChild.replaceWith(add)
    root.dataset.database = id
    root.removeAttribute('aria-busy')
    return
  }
  const body = el('div', { class: 'collection', 'data-database': id })
  if (inline) body.append(linkedTitle(id, state))
  body.append(toolbar, settings.mode === 'board' ? board(app, id, state, rows, group) : table(app, id, state, rows), add)
  if (inline) linkedKeys(body)
  redraw(host, body)
}

export async function drawProperties(app, host) {
  const ticket = {}
  pending.set(host, ticket)
  const parent = app.state.parent
  if (app.index.find(parent)?.kind !== 'database') { redraw(host, document.createDocumentFragment()); return }
  const state = await app.database(parent)
  if (!host.isConnected || !state || parent !== app.state.parent || pending.get(host) !== ticket) return
  const row = { ...app.index.find(app.id), ...app.state, revision: app.revision }
  redraw(host, el('div', 'properties',
    state.fields.map(property => el('div', 'property-row',
      el('span', 'col-label', svg(glyph[property.type], 16), el('span', 'ellipsis', property.label)),
      valueButton(app, row, state, property, 'Empty'))),
    btn('plus', 'Add property', () => propertyEditor(app, parent, state), 'add-record', 'Add property')))
}
