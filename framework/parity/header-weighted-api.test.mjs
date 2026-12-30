import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import ts from 'typescript'
import * as accept from '../src/header-accept.js'
import * as encoding from '../src/header-accept-encoding.js'
import * as language from '../src/header-accept-language.js'
import * as vary from '../src/header-vary.js'
import { observe } from '../src/header-params.js'
import * as pinnedAccept from 'remix/headers/accept'
import * as pinnedEncoding from 'remix/headers/accept-encoding'
import * as pinnedLanguage from 'remix/headers/accept-language'
import * as pinnedVary from 'remix/headers/vary'

// The public SuperHeaders consumer uses this internal observer for these four values.
const { observeHeaderValue } = await import(new URL('./header-value.js', import.meta.resolve('@remix-run/headers/accept')))
const weighted = [
  [accept, pinnedAccept, 'Accept', 'mediaTypes'],
  [encoding, pinnedEncoding, 'AcceptEncoding', 'encodings'],
  [language, pinnedLanguage, 'AcceptLanguage', 'languages']
]

function signatures(Type) {
  const result = [Type.name, Type.length, Type.from.length]
  for (let p = Type.prototype; p !== Object.prototype; p = Object.getPrototypeOf(p)) {
    for (const key of [...Object.getOwnPropertyNames(p), Symbol.iterator]) {
      const d = Object.getOwnPropertyDescriptor(p, key)
      if (d) result.push([key, d.value?.length, Boolean(d.get), Boolean(d.set)])
    }
  }
  return result
}

test('the four public paths expose the pinned constructors, getters and method signatures', () => {
  for (const [local, pin, name] of [...weighted, [vary, pinnedVary, 'Vary']]) {
    assert.deepEqual(Object.keys(local), Object.keys(pin))
    assert.deepEqual(signatures(local[name]), signatures(pin[name]))
  }
})

function snapshot(header, names) {
  const calls = []
  header.forEach(function (value, weight, owner) {
    this.push([value, weight, owner === header, arguments.length])
  }, calls)
  const weights = header.weights, values = header[names]
  weights.pop()
  values.pop()
  return [header.size, header[names], header.weights, [...header], [...header.entries()], calls, String(header)]
}

test('weighted values parse quoted and malformed qualities, explicit and inherited keys, iterables and duplicate ranges', () => {
  const record = Object.create({ inherited: 1 })
  Object.defineProperties(record, { Hidden: { value: 0.3 }, ['__proto__']: { value: 0.1 }, X: { value: 0.4 } })
  for (const [local, pin, name, names] of weighted) {
    for (const value of [
      null, undefined, '', ' , ,; ,', ' A;Q=0, b; q = ".5" ;q=.1, c;foo="x;q=1";q=0, a;q=0.5 ',
      'a;q, b;q=, c;q="oops",d;q=2,e;q=-1,f;q=Infinity', ' ;a;z=x;q=0.1,, c ;q="0\\.7",B;q=".2',
      'a;q=\\\t, b;q=\\\t', 'A;q="\\ , B;q="\\ ',
      ['B', ['a', 0.4], 'C', ['b', 0.4]], new Map([['B', 0.1], ['b', 0.3], ['A', 0.7]]),
      new Set(['One', 'Two']), record
    ]) {
      const expected = snapshot(pin[name].from(value), names)
      assert.deepEqual(snapshot(new local[name](value), names), expected)
      assert.deepEqual(snapshot(local[name].from(value), names), expected)
    }
  }
})

function match(Type, value, offers) {
  const header = Type.from(value)
  return [
    offers.map(x => [header.has(x), header.get(x), header.getWeight(x), header.accepts(x)]),
    header.getPreferred(offers), header.getPreferred(offers.toReversed()), header.getPreferred([]),
    ...offers.map(x => header.getPreferred([x]))
  ]
}

test('specificity takes priority over quality, exact exclusions beat wildcards and offers retain case and order', () => {
  for (const [Type, pin, values, offers] of [
    [accept.Accept, pinnedAccept.Accept,
      ['*/*,text/*;q=.5,TEXT/plain;q=0', '*/json;q=.8, application/*;q=.25', 'text/html, image/png', 'bad, g/h/i;q=.1'],
      ['Text/Plain', 'TEXT/html', 'application/json', 'IMAGE/png', '*/html', '*/*', 'bad', 'g/h']],
    [language.AcceptLanguage, pinnedLanguage.AcceptLanguage,
      ['*;q=1, zh;q=.8, zh-Hant;q=.2, zh-Hant-TW;q=0', 'en-AU;q=.7, en-GB;q=.5,fr-CA;q=.7', 'zh-*, *-US;q=.4'],
      ['zh-HANT-TW', 'en-AU', 'EN', 'en-US', 'fr', 'zh-Hant-HK', 'zh-Hans', 'zh-Hant', '*']],
    [encoding.AcceptEncoding, pinnedEncoding.AcceptEncoding,
      ['', 'br,gzip', 'gzip;q=.5, *;q=0', 'identity;q=0,*', 'br;q=0,gzip;q=.8,*;q=.9', 'gzip;q=bad, br;q=.9'],
      ['GZIP', 'br', 'deflate', 'Identity', '*']]
  ]) {
    for (const value of values) assert.deepEqual(match(Type, value, offers), match(pin, value, offers))
  }
  assert.equal(accept.Accept.from('*/*,text/*;q=.5,text/plain;q=0').getPreferred(['TEXT/PLAIN']), null)
  assert.equal(language.AcceptLanguage.from('*,zh;q=.8,zh-Hant;q=.2').getWeight('zh-Hant-HK'), 0.2)
  const accepted = encoding.AcceptEncoding.from('gzip, br')
  assert.equal(accepted.getPreferred(['BR', 'gzip']), 'BR')
  assert.equal(accepted.accepts('identity'), true)
  assert.equal(accepted.getPreferred(['identity']), null)
})

function mutations(Type, observe, names) {
  const header = Type.from('B;q=.1,A;q=.2')
  const copy = Type.from(header)
  const changes = [], results = []
  observe(header, () => changes.push(String(header)))
  const iterator = header.entries()
  results.push(iterator.next(), header.set('B', 0.4), header.set('C'), [...iterator])
  results.push(header.set('b', 0.4), header.set('A', 0.4), header.delete('unknown'), header.delete('c'))
  results.push(snapshot(header, names), header.clear(), header.clear())
  observe(header, undefined)
  header.set('new')
  return { changes, results, copy: String(copy), final: String(header) }
}

test('resorting, live iteration, cloning, observer notifications and detachment agree', () => {
  for (const [local, pin, name, names] of weighted) {
    assert.deepEqual(mutations(local[name], observe, names), mutations(pin[name], observeHeaderValue, names))
  }
})

function variation(Type, observe, input) {
  const header = Type.from(input)
  const changes = [], calls = []
  const copy = new Type(header)
  observe(header, () => changes.push([header.size, header.headerNames, String(header)]))
  const initial = [[...header], header.has('origin'), header.has(' origin '), String(new Type(input))]
  header.headerNames.push('ignored')
  const add = [' ', 'origin', ' X-Tag ', 'x-tag', 'Origin'].map(name => header.add(name))
  header.forEach(function (name, owner) {
    this.push([name, owner === header, arguments.length])
  }, calls)
  header.delete(' x-tag ')
  header.delete('X-taG')
  header.add(' * ')
  header.add('Accept')
  header.add('*')
  header.delete('*')
  header.add('Cookie')
  header.clear()
  header.clear()
  observe(header, undefined)
  header.add('New')
  return { initial, add, calls, changes, copy: String(copy), final: String(header) }
}

test('Vary preserves original spelling, wildcard ownership and effective changes only', () => {
  for (const input of [null, '', 'ORIGIN,origin , , Cookie', 'origin,*,Cookie', ['X', 'x'], { headerNames: ['x,y', 'Origin'] }]) {
    assert.deepEqual(variation(vary.Vary, observe, input), variation(pinnedVary.Vary, observeHeaderValue, input))
  }
})

test('invalid iterable entries, operations and missing Vary fields reject without mutating state', () => {
  for (const [local, pin, name] of weighted) {
    for (const Type of [local[name], pin[name]]) {
      const header = new Type('value')
      for (const input of [[null], [{}], [[2, 0.3]]]) assert.throws(() => Type.from(input), TypeError)
      for (const op of ['getWeight', 'getPreferred', 'get', 'set', 'delete', 'has', 'forEach', 'accepts']) {
        assert.throws(() => header[op](null), TypeError)
      }
      assert.equal(String(header), 'value')
    }
  }
  for (const Type of [vary.Vary, pinnedVary.Vary]) {
    const header = new Type('Origin')
    for (const input of [undefined, {}, new Set(['a']), ['x', null]]) assert.throws(() => Type.from(input), TypeError)
    for (const op of ['has', 'add', 'delete', 'forEach']) assert.throws(() => header[op](null), TypeError)
    assert.equal(String(header), 'Origin')
  }
})

test('header declarations preserve literal offers, callback owners, iterable inputs and rejected shapes', () => {
  const files = new Map()
  for (const name of ['reference', 'local']) {
    const path = suffix => name === 'reference' ? 'remix/headers/' + suffix : '../src/header-' + suffix + '.js'
    files.set(join(import.meta.dirname, name + '-weighted.mts'), [
      "import { Accept, type AcceptInit } from '" + path('accept') + "'",
      "import { AcceptLanguage, type AcceptLanguageInit } from '" + path('accept-language') + "'",
      "import { AcceptEncoding, type AcceptEncodingInit } from '" + path('accept-encoding') + "'",
      "import { Vary, type VaryInit } from '" + path('vary') + "'",
      'const types: AcceptInit = ["text/*", ["image/png", 0.7]]',
      'const languages: AcceptLanguageInit = new Map([["EN", 0.3]])',
      'const encodings: AcceptEncodingInit = {gzip: 0.1}',
      'const fields: VaryInit = {headerNames: ["Origin"]}',
      'const media = new Accept(types), tags = AcceptLanguage.from(languages)',
      'const coding = new AcceptEncoding(encodings), variation = Vary.from(fields)',
      'const names: string[] = [...media.mediaTypes, ...coding.encodings, ...tags.languages, ...variation]',
      'const pick: "gzip" | "br" | null = coding.getPreferred(["gzip", "br"] as const)',
      'const exact: number | null = tags.get("en")',
      'const pairs: IterableIterator<[string, number]> = media.entries()',
      'media.forEach((name, quality, owner) => owner.mediaTypes.includes(name) && owner.set(name, quality))',
      'variation.forEach((field, owner) => owner.delete(field))',
      'Accept.from(null); AcceptLanguage.from(null); AcceptEncoding.from(null); Vary.from(null)',
      '// @ts-expect-error constructors are optional but reject explicit null',
      'new Accept(null)',
      '// @ts-expect-error weights are numbers',
      'AcceptEncoding.from({gzip:"0.2"})',
      '// @ts-expect-error weights are numeric in tuple initialisers too',
      'new AcceptLanguage([["en","1"]])',
      '// @ts-expect-error Vary requires a string, a list or an object with headerNames',
      'new Vary({fields: ["Accept"]})',
      '// @ts-expect-error the preferred value can be absent',
      'const missing: string = media.getPreferred(["text/html"])',
      '// @ts-expect-error offers are strings',
      'tags.getPreferred([1])',
      '// @ts-expect-error names are exposed by a getter',
      'variation.headerNames = []',
    ].join('\n'))
  }
  const options = { strict: true, noEmit: true, types: [], module: ts.ModuleKind.NodeNext, target: ts.ScriptTarget.ESNext }
  const host = ts.createCompilerHost(options)
  const { readFile, fileExists } = host
  host.readFile = file => files.get(file) ?? readFile(file)
  host.fileExists = file => files.has(file) || fileExists(file)
  const program = ts.createProgram([...files.keys()], options, host)
  assert.deepEqual(ts.getPreEmitDiagnostics(program).map(d => ts.formatDiagnostic(d, host)), [])
})
