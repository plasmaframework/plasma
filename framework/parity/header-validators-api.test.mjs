import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {test} from 'node:test'
import ts from 'typescript'
import * as match from '../src/header-if-match.js'
import * as none from '../src/header-if-none-match.js'
import * as conditional from '../src/header-if-range.js'
import * as ranges from '../src/header-range.js'
import * as content from '../src/header-content-range.js'
import * as pinMatch from 'remix/headers/if-match'
import * as pinNone from 'remix/headers/if-none-match'
import * as pinConditional from 'remix/headers/if-range'
import * as pinRanges from 'remix/headers/range'
import * as pinContent from 'remix/headers/content-range'

const pairs = [
  [match, pinMatch], [none, pinNone], [conditional, pinConditional],
  [ranges, pinRanges], [content, pinContent]
]

test('validator exports, argument counts, prototype methods and default fields', () => {
  const shape = object => Object.getOwnPropertyNames(object).map(name => {
    const value = object[name]
    return [name, typeof value === 'function' ? [value.name, value.length] : typeof value]
  })
  for (const [local, pin] of pairs) {
    assert.deepEqual(Object.keys(local), Object.keys(pin))
    const [name] = Object.keys(pin)
    assert.deepEqual(shape(local[name]), shape(pin[name]))
    assert.deepEqual(shape(local[name].prototype), shape(pin[name].prototype))
    assert.deepEqual({...new local[name]()}, {...new pin[name]()})
    assert.throws(() => local[name].from(undefined), TypeError)
    assert.throws(() => pin[name].from(undefined), TypeError)
  }
})

function compare(Class, Reference, input, observe) {
  for (const construct of [false, true]) {
    const read = Header => {
      const init = structuredClone(input)
      const header = construct ? new Header(init) : Header.from(init)
      assert.ok(header instanceof Header)
      const before = {text:String(header), fields:structuredClone({...header})}
      return [before, observe(header, init)]
    }
    assert.deepEqual(read(Class), read(Reference), Class.name + ' ' + JSON.stringify(input))
  }
}

test('entity tags distinguish membership, strong preconditions and weak cache comparison', () => {
  const probes = ['*', 'a', '"a"', 'W/"a"', 'W/a', 'w/"a"', '""', '', 'x,y', 'é', 'a ', ' a']
  const observe = (header, init) => {
    const check = () => probes.map(tag => [header.has(tag), header.matches(tag)])
    const before = check()
    header.tags.push('raw', 'W/"a"')
    const changed = [String(header), check(), init]
    header.tags = []
    return [before, changed, check(), String(header)]
  }
  for (const value of [
    null, '', ',', 'a,b', 'a , \tb', ' a, b ', '\u00a0a\u00a0, b', 'a,,b,',
    '"a", *, "b"', 'W/"a"', 'w/"a"', 'W/a', 'W/""', '"x,y"', '"a\nb"',
    ['a', 'a'], ['*'], ['W/"a"', 'a', 'x,y'], {tags:['a', ' W/"b"']}, {tags:[]}
  ]) {
    compare(match.IfMatch, pinMatch.IfMatch, value, observe)
    compare(none.IfNoneMatch, pinNone.IfNoneMatch, value, observe)
  }
  for (const Header of [match.IfMatch, pinMatch.IfMatch, none.IfNoneMatch, pinNone.IfNoneMatch]) {
    assert.deepEqual(new Header('').tags, [])
    assert.deepEqual(Header.from('').tags, ['""'])
    assert.throws(() => Header.from({tags:null}), TypeError)
    assert.equal(Header.from('*').has('a'), false)
    assert.equal(Header.from('*').matches('W/"a"'), true)
  }
  assert.equal(match.IfMatch.from('"a"').matches('W/"a"'), false)
  assert.equal(none.IfNoneMatch.from('"a"').matches('W/"a"'), true)
})

test('If-Range compares quoted strong tags or HTTP dates to whole seconds', () => {
  const stamp = Date.UTC(2024, 1, 29, 3, 4, 5, 909)
  const date = new Date(stamp)
  const wire = date.toUTCString()
  const values = [null, '', '"a"', 'a', 'W/"a"', '""', '"a b"', '"a,b"', '"é"', '"雪"',
    '"\x7f"', '"\\"', '"a" ', '*', date, wire, wire.toLowerCase(), wire.replace('Thu', 'Mon'),
    wire.replace('GMT', 'UTC'), date.toISOString(), new Date(NaN), new Date(-1), new Date(0)]
  const resources = [{}, {etag:null, lastModified:null}, ...values.filter(v => typeof v === 'string').map(etag => ({etag})),
    ...[date, stamp, stamp - 999, stamp + 100, new Date(stamp - 1000), -1001, -1, 0, 999, NaN].map(lastModified => ({lastModified}))]
  for (const value of values) {
    compare(conditional.IfRange, pinConditional.IfRange, value, header => {
      const before = resources.map(resource => header.matches(resource))
      header.value = wire
      return [before, String(header), resources.map(resource => header.matches(resource))]
    })
  }
  for (const Header of [conditional.IfRange, pinConditional.IfRange]) {
    assert.throws(() => Header.from(42), TypeError)
    assert.equal(Header.from('W/"a"').matches({etag:'W/"a"'}), false)
    assert.equal(Header.from(new Date(-1)).matches({lastModified:-999}), true)
  }
})

const max = Number.MAX_SAFE_INTEGER
const huge = '9'.repeat(1024)
const sizes = [-1, 0, 1, 2, 9, 35, 1.5, max, max + 1, Infinity, NaN]
function rangeStates(header, input) {
  const results = sizes.map(size => [header.canSatisfy(size), header.normalize(size)])
  const original = String(header)
  if (header.ranges.length) header.ranges[0].start = 4
  header.ranges.push({start:1}, {end:0})
  return {results, original, input, changed:[String(header), header.canSatisfy(5), header.normalize(5)]}
}

test('Range syntax preserves units and catches reversed decimal bounds before capping', () => {
  for (const input of [
    null, '', 'bytes=', '=1-2', 'bytes= ', 'bytes=-', 'bytes=-0', 'bytes=2-', 'bytes=0-2, 90-, -2',
    'bytes=1-2,', 'bytes=1-2,3-2', 'bytes=1-2,,-1', 'bytes= 1-3 ', 'bytes=1 - 3', 'items=4-9',
    'bytes =1-3', 'other-unit=0-1', 'X_1=-8', 'bytes=1-2\n', 'bytes=1-2,\u2028-2',
    'bytes=0-' + huge, 'bytes=-' + huge, 'bytes=' + huge + '-' + '0'.repeat(20) + huge,
    'bytes=0-1,' + huge + '-' + huge.slice(1), 'bytes=1-2,9007199254740993-9007199254740992'
  ]) compare(ranges.Range, pinRanges.Range, input, rangeStates)
  for (const Header of [ranges.Range, pinRanges.Range]) {
    assert.deepEqual(Header.from('bytes=0-' + huge).ranges, [{start:0, end:max}])
    assert.equal(Header.from('bytes=-1').canSatisfy(0), true)
    assert.deepEqual(Header.from('bytes=-1').normalize(0), [])
    assert.deepEqual(Header.from('bytes=1-2,9007199254740993-9007199254740992').ranges, [])
  }
})

test('Range options preserve list identity and reject invalid sets', () => {
  const offsets = [undefined, -1, 0, 1, 4, 1.5, max, max + 1, Infinity, -Infinity, NaN]
  for (const start of offsets) for (const end of offsets) {
    compare(ranges.Range, pinRanges.Range, {unit:'bytes', ranges:[{start:1}, {start, end}]}, rangeStates)
  }
  for (const Header of [ranges.Range, pinRanges.Range]) {
    const members = [{start:1}]
    const header = Header.from({unit:'bytes', ranges:members})
    assert.equal(header.ranges, members)
    assert.equal(header.ranges[0], members[0])
    members.push({start:-1})
    assert.equal(header.canSatisfy(5), false)
    assert.throws(() => Header.from({unit:'bytes',ranges:[null]}).canSatisfy(2), TypeError)
    const suffix = Header.from({unit:'bytes', ranges:[{end:Infinity}]})
    assert.deepEqual(suffix.normalize(100), [{start:0, end:99}])
  }
})

test('Content-Range validates parse and serialisation after mutation, retaining unknown sizes', () => {
  for (const value of [
    null, '', 'bytes 0-0/1', 'bytes 0-0/0', 'bytes 3-2/*', 'bytes */0', 'bytes */*',
    'bytes 0-1/*', 'bytes 01-02/03', 'bytes 0-1/', 'bytes\t1-3/7', 'chunks_2  2-4/*',
    'chunk-unit 3-4/6', 'bytes 1-2/3 ', 'bytes 0-1/' + huge, 'bytes ' + huge + '-' + huge + '/*',
    {}, {unit:'bytes'}, {size:12}, {unit:'bytes', start:1, size:4}, {unit:'bytes', end:9, size:'*'},
    {unit:'bytes', start:null, end:0, size:1}, {unit:'bytes', start:-1, end:0, size:1},
    {unit:'bytes', start:1, end:3, size:3}, {unit:'bytes', start:2, end:3, size:'*'}
  ]) {
    compare(content.ContentRange, pinContent.ContentRange, value, header => {
      header.end = 0
      const first = String(header)
      header.start = 1
      const reversed = String(header)
      header.size = '*'
      header.end = 1
      return [first, reversed, String(header)]
    })
  }
})

test('strict declarations expose nine header roles and enforce nullability and bound types', () => {
  const files = new Map()
  for (const pin of [false, true]) {
    const path = name => pin ? 'remix/headers/' + name : '../src/header-' + name + '.js'
    const statements = [
      "import {IfMatch,type IfMatchInit} from '" + path('if-match') + "'",
      "import {IfNoneMatch,type IfNoneMatchInit} from '" + path('if-none-match') + "'",
      "import {IfRange} from '" + path('if-range') + "'",
      "import {Range,type RangeInit} from '" + path('range') + "'",
      "import {ContentRange,type ContentRangeInit} from '" + path('content-range') + "'",
      'const init:IfMatchInit = {tags:["etag"]}',
      'const check:IfNoneMatchInit = new IfMatch(init)',
      'const yes:boolean = IfNoneMatch.from(check).matches("etag") && new IfMatch(["a"]).has("a")',
      'const condition:IfRange = IfRange.from(null)',
      'condition.matches({etag:null,lastModified:new Date()})',
      'new IfRange(new Date()).matches({lastModified:0})',
      'const ranges:RangeInit = {ranges:[{start:1},{end:2},{}]}',
      'const normal:Array<{start:number,end:number}> = Range.from(ranges).normalize(3)',
      'new Range("bytes=1-").canSatisfy(2)',
      'const partial:ContentRangeInit = {unit:"bytes", size:"*", start:null}',
      'const unsatisfied:ContentRange = new ContentRange(partial)',
      'const size:number|"*"|undefined = unsatisfied.size',
      '// @ts-expect-error only from accepts null',
      'new IfNoneMatch(null)',
      '// @ts-expect-error tags must be strings',
      'new IfMatch({tags:[1]})',
      '// @ts-expect-error numeric dates belong to resource metadata only',
      'new IfRange(123)',
      '// @ts-expect-error date strings are not timestamps',
      'condition.matches({lastModified:"now"})',
      '// @ts-expect-error bounds must be numbers',
      'new Range({ranges:[{end:null}]})',
      '// @ts-expect-error only the wildcard is a string size',
      'ContentRange.from({size:"10"})',
      '// @ts-expect-error an unsatisfied interval can have null bounds',
      'const start:number = unsatisfied.start'
    ]
    files.set(resolve(import.meta.dirname, 'validators-' + pin + '.mts').replaceAll('\\', '/'), statements.join('\n'))
  }
  const options = {noEmit:true, strict:true, types:[], target:ts.ScriptTarget.ESNext, module:ts.ModuleKind.NodeNext}
  const host = ts.createCompilerHost(options)
  const {readFile,fileExists} = host
  host.readFile = path => files.get(path) ?? readFile(path)
  host.fileExists = path => files.has(path) || fileExists(path)
  const program = ts.createProgram([...files.keys()], options, host)
  assert.deepEqual(ts.getPreEmitDiagnostics(program).map(d => ts.formatDiagnostic(d,host)), [])
})
