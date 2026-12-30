import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {resolve} from 'node:path'
import {test} from 'node:test'
import ts from 'typescript'
import * as oracle from 'remix/assert'
import * as plasma from '../src/assert.js'

const consumer = `
import check, {AssertionError, expect, notDeepEqual, notEqual, rejects, throws} from 'MODULE'
interface Failure {code:string, message:RegExp}
const detail:Failure = {code:'ENOENT', message:/missing/}
const fail = () => { throw Object.assign(new Error('missing'), {code:'ENOENT'}) }
declare const expected:unknown
declare let value:string | undefined
check.ok(value)
const str:string = value
const diagnostic = new AssertionError({operator:'throws', message:new TypeError('invalid argument')})
diagnostic.code = 'APP_ASSERT'
// @ts-expect-error application diagnostic codes are still strings
diagnostic.code = 500
new check.AssertionError({operator:'throws', message:expected})
check.notEqual<string>(str, '')
check.notDeepEqual<{id:number}>({id:1},{id:2})
notEqual<number>(1, 0)
notDeepEqual<string>('a', 'b')
throws(fail, detail)
check.throws(fail, expected)
check.doesNotThrow(() => 1, expected)
const rejection:Promise<void> = rejects(async () => fail(), detail)
check.rejects(Promise.reject(1), expected, new Error('missing'))
check.doesNotReject(async () => {}, expected)
expect(fail).toThrow(expected)
expect(fail).not.toThrow(expected)
const asyncFailure:Promise<void> = expect(Promise.reject(1)).rejects.toThrow(expected)
expect({id:123}).toEqual(expect.objectContaining({id:123}))
// @ts-expect-error Missing required operator
new AssertionError({message:'whoops'})
// @ts-expect-error throws needs a function
throws(Promise.resolve(), detail)
// @ts-expect-error rejects needs a promise or an asynchronous function
rejects(() => 1, detail)
// @ts-expect-error The optional diagnostic message has a distinct contract
check.throws(fail, expected, {message:'missing'})
// @ts-expect-error A numeric key cannot be split into a dotted property path
expect({0:'item'}).toHaveProperty(0)
// @ts-expect-error A symbol cannot address a dotted property path
expect(value).toHaveProperty(Symbol())
// @ts-expect-error Only number thresholds are part of the matcher API
expect(1).toBeGreaterThan(2n)
`

// Retain contextual typing for local validators. The object matcher is a
// wrapper at runtime, so never promise direct access to the partial shape.
const local = `
throws(fail, error => error instanceof Error)
check.doesNotThrow(fail, error => error instanceof Error)
rejects(async () => fail(), error => error instanceof TypeError)
check.doesNotReject(Promise.resolve(), error => error === 'missing')
expect(fail).toThrow(error => error instanceof Error)
throws(fail, error => {
  // @ts-expect-error Narrow unknown values before reading properties
  return error.code === 'ENOENT'
})
const subset = expect.objectContaining({id:1})
const id:number = subset.expected.id
// @ts-expect-error A matcher is not the plain input object
subset.id
`

test('strict NodeNext CommonJS and ESM assertion consumers agree with the pin', () => {
  const files = new Map()
  for (const [name, specifier] of [['pin','remix/assert'], ['local','../src/assert.js']]) {
    for (const ext of ['mts','cts']) {
      const path = resolve(import.meta.dirname, 'assert-' + name + '.' + ext).replaceAll('\\', '/')
      files.set(path, consumer.replace('MODULE', specifier) + (name === 'local' ? local : ''))
    }
  }
  const options = {module:ts.ModuleKind.NodeNext, target:ts.ScriptTarget.ESNext, types:[],
    lib:['lib.esnext.d.ts'], strict:true, noEmit:true}
  const host = ts.createCompilerHost(options)
  const {fileExists,readFile} = host
  host.fileExists = path => files.has(path) || fileExists(path)
  host.readFile = path => files.get(path) ?? readFile(path)
  const program = ts.createProgram([...files.keys()], options, host)
  assert.deepEqual(ts.getPreEmitDiagnostics(program).map(error =>
    ts.formatDiagnostic(error, host)), [])
})

test('the typed error objects and validators work through both module loaders', async () => {
  const require = createRequire(import.meta.url)
  for (const [api, specifier] of [[oracle,'remix/assert'], [plasma,'../src/assert.js']]) {
    const common = require(specifier)
    assert.equal(common.default, api.default)
    assert.equal(common.AssertionError, api.AssertionError)
    const error = Object.assign(new Error('missing file'), {code:'ENOENT'})
    const fail = () => {throw error}
    const detail = {code:'ENOENT', message:/missing/}
    common.default.throws(fail, detail)
    await api.rejects(async () => fail(), detail)
    api.expect(fail).toThrow(received => received === error)
    await common.expect(Promise.reject(error)).rejects.toThrow(received => received === error)
    assert.throws(() => api.throws(fail, {code:'EACCES'}), common.AssertionError)
    await assert.rejects(api.rejects(Promise.reject(error), () => false), common.AssertionError)
    const diagnostic = new api.AssertionError({operator:'throws',message:error})
    assert.equal(diagnostic.message, String(error))
    assert.equal(diagnostic.code, 'ERR_ASSERTION')
    diagnostic.code = 'APP_ASSERT'
    common.default.throws(() => {throw diagnostic}, {code:'APP_ASSERT'})
    assert.throws(() => api.throws(() => {throw diagnostic}, {code:'ERR_ASSERTION'}), common.AssertionError)
    const subset = common.expect.objectContaining({id:1})
    assert.equal(subset.expected.id, 1)
    assert.equal(subset.id, undefined)
    api.expect({id:1, name:'item'}).toEqual(subset)
    assert.throws(() => api.expect({0:'item'}).toHaveProperty(0), TypeError)
  }
})
