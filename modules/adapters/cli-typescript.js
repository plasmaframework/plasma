// Optional Node workspace for consumers of the private packages. The
// Blood CLI and its generated applications never load this module.
import {mkdir,writeFile} from 'node:fs/promises'
import {dirname,join,relative} from 'node:path'
import {installedPackage} from './native-host.js'

export function packageLink(directory) {
  return 'file:'+(relative(directory,import.meta.dirname)||'.').replaceAll('\\','/')
}

function manifest(directory,slug) {
  const dependencies={plasma:packageLink(directory)}
  const devDependencies={'@types/node':'^24.0.0'}
  for(const [name,version] of Object.entries(installedPackage().peerDependencies)){
    if(name==='mysql2'||name==='pg')continue
    const dev=/^(?:typescript|playwright|esbuild|v8-to-|istanbul-|semver)/.test(name)
    ;(dev?devDependencies:dependencies)[name]=version
  }
  const scripts={
    dev:'NODE_ENV=development node --watch --import plasma/node-tsx server.ts',
    hmr:'NODE_ENV=development node hmr.ts',
    start:'NODE_ENV=production node --import plasma/node-tsx server.ts',
    test:'NODE_ENV=test node plasma.mjs test',
    typecheck:'tsc --noEmit'
  }
  if(process.platform==='win32'){
    dependencies['cross-env']='^10.1.0'
    for(const key of Object.keys(scripts))if(scripts[key].startsWith('NODE_ENV='))scripts[key]='cross-env '+scripts[key]
  }
  return {name:slug,private:true,type:'module',scripts,engines:{node:'>=24.3.0',bun:'>=1.4.3'},dependencies,devDependencies}
}

const tsconfig={compilerOptions:{
  target:'ESNext',module:'NodeNext',lib:['ES2024','DOM','DOM.Iterable'],types:['node','plasma/assets/types/hmr'],
  strict:true,noEmit:true,allowImportingTsExtensions:true,verbatimModuleSyntax:true,isolatedModules:true,
  jsx:'react-jsx',jsxImportSource:'plasma/component',skipLibCheck:true
},include:['*.ts','app/**/*.ts','app/**/*.tsx']}

const files={
  '.gitignore':'node_modules/\n.env\ncoverage/\n*.log\n',
  'AGENTS.md':'# Working locally\n\nKeep code in app/ and browser-only files under app/actions/public/. Run npm test and npm run typecheck after edits. Keep temporary files outside the project and remove disposable outputs.\n',
  '.agents/skills/plasma/SKILL.md':'---\nname: plasma\ndescription: Develop this local Plasma TypeScript starter.\n---\n\nInspect app/routes.ts and app/actions/controller.tsx together. Verify changes with node plasma.mjs doctor --strict, npm test and npm run typecheck. Keep secrets out of the public tree.\n',
  'plasma.mjs':`import { runRemix } from 'plasma/cli'

process.exitCode = await runRemix(process.argv.slice(2), { compatibility: 'remix-3.5.0' })
`,
  'server.ts':`import { serve } from 'plasma/node-fetch-server'
import { assets } from './app/assets.ts'
import { router } from './app/router.ts'

const server = await serve({
  hostname: process.env.HOST ?? '127.0.0.1',
  port: Number(process.env.PORT ?? 44100),
  fetch: router.fetch,
  trustProxy: process.env.REMIX_NODE_HMR === '1',
})
if (process.env.REMIX_NODE_HMR === '1') {
  const runtime = await import('plasma/node-hmr/runtime')
  runtime.emitServerReady()
} else console.log('Listening on ' + server.url.href)
let closing = false
async function close() {
  if (closing) return server.stop(true)
  closing = true
  const timer = setTimeout(() => void server.stop(true), 30000)
  timer.unref()
  try { await server.stop(process.env.NODE_ENV === 'development') }
  finally { clearTimeout(timer); await assets.close() }
}
process.on('SIGINT', close)
process.on('SIGTERM', close)
`,
  'hmr.ts':`import { run, createHmrReadyFetch, type NodeHmrRunner } from 'plasma/node-hmr'
import { serve, type FetchServer } from 'plasma/node-fetch-server'
import { createFetchProxy } from 'plasma/fetch-proxy'

const hostname = '127.0.0.1'
const port = Number(process.env.PORT ?? 44100)
let server: FetchServer | undefined
let events: FetchServer | undefined
let supervisor: NodeHmrRunner | undefined
let forward: ((request: Request) => Promise<Response>) | undefined
let stopping = false

async function stop() {
  if (stopping) return
  stopping = true
  await Promise.all([events?.stop(true), server?.stop(true), supervisor?.close()])
}
process.once('SIGINT', stop)
process.once('SIGTERM', stop)

try {
  server = await serve({ hostname, port,
    fetch: request => forward?.(request) ?? new Response(null, { status: 503 }),
  })
  const origin = server.url.origin
  events = await serve({
    hostname, port: Number(process.env.HMR_PORT ?? (port ? port + 1 : 0)),
    fetch(request) {
      const response = supervisor?.fetch?.(request)
      if (!response) return new Response(null, { status: 404 })
      response.headers.set('Access-Control-Allow-Origin', origin)
      return response
    },
  })
  const appPort = Number(process.env.APP_PORT ?? events.port + 1)
  supervisor = run('./server.ts', {
    nodeArgs: ['--import', 'plasma/node-tsx', '--import', 'plasma/component-hmr/node'],
    env: { ...process.env, HOST: hostname, PORT: String(appPort), HMR_PROXY_PORT: String(server.port) },
    browserHmrChannel: { mode: 'fetch', pathname: '/hmr', publicUrl: new URL('/hmr', events.url).href },
  })
  const send = createFetchProxy('http://' + hostname + ':' + appPort, { xForwardedHeaders: true })
  forward = createHmrReadyFetch(supervisor, send)
  await supervisor.ready()
  console.log('Listening on ' + server.url.href)
} catch (error) {
  await stop()
  throw error
}
`,
  'app/routes.ts':`import { route, get } from 'plasma/routes'

export const routes = route({ assets: get('/assets/*path'), home: '/' })
`,
  'app/router.ts':`import { createRouter, type RouterContext } from 'plasma/router'
import { render } from 'plasma/middleware/render'
import { staticFiles } from 'plasma/middleware/static'
import { asyncContext } from 'plasma/middleware/async-context'
import root from './actions/controller.tsx'
import { routes } from './routes.ts'

export const router = createRouter({
  middleware: [staticFiles('./public', { index: false }), asyncContext(), render()],
})
export type AppContext = RouterContext<typeof router>
declare module 'plasma' {
  interface RouterTypes { context: AppContext }
}
router.map(routes, root)
`,
  'app/assets.ts':`import { createAssetServer } from 'plasma/assets'

const development = process.env.NODE_ENV === 'development'
export const assets = createAssetServer({
  rootDir: process.cwd(),
  basePath: '/assets',
  allowFiles: ['app/actions/public'],
  watch: development,
  fingerprint: process.env.NODE_ENV === 'production',
  minify: !development,
  sourceMaps: development ? 'external' : undefined,
  hmr: development && process.env.REMIX_NODE_HMR === '1'
    ? async () => (await import('plasma/node-hmr/runtime')).createBrowserHmrChannel()
    : undefined,
})
`,
  'app/actions/controller.tsx':`import { createController } from 'plasma/router'
import { routes } from '../routes.ts'
import { assets } from '../assets.ts'
import { homePage } from './home-page.tsx'

export default createController(routes, {
  actions: {
    async home(context) {
      const entry = await assets.getScriptEntry('app/actions/public/entry.ts')
      return context.render(homePage(entry))
    },
    async assets(context) {
      const result = await assets.fetch(context.request)
      return result ?? new Response('Not found', { status: 404 })
    },
  },
})
`,
  'app/actions/document.tsx':`import type { ScriptEntry } from 'plasma/assets'
import { ImportMap } from 'plasma/component/server'
import type { RemixNode } from 'plasma/component/jsx-runtime'

export function document(title: string, content: RemixNode, script: ScriptEntry) {
  return <html lang="en-AU">
    <head>
      <meta charSet="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <link rel="icon" href="/favicon.svg" />
      <link rel="stylesheet" href="/site.css" />
      <title>{title}</title>
      <ImportMap value={script.importMap} />
      {script.preloads.map(href => <link key={href} rel="modulepreload" href={href} />)}
    </head>
    <body>
      <main>{content}</main>
      <script type="module" src={script.href} />
    </body>
  </html>
}
`,
  'app/actions/public/entry.ts':`import { connect } from './prompt-button.tsx'

const button = document.querySelector<HTMLButtonElement>('button[data-count]')
if (button) connect(button)
import.meta.hot?.on('server:update', () => location.reload())
`,
  'app/actions/public/prompt-button.tsx':`export function connect(button: HTMLButtonElement) {
  let count = 0
  button.disabled = false
  button.addEventListener('click', () => {
    button.textContent = 'Clicks: ' + ++count
  })
}
`,
  'app/actions/controller.test.ts':`import { describe, it } from 'plasma/test'
import { equal, match } from 'plasma/assert'
import { router } from '../router.ts'

describe('home', () => {
  it('serves the application document', async () => {
    const page = await router.fetch(new URL('http://localhost/'))
    equal(page.status, 200)
    match(page.headers.get('content-type') ?? '', /text\\/html/)
    match(await page.text(), /<h1>/)
  })
  it('returns 404 for unknown routes', async () => {
    equal((await router.fetch(new URL('http://localhost/unknown'))).status, 404)
  })
})
`,
  'public/site.css':`* { box-sizing: border-box; scrollbar-width: thin; scrollbar-color: #729bca transparent }
body { margin: 0; color: #f4f8ff; background: #0a2042; font: 1.125rem/1.6 system-ui, sans-serif }
main { max-width: 46rem; margin: auto; padding: 16vh 1.75rem 3rem }
h1 { margin: 1rem 0; font-size: clamp(2.5rem, 7vw, 5rem); line-height: 1.1; overflow-wrap: anywhere }
code { color: #aedaff }
button { margin-top: 1rem; border: 0; border-radius: .5rem; padding: .75rem 1.4rem; color: #102343; background: #ffa349; font: inherit; font-weight: bold; cursor: pointer }
button:focus-visible { outline: 3px solid white; outline-offset: .3rem }
`,
  'public/favicon.svg':'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#0a2042"/><path d="M13 38V10h13a10 10 0 0 1 0 20h-5v-7h5a3 3 0 1 0 0-6h-6v21z" fill="#ffa349"/></svg>\n'
}

export async function typescriptStarter(stage,directory,slug,title) {
  const contents={...files,
    'package.json':JSON.stringify(manifest(directory,slug),null,2)+'\n',
    'tsconfig.json':JSON.stringify(tsconfig,null,2)+'\n',
    'README.md':'# '+title+'\n\nUse Node 24.3 or later and the local Plasma package referenced in package.json. Keep that package available locally. First run npm install --install-links. Then use npm run dev, npm run hmr or npm start. Use npm test, npm run typecheck, node plasma.mjs routes and node plasma.mjs doctor --strict to check changes. Set HOST and PORT for the server. HMR stays on loopback. Set PORT, HMR_PORT and APP_PORT to use specific ports.\n',
    'app/actions/home-page.tsx':`import type { ScriptEntry } from 'plasma/assets'
import { document } from './document.tsx'

const title = ${JSON.stringify(title)}
export function homePage(script: ScriptEntry) {
  return document(title, <>
    <img src="/favicon.svg" alt="Plasma" width="54" height="54" />
    <h1>{title}</h1>
    <p>Edit <code>app/actions/home-page.tsx</code> to change this page.</p>
    <button data-count="" disabled>Try the counter</button>
  </>, script)
}
`}
  for(const [path,text] of Object.entries(contents)){
    const file=join(stage,path)
    await mkdir(dirname(file),{recursive:true})
    await writeFile(file,text,{flag:'wx'})
  }
}
