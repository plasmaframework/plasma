const escape = '\x1b['
const reset = escape + '0m'
const codes = Object.create(null)
function style(name, open, close) {
  codes[name] = { open: escape + open + 'm', close: escape + close + 'm' }
}

style('bold', 1, 22)
style('dim', 2, 22)
style('italic', 3, 23)
style('underline', 4, 24)
style('inverse', 7, 27)
style('strikethrough', 9, 29)
style('overline', 53, 55)

// Each palette has the same eight slots. Both spellings of grey select
// the bright black slot, including for background colours.
const palette = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white']
for (const background of [false, true]) {
  const name = key => background ? 'bg' + key[0].toUpperCase() + key.slice(1) : key
  const close = background ? 49 : 39
  for (const bright of [false, true]) {
    const base = (background ? 40 : 30) + (bright ? 60 : 0)
    for (const [index, colour] of palette.entries()) {
      style(name(colour) + (bright ? 'Bright' : ''), base + index, close)
      if (bright && !index) {
        style(name('gray'), base, close)
        style(name('grey'), base, close)
      }
    }
  }
}

const offset = n => Number.isFinite(n) ? Math.trunc(n) : 0
const position = n => Math.max(0, offset(n)) + 1
function move(n, positive, negative) {
  return n ? escape + Math.abs(n) + (n > 0 ? positive : negative) : ''
}

export const ansi = {
  reset,
  ...Object.fromEntries(Object.entries(codes).map(([name, code]) => [name, code.open])),
  clearLine: escape + '2K',
  eraseDown: escape + 'J',
  hideCursor: escape + '?25l',
  showCursor: escape + '?25h',
  cursorTo(column, row) {
    const x = position(column)
    return escape + (row === undefined ? x + 'G' : position(row) + ';' + x + 'H')
  },
  moveCursor(columns, rows) {
    return move(offset(columns), 'C', 'D') + move(offset(rows), 'B', 'A')
  }
}

const csi = /\x1b\[[0-?]*[ -/]*[@-~]/g
export function stripAnsi(value) {
  // OSC strings end at BEL or ESC-backslash. After an unterminated one,
  // leave its text intact without scanning the suffix again for each ESC.
  let start = value.indexOf('\x1b]')
  if (start < 0) return value.replace(csi, '')
  const end = /\x07|\x1b\\/g
  let at = 0, output = ''
  while (start >= 0) {
    end.lastIndex = start + 2
    if (!end.test(value)) break
    output += value.slice(at, start).replace(csi, '')
    at = end.lastIndex
    start = value.indexOf('\x1b]', at)
  }
  return output + value.slice(at).replace(csi, '')
}

export function shouldUseColors(options = {}) {
  const env = options.env ?? globalThis.process?.env ?? {}
  if (env.NO_COLOR !== undefined) return false
  const force = env.FORCE_COLOR
  if (force !== undefined) {
    const value = force.toLowerCase()
    return value !== 'false' && value !== '0'
  }
  if (env.CI === 'true' || env.TERM === 'dumb') return false
  return (options.stream ?? globalThis.process?.stdout)?.isTTY === true
}

function formatStyles(value, ...styles) {
  // Work outwards. Closing a nested style in the same group (e.g. a
  // different foreground colour) needs to reopen the surrounding style.
  for (let i = styles.length - 1; i >= 0; i--) {
    const code = codes[styles[i]]
    if (!code) throw new TypeError('Unknown terminal style ' + String(styles[i]))
    const { open, close } = code
    value = open + value.replaceAll(close, close + open).replaceAll(reset, reset + open) + close
  }
  return value
}

const plain = value => value
const helpers = [...Object.keys(codes), 'format'].sort()
export function createStyles(options = {}) {
  const { colors, ...support } = options
  const enabled = colors ?? shouldUseColors(support)
  const format = enabled ? formatStyles : plain
  const styles = { enabled, reset: enabled ? reset : '' }
  for (const name of helpers) styles[name] = name === 'format' ? format : value => format(value, name)
  return styles
}

const noInput = {}
const noOutput = { write() {} }
export function createTerminal(options = {}) {
  const stdin = options.stdin ?? globalThis.process?.stdin ?? noInput
  const stdout = options.stdout ?? globalThis.process?.stdout ?? noOutput
  const stderr = options.stderr ?? globalThis.process?.stderr ?? noOutput
  const env = options.env ?? globalThis.process?.env ?? {}
  const styles = createStyles({ env, stream: options.stream ?? stdout, colors: options.colors })
  return {
    env, stderr, stdin, stdout, styles,
    get isInteractive() { return stdin.isTTY === true && stdout.isTTY === true },
    get isTTY() { return stdout.isTTY === true },
    clearLine() { stdout.write(ansi.clearLine) },
    cursorTo(column, row) { stdout.write(ansi.cursorTo(column, row)) },
    eraseDown() { stdout.write(ansi.eraseDown) },
    error(value) { stderr.write(value) },
    errorLine(value = '') { stderr.write(value + '\n') },
    hideCursor() { stdout.write(ansi.hideCursor) },
    moveCursor(columns, rows) { stdout.write(ansi.moveCursor(columns, rows)) },
    showCursor() { stdout.write(ansi.showCursor) },
    write(value) { stdout.write(value) },
    writeLine(value = '') { stdout.write(value + '\n') }
  }
}
