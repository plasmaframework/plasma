import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ansi, createStyles, createTerminal, shouldUseColors, stripAnsi } from 'remix/terminal'

assert.equal(JSON.parse(readFileSync(new URL('node_modules/remix/package.json', import.meta.url))).version, '3.5.0')
const names = Object.keys(ansi).filter(key => !['reset','clearLine','eraseDown','hideCursor','showCursor','cursorTo','moveCursor'].includes(key))
assert.equal(names.length, 43)
const rows = JSON.parse(readFileSync(0, 'utf8'))
const result = rows.map(row => {
  const env = {}
  for (const [key, value] of Object.entries({ NO_COLOR: row.no, FORCE_COLOR: row.force, CI: row.ci, TERM: row.term })) {
    if (value !== null) env[key] = value
  }
  let out = '', err = ''
  const stdout = {isTTY: row.stdout, write: s => { out += s }}
  const stderr = {isTTY: !row.stdout, write: s => { err += s }}
  const options = {env, stdin: {isTTY: row.stdin}, stdout, stderr, colors: row.colours ?? undefined,
    stream: row.detect === null ? stdout : {isTTY: row.detect}}
  const terminal = createTerminal(options)
  const styles = createStyles(options)
  assert.equal(styles.enabled, terminal.styles.enabled)
  let formatted
  try {
    formatted = styles.format(row.value, ...row.names)
    if (row.names.length === 1 && names.includes(row.names[0])) {
      assert.equal(formatted, terminal.styles[row.names[0]](row.value))
    }
  } catch (error) {
    assert.ok(!names.includes(row.names[0]) && error instanceof TypeError)
    formatted = null
  }
  const [x,y] = row.exceptional ? [NaN, Infinity] : [row.x, row.y]
  terminal.write('test')
  terminal.hideCursor()
  terminal.cursorTo(x)
  terminal.writeLine('summary')
  terminal.cursorTo(x,y)
  terminal.clearLine()
  terminal.moveCursor(x,y)
  terminal.eraseDown()
  terminal.showCursor()
  terminal.writeLine()
  terminal.error('!')
  terminal.errorLine('failure')
  terminal.errorLine()
  return {tty: terminal.isTTY, interactive: terminal.isInteractive, auto: shouldUseColors({env, stream: stdout}),
    enabled: styles.enabled, reset: styles.reset, code: ansi[row.names[0]] ?? null, formatted,
    plain: stripAnsi(row.value), out, err}
})
console.log(JSON.stringify({names,result}))
