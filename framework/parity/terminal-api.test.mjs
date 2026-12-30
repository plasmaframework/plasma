import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { test } from 'node:test'
import ts from 'typescript'
import * as terminal from '../src/terminal.js'
import * as logging from '../src/logger-middleware.js'
import * as router from '../src/package-router.js'
import * as pinnedTerminal from 'remix/terminal'
import * as pinnedLogging from 'remix/middleware/logger'
import * as pinnedRouter from 'remix/router'
import fields from './terminal.json' with { type: 'json' }
import requests from './request.json' with { type: 'json' }

const local = { ...logging, ...router }
const pin = { ...pinnedLogging, ...pinnedRouter }

test('terminal and logger exports, raw controls and cursor offsets agree with the pin and Rust fixtures', () => {
  for (const [api, reference] of [[terminal, pinnedTerminal], [logging, pinnedLogging]]) {
    assert.deepEqual(Object.keys(api), Object.keys(reference))
    for (const name of Object.keys(api)) assert.equal(api[name].length, reference[name].length)
  }
  assert.deepEqual(Object.keys(terminal.ansi), Object.keys(pinnedTerminal.ansi))
  for (const [name, code] of Object.entries(pinnedTerminal.ansi)) {
    if (typeof code === 'string') assert.equal(terminal.ansi[name], code)
  }
  for (const { ansi } of [pinnedTerminal, terminal]) {
    for (const [x, y, column, both, movement] of fields.cursors) {
      assert.equal(ansi.cursorTo(Number(x)), column)
      assert.equal(ansi.cursorTo(Number(x), Number(y)), both)
      assert.equal(ansi.moveCursor(Number(x), Number(y)), movement)
    }
  }
})

test('colour detection honours environment precedence and the exact TTY flag', () => {
  for (const api of [pinnedTerminal, terminal]) {
    for (const [isTTY, env, expected] of fields.colors) {
      assert.equal(api.shouldUseColors({ env, stream: { isTTY } }), expected)
    }
    assert.equal(api.shouldUseColors({ env: {}, stream: { isTTY: 1 } }), false)
    assert.equal(api.createStyles({ colors: true, env: { NO_COLOR: '' } }).enabled, true)
    assert.equal(api.createStyles({ colors: false, env: { FORCE_COLOR: '1' } }).enabled, false)
    assert.throws(() => api.shouldUseColors({ env: { FORCE_COLOR: 1 } }), TypeError)
  }
})

test('every style pair restores outer colours and modifiers after embedded resets and closing sequences', () => {
  const active = terminal.createStyles({ colors: true }), reference = pinnedTerminal.createStyles({ colors: true })
  assert.deepEqual(Object.keys(active), Object.keys(reference))
  for (const on of [active, reference]) {
    for (const [name, code, text, expected, , empty] of fields.styles) {
      assert.equal(on[name](text), expected)
      assert.equal(on[name](''), empty)
      assert.equal(code, terminal.ansi[name])
    }
    for (const [names, text, expected] of fields.nested) assert.equal(on.format(text, ...names), expected)
    assert.throws(() => on.format('invalid', 'blink'), TypeError)
    assert.throws(() => on.red(null), TypeError)
  }
  for (const [outer] of fields.styles) {
    for (const [inner] of fields.styles) {
      const text = 'A' + reference[inner]('B') + terminal.ansi.reset + 'C'
      const actual = active.format(text, outer, inner)
      assert.equal(actual, reference.format(text, outer, inner))
      assert.equal(terminal.stripAnsi(actual), 'ABC')
    }
  }
  for (const api of [pinnedTerminal, terminal]) {
    const off = api.createStyles({ colors: false })
    for (const [name, , text, , expected] of fields.styles) assert.equal(off[name](text), expected)
    for (const [names, text, , expected] of fields.nested) assert.equal(off.format(text, ...names), expected)
    assert.equal(off.format('raw', 'blink'), 'raw')
  }
  assert.equal(reference.format('x', 'constructor'), 'undefinedxundefined')
  assert.throws(() => active.format('x', 'constructor'), /Unknown terminal style/)
})

test('ANSI stripping handles nested markers, malformed suffixes and long unterminated OSC strings', () => {
  for (const [text, expected] of fields.strip) {
    assert.equal(terminal.stripAnsi(text), expected)
    assert.equal(pinnedTerminal.stripAnsi(text), expected)
  }
  for (const head of ['\x1b]', 'a\x1b]link\n', '\x1b[3', '\x1b[31m\x1b]']) {
    for (const tail of ['', '👋\x07ok', '\x1b]b\x1b\\next', '\x1b[1m\x1b]c\x07', 'x\x1b[0m']) {
      assert.equal(terminal.stripAnsi(head + tail), pinnedTerminal.stripAnsi(head + tail))
    }
  }
  const broken = '\x1b]unterminated'.repeat(32768)
  assert.equal(terminal.stripAnsi(broken + '\x1b[0m'), broken)
})

function streamTrace(api, row) {
  const out = [], err = [], env = {}
  const stdin = { isTTY: row.stdinTTY }
  const stdout = { isTTY: row.stdoutTTY, write(value) { assert.equal(this, stdout); out.push(value); return false } }
  const stderr = { write(value) { assert.equal(this, stderr); err.push(value) } }
  const stream = row.detect === null ? undefined : { isTTY: row.detect }
  const t = api.createTerminal({ env, stdin, stdout, stderr, stream, colors: row.colors ?? undefined })
  for (const [key, value] of Object.entries({ env, stdin, stdout, stderr })) assert.equal(t[key], value)
  const state = () => [t.isInteractive, t.isTTY, t.styles.enabled, t.styles.reset]
  const before = state()
  const { write, errorLine } = t
  t.clearLine()
  t.hideCursor()
  t.cursorTo(-3)
  t.cursorTo(2, 5)
  t.moveCursor(-3, 7)
  t.moveCursor(0, 0)
  assert.equal(write(t.styles.blue('running')), undefined)
  t.writeLine(' ok')
  t.writeLine()
  t.error('x')
  errorLine(' y')
  errorLine()
  t.eraseDown()
  t.showCursor()
  stdin.isTTY = !stdin.isTTY
  stdout.isTTY = !stdout.isTTY
  return { before, after: state(), out, err }
}

test('terminal streams remain separate, TTY status stays live and writer failures propagate', () => {
  for (const api of [terminal, pinnedTerminal]) {
    for (const row of fields.terminals) {
      const { before, after, out, err } = row
      assert.deepEqual(streamTrace(api, row), { before, after, out, err })
    }
    const reason = new Error('writer closed')
    const broken = { write() { throw reason } }
    const t = api.createTerminal({ env: {}, stdin: {}, stdout: broken, stderr: broken })
    for (const method of ['clearLine', 'hideCursor', 'errorLine', 'writeLine']) {
      assert.throws(() => t[method](), error => error === reason)
    }
  }
})

test('a separate process checks defaults and a runtime without process, without writing to the terminal', () => {
  const script = [
    "import assert from 'node:assert/strict'",
    "import * as local from '../src/terminal.js'",
    "import * as pin from 'remix/terminal'",
    'const host = globalThis.process',
    'for (const api of [local,pin]) {',
    '  const t = api.createTerminal()',
    '  for (const key of ["env","stdin","stdout","stderr"]) assert.equal(t[key], host[key])',
    '}',
    'delete globalThis.process',
    'try { for (const api of [local,pin]) {',
    '  const t = api.createTerminal()',
    '  assert.deepEqual(t.env,{})',
    '  assert.deepEqual([api.shouldUseColors(),t.isTTY,t.isInteractive,t.styles.enabled], [false,false,false,false])',
    '  t.errorLine("discard"); t.writeLine("discard"); t.clearLine()',
    '} } finally { globalThis.process = host }'
  ].join('\n')
  const output = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: import.meta.dirname, stdio: ['ignore', 'pipe', 'pipe'], timeout: 5000
  })
  assert.equal(output.length, 0)
})

test('logger output matches the native fixture for every token, method, duration and size threshold', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: requests.time })
  // The shared Rust fixture uses UTC. Keep the host time zone untouched.
  for (const part of ['Date', 'Month', 'FullYear', 'Hours', 'Minutes', 'Seconds']) {
    t.mock.method(Date.prototype, 'get' + part, Date.prototype['getUTC' + part])
  }
  t.mock.method(Date.prototype, 'getTimezoneOffset', () => 0)
  for (const { colors, method, url, status, ms, size, output } of requests.logs) {
    for (const api of [pin, local]) {
      t.mock.timers.setTime(requests.time)
      const request = new Request(url, { method, headers: size ? { referer: 'https://ref.test/', 'user-agent': 'Plasma' } : {} })
      const ctx = new api.RequestContext(request)
      const response = new Response(null, {
        status, statusText: 'Example', headers: size ? { 'content-type': 'text/html', 'content-length': size } : {}
      })
      const lines = [], log = line => lines.push(line)
      const middleware = api.logger({ colors, format: requests.format, log })
      const result = await middleware(ctx, async () => {
        assert.equal(ctx.logger, log)
        assert.equal(ctx.get(api.Logger), log)
        ctx.logger('handler')
        t.mock.timers.tick(ms)
        return response
      })
      assert.equal(result, response)
      assert.deepEqual(lines, output)
    }
  }
})

async function dispatch(api, format) {
  const rows = []
  const route = api.createRouter({ middleware: [
    api.logger({ format, colors: false, log: message => rows.push(['outer', message]) }),
    api.logger({ format: '%method %path %statusText', colors: false, log: message => rows.push(['inner', message]) })
  ] })
  route.get('/books/:id', ctx => {
    ctx.get(api.Logger)('read ' + ctx.params.id)
    ctx.method = 'PATCH'
    ctx.request = new Request('https://other.test/', { method: 'POST' })
    ctx.url.searchParams.set('page', '2')
    ctx.url = new URL('https://replacement.test/')
    return new Response('book', { status: 201, statusText: 'Accepted' })
  })
  const response = await route.fetch('https://site.test/books/3')
  assert.equal(await response.text(), 'book')
  return rows
}

test('nested loggers use the captured request, live URL object, current sink and downstream response', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: requests.time })
  for (const offset of [210, -345, 0]) {
    const clock = t.mock.method(Date.prototype, 'getTimezoneOffset', () => offset)
    for (const format of [undefined, '%%method %path %query %unknown %statusText %contentLength']) {
      const trace = await dispatch(local, format)
      assert.deepEqual(trace, await dispatch(pin, format))
      assert.deepEqual(trace.slice(0, 2), [['inner', 'read 3'], ['inner', 'GET /books/3?page=2 Accepted']])
    }
    clock.mock.restore()
  }
})

test('unknown logger fields cannot call prototype methods or obscure a response', async () => {
  const format = '%constructor %toString %hasOwnProperty'
  assert.equal((await dispatch(pin, format)).at(-1)[1], '[object Object] [object Object] false')
  assert.equal((await dispatch(local, format)).at(-1)[1], '- - -')
  await assert.rejects(dispatch(pin, '%__proto__'), TypeError)
  assert.equal((await dispatch(local, '%__proto__')).at(-1)[1], '-')
})

test('the default logger sink receives one complete message per response', async t => {
  const calls = []
  t.mock.method(console, 'log', (...args) => calls.push(args))
  for (const api of [pin, local]) {
    const route = api.createRouter({ middleware: [api.logger({ colors: false, format: '%method %path %status' })] })
    route.get('/', () => new Response(null, { status: 204 }))
    const result = await route.fetch('https://example.test/?x=1')
    assert.equal(result.status, 204)
  }
  assert.deepEqual(calls, [['GET /?x=1 204'], ['GET /?x=1 204']])
})

test('handler failures suppress completion logs, and a failing sink releases the pending body', async () => {
  for (const api of [pin, local]) {
    for (const failing of ['handler', 'sink']) {
      const error = new Error(failing), calls = [], cancelled = []
      const route = api.createRouter({ middleware: [api.logger({
        format: '%status', colors: false, log(line) { calls.push(line); throw error }
      })] })
      route.get('/', () => {
        if (failing === 'handler') throw error
        return new Response(new ReadableStream({ cancel(reason) { cancelled.push(reason) } }))
      })
      await assert.rejects(route.fetch('https://app.test'), cause => cause === error)
      assert.deepEqual(calls, failing === 'handler' ? [] : ['200'])
      assert.deepEqual(cancelled, failing === 'handler' ? [] : [error])
    }
  }
})

test('terminal and logger declarations expose the full palette, streams and installed context key', () => {
  const files = new Map()
  for (const [name, terminalPath, loggerPath, routerPath] of [
    ['local', '../src/terminal.js', '../src/logger-middleware.js', '../src/package-router.js'],
    ['reference', 'remix/terminal', 'remix/middleware/logger', 'remix/router']
  ]) {
    files.set(join(import.meta.dirname, name + '-terminal.mts'), [
      "import * as t from '" + terminalPath + "'",
      "import {Logger, logger, type LoggerOptions, type LoggerFunction} from '" + loggerPath + "'",
      "import * as r from '" + routerPath + "'",
      'const env: t.TerminalEnvironment = {CI: undefined, TERM:"xterm"}',
      'const stdin: t.TerminalInputStream = {isTTY: true}',
      'const stdout: t.TerminalOutputStream = {write: chunk => chunk.length}',
      'const support: t.ColorSupportOptions = {env, stream: stdout}',
      'const options: t.CreateStylesOptions = {...support, colors: t.shouldUseColors(support)}',
      'const io: t.TerminalOptions = {...options, stdin, stdout, stderr: stdout}',
      'const terminal: t.Terminal = t.createTerminal(io)',
      'const modifier: t.TerminalModifierName = "overline", fg: t.TerminalForegroundColorName = "grey"',
      'const bg: t.TerminalBackgroundColorName = "bgBlueBright"',
      'const names: t.TerminalStyleName[] = [modifier,fg,bg]',
      'const ansi: t.Ansi = t.ansi, codes: t.AnsiStyleCodes = ansi',
      'const styles: t.TerminalStyles = t.createStyles(options)',
      'const wrap: t.TerminalStyle = styles.bgGray',
      'terminal.writeLine(wrap(t.stripAnsi(styles.format(codes[fg], ...names))))',
      'terminal.cursorTo(2); terminal.moveCursor(2,3); terminal.errorLine()',
      'type All = ' + fields.styles.map(([name]) => JSON.stringify(name)).join(' | '),
      'declare const all: All, style: t.TerminalStyleName',
      'const exact: All = style, known: t.TerminalStyleName = all',
      'const log: LoggerFunction = msg => terminal.writeLine(msg)',
      'const settings: LoggerOptions = {colors:false, format:"%method %path", log}',
      'const stack = r.createMiddleware(logger(settings))',
      'declare const ctx: r.MiddlewareContext<typeof stack>',
      'const sink: LoggerFunction = ctx.get(Logger); ctx.logger("handler"); sink("success")',
      'const router = r.createRouter({middleware: stack})',
      'router.get("/", c => {c.logger("ready"); return new Response()})',
      '// @ts-expect-error grey is already a bright colour',
      'styles.format("invalid", "bgGreyBright")',
      '// @ts-expect-error output requires a writer',
      't.createTerminal({stdout: {isTTY:true}})',
      '// @ts-expect-error TTY status is derived from streams',
      'terminal.isTTY = false',
      '// @ts-expect-error moveCursor needs both offsets',
      'terminal.moveCursor(1)',
      '// @ts-expect-error formatters expect strings',
      'styles.cyan(42)',
      '// @ts-expect-error sink must accept messages',
      'logger({log: (x: number) => x})',
      '// @ts-expect-error the context alias is read only',
      'ctx.logger = log',
      '// @ts-expect-error no logger is installed without middleware',
      'new r.RequestContext(new Request("https://example.test")).logger("missing")'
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
