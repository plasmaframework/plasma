import assert from 'node:assert/strict'
import {test} from 'node:test'
import {runInNewContext} from 'node:vm'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {buildSync} from 'esbuild'
import ts from 'typescript'
import {chromium,firefox,webkit} from 'playwright'
import {here,local,uiOnly,pinned,pkg,host,requireAt} from './ui-fixture.mjs'
import {toasts} from './ui-toast.mjs'

const toast=cwd=>requireAt(cwd)(pkg(cwd)+'/toast')
test('toast manager instanceof the installed component TypedEventTarget',()=>{
  function trace(cwd){
    const req=requireAt(cwd)
    const {TypedEventTarget}=req(host(cwd))
    const manager=req(pkg(cwd)+'/toast').createToastManager()
    assert.equal(Object.getPrototypeOf(Object.getPrototypeOf(manager)),TypedEventTarget.prototype)
    assert.equal(new EventTarget() instanceof TypedEventTarget,false)
    assert.deepEqual(Reflect.ownKeys(TypedEventTarget.prototype),['constructor'])
    return {native:manager instanceof EventTarget, typed:manager instanceof TypedEventTarget}
  }
  const expected=trace(pinned)
  assert.deepEqual(expected,{native:true,typed:true})
  assert.deepEqual(trace(local),expected)
})

test('a locked or occupied realm never exposes private state or executes symbol getters',()=>{
  const key=Symbol.for('plasma.TypedEventTarget.v1')
  const source=buildSync({entryPoints:[join(here,'../src/typed-target.js')],bundle:true,write:false,
    format:'iife',globalName:'types'}).outputFiles[0].text
  const load=realm=>runInNewContext(source+';types.TypedEventTarget',{EventTarget,globalThis:realm})
  const shared={}
  const target=load(shared)
  assert.equal(load(shared),target)
  assert.equal(Object.getOwnPropertyDescriptor(shared,key).enumerable,false)
  assert.ok(new (load(Object.freeze({})))() instanceof EventTarget)
  const occupied=Object.defineProperty({},key,{get(){throw Error('foreign getter')}})
  assert.ok(new (load(occupied))() instanceof EventTarget)
  assert.ok(Object.getOwnPropertyDescriptor(occupied,key).get)
})

test('both toast installations expose the pinned namespace and isolate server commands',()=>{
  const expected=Object.keys(toast(pinned))
  for(const cwd of [local,uiOnly,pinned]){
    const ui=toast(cwd)
    assert.deepEqual(Object.keys(ui).filter(k=>k!=='mountToasts'),expected)
    const manager=ui.createToastManager()
    assert.ok(manager instanceof EventTarget)
    const events=[]
    const controller=new AbortController()
    const listener=event=>events.push([event.type,event.target===manager,event.currentTarget===manager])
    manager.addEventListener('change',listener,{signal:controller.signal})
    manager.dispatchEvent(new Event('change'))
    controller.abort()
    manager.dispatchEvent(new Event('change'))
    assert.deepEqual(events,[['change',true,true]])
    let changes=0
    manager.addEventListener('change',()=>changes++)
    for(const timeout of [NaN,Infinity,-1,'20',null])assert.throws(()=>manager.add({timeout}),
      {name:'RangeError',message:'Toast timeout must be finite and non-negative'})
    assert.equal(manager.add({id:'saved',timeout:1}),'saved')
    assert.match(manager.add({}),/^[0-9a-f-]{36}$/)
    manager.close('saved')
    manager.closeAll()
    assert.equal(changes,0)
    assert.ok(Object.isFrozen(manager.items))
    assert.deepEqual(manager.items,[])
  }
})

test('toast server attributes, hidden styles, invalid contexts, labels and limits',async()=>{
  async function run(cwd){
    const req=requireAt(cwd),id=host(cwd)
    const api=toasts(req(id),req(id+'/jsx-runtime').jsx,toast(cwd))
    const {renderToString}=req(id+'/server')
    const results=[]
    for(const tree of api.ssr()){
      const errors=[],log=console.error
      try{
        console.error=e=>errors.push(String(e))
        results.push([await renderToString(tree),errors])
      }catch(e){results.push([String(e),errors])}
      finally{console.error=log}
    }
    return results
  }
  const expected=await run(pinned)
  assert.equal(expected.length,20)
  assert.match(expected[0][0],/aria-live="polite"/)
  assert.doesNotMatch(expected[0][0],/Server secret/)
  assert.match(expected[2][0],/inert aria-hidden="true"/)
  assert.ok(expected.some(([,errors])=>errors.some(e=>e.includes('non-empty label'))))
  assert.equal(expected.filter(([html])=>html.includes('positive integer')).length,6)
  const actual=await run(local)
  for(const [i,row] of expected.entries())assert.deepEqual(actual[i],row,'view '+i)
})

function commands(ui){
  const manager=ui.createToastManager(),trace=[]
  const log=()=>trace.push(['change',Object.isFrozen(manager.items),manager.items.every(Object.isFrozen),
    manager.items.map(({id,revision,title,announcement,timeout,data})=>[id,revision,title,announcement,timeout,data])])
  manager.addEventListener('change',log)
  manager.closeAll()
  manager.add({id:'toast-1',title:'First',timeout:0,data:7})
  trace.push(manager.add({title:'Second'}))
  manager.add({id:'toast-1',announcement:'changed'})
  manager.add({id:'toast-1',announcement:'changed'})
  manager.close('absent')
  manager.close('toast-1')
  manager.add({id:'toast-1'})
  manager.closeAll()
  return trace
}
function imperative(ui){
  const trace=[],m=ui.createToastManager()
  const region=document.body.appendChild(document.createElement('section'))
  const invalid=options=>{
    try{ui.mountToasts(region,m,options)}
    catch(e){trace.push(String(e))}
  }
  invalid({})
  invalid({label:'Updates',limit:0})
  const controller=ui.mountToasts(region,m,{label:'Updates',limit:1})
  invalid({label:'Other'})
  m.add({id:'first',title:'A'})
  m.add({id:'next',title:'B'})
  const log=()=>trace.push(Array.from(region.querySelectorAll('article'),n=>[n.textContent,n.inert]))
  log()
  controller.limit(2)
  log()
  const button=region.querySelector('button')
  controller.destroy()
  button.click()
  log()
  trace.push(m.items.length)
  region.remove()
  return trace
}
function bundle(cwd) {
  const code=`
    import * as ui from '${pkg(cwd)}/toast'
    globalThis.commands=()=> (${commands})(ui)
    ${cwd===pinned?'':`globalThis.imperative=()=> (${imperative})(ui)`}
    ${cwd===uiOnly?'globalThis.ui=ui;globalThis.earlyManager=ui.createToastManager()':`
      import * as component from '${host(cwd)}'
      import {jsx} from '${host(cwd)}/jsx-runtime'
      globalThis.create=()=> (${toasts})(component,jsx,ui)
    `}
  `
  return buildSync({absWorkingDir:cwd,bundle:true,write:false,format:'iife',platform:'browser',
    stdin:{resolveDir:cwd,contents:code}}).outputFiles[0].text
}
for(const engine of [chromium,firefox,webkit])test(engine.name()+' toast announcements, focus, expiry and removal',async()=>{
  const browser=await engine.launch()
  try{
    async function run(cwd){
      const page=await browser.newPage()
      const errors=[]
      page.on('pageerror',e=>errors.push(e.message))
      await page.clock.install({time:new Date('2026-01-01T00:00:00Z')})
      await page.clock.pauseAt(new Date('2026-01-01T00:00:20Z'))
      await page.addScriptTag({content:bundle(cwd)})
      const state=await page.evaluate(()=>globalThis.commands())
      const trace=[]
      if(cwd===uiOnly){
        // Load a separate component bundle so renderer-private CSS mixin
        // identity must cross the package boundary on the supplied handle.
        const code=`import * as component from 'plasma/component'
          import {jsx} from 'plasma/component/jsx-runtime'
          globalThis.create=()=> (${toasts})(component,jsx,globalThis.ui)
          globalThis.shared=Object.getPrototypeOf(Object.getPrototypeOf(globalThis.earlyManager))===
            component.TypedEventTarget.prototype`
        const standalone=buildSync({absWorkingDir:local,bundle:true,write:false,format:'iife',platform:'browser',
          stdin:{resolveDir:local,contents:code}}).outputFiles[0].text
        await page.addScriptTag({content:standalone})
        assert.equal(await page.evaluate(()=>globalThis.shared),true)
      }
      for(const shadow of [false,true]){
        const events=await page.evaluate(shadow=>globalThis.create().interact(shadow),shadow)
        trace.push(...events)
      }
      await page.evaluate(()=>{globalThis.tick=globalThis.create().timed()})
      for(const [name,ms] of [
        ['start'],['pause',24000],['blur',62000],['leave',62000],['focus',62000],
        ['before expiry',35999],['expired',1],['start'],['replace',30000],
        ['disable',20000],['enable',24000],['expired again',1000],['zero'],['after zero',1],
        ['start'],['dispose'],['after disposal',61000]
      ]){
        if(ms)await page.clock.runFor(ms)
        trace.push(await page.evaluate(name=>globalThis.tick(name),name))
      }
      if(cwd!==pinned)assert.deepEqual(await page.evaluate(()=>globalThis.imperative()),[
        'Error: A notification region needs a label','RangeError: Toast limit must be a positive integer',
        'Error: Region already mounted',[['BDismiss',false],['ADismiss',true]],
        [['BDismiss',false],['ADismiss',false]],[],2
      ])
      const failure=page.waitForEvent('pageerror',{timeout:3000})
      await page.evaluate(()=>globalThis.create().duplicate())
      await failure
      await page.close()
      assert.deepEqual(errors,['Mount only one toast.root() per Context'])
      return {state,trace}
    }
    const expected=await run(pinned)
    assert.equal(expected.state[3],'toast-2')
    const row=name=>expected.trace.find(x=>x[0]===name)
    assert.deepEqual(row('presented')[3],[])
    assert.equal(row('presented')[7][3],'absolute')
    assert.equal(row('guard')[4][5],0)
    assert.ok(row('overflow')[5][2][2])
    assert.deepEqual(row('enter')[7].slice(4),[])
    assert.equal(row('enter')[4][4],'region')
    assert.equal(row('cancel')[2].length,2)
    assert.equal(row('before expiry')[2].length,1)
    for(const name of ['expired','expired again','after zero'])assert.deepEqual(row(name)[2],[])
    assert.equal(row('after disposal')[2].length,1)
    const actual=await run(local)
    assert.deepEqual(actual.state,expected.state)
    for(let i=0;i<Math.max(actual.trace.length,expected.trace.length);i++)
      assert.deepEqual(actual.trace[i],expected.trace[i],'trace '+i)
    assert.deepEqual(await run(uiOnly),expected)
    const example=readFileSync(join(here,'toast_example.mjs'),'utf8')
    assert.ok(readFileSync(join(here,'PACKAGE-PATHS.md'),'utf8').includes(example))
    const sample=await browser.newPage()
    await sample.setContent('<main></main>')
    const script=buildSync({absWorkingDir:local,bundle:true,write:false,format:'iife',platform:'browser',
      stdin:{resolveDir:local,contents:example}}).outputFiles[0].text
    await sample.addScriptTag({content:script})
    const item=sample.getByRole('dialog',{name:'Saved'})
    await sample.keyboard.press('F6')
    assert.equal(await item.isVisible(),true)
    await item.getByRole('button',{name:'Dismiss'}).click({timeout:3000})
    assert.equal(await sample.locator('article').count(),0)
    await sample.close()
  }finally{await browser.close()}
})

test('typed toast managers, immutable items, component targets and standalone controllers',()=>{
  const contract=JSON.parse(readFileSync(join(here,'export-contracts.json'),'utf8'))['@remix-run/ui/toast']
  for(const cwd of [pinned,local,uiOnly]){
    const full=cwd!==uiOnly
    const expected=[
      `import * as t from '${pkg(cwd)}/toast'`,
      'type Message={colour:string}',
      'const manager:t.ToastManager<Message>=t.createToastManager<Message>()',
      'const options:t.ToastAddOptions<Message>={data:{colour:"navy"},title:["Success",1],timeout:100}',
      'const id:string=manager.add(options)',
      'manager.addEventListener("change",event=>event.type)',
      'const item:t.ToastItem<Message>=manager.items[0]',
      'const view:t.ToastContextProps<Message>={manager,limit:2,children(items){return items.map(x=>x.data?.colour)}}',
      'const panel:t.ToastRootOptions={label:"Updates"}',
      'const heading:t.ToastItemContextProps={value:item.id,children:item.title}',
      'const style:t.ToastItemOptions={countdown:true}',
      't.item(style);t.item();t.title();t.description();t.root(panel);t.close()',
      'manager.close(id);manager.closeAll()',
      ...full?[
        `import type {Handle,MixInput} from '${host(cwd)}'`,
        'declare const handle:Handle<{}>',
        'handle.context.get(t.ItemContext).titleId?.toUpperCase()',
        'handle.context.get(t.ItemContext).updatePart("description",document.body)',
        'const actions:MixInput<HTMLButtonElement>=t.close()',
        'const visible:MixInput<HTMLElement>=[t.item(),t.title()]'
      ]:[],
      ...cwd!==pinned?[
        'const dom=t.mountToasts(document.body,manager,{label:"Info",render(entry,parts){parts.close.disabled=entry.data?.colour==="grey"}})',
        'dom.limit(2);dom.destroy()'
      ]:[]
    ]
    const rejected=[
      'manager.add({data:{colour:1}})','manager.close(1)','manager.items.pop()',
      'item.revision=1','item.announcement="changed"','manager.add({title:{unexpected:true}})',
      'manager.add({timeout:false})','t.root()','t.root({label:false})','t.item({countdown:1})',
      'const wrong:t.ToastItemContextProps={value:42}','t.title({})',
      ...full?['const action:MixInput<HTMLDivElement>=t.close()','handle.context.get(t.ItemContext).id="new"']:[]
    ]
    const file=join(cwd,'toast.mts')
    writeFileSync(file,[...expected,...rejected].join('\n'))
    const program=ts.createProgram([file],{strict:true,noEmit:true,types:[],target:ts.ScriptTarget.ESNext,
      module:ts.ModuleKind.NodeNext,skipLibCheck:cwd===pinned})
    const checker=program.getTypeChecker()
    const ns=checker.getSymbolAtLocation(program.getSourceFile(file).statements[0].moduleSpecifier)
    const exports=new Map(checker.getExportsOfModule(ns).map(symbol=>[symbol.name,symbol]))
    for(const [name,[role]] of Object.entries(contract)){
      let symbol=exports.get(name)
      assert.ok(symbol,name)
      if(symbol.flags&ts.SymbolFlags.Alias)symbol=checker.getAliasedSymbol(symbol)
      assert.equal(!!(symbol.flags&ts.SymbolFlags.Value),role==='value',name)
      assert.equal(!!(symbol.flags&ts.SymbolFlags.Type),role==='type',name)
    }
    const diagnostics=ts.getPreEmitDiagnostics(program).map(d=>{
      const reason=ts.flattenDiagnosticMessageText(d.messageText,' ')
      assert.equal(d.file?.fileName,file,reason)
      const line=d.file.getLineAndCharacterOfPosition(d.start).line
      assert.ok(line>=expected.length,expected[line]+' '+reason)
      return line-expected.length
    })
    assert.deepEqual(diagnostics,rejected.map((_,i)=>i))
  }
})
