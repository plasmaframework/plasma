// Run the chapter as an actual TypeScript project in two offline installations.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {chmodSync,cpSync,existsSync,mkdirSync,readFileSync,readdirSync,symlinkSync,writeFileSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {test} from 'node:test'
import {chapter,local,pinned} from './blood-workflows.mjs'

const project = chapter('13-testing.md',
  '88e8c65594173869682285c29eb0760802c0151c044eafe14621c36a38b6ee16',20,8)
const reference = join(import.meta.dirname,'node_modules')
function prepare(p) {
  const {root,pkg,code} = p
  const put = (file,source) => {
    mkdirSync(dirname(join(root,file)),{recursive:true})
    writeFileSync(join(root,file),source.replaceAll('"remix/','"'+pkg+'/'))
  }
  const modules = join(root,'node_modules')
  mkdirSync(join(modules,'.bin'),{recursive:true})
  // Browser projects must own the served modules. Reuse the toolchain and
  // Playwright transport, with no Remix code in the candidate installation.
  for (const entry of readdirSync(reference)) {
    if (entry==='remix'||entry==='@remix-run') {
      if (pkg==='remix') cpSync(join(reference,entry),join(modules,entry),{recursive:true,dereference:true})
    } else if (!entry.startsWith('.')) symlinkSync(join(reference,entry),join(modules,entry),'junction')
  }
  if (pkg==='plasma') cpSync(join(local,'node_modules',pkg),join(modules,pkg),{recursive:true})
  symlinkSync(join(process.env.PLASMA_GUIDE_MODULES,'vite'),join(modules,'vite'),'junction')
  const {scripts} = JSON.parse(code(0))
  assert.equal(scripts.test,'remix test')
  scripts.test = pkg+' test'
  scripts.typecheck = 'node node_modules/typescript/bin/tsc -p tsconfig.json'
  put('package.json',JSON.stringify({private:true,type:'module',scripts}))
  put('tsconfig.json',JSON.stringify({include:['app','test','playwright.config.ts'],compilerOptions:{
    module:'NodeNext',target:'ESNext',allowImportingTsExtensions:true,noEmit:true,types:['node'],
    jsx:'react-jsx',jsxImportSource:pkg+'/component',strict:true,skipLibCheck:true,
  }}))
  put('run.mjs',`#!/usr/bin/env node
    import {Server} from 'node:http'
    import {runRemix} from "remix/cli"
    const listen = Server.prototype.listen
    Server.prototype.listen = function(port,...args){
      if(port===0 && typeof args[0]==='function')args.unshift('127.0.0.1')
      return listen.call(this,port,...args)
    }
    process.exitCode=await runRemix(process.argv.slice(2),{cwd:process.cwd(),remixVersion:'3.5.0'})`)
  chmodSync(join(root,'run.mjs'),0o700)
  symlinkSync(join(root,'run.mjs'),join(modules,'.bin',pkg))
  assert.match(code(3),/edit\/[\s\S]+controller\.test\.ts/)
  const albums = 'app/actions/albums/'
  put(albums+'data.test.ts',code(2))
  put(albums+'controller.test.ts',code(4))
  put(albums+'edit/controller.test.ts',code(5))
  put(albums+'data.ts',`export const album = {title:'Thriller',artist:'Michael Jackson',year:'1981'}
    export function getAlbum(id:string) {
      if (id==='thriller') return album
      return undefined
    }`)
  put('app/routes.ts',`import {route,form} from "remix/routes"
    export const routes = route({albums:{show:{method:'GET',pattern:'/albums/:albumId'},
      edit:form('/albums/:albumId/edit')}})`)
  put('app/router.ts',`import {createRouter} from "remix/router"
    import {session} from "remix/middleware/session"
    import {formData} from "remix/middleware/form-data"
    import {routes} from './routes.ts'
    import {getAlbum} from './actions/albums/data.ts'
    const html = (body:string)=>new Response(body,{headers:{'Content-Type':'text/html; charset=UTF-8'}})
    export function createAppRouter(options?:{sessionCookie:Parameters<typeof session>[0],
        sessionStorage:Parameters<typeof session>[1]}) {
      const app = createRouter({middleware:[formData()]})
      if (options) {
        const auth = session(options.sessionCookie,options.sessionStorage)
        app.post('/login',{middleware:[auth],handler:c=>{
          c.session.set('member','editor')
          return new Response('ok')
        }})
        app.get('/account',{middleware:[auth],handler:c=>new Response(c.session.get('member')?'editor':'guest')})
      }
      app.post('/cover',c=>new Response(c.formData.get('cover') as File))
      app.get(routes.albums.show,c=>{
        const item=getAlbum(c.params.albumId)
        if (!item) return new Response(null,{status:404})
        return html('<h1>'+item.title+'</h1><p>'+item.artist+' · '+item.year+'</p>')
      })
      app.get(routes.albums.edit.index,()=>html('<form method="post"><label>Year<input name="year"></label><button>Save album</button></form>'))
      app.post(routes.albums.edit.action,c=>{
        const item=getAlbum(c.params.albumId)
        const year=c.formData.get('year')
        if (!item || typeof year!=='string' || !/^[0-9]{4}$/.test(year)) return new Response(null,{status:422})
        item.year=year
        return new Response(null,{status:303,headers:{Location:routes.albums.show.href(c.params)}})
      })
      return app
    }
    export const router = createAppRouter()`)
  put('test/router.ts',code(7))
  put('test/http.ts',code(8))
  put('app/state.test.ts',`import {it} from "remix/test"
    import * as assert from "remix/assert"
    import {createTestRouter} from '../test/router.ts'
    import {getResponseCookie} from '../test/http.ts'
    const origin='https://albums.test'
    it('receives the uploaded cover',async()=>{
      ${code(6)}
      const result = await createTestRouter().fetch(new Request(origin+'/cover',{method:'POST',body:formData}))
      assert.equal(result.headers.get('content-type'),'image/jpeg')
      assert.equal(String(new Uint8Array(await result.arrayBuffer())),String(jpegHeader))
    })
    it('isolates independent session stores',async()=>{
      const router=createTestRouter(), accountUrl=origin+'/account'
      const loginResponse=await router.fetch(new Request(origin+'/login',{method:'POST'}))
      ${code(9)}
      assert.equal(await accountResponse.text(),'editor')
      const other=await createTestRouter().fetch(new Request(accountUrl,{headers:{Cookie:cookie}}))
      assert.equal(await other.text(),'guest')
    })
    it('rejects missing albums and invalid years',async()=>{
      const router=createTestRouter()
      assert.equal((await router.fetch(new Request(origin+'/albums/missing'))).status,404)
      const invalid = new Request(origin+'/albums/thriller/edit',{method:'POST',body:new FormData()})
      assert.equal((await router.fetch(invalid)).status,422)
    })`)
  assert.match(code(10),/playwright install/)
  put(albums+'public/favorite-button.tsx',code(11))
  put(albums+'favorite-button.test.browser.tsx',code(12))
  put('app/app.test.e2e.ts',code(13))
  put('app/spa.test.e2e.ts',code(14))
  put('vite.config.ts','export default {preview:{host:"127.0.0.1",port:0}}')
  put('index.html','<h1></h1><script type="module" src="/index.js"></script>')
  put('index.js','document.querySelector("h1").textContent=location.pathname==="/about"?"About":"Home"')
  put(pkg+'.json',code(15).replaceAll('remix',pkg))
  put('playwright.config.ts',code(16))
  put('ci.json',JSON.stringify({test:{setup:'./test/setup.ts',coverage:{
    include:['app/actions/albums/data.ts'],dir:'.coverage-ci',branches:100,lines:100,
  }}}))
  put('tmp/ignored.test.ts',"throw Error('discovery ignored the exclusion')")
  put('test/setup.ts',`import {appendFileSync,readFileSync} from 'node:fs'
    export function globalSetup(){appendFileSync('trace','start\\n')}
    export function globalTeardown(){
      appendFileSync('trace','end\\n')
      if (process.env.GUIDE_WATCH!=='1') return
      if (readFileSync('trace','utf8')==='start\\nend\\n')
        setTimeout(()=>appendFileSync('app/actions/albums/data.test.ts','\\n// edited\\n'),300)
      else process.kill(process.pid,'SIGTERM')
    }`)
}

const labels = ['finds an album by id','renders the requested album','redirects to the album after an update',
  'receives the uploaded cover','isolates independent session stores','rejects missing albums and invalid years',
  'toggles an album as a favorite','updates an album from the edit page','loads a client route and navigates']
function run(p,command,status=0) {
  const watch = command.includes('--watch')
  const env = {...process.env,CI:'false',NO_COLOR:'1',GUIDE_WATCH:watch?'1':'0',
    npm_config_offline:'true',npm_config_update_notifier:'false',npm_config_cache:join(p.root,'tmp','npm')}
  for(const name of ['NODE_TEST_CONTEXT','NODE_ENV','NODE_OPTIONS','FORCE_COLOR','NODE_PATH']) delete env[name]
  writeFileSync(join(p.root,'trace'),'')
  const [bin,...args] = command.split(' ')
  assert.equal(bin,'npm')
  const result = spawnSync(bin,args,{cwd:p.root,encoding:'utf8',timeout:60000,env})
  assert.ifError(result.error)
  const text = result.stdout+result.stderr
  assert.equal(result.status,status,text)
  if (args[0]==='test') assert.equal(readFileSync(join(p.root,'trace'),'utf8'),'start\nend\n'.repeat(watch?2:1),text)
  return text
}

test('13 project discovery, route tests, browser, E2E, CI coverage and watch',()=>{
  const projects=[project(pinned),project(local)]
  for(const p of projects) {
    prepare(p)
    assert.match(p.code(19),/playwright install --with-deps/)
    run(p,p.code(19).split('\n').at(-1))
  }
  for (const [line,indices] of [[0,[0,1,2,3,4,5]],[1,[6]],[2,[7,8]],[-1,[]],[-2,[]],[3,[]]]) {
    for (const p of projects) {
      const command = line===-1 ? p.code(1) : line===-2 ? p.code(17) : p.code(18).split('\n')[line]
      const output=run(p,command)
      const counts=labels.map(label=>output.split(label).length-1)
      const all = [1,1,1,1,1,1,2,2,2]
      if (line===3) {
        assert.match(output,/Watching for changes|Change detected/)
        assert.equal(counts[0],2,output)
      } else assert.deepEqual(counts,line<0?all:labels.map((_,i)=>Number(indices.includes(i))),output)
      const report=join(p.root,'.coverage/lcov.info')
      if (line===-2) {
        const lcov=readFileSync(report,'utf8')
        assert.match(lcov,/SF:app\/router.ts/)
        assert.doesNotMatch(lcov,/SF:.*\.test\./)
        assert.match(run(p,command+' --config ci.json --type server --only finds',1),/Coverage threshold not met/)
      } else if (line!==3) assert.equal(existsSync(report),false)
    }
  }
  for(const p of projects) p.complete()
})
