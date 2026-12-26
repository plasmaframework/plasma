// Maintainers only. The generated application serves these files as-is.
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { build } from 'esbuild'
import * as lucide from 'lucide'

const cwd = fileURLToPath(new URL('.', import.meta.url))
const modules = join(cwd, 'node_modules')
const out = join(cwd, '../../tutorial/workspace/public')
const { icons } = await import(pathToFileURL(join(out, 'model.js')))
const check = process.argv.includes('--check')
const packages = new Set(['@fontsource-variable/inter', 'lucide'])
const clean = text => text.replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').trimEnd() + '\n'

async function publish(name, content) {
  const bytes = Buffer.from(content)
  if (check) {
    if (!bytes.equals(await readFile(join(out, name)))) throw new Error('Rebuild ' + name)
  } else {
    await writeFile(join(out, name), bytes)
  }
  console.log(name, bytes.length)
}

async function bundle(file, contents) {
  const built = await build({
    absWorkingDir: cwd,
    stdin: { contents, resolveDir: cwd, sourcefile: 'entry.mjs' },
    define: { 'process.env.NODE_ENV': '"production"' },
    write: false, metafile: true, bundle: true, format: 'esm', platform: 'browser',
    target: ['es2022'], minify: true, legalComments: 'none',
    banner: { js: '/*! Rebuild via tools/workspace-assets. See third-party.txt for licences. */' },
  })
  for (const path of Object.keys(built.metafile.inputs)) {
    const match = /^node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(path)
    if (match) packages.add(match[1])
    else if (path !== 'entry.mjs') throw new Error('Check licence of ' + path)
  }
  await publish(file, clean(built.outputFiles[0].text))
}

await bundle('editor-engine.js', `
  export { Schema, Fragment, Slice } from 'prosemirror-model'
  export { EditorState, Plugin, PluginKey, Selection, TextSelection, NodeSelection } from 'prosemirror-state'
  export { EditorView, Decoration, DecorationSet } from 'prosemirror-view'
  export { keymap } from 'prosemirror-keymap'
  export { history, undo, redo, closeHistory } from 'prosemirror-history'
  export { inputRules, InputRule, undoInputRule } from 'prosemirror-inputrules'
  export { toggleMark, baseKeymap, chainCommands, setBlockType, splitBlock } from 'prosemirror-commands'
  export { dropCursor } from 'prosemirror-dropcursor'
  export { gapCursor } from 'prosemirror-gapcursor'
`)
await bundle('markdown-engine.js', "export { default } from 'markdown-it'")

const styles = ['prosemirror-view/style/prosemirror.css', 'prosemirror-gapcursor/style/gapcursor.css']
await publish('engine.css', '/* See third-party.txt for licences. */\n' +
  (await Promise.all(styles.map(async path => clean(await readFile(join(modules, path), 'utf8'))))).join('\n'))
await publish('inter.woff2', await readFile(join(modules, '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2')))

const controls = `panel-left-close panel-left-open panel-right-close square-pen x search house plus minus
  plus-circle check chevrons-up-down chevron-right chevron-left chevron-down chevron-up menu arrow-up arrow-down
  arrow-right arrow-left arrow-up-right arrow-down-to-line arrows-up-from-line move-right corner-down-left
  corner-up-right indent-increase indent-decrease settings trash-2 trash archive history clock-3 inbox file-plus
  file-plus-2 folder-plus cloud-check cloud-off circle-help circle-check circle-alert user-round clipboard
  copy link link-2 unlink external-link ellipsis ellipsis-vertical grip-vertical panel-top message-square
  message-circle message-square-plus messages-square undo-2 redo-2 refresh-cw rotate-ccw share-2 upload download
  file-down file-up image-plus file-spreadsheet list-filter arrow-up-down arrow-down-wide-narrow arrow-up-narrow-wide
  group list table table-properties rows-3 columns-3 layout-grid layout-template list-ordered list-todo list-collapse
  square-check square-check-big square circle circle-dashed circle-dot hash text-align-start pilcrow type
  heading-1 heading-2 heading-3 bold italic underline strikethrough highlighter code code-xml code-2 quote
  text-quote separator-horizontal chevrons-right wrap-text letter-text at-sign dot paintbrush
  link-2-off message-circle-plus keyboard text-cursor-input gauge circle-plus calendar-range circle-x file-code
  maximize-2 minimize-2 expand shrink sun-moon laptop badge-check database cloud save loader-circle
  folder-input align-left panel-right lock-open image-off layout-list shapes tag filter sort-asc user-round-plus
  eye eye-off remove-formatting text-cursor search-x chevrons-left chevron-last mouse-pointer-click book
  between-horizontal-end chart-column brackets file-clock inbox list-plus file-archive file-json`.split(/\s+/)
const symbols = []
const missing = []
for (const name of [...new Set([...icons, ...controls])].sort()) {
  const data = lucide[name.replace(/(?:^|-)([a-z0-9])/g, (_, letter) => letter.toUpperCase())]
  if (!data) { missing.push(name); continue }
  const shapes = data.map(([shape, attributes]) => '<' + shape +
    Object.entries(attributes).map(([key, value]) => ' ' + key + '="' + value + '"').join('') + '/>').join('')
  symbols.push('  <symbol id="' + name + '" viewBox="0 0 24 24">' + shapes + '</symbol>')
}
if (missing.length) throw new Error('Unknown icons: ' + missing.join(', '))
await publish('symbols.svg', '<svg xmlns="http://www.w3.org/2000/svg">\n  <!-- Lucide. See third-party.txt. -->\n' +
  symbols.join('\n') + '\n</svg>\n')

const notices = ['Folio browser components\n\nThese files are bundled with the starter. The native server does not need npm.\n']
for (const name of [...packages].sort()) {
  const root = join(modules, name)
  const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  const file = ({ 'uc.micro': 'LICENSE.txt', 'punycode.js': 'LICENSE-MIT.txt' })[name] || 'LICENSE'
  const text = clean(await readFile(join(root, file), 'utf8'))
  if (text.length < 100) throw new Error('Inspect the licence for ' + name)
  notices.push('---- ' + name + ' ' + version + ' ----\n\n' + text)
}
await publish('third-party.txt', notices.join('\n'))
