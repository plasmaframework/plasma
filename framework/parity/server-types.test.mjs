import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const valid = [
  "createVNode('a', { href: '/' })",
  "createVNode('li', {}, 2n)",
  "const key: string | number | bigint | undefined = createVNode('em', {}, 'hello').key",
  "const parent = createVNode('p', {})._parent?.props",
  "const src: string | undefined = createVNode('p', {})._handle?.frame.src",
  "const entry: RenderToStreamOptions = { resolveClientEntry(id, component) { const flag: true = component.$entry; return { href: component.$entryId, exportName: component.name, preloads: ['/a'] as const } } }",
  "renderToStream('text', { resolveClientEntry: async (entry, component) => ({ href: entry, exportName: component.$entryId }) })",
  "const options: RenderToStringOptions = { nonce: 'document' }",
  "renderToString(['one', [2, false, null]], options)",
  "const opts: RenderToStreamOptions = { frameSrc: new URL('https://app.test'), topFrameSrc: '/top', signal: new AbortController().signal, onError(error) { if (error instanceof Error) error.message } }",
  "renderToStream(null, { resolveFrame: async (src, name, context) => context?.topFrameSrc ?? name ?? src })",
  "const types: ImportMapData = { imports: { a: '/a', b: null }, scopes: { '/app': { a: '/other' } }, integrity: { '/a': 'sha256-aa' } }",
  "const map: ImportMapProps = { value: types, nonce: 'document', id: 'first' }",
  "const fp = (h: Parameters<typeof ImportMap>[0]) => [h.props.value, h.frame.src, h.signal.aborted, h.context]",
  "const render: ReturnType<typeof ImportMap> = () => 'result'",
  "renderToStream(1n, { resolveFrame() { return new ReadableStream<Uint8Array>() } })",
]
const invalid = [
  "createVNode('a', {}, false)",
  "createVNode('a', {}, { value: 1 })",
  "createVNode('a', {}, Symbol())",
  "createVNode('a', {}, null)",
  "createVNode('div', null)",
  "const n: string = createVNode('a', {}, 1).key",
  "ImportMap({ props: { value: {} } })",
  "renderToStream(null, { resolveClientEntry() { return { href: '/only' } } })",
  "renderToStream(null, { resolveClientEntry(id, component) { component.$entryId = 42; return { href: id, exportName: 'Entry' } } })",
  "renderToStream(null, { resolveClientEntry(id, component) { return { href: component.missing, exportName: 'Entry' } } })",
  "renderToStream(null, { resolveFrame() { return new ReadableStream<string>() } })",
  "renderToStream(null, { resolveFrame(src, name, context) { return context.currentFrameSrc } })",
  "renderToString(null, { signal: new AbortController().signal })",
  "const badMap: ImportMapData = { integrity: { '/a': null } }",
  "const badProps: ImportMapProps = { value: {}, src: '/file' }",
  "const data: ImportMapProps = { value: {}, 'data-test': 'yes' }",
  "const children: ImportMapProps = { value: {}, children: 'blocked' }",
  "const noValue: ImportMapProps = { nonce: 'bad' }",
  "renderToStream(true, { resolveClientEntry: async () => ({ href: '/x', exportName: 'X', preloads: [false] }) })",
]
function compile(module, extra=[]) {
  const source = fileURLToPath(new URL('server-check.mts', import.meta.url))
  const code = [
    `import { createVNode, ImportMap, renderToString, renderToStream, type ImportMapProps, type ImportMapData, type RenderToStringOptions, type RenderToStreamOptions } from '${module}'`,
    ...valid, ...invalid, ...extra,
  ].join(';\n')
  const options = { noEmit: true, skipLibCheck: true, strict: true, types: [], target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.NodeNext }
  const host = ts.createCompilerHost(options)
  const read = host.readFile.bind(host)
  host.readFile = path => path === source ? code : read(path)
  const program = ts.createProgram([source], options, host)
  assert.ok(program.getSourceFile(source))
  return ts.getPreEmitDiagnostics(program).map(diagnostic => {
    assert.equal(diagnostic.file?.fileName, source, ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))
    return [diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start).line, diagnostic.code]
  })
}

test('strict component/server declarations expose entry metadata, frame hooks, map props and keyed node records', () => {
  const expected = compile('remix/component/server')
  assert.deepEqual([...new Set(expected.map(([line]) => line))], invalid.map((_, i) => valid.length + i + 1))
  assert.deepEqual(compile('../src/component-server.js'), expected)
})


test('migration scheduling is an explicit version on the stream renderer only', () => {
  const errors = compile('../src/component-server.js', [
    "renderToStream(null, { compatibility:'remix-3.5.0' })",
    "renderToStream(null, { compatibility:'latest' })",
    "renderToString(null, { compatibility:'remix-3.5.0' })",
  ])
  const start = 1 + valid.length + invalid.length
  assert.deepEqual(errors.filter(([i]) => i >= start).map(([i]) => i-start), [1,2])
})
