// Compare the portable Folio client itself, using its bundled Markdown engine.
// Run with Node and the generated project's public/transfers.js as the argument.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'

if (!process.argv[2]) throw new Error('Pass a path to Folio’s public/transfers.js')
const { parseMarkdown, pageMarkdown, parseCSV, tableCSV } = await import(pathToFileURL(process.argv[2]))
const text = block => block.runs.map(run => run.text).join('')
const content = page => page.blocks.map(({ id, ...block }) => block)
const title = '# Harbour notes\n\n'

test('Markdown imports the first heading, rich text, nested tasks and fenced code', () => {
  const page = parseMarkdown('\ufeff' + title + [
    '## Scope', '', 'Measure **wind** and *water* with ~~old~~ `sensors`.', '',
    '- [x] First', '  - [ ] Second', '    1. Bring the rope', '- Final', '',
    '> Harbour  ', '> entrance', '', '---', '', '~~~js file.js', 'if (x < 0) return ```', '~~~',
  ].join('\r\n'))
  assert.equal(page.title, 'Harbour notes')
  const { blocks } = page
  assert.deepEqual(blocks.map(b => b.type),
    ['h2', 'paragraph', 'todo', 'todo', 'number', 'bullet', 'quote', 'divider', 'code'])
  assert.equal(new Set(blocks.map(b => b.id)).size, blocks.length)
  for (const block of blocks) {
    assert.match(block.id, /^[a-zA-Z0-9_-]{1,64}$/)
    assert.deepEqual(Object.keys(block).sort(), ['checked','depth','id','runs','target','tone','type'])
    for (const run of block.runs) {
      assert.deepEqual(Object.keys(run).sort(),
        ['bold','code','highlight','href','italic','strike','text','underline'])
    }
  }
  for (const [mark, word] of Object.entries({ bold: 'wind', italic: 'water', strike: 'old', code: 'sensors' })) {
    assert.ok(blocks[1].runs.some(run => run.text === word && run[mark]))
  }
  assert.deepEqual(blocks.slice(2, 6).map(b => [b.depth, b.checked, text(b)]), [
    [0, true, 'First'], [1, false, 'Second'], [2, false, 'Bring the rope'], [0, false, 'Final'],
  ])
  assert.equal(text(blocks[6]), 'Harbour\nentrance')
  assert.equal(blocks.at(-1).target, 'js')
  assert.equal(text(blocks.at(-1)), 'if (x < 0) return ```')
  const restored = parseMarkdown(pageMarkdown(page))
  assert.equal(restored.title, page.title)
  assert.deepEqual(content(restored), content(page))
})

test('Markdown links, quoted markup and caption text never turn into active HTML or external images', () => {
  const page = parseMarkdown([
    '# Notes', '', '[Page](/p/lighthouse) and [**A**](https://example.test/a_(b)?x=1&y=2) or [B](mailto:a@example.test).', '',
    '<script>doNotRun()</script>', '', '![No fetch](https://example.test/mobile.jpg)', '',
    '[skip](//other.test) [skip2](ftp://example.test) [bad](javascript:alert(1))', '',
    '![Inside](/api/media/asset_1)',
  ].join('\n'))
  const links = page.blocks.flatMap(b => b.runs).filter(r => r.href)
  assert.deepEqual(links.map(r => r.href), ['/p/lighthouse', 'https://example.test/a_(b)?x=1&y=2', 'mailto:a@example.test'])
  assert.ok(links[1].bold)
  assert.deepEqual(page.blocks.filter(b => b.type === 'image').map(b => b.target), ['asset_1'])
  assert.ok(page.blocks.some(b => text(b) === 'No fetch'))
  const result = pageMarkdown(page)
  assert.doesNotMatch(result, /<script>|mobile\.jpg|!\[[^\]]*]\(https?:|\]\(javascript:/i)
  assert.deepEqual(content(parseMarkdown(result)), content(page))
})

test('Plain punctuation and page links survive export, empty documents remain editable', () => {
  const empty = parseMarkdown('# New sheet')
  assert.equal(empty.title, 'New sheet')
  assert.deepEqual(empty.blocks.map(b => [b.type, text(b)]), [['paragraph', '']])
  const plain = parseMarkdown('No title\n\n# Subsequent heading')
  assert.equal(plain.title, '')
  assert.equal(plain.blocks[1].type, 'h1')
  const page = parseMarkdown(title + 'Text')
  const literal = '# Not a **heading** &amp; \\ [x](bad) <img src=x> ~~~'
  page.blocks[0].runs[0].text = literal
  const exported = pageMarkdown(page)
  assert.equal(text(parseMarkdown(exported).blocks[0]), literal)
  const link = { ...empty.blocks[0], type: 'page', target: 'p2' }
  assert.match(pageMarkdown({ ...page, blocks: [link] }, [{ id: 'p2', title: 'Project' }]),
    /\[Project\]\(\/p\/p2/)
})

test('Markdown import bounds cover UTF-8 size, expanded runs, block count and nesting', () => {
  for (const raw of ['a\0b', '日'.repeat(180000), 'para\n\n'.repeat(2001), '# ' + 'é'.repeat(121),
    '**x** '.repeat(8100), Array.from({length: 8}, (_, i) => '  '.repeat(i) + '- a').join('\n')]) {
    assert.throws(() => parseMarkdown(raw), Error)
  }
})

test('Markdown counts runs across blocks, including one run for a long code fence', () => {
  const code = 'print("Hello, world")\n'.repeat(800).trimEnd()
  const page = parseMarkdown(title + '~~~python\n' + code + '\n~~~\n')
  assert.equal(page.blocks.length, 1)
  assert.equal(page.blocks[0].runs.length, 1)
  assert.equal(text(page.blocks[0]), code)
  assert.deepEqual(content(parseMarkdown(pageMarkdown(page))), content(page))

  // Both paragraphs fit the per-block guard. Together their 16,000 runs
  // reach the encoded size check. A further run hits the document limit.
  const paragraph = '**x** y '.repeat(4000)
  const full = paragraph + '\n\n' + paragraph
  assert.throws(() => parseMarkdown(full), /Split this page or simplify/)
  assert.throws(() => parseMarkdown(full + '\n\nlast'), /Reduce the amount of formatting/)
})

test('CSV preserves a multiline cell at the 512-byte UTF-8 boundary', () => {
  const value = 'é'.repeat(255) + '\r\n'
  const csv = '"Name","Notes"\r\n"Tide","' + value + '"\r\n'
  const table = parseCSV(csv)
  assert.equal(table.rows[0].values[0].value, value)
  assert.equal(tableCSV(table, table.rows), csv)
  assert.throws(() => parseCSV(csv.replace('é', '日')), /512 bytes/)
})

test('CSV reads BOM, escaped quotes, CRLF, Unicode, embedded newlines and blanks', () => {
  const csv = '\ufeffName,Stage,Done,Due,Cost,Ticket,Note\r\n' +
    '"Oak, quay",New,true,2028-02-29,-4.5,0042,"Say ""hi""\r\nthen go"\r\n' +
    '東京,Closed,false,2028-03-01,0,129,\r\n'
  const table = parseCSV(csv)
  assert.deepEqual(table.fields.map(f => f.type), ['status', 'checkbox', 'date', 'number', 'text', 'text'])
  assert.deepEqual(table.fields[0].options, ['New', 'Closed'])
  assert.equal(new Set(table.fields.map(f => f.id)).size, table.fields.length)
  assert.equal(table.rows.length, 2)
  assert.deepEqual(table.rows.map(r => r.title), ['Oak, quay', '東京'])
  for (const { values } of table.rows) {
    assert.ok(values.every(c => table.fields.some(f => f.id === c.id) && typeof c.value === 'string'))
  }
  const cells = ({ fields, rows }) => rows.map(row =>
    fields.map(field => row.values.find(v => v.id === field.id)?.value || ''))
  assert.deepEqual(cells(table)[0], ['New','true','2028-02-29','-4.5','0042','Say "hi"\r\nthen go'])
  const exported = tableCSV(table, table.rows)
  const restored = parseCSV(exported)
  assert.deepEqual(cells(restored), cells(table))
  assert.deepEqual(restored.rows.map(r => r.title), ['Oak, quay', '東京'])
  assert.equal(parseCSV('Name,When\nA,2025-02-29').fields[0].type, 'text')
  assert.equal(parseCSV('Name,N\nA,1000000000001').fields[0].type, 'text')
  assert.equal(parseCSV('Name,Stage\nA,Open\nB,open').fields[0].type, 'text')
})

test('CSV output uses schema order, quotes cells and neutralises formulas, including headers and titles', () => {
  const db = { fields: [{ id: 'x', label: '=COL()', type: 'text' }, { id: 'y', label: 'Notes', type: 'text' }] }
  const rows = ['=1+1', '+not a number', '-42+1', '@s', '\tcmd', '  =1', '\rX', '\nY'].map(value =>
    ({title: '=ROW()', values: [{ id:'y', value:'"comma, quote"' }, { id: 'x', value }]}))
  const raw = tableCSV(db, rows)
  const restored = parseCSV(raw)
  assert.equal(restored.fields[0].label, "'=COL()")
  for (const [index, row] of restored.rows.entries()) {
    assert.equal(row.title, "'=ROW()")
    assert.equal(row.values[0].value, "'" + rows[index].values[1].value)
    assert.equal(row.values[1].value, '"comma, quote"')
  }
})

test('CSV rejects malformed or oversized imports before returning rows', () => {
  const over = ['Name', ...Array.from({ length: 17 }, (_, i) => 'Col' + i)].join(',')
  const bulky = ['Name,A,B,C,D,E', 'row,'+Array(5).fill('x'.repeat(500)).join(',')].join('\n')
  for (const raw of ['', '\ufeff', 'A,B\nx,y,z', 'A,B\nx', 'A,B\nx,"open', 'A,B\nx,"quote"bad',
    'A,B\nx,b"ad', 'A,,B', 'A,B,b', 'A,B\nx,\0', 'A,B\nx,'+'日'.repeat(171),
    'A,B\n'+'x'.repeat(241)+',y', 'A,'+'x'.repeat(81), 'Name\n'+'X\n'.repeat(201),
    over, bulky, 'x'.repeat(500 * 1024 + 1)]) {
    assert.throws(() => parseCSV(raw), Error)
  }
})

test('Nested formatting remains one link and a callout stays a separate note', () => {
  const page = parseMarkdown(title + [
    'A **bold *inside* text** and *italic **inside** text*.',
    'One [a **b** and *c*](https://example.test/a) link.',
    '> [!NOTE]\n> Rows can change at any time.',
    '1. A\n   - B\n     1. C',
    'Use `` a`b `` here.',
  ].join('\n\n'))
  const saved = pageMarkdown(page)
  assert.equal(page.blocks[2].type, 'callout')
  assert.equal(saved.match(/example\.test/g).length, 1)
  assert.deepEqual(content(parseMarkdown(saved)), content(page))
})

test('A complete CSV import fits 200 rows and 16 properties in addition to the title', () => {
  const names = Array.from({length:16}, (_, i) => 'Column ' + (i + 1))
  const csv = ['Name,' + names.join(','), ...Array(200).fill('Title,' + names.join(','))].join('\n')
  const db = parseCSV(csv)
  assert.equal(db.fields.length, 16)
  assert.equal(db.rows.length, 200)
  assert.equal(db.rows[199].values[15].value, 'Column 16')
  const next = parseCSV(tableCSV(db, db.rows))
  const normalise = sheet => ({
    fields: sheet.fields.map(({id, ...field}) => field),
    rows: sheet.rows.map(row => ({title: row.title, cells: row.values.map(c =>
      [sheet.fields.findIndex(field => field.id === c.id), c.value])})),
  })
  assert.notEqual(db.fields[0].id, next.fields[0].id)
  assert.deepEqual(normalise(next), normalise(db))
  const stages = ['Name,Status', ...Array.from({length:25}, (_, i) => 'X,Stage ' + i)].join('\n')
  assert.equal(parseCSV(stages).fields[0].type, 'text')
  assert.equal(parseCSV('Name,Website\nX,https://example.test/a').fields[0].type, 'url')
  assert.throws(() => parseCSV('Name,Comment\n"two\nlines",ok'), /title/)
  assert.throws(() => parseCSV('Name,Comment\n"two",\uD800'), /UTF-8/)
})
