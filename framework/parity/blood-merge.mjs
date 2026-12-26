// Exercise the actual generated Folio browser module without a DOM.
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import test from 'node:test'

const {mergePage} = await import(pathToFileURL(process.argv[2]))
const run = text => ({text, bold:false, italic:false, strike:false, underline:false, code:false, highlight:false, href:''})
const block = (id, text = id, extra = {}) => ({
  id, type:'paragraph', depth:0, checked:false, tone:'default', target:'', runs:text ? [run(text)] : [], ...extra
})
const cell = (id, value) => ({id, value})
const page = (blocks = [block('a'), block('b')], extra = {}) => ({
  title:'Notes', icon:'book', cover:'', parent:'', rank:1, trashed:false, wide:false, font:'sans',
  kind:'page', fields:[], values:[], blocks, ...extra
})
const order = ids => page([...ids].map(id => block(id)))
const base = page()
function check(original, mine, theirs, expected) {
  assert.deepEqual(mergePage(original, mine, theirs), expected)
  assert.deepEqual(mergePage(original, theirs, mine), expected)
}

test('independent properties and whole blocks combine without mutating or sharing data', () => {
  const mine = page([block('a', 'A1'), block('b')], {title:'Draft', wide:true})
  const theirs = page([block('a'), block('b', 'B1', {tone:'rose'})], {icon:'sun', cover:'ridge'})
  const expected = page([mine.blocks[0], theirs.blocks[1]], {title:'Draft', wide:true, icon:'sun', cover:'ridge'})
  const originals = structuredClone([base, mine, theirs])
  check(base, mine, theirs, expected)
  const result = mergePage(base, mine, theirs)
  result.blocks[0].runs[0].text = 'New'
  result.blocks[1].runs.length = 0
  result.fields.push({})
  assert.deepEqual([base, mine, theirs], originals)
})

test('the same edit is accepted even with reordered object keys', () => {
  const mine = page([block('a', 'New'), block('b')], {cover:'coast'})
  const theirs = {...mine, blocks:mine.blocks.map(b => Object.fromEntries(Object.entries(b).reverse()))}
  check(base, mine, theirs, mine)
  check(base, mine, {...base, cover:'dusk'}, null)
  check(base, {...base, font:'serif'}, {...base, wide:true}, null)
  const other = page([block('a', 'New', {checked:true}), block('b')])
  check(base, mine, other, null)
})

test('edits, clean deletes and edit-versus-delete across pairs of existing blocks', () => {
  const build = (a,b) => page([a && block('a', a), b && block('b', b), block('c')].filter(Boolean))
  const original = build('a','b')
  const expected = (old, a, b) => a === old ? b : b === old || a === b ? a : false
  for (const a of ['a','one','two',null]) for (const b of ['b','one','two',null])
    for (const x of ['a','one','two',null]) for (const y of ['b','one','two',null]) {
      const first = expected('a', a, x), second = expected('b', b, y)
      check(original, build(a,b), build(x,y), first === false || second === false ? null : build(first,second))
    }
  check(base, order('a'), order('b'), null)
})

test('fresh blocks can occupy distinct gaps but do not acquire an arbitrary order', () => {
  const original = 'abcd'
  const insert = (index,id) => original.slice(0,index) + id + original.slice(index)
  for (let i = 0; i <= original.length; i++) for (let j = 0; j <= original.length; j++) {
    const merged = [...original, ''].map((id,k) => (i === k ? 'x' : j === k ? 'y' : '') + id).join('')
    check(order(original), order(insert(i,'x')), order(insert(j,'y')), i === j ? null : order(merged))
  }
  check(base, order('axxb'), base, null)
  check(base, order('axyb'), order('axyb'), order('axyb'))
  check(base, order('axb'), order('xab'), null)
  check(base, order('axb'), page([block('a'),block('x','other'),block('b')]), null)
  check(base, order('axb'), order('a'), null)
  check(base, order('axb'), order('ba'), null)
  check(order('abc'), order('axc'), page([block('a'),block('b'),block('c','!')]),
        page([block('a'),block('x'),block('c','!')]))
})

test('only compatible original block orders survive', () => {
  const permutations = ids => ids ? [...ids].flatMap(id =>
    permutations(ids.replace(id, '')).map(rest => id + rest)) : ['']
  const rows = permutations('abcd')
  for (const mine of rows) for (const theirs of rows) {
    const chosen = mine === 'abcd' ? theirs : theirs === 'abcd' || mine === theirs ? mine : null
    check(order('abcd'), order(mine), order(theirs), chosen ? order(chosen) : null)
  }
  check(base, order('ba'), page([block('a','A2'),block('b')]), page([block('b'),block('a','A2')]))
  check(order('abc'), order('bac'), order('bc'), null)
  check(order('abc'), order('bac'), order('ac'), null)
  check(order('abc'), order('bac'), order('ab'), order('ba'))
})

test('nested blocks and atom attributes are never silently reassigned', () => {
  const parent = block('a', 'Fold', {type:'toggle'})
  const child = block('b', 'Hidden', {depth:1})
  const original = page([parent,child,block('c')])
  check(original, page([parent,child,block('c','Other')]), page([{...parent,checked:true},child,block('c')]),
        page([{...parent,checked:true},child,block('c','Other')]))
  check(original, page([child,block('c')]), original, null)
  const image = block('photo', 'Before', {type:'image',target:'coast'})
  check(page([image]), page([{...image,target:'dusk'}]), page([{...image,runs:[run('After')]}]), null)
  // Indenting b under a while someone moves c before b must not turn
  // b into a child of c, even though both edits separately make sense.
  check(order('abc'), page([block('a'), child, block('c')]), order('acb'), null)
})

test('cells merge by id and cannot erase concurrent changes', () => {
  const row = (...values) => page(undefined, {parent:'tasks', values})
  const task = cell('task','Build'), done = cell('done','false'), after = cell('done','true')
  const revised = cell('task','Publish')
  check(row(task,done), row(revised,done), row(task,after), row(revised,after))
  check(row(task,done), row(revised,done), row(task), row(revised))
  check(row(task,done), row(done), row(revised,done), null)
  check(row(task), row(revised), row(cell('task','Review')), null)
  check(row(), row(cell('z','One')), row(cell('b','Two')), row(cell('b','Two'),cell('z','One')))
  const added = row(task, done)
  check(row(), added, row(), added)
  check(row(), added, added, added)
  check(row(), row(task,task), row(), null)
  const filled = Array.from({length:15}, (_,i) => cell('v'+i,''))
  check(row(...filled), row(...filled,done), row(...filled,task), null)
})

test('page moves, kind changes, schema edits and trash require a manual decision', () => {
  const edited = {...base, title:'Edited'}
  for (const change of [{trashed:true}, {rank:2}, {parent:'new'}, {kind:'database'}])
    check(base, edited, {...base, ...change}, null)
  check({...base, trashed:true}, edited, base, null)
  const database = {...base, kind:'database'}
  const fields = [{id:'due', label:'Due', type:'date', options:[]}]
  check(database, {...database,fields}, {...database, icon:'calendar'}, null)
  check(database, {...database,fields}, {...database,fields}, null)
})

test('malformed inputs fail closed, while atypical valid ids stay data', () => {
  for (const invalid of [undefined, null, {}, page([]), order('aa'), {...base, title:'🌊'.repeat(61)},
       {...base, title:'two\nlines'}, {...base, futureField:'unknown'}, {...base, icon:'two words'},
       {...base, values:[cell('oversize','🖋'.repeat(129))]}, page([block('pic','',{type:'image'})]),
       page([block('a','A',{runs:[{...run('x'),href:'https://a\\b'}]})]),
       page([block('a','A',{runs:[{...run('x'),newStyle:true}]})]),
       page([block('a','A',{runs:new Array(1)})]), page([block('a','bad\0text')]),
       page([block('a','A',{newAttr:true})]),
       page([block('a','A',{depth:7})]), page([block('a','A',{runs:[{...run('x'),href:'javascript:1'}]})]),
       page([block('a','A',{tone:'unknown'})]), {...base, blocks:new Array(1)}, {...base, rank:NaN},
       ...['',null,undefined,'a/b','x'.repeat(65),'two words','a\n'].map(id => page([{...block('x'),id}]))]) {
    check(base, invalid, base, null)
    assert.equal(mergePage(invalid, base, base), null)
  }
  const special = page([block('__proto__'), block('constructor')])
  check(special, special, special, special)
})

test('limits also apply to the combined document', () => {
  const rows = Array.from({length:1999}, (_,i) => block('b' + i, ''))
  const original = page(rows), mine = page([block('first'),...rows]), theirs = page([...rows,block('last')])
  assert.equal(mergePage(original, mine, original).blocks.length, 2000)
  check(original, mine, theirs, null)
  check(original, page([...rows,block('x'),block('y')]), original, null)
  const huge = '🌊'.repeat(140000)
  check(base, page([block('a',huge),block('b')]), page([block('a'),block('b',huge)]), null)
  const values = Array.from({length:6}, (_,i) => cell('id'+i,'A'.repeat(450)))
  check(base, {...base,values:values.slice(0,3)}, {...base,values:values.slice(3)}, null)
})
