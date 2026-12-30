// Exercise complete dependency-free reloads in a fresh child. The application
// observes both the diagnostic and whether execution or resolution began.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import * as reference from 'remix/node-hmr'
import * as standalone from '../src/node-hmr.mjs'
import { start } from './hmr-reference.mjs'

async function observe(api, rows) {
  const bare = api === standalone
  const cwd = realpathSync(mkdtempSync(join(bare ? tmpdir() : import.meta.dirname, '.hmr-controls-')))
  const write = (name, source) => writeFileSync(join(cwd, name), source)
  let runner, timer
  try {
    const runtime = bare ? new URL('../src/node-hmr-runtime.mjs', import.meta.url).href : 'remix/node-hmr/runtime'
    const files = rows.map(({ code }, i) => {
      const path = './case-' + i + '.mjs'
      write(path, 'import "./effect.mjs"; globalThis.executed = true;\n' + code)
      return path
    })
    write('effect.mjs', 'globalThis.executed = true')
    write('text.mjs', [
      'import {registerHooks} from "node:module"',
      'registerHooks({load(url, context, next) {',
      '  const result = next(url, context)',
      '  if (result.format === "module" && result.source && typeof result.source !== "string")',
      '    return {...result, source: new TextDecoder().decode(result.source)}',
      '  return result',
      '}})'
    ].join('\n'))
    write('entry.mjs', [
      'import {emitServerReady} from ' + JSON.stringify(runtime),
      'import {writeFileSync} from "node:fs"',
      'import {registerHooks} from "node:module"',
      bare ? 'try { import.meta.resolve("oxc-parser"); throw Error("Standalone parser leaked") } catch(e) { if(e.code!=="ERR_MODULE_NOT_FOUND") throw e }' : '',
      'let linked = false',
      'registerHooks({resolve(spec, context, next) {',
      '  if (spec === "./effect.mjs") linked = true',
      '  return next(spec, context)',
      '}})',
      'const events = []',
      'for (const file of ' + JSON.stringify(files) + ') {',
      '  globalThis.executed = false',
      '  try { await import(file); events.push(["unexpected success"]) }',
      '  catch (error) { events.push([error.name, error.message, globalThis.executed, linked]) }',
      '}',
      'writeFileSync("events", JSON.stringify(events))',
      'emitServerReady(); setInterval(() => {}, 10000)'
    ].join('\n'))
    runner = start(api, './entry.mjs', {
      cwd, nodeArgs: bare ? [] : ['--import', './text.mjs'], watch: { poll: true, ignore: ['events'] }, browserHmrChannel: false
    })
    await Promise.race([runner.ready(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('No diagnostics received')), 7500)
    })])
    return JSON.parse(readFileSync(join(cwd, 'events'), 'utf8'))
  } finally {
    clearTimeout(timer)
    await runner?.close()
    rmSync(cwd, { recursive: true, force: true })
  }
}

test('standalone Node groups malformed literals after controls without hiding grammar errors', async () => {
  const rows = []
  const invalid = 'import.meta.hot.accept(42);'
  const generated = (prefix, size = 12) => Array.from({ length: size }, (_, i) =>
    prefix + (i % 2 ? '/bad' + i + '[z-a]/gi;' : '/bad' + i + '[/](/;')).join('\n')
  const groups = [
    generated('if (flag) ', 8), generated('if(!test())'), generated('if /*gap*/ (check(a, b)) /*gap*/ '),
    generated('if (x === ")" && (fn() || run(x))) '), generated('if (/a/.test(text)) '),
    generated('if (ready) // after a condition\n'), generated('while (ready()) '),
    generated('for (const x of values) '), generated('for (let i=0;i<10;i++) '),
    generated('if(x) if(y) '), generated('if (x) ', 512),
    generated('if (price() / rate > 1) '), generated('if (price()/rate() > 1) '),
    generated('if (compute() / a / b) '), generated('if (a) {} else '),
    generated('if (ok) { ').replaceAll(';', '; }'), generated('do ').replaceAll(';', '; while(false);')
  ]
  for (const code of groups) {
    rows.push({ code: invalid + '\n' + code, name: 'TypeError' }, { code: code + '\n' + invalid, name: 'TypeError' },
      { code: invalid + '\n' + code + '\nconst bad=;', name: 'SyntaxError' },
      { code: 'import.meta.hot.accept();\n' + code, name: 'SyntaxError' })
  }
  const base = invalid + '\n' + groups[0] + '\n'
  for (const extra of ['const a = (v) / b / g;', 'const a = fn() / b / g;', 'const x = obj.if(flag) / b / g;',
    'const text = "if (ignored) /part(/g;";', '/* if (x) /bad(/g */', 'const x = obj. /*gap*/ if(flag) / b / g;',
    'const f = () => import("./other.mjs") / b / g;']) rows.push({ code: base + extra, name: 'TypeError' })
  for (const extra of ['if (flag) /bad/gg;', 'if (flag) /bad/uv;', 'if (x) /bad/q;', 'if () /abc/;',
    'const y = test() / ;', 'if (x) /unfinished;', 'const y = (flag) / b / ;', 'const x = obj.if(test()) / ;']) {
    rows.push({ code: base + extra, name: 'SyntaxError' })
  }
  await compare(rows)
})

test('standalone Node distinguishes strict-mode literals from incomplete or invalid syntax', async () => {
  const invalid = 'import.meta.hot.accept(42);'
  const rows = []
  // A legacy octal integer cannot consume a trailing dot. A decimal
  // with a leading zero and a digit outside the octal range can.
  const broken = [
    'const x=07.;', 'const x=00..toString();', 'const x=08e+;', 'const x=07e2;', 'const x=01n;',
    'const x=0x;', 'const x=0o;', 'const x=0b;', 'const x=08; const bad=0x;',
    'const x=0009E-2;', 'const x=077; const bad=07e2;',
    'const t=`\\8`;', 'const t=`\\00`;', 'const q="\\1"; const t=`"\\9"`;',
    'const q="\\8"; const t=`${x}\\07`;', 'const q=077; const t=`\\07`;',
    'const q="\\1"; const t=`\\8${"\\8"}`;', 'const q="\\8"; const bad=\\8;',
    'const t="\\1\\x";', 'const t="\\8\\u{";', 'const t=`\\u{`;',
    'const q="\\8"; const x=/[a/;', 'const q="\\8"; const x="unfinished',
    'const q="\\1"; const t=`unfinished', 'const x=/unterminated'
  ]
  for (const code of broken) rows.push({ code: invalid + '\n' + code, name: 'SyntaxError' })
  const strict = [
    'const x=07.e;', 'const x=012.toString();', 'const x=08.;', 'const x=08e+2;',
    'const x=0009e-2;', 'const x=08..toString();', 'const x=[...077];',
    'const x=08.1E2;', 'const x=08e+012;', 'const x=077; const y=2e+007.toString();',
    'const x=07, y=.012;', 'continue; const x=07.e; const y=08e+2;',
    'const q="\\8"; const t=tag`\\8`;', 'const t=`${"\\1"}`;',
    'const t=tag`\\8${"\\1"}\\9`;', 'const t="\\1"; const literal=`\\\\8`;',
    'const x="\\1"; const r=/\\8/u;', 'const x="\\1"; /* "\\2" */ const y=\'\\8\';',
    'const text="' + '\\1\\8'.repeat(256) + '";'
  ]
  for (const code of strict) {
    rows.push({ code: invalid + '\n' + code, name: 'TypeError' },
      { code: code + '\n' + invalid, name: 'TypeError' },
      { code: 'import.meta.hot.accept();\n' + code, name: 'SyntaxError' })
  }
  await compare(rows)
})

async function compare(rows) {
  const pinned = await observe(reference, rows)
  assert.equal(pinned.length, rows.length)
  for (const [i, [name, message, ran, linked]] of pinned.entries()) {
    assert.equal(name, rows[i].name, 'pinned case ' + i + ' ' + message)
    if (name === 'TypeError') assert.match(message, /can only accept a callback/)
    assert.equal(ran, false)
    assert.equal(linked, false)
  }
  const actual = await observe(standalone, rows)
  assert.equal(actual.length, pinned.length)
  const mismatches = pinned.flatMap((entry, index) => JSON.stringify(entry) === JSON.stringify(actual[index]) ? [] : [index])
  assert.deepEqual(mismatches, [], 'standalone diagnostic mismatch at cases ' + mismatches.join(', '))
}
