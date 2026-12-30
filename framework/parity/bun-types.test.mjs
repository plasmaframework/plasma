import assert from 'node:assert/strict'
import {test} from 'node:test'
import {fileURLToPath} from 'node:url'
import ts from 'typescript'
import * as reference from 'remix/bun-hmr'
import * as plasma from '../src/bun-hmr.mjs'

const valid = [
  'import.meta.hot?.accept()',
  'import.meta.hot?.accept(mod => {const tag: "Module" = mod[Symbol.toStringTag]})',
  'import.meta.hot?.accept("./a", async mod => {const view: unknown = mod.View})',
  'import.meta.hot?.accept(["a","b"] as const, changes => {changes[1]?.View})',
  'import.meta.hot?.invalidate("reload")',
  'import.meta.hot?.dispose(data => {data.cache=123})',
  'import.meta.hot?.on("name", payload => {if (typeof payload === "number") payload.toFixed()})',
  'const transform: HmrTransform = async (source, ctx) => ({code: source+ctx.moduleUrl, map: null})',
  'const watch: BunHmrWatchOptions = {ignore:["ignore.ts"], poll:true, pollInterval:20}',
  'const options: RunOptions = {entryArgs:["--one"], bunArgs:[], transforms:["./add.ts"], watch}',
  'const runner: BunHmrRunner = run("./main.ts", options)',
  'const channel: BrowserHmrChannelOptions = {mode:"fetch", publicUrl:"/local"}',
  'const stream: Response|null = run(".", {browserHmrChannel:channel}).fetch(new Request("https://app.invalid"))',
  'const retry: HmrReadyFetchOptions = {shouldRetry: async ({response}) => response?.status===503}',
  'const handler = createHmrReadyFetch(runner, async req => new Response(req.url), retry)',
  'const bridge: BrowserHmrChannel = await createBrowserHmrChannel()',
  'bridge.updateWatchedFiles({add:["a"], remove:[]})',
  'bridge.onFileEvents(async changes=>[{type:"update",data:{items:changes.map(item=>item.event)}}])',
  'bridge.onFileEvents(async () => [{type:"reload"}])()',
  'bridge.close()',
  'emitServerReady()'
]
const invalid = [
  'import.meta.hot.accept()',
  'import.meta.hot=undefined',
  'import.meta.hot!.data={}',
  'import.meta.hot?.accept(mod=>{mod.x=1})',
  'import.meta.hot?.accept(["a",5])',
  'import.meta.hot?.accept(["a"], mods=>{mods[0].x})',
  'import.meta.hot?.accept(false)',
  'import.meta.hot?.invalidate(123)',
  'import.meta.hot?.dispose((data:number)=>{})',
  'import.meta.hot?.on("x",payload=>{payload.id})',
  'const broken: HmrTransform = () => ({code:4})',
  'run(".", {watch:{poll:"yes"}})',
  'runner.generation++',
  'runner.fetch(new Request("https://app.invalid"))',
  'run(".", {browserHmrChannel:{mode:"fetch",port:0}})',
  'createHmrReadyFetch(runner, req => req)',
  'bridge.url="/changed"',
  'bridge.updateWatchedFiles({add:["a"]})',
  'bridge.onFileEvents(async () => [{type:"update"}])',
  'bridge.onFileEvents(async () => [{type:"update",data:{bad:()=>{}}}])'
]

function diagnostics(engine, runtime, declaration) {
  const files = [fileURLToPath(new URL('./bun-example.mts',import.meta.url)),
    fileURLToPath(new URL(declaration,import.meta.url))]
  const lines = [
    'import {run,createHmrReadyFetch,type RunOptions,type BunHmrRunner,type BunHmrWatchOptions,type BrowserHmrChannelOptions,type HmrReadyFetchOptions,type HmrTransform} from "'+engine+'"',
    'import {emitServerReady,createBrowserHmrChannel,type BrowserHmrChannel} from "'+runtime+'"',
    ...valid, ...invalid
  ]
  const options = {strict:true,skipLibCheck:true,noEmit:true,types:[],module:ts.ModuleKind.NodeNext,target:ts.ScriptTarget.ESNext}
  const host = ts.createCompilerHost(options)
  const original = host.getSourceFile.bind(host)
  host.getSourceFile = (path,...args) => path===files[0] ?
    ts.createSourceFile(path, lines.join(';\n'), {languageVersion:options.target,impliedNodeFormat:ts.ModuleKind.ESNext},true) :
    original(path,...args)
  const program = ts.createProgram(files,options,host)
  assert.ok(program.getSourceFile(files[1]))
  return program.getSemanticDiagnostics().map(item => [item.file.getLineAndCharacterOfPosition(item.start).line,item.code])
}

test('Bun optional hot context, runner, transforms, fetch and channels preserve strict type errors', () => {
  const expected = diagnostics('remix/bun-hmr','remix/bun-hmr/runtime','./node_modules/@remix-run/bun-hmr/dist/types.d.ts')
  assert.deepEqual([...new Set(expected.map(([line])=>line))],invalid.map((_,i)=>i+2+valid.length))
  assert.deepEqual(diagnostics('../src/bun-hmr.mjs','../src/bun-hmr-runtime.mjs','../src/bun-hmr.d.ts'), expected)
})

test('Node declines to launch Bun HMR and cannot acquire its child runtime', async () => {
  const fail = engine => {
    try {engine.run('never.ts')} catch(error) {return [error.name,error.message]}
    assert.fail('Bun launcher ran under Node')
  }
  assert.deepEqual(fail(plasma),fail(reference))
  const unavailable = spec => import(spec).then(()=>null,error=>[error.name,error.message])
  const expected = await unavailable('remix/bun-hmr/runtime')
  assert.match(expected[1],/only available/)
  assert.deepEqual(await unavailable('../src/bun-hmr-runtime.mjs'),expected)
})
