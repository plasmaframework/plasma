import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {test} from 'node:test'
import ts from 'typescript'
import {here,local,pinned,requireAt} from './ui-fixture.mjs'

const pkg=dir=>dir===pinned?'remix':'plasma'

test('the installed SPA middleware shares the request renderer with server middleware', async()=>{
  async function inspect(dir){
    const load=path=>requireAt(dir)(pkg(dir)+'/'+path)
    const {createRouter}=load('router')
    const spa=load('spa')
    const {Renderer,renderWith}=load('middleware/render')
    if(dir===local){
      assert.equal(spa.Renderer,Renderer)
      for(const path of ['spa','component','middleware/render'])assert.ok(!('rendererKey' in load(path)))
      assert.throws(()=>requireAt(dir).resolve('plasma/client.js'),{code:'ERR_PACKAGE_PATH_NOT_EXPORTED'})
    }
    const steps=[]
    const router=createRouter({middleware:[
      spa.render((node,ctx)=>{
        steps.push(['transform',node,ctx.request.method])
        return node
      }),
      (ctx,next)=>{
        steps.push(['installed',ctx.has(Renderer),ctx.get(Renderer)===ctx.render])
        // A browser-only SPA response cannot be created in this Node host.
        assert.throws(()=>ctx.render('preview'),/can only be used in a browser/)
        return next()
      },
      renderWith(ctx=>node=>new Response(node,{headers:{'X-Route':ctx.url.pathname}}))
    ]})
    router.route('GET','/album',ctx=>{
      steps.push(['replaced',ctx.get(Renderer)===ctx.render])
      return ctx.render('album')
    })
    const response=await router.fetch('https://app.test/album')
    return [...steps,[response.status,response.headers.get('X-Route'),await response.text()]]
  }
  const expected=await inspect(pinned)
  assert.deepEqual(expected,[['installed',true,true],['transform','preview','GET'],
    ['replaced',true],[200,'/album','album']])
  assert.deepEqual(await inspect(local),expected)
})

test('strict SPA consumers infer route renderers, runtime events and optional navigation settings',()=>{
  const valid=[
    "import {render,run,type Render} from 'pkg/spa'",
    "import {Renderer} from 'pkg/middleware/render'",
    "import {createRouter} from 'pkg/router'",
    "import {createHref,type CreateHrefArgs} from 'pkg/route-pattern/href'",
    "import {createElement,navigate,type NavigationOptions,type FrameReloadStartEvent} from 'pkg/component'",
    "const layer=render((node,ctx)=>ctx.request.method+ctx.url.pathname)",
    "const router=createRouter({middleware:[layer]})",
    "router.route('GET','/album',ctx=>{const fn:Render=ctx.get(Renderer);return ctx.render(createElement('article',{},'page'))})",
    "const app=run(router)",
    "app.addEventListener('error',e=>console.error(e.message))",
    "app.frames.top.addEventListener('reloadStart',e=>{const event:FrameReloadStartEvent=e; const el:HTMLFormElement|HTMLAnchorElement|HTMLAreaElement|SVGAElement|null=e.element; e.finished.then(signal=>signal.throwIfAborted())})",
    "const args:CreateHrefArgs<'/album'>=[undefined,{searchParams:{q:'abc'}}]",
    "const opts:NavigationOptions={resetScroll:undefined,resetFocus:undefined}",
    "await navigate(createHref('/album',...args),opts)"
  ]
  const invalid=[
    "app.frames.top.reload({src:'/',signal:new AbortController().signal})",
    "app.frames.top.addEventListener('reloadStart',e=>console.log(e.missing))",
    "app.frames.top.addEventListener('reloadStart',e=>{const button:HTMLButtonElement=e.element})",
    "app.frames.top.addEventListener('reloadComplete',e=>console.log(e.src))",
    "app.addEventListener('error',e=>console.error(e.status))",
    "const wrong:NavigationOptions={resetFocus:'auto'}",
    "const missing:CreateHrefArgs<'/:id'>=[undefined]",
    "router.route('GET','/fail',ctx=>ctx.render({unsupported:true}))",
    "router.route('GET','/empty',ctx=>ctx.render(createElement('article',null,'page')))"
  ]
  function diagnostics(dir){
    const file=join(dir,'spa-consumer.mts')
    writeFileSync(file,[...valid,...invalid].join('\n').replaceAll("'pkg/","'"+pkg(dir)+"/"))
    const program=ts.createProgram([file],{strict:true,exactOptionalPropertyTypes:true,
      noUncheckedIndexedAccess:true,noEmit:true,module:ts.ModuleKind.NodeNext,
      target:ts.ScriptTarget.ESNext,types:['node'],typeRoots:[join(here,'node_modules/@types')]})
    return ts.getPreEmitDiagnostics(program).map(error=>{
      const detail=ts.flattenDiagnosticMessageText(error.messageText,' ')
      assert.equal(error.file?.fileName,file,detail)
      const {line}=error.file.getLineAndCharacterOfPosition(error.start)
      assert.ok(line>=valid.length,valid[line]+' '+detail)
      return [line-valid.length,error.code]
    })
  }
  const expected=diagnostics(pinned)
  assert.deepEqual(expected.map(([line])=>line),invalid.map((_,i)=>i))
  assert.deepEqual(diagnostics(local),expected)
})
