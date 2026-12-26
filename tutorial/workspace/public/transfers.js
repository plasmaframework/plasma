// Folio's portable formats. MarkdownIt only tokenises input. No HTML is
// rendered, no images are fetched and CSV fields remain plain strings.
import MarkdownIt from './markdown-engine.js'
import { block, bytes, cell, column, imageUrl, pageUrl, run, safeLink, validId } from './model.js'

const markdown = new MarkdownIt({ html: false, linkify: false, typographer: false }).disable('table')
const markNames = Object.keys(run('')).filter(name => name !== 'text')
const joined = runs => runs.map(run => run.text).join('')

function source(text) {
  if (typeof text !== 'string' || text.includes('\0') || /[\uD800-\uDFFF]/u.test(text)) {
    throw new Error('Choose a UTF-8 text file without binary data.')
  }
  if (text.length > 512000 || bytes(text) > 512000) throw new Error('Choose a file of 500 KiB or less.')
  return text.replace(/^\uFEFF/, '')
}

function checkedTitle(value) {
  if (/[\r\n]/.test(value) || bytes(value) > 240) {
    throw new Error('Keep each page title on one line, up to 240 bytes.')
  }
  return value
}

function inline(tokens) {
  const runs = []
  const style = run('')
  const add = (text, code = false) => {
    if (!text) return
    const previous = runs.at(-1)
    style.code = code
    if (previous && markNames.every(key => previous[key] === style[key])) {
      previous.text += text
    } else {
      if (runs.length >= 16000) throw new Error('Reduce the amount of formatting in this file.')
      runs.push({ ...style, text })
    }
  }
  for (const token of tokens) {
    switch (token.type) {
      case 'strong_open': case 'strong_close': style.bold = token.nesting === 1; break
      case 'em_open': case 'em_close': style.italic = token.nesting === 1; break
      case 's_open': case 's_close': style.strike = token.nesting === 1; break
      case 'link_open': style.href = safeLink(token.attrGet('href') || ''); break
      case 'link_close': style.href = ''; break
      case 'hardbreak': case 'softbreak': add('\n'); break
      case 'code_inline': add(token.content, true); break
      case 'image': add(joined(inline(token.children || [])) || 'Image'); break
      default: add(token.content)
    }
  }
  return runs
}

/** Parse one new page. Returns { title, blocks } with page-local IDs.
 * Only a leading H1 sets the title. Use the filename if title is empty.
 * Other headings keep their levels up to H3. Remote images become captions
 * and pipe tables stay editable text. The caller creates the page on success.
 */
export function parseMarkdown(text) {
  const tokens = markdown.parse(source(text), {})
  const blocks = []
  const lists = []
  const items = []
  let quotes = 0
  let count = 0
  let title = ''
  function append(type, runs, depth, checked = false, target = '') {
    if (blocks.length >= 2000) throw new Error('Split the file into pages of up to 2,000 blocks.')
    if (depth > 6) throw new Error('Use up to six levels of indentation.')
    const entry = block(type, runs, { depth, checked, target })
    count += entry.runs.length
    if (count > 16000) throw new Error('Reduce the amount of formatting in this file.')
    blocks.push(entry)
  }
  for (const [index, token] of tokens.entries()) {
    switch (token.type) {
      case 'ordered_list_open': lists.push('number'); continue
      case 'bullet_list_open': lists.push('bullet'); continue
      case 'bullet_list_close': case 'ordered_list_close': lists.pop(); continue
      case 'list_item_open': items.push({ type: lists.at(-1), first: true }); continue
      case 'list_item_close': {
        const item = items.pop()
        if (item.first) append(item.type, [], items.length)
        continue
      }
      case 'blockquote_open': quotes++; continue
      case 'blockquote_close': quotes--; continue
    }
    if (!['inline', 'fence', 'code_block', 'hr'].includes(token.type)) continue
    const item = items.at(-1)
    const first = item?.first
    const depth = items.length - (first ? 1 : 0)
    if (item) item.first = false
    if (token.type === 'hr') {
      append('divider', [], depth)
      continue
    }
    if (token.type !== 'inline') {
      const language = token.info.trim().split(/\s+/, 1)[0]
      append('code', token.content.replace(/\n$/, ''), depth, false,
        /^[\w+.-]{1,80}$/.test(language) ? language : '')
      continue
    }
    const children = token.children
    if (children.length === 1 && children[0].type === 'image') {
      const id = /^\/api\/media\/([A-Za-z0-9_-]{1,64})$/.exec(children[0].attrGet('src'))?.[1]
      if (id) {
        append('image', inline(children[0].children || []), depth, false, id)
        continue
      }
    }
    const runs = inline(children)
    const opening = tokens[index - 1]
    const heading = opening.type === 'heading_open' && joined(runs).trim()
    if (heading && opening.tag === 'h1' && index === 1) {
      title = checkedTitle(joined(runs).trim().replace(/\n/g, ' '))
      continue
    }
    let type = heading ? (['h1', 'h2'].includes(opening.tag) ? opening.tag : 'h3') : 'paragraph'
    let checked = false
    if (first) {
      type = item.type
      const task = /^\[([ xX])\](?:[ \t]+|$)/.exec(token.content)
      if (task && runs[0]?.text.startsWith(task[0])) {
        type = 'todo'
        checked = task[1] !== ' '
        runs[0].text = runs[0].text.slice(task[0].length)
        if (!runs[0].text) runs.shift()
      }
    } else if (quotes) {
      type = 'quote'
      if (/^\[!NOTE\](?:\n|$)/.test(runs[0]?.text)) {
        type = 'callout'
        runs[0].text = runs[0].text.replace(/^\[!NOTE\]\n?/, '')
        if (!runs[0].text) runs.shift()
      }
    }
    append(type, runs, depth, checked)
  }
  if (!blocks.length) append('paragraph', [], 0)
  const page = { title, blocks }
  // Reserve space for page metadata and the revision envelope.
  if (bytes(JSON.stringify(page)) > 1024 * 1024 - 4096) throw new Error('Split this page or simplify its formatting.')
  return page
}

// Quote literal Markdown syntax and keep authored HTML as text. Code fences
// are always longer than the longest backtick sequence in the code itself.
function escapeText(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/[\\`*_[\]~|!]/g, '\\$&').replace(/\]\(/g, ']\\(').replace(/^([#+=-])/gm, '\\$1')
    .replace(/^(\d{1,9})([.)])(?=\s)/gm, '$1\\$2')
}

function ticks(text, width) {
  for (const match of text.matchAll(/`+/g)) width = Math.max(width, match[0].length + 1)
  return '`'.repeat(width)
}

function delimiters(run) {
  const tags = []
  const href = safeLink(run.href || '')
  if (href) tags.push('](' + href.replace(/&/g, '&amp;').replace(/[()]/g, '\\$&') + ')')
  if (run.bold) tags.push('**')
  if (run.italic) tags.push('*')
  if (run.strike) tags.push('~~')
  return tags
}

function renderRuns(runs) {
  let output = ''
  let active = []
  const tags = runs.map(delimiters)
  // Retain the outer marks when an adjacent run adds a nested one. Put
  // boundary spaces outside emphasis delimiters but inside continuous links.
  function retain(next) {
    let count = 0
    while (count < active.length && next.includes(active[count])) count++
    while (active.length > count) output += active.pop()
  }
  for (const [i, run] of runs.entries()) {
    const text = run.text
    if (!text) continue
    retain(tags[i])
    if (!run.code) {
      if (!text.trim()) { output += text; continue }
      output += text.slice(0, text.length - text.trimStart().length)
    }
    for (const end of tags[i]) {
      if (active.includes(end)) continue
      output += end.startsWith(']') ? '[' : end
      active.push(end)
    }
    if (run.code) {
      const fence = ticks(text, 1)
      const pad = /^`|`$/.test(text) || (text.startsWith(' ') && text.endsWith(' ') && text.trim()) ? ' ' : ''
      output += fence + pad + text + pad + fence
    } else {
      output += escapeText(text.trim())
      retain(tags[i + 1] || [])
      output += text.slice(text.trimEnd().length)
    }
  }
  retain([])
  return output
}

/** Export a single page as Markdown. Supply the page index for link labels.
 * Local media and page links are relative to this workspace. Toggle contents
 * are expanded and tone, underline and highlight become ordinary text.
 */
export function pageMarkdown(state, pages = []) {
  const titles = new Map(pages.map(p => [p.id, p.title]))
  const lines = ['# ' + escapeText(state.title || 'Untitled')]
  const offsets = [0]
  for (const block of state.blocks) {
    const { type, target, depth, runs } = block
    const indent = offsets[depth] || 0
    offsets.length = depth + 1
    const list = ['bullet', 'todo', 'number', 'toggle'].includes(type)
    const marker = list ? (type === 'number' ? '1. ' : '- ') : ''
    offsets.push(indent + marker.length)
    let value = renderRuns(runs)
    if (type === 'code') {
      const code = joined(runs)
      const fence = ticks(code, 3)
      const lang = /^[\w+.-]{1,80}$/.test(target) ? target : ''
      value = fence + lang + '\n' + code + '\n' + fence
    } else if (type === 'divider') {
      value = '---'
    } else if ((type === 'page' || type === 'database') && validId(target)) {
      value = '[' + escapeText(titles.get(target) || joined(runs) || 'Untitled') + '](' + pageUrl(target) + ')'
    } else if (type === 'image' && validId(target)) {
      value = '![' + escapeText(joined(runs)) + '](' + imageUrl(target) + ')'
    } else if (type === 'quote' || type === 'callout') {
      const note = type === 'callout' ? '> [!NOTE]\n' : ''
      value = note + '> ' + value.replace(/\n/g, '  \n> ')
    } else {
      if (/^h[123]$/.test(type)) value = '#'.repeat(Number(type[1])) + ' ' + value
      if (type === 'todo') value = (block.checked ? '[x] ' : '[ ] ') + value
      value = marker + value.replace(/\n/g, '  \n' + ' '.repeat(marker.length))
    }
    lines.push(value.split('\n').map(line => ' '.repeat(indent) + line).join('\n'))
  }
  return lines.join('\n\n').trimEnd() + '\n'
}

// Parse records directly. A line break inside quotes belongs to the cell.
// Physically blank lines are ignored, including a final CRLF.
function csvRecords(text) {
  const records = []
  let index = 0
  function newline() {
    if (text[index] === '\r') index++
    if (text[index] === '\n') index++
  }
  while (index < text.length) {
    if (text[index] === '\r' || text[index] === '\n') {
      newline()
      continue
    }
    const row = []
    while (true) {
      if (row.length >= 17) throw new Error('Use a title column and up to 16 other columns.')
      let cell = ''
      if (text[index] === '"') {
        index++
        while (true) {
          const end = text.indexOf('"', index)
          if (end < 0) throw new Error('Close the quoted field in CSV row ' + (records.length + 1) + '.')
          cell += text.slice(index, end)
          index = end + 1
          if (text[index] !== '"') break
          cell += '"'
          index++
        }
        if (index < text.length && !',\r\n'.includes(text[index])) {
          throw new Error('Remove the text after the closing quote in CSV row ' + (records.length + 1) + '.')
        }
      } else {
        const start = index
        while (index < text.length && !',\r\n'.includes(text[index])) {
          if (text[index] === '"') throw new Error('Check the quotation marks in CSV row ' + (records.length + 1) + '.')
          index++
        }
        cell = text.slice(start, index)
      }
      row.push(cell)
      if (text[index] !== ',') break
      index++
    }
    if (records.length && row.length !== records[0].length) {
      throw new Error('CSV row ' + (records.length + 1) + ' has a different number of fields from the header.')
    }
    records.push(row)
    if (records.length > 201) throw new Error('Import up to 200 rows at a time.')
    newline()
  }
  return records
}

function numberCell(value) {
  return /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value) && Math.abs(Number(value)) <= 1e12
}

function dateCell(value) {
  if (!/^\d{4}-\d\d-\d\d$/.test(value)) return false
  const date = new Date(value + 'T00:00:00Z')
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value
}

// Infer a type only if every non-blank value agrees. An identifier such as
// 0042 must survive a trip through a text cell with its leading zeros intact.
function inferColumn(label, values) {
  const field = column(label)
  const filled = [...new Set(values.filter(Boolean))]
  if (!filled.length) return field
  if (/^(stage|status)$/i.test(label)) {
    if (filled.length <= 24 && filled.every(v => v.trim() === v && bytes(v) <= 80 && !/[\r\n]/.test(v)) &&
        new Set(filled.map(v => v.toLowerCase())).size === filled.length) {
      field.type = 'status'
      field.options = filled
    }
  } else if (filled.every(v => v === 'true' || v === 'false')) field.type = 'checkbox'
  else if (filled.every(dateCell)) field.type = 'date'
  else if (filled.every(numberCell)) field.type = 'number'
  else if (filled.every(v => /^https?:\/\//i.test(v) && safeLink(v))) field.type = 'url'
  return field
}

/** Parse a new database from a comma-delimited sheet, fully before saving.
 * Column one supplies row titles. Returns { fields, rows } with page-local
 * property IDs and plain string cell values. Ambiguous types remain text.
 */
export function parseCSV(text) {
  const [header, ...data] = csvRecords(source(text))
  if (!header) throw new Error('Include a header row with a name for each column.')
  const labels = header.map(label => label.trim())
  if (labels.some(label => !label || /[\r\n]/.test(label) || bytes(label) > 80)) {
    throw new Error('Give each CSV column a single-line name of up to 80 bytes.')
  }
  if (new Set(labels.slice(1).map(v => v.toLowerCase())).size !== labels.length - 1) {
    throw new Error('Give each property a different name.')
  }
  const fields = labels.slice(1).map((label, index) =>
    inferColumn(label, data.map(row => row[index + 1])))
  const rows = data.map(([name, ...cells], index) => {
    const title = checkedTitle(name)
    if (cells.some(cell => bytes(cell) > 512)) {
      throw new Error('Reduce each property in CSV row ' + (index + 2) + ' to 512 bytes or less.')
    }
    const values = cells.map((value, i) => ({ id: fields[i].id, value })).filter(c => c.value !== '')
    if (bytes(JSON.stringify(values)) > 2500) {
      throw new Error('Shorten the properties in CSV row ' + (index + 2) + ' to fit the 2,500-byte limit.')
    }
    return { title, values }
  })
  return { fields, rows }
}

// CSV quoting and spreadsheet formula handling are distinct. Prefix potentially
// executable text with an apostrophe, including headers. Preserve signed numeric
// values only for a numeric column containing a well-formed decimal.
function csvCell(value, type) {
  let text = String(value ?? '')
  if (/^[\t\r\n]|^[\s\p{Cf}\p{Cc}]*[=+@＝＋－＠-]/u.test(text) &&
      !(type === 'number' && numberCell(text))) text = "'" + text
  return '"' + text.replace(/"/g, '""') + '"'
}

/** Export the supplied rows in their current order. The first column is
 * Name. A protective apostrophe in text cells remains visible on reimport.
 */
export function tableCSV(databaseState, rows) {
  const fields = databaseState.fields
  const lines = [[csvCell('Name'), ...fields.map(f => csvCell(f.label))].join(',')]
  for (const row of rows) {
    const values = fields.map(field => csvCell(cell(row, field.id), field.type))
    lines.push([csvCell(row.title), ...values].join(','))
  }
  return lines.join('\r\n') + '\r\n'
}
