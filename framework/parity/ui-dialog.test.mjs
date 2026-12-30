import {test} from 'node:test'
import assert from 'node:assert/strict'
import {writeFileSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import ts from 'typescript'
import {buildSync} from 'esbuild'
import {chromium,firefox,webkit} from 'playwright'
import {here,local,pinned,uiOnly,pkg,host,requireAt} from './ui-fixture.mjs'

function fixture({createRoot,createElement:h},d){
  const owner=(...children)=>h(d.Context,{},...children)
  const boundary=(...children)=>h(d.SurfaceContext,{},...children)
  const surface=(...children)=>h('section',{mix:d.surface()},...children)
  const trigger=(id='trigger')=>h('button',{id,mix:d.trigger()},'Show')
  const backdrop=()=>h('div',{id:'shade',mix:d.backdrop()})
  const labels=()=>[h('h2',{mix:d.title()},'Editor'),h('p',{mix:d.description()},'Change text')]
  const close=()=>h('button',{id:'exit',mix:d.close()},'Exit')
  const broken=()=>({
    'missing provider':h(d.SurfaceContext,{}),
    'orphan portal':h(d.Portal,{}),
    'missing owner':trigger(),
    'missing boundary':owner(surface()),
    'wrong owner':owner(boundary(owner(surface()))),
    'duplicate portal':owner(h(d.Portal,{}),h(d.Portal,{}))
  })
  function examples(){
    const content=()=>boundary(surface(...labels(),h('input',{mix:d.focusOnShow()}),close()))
    const open=child=>h(d.Context,{defaultOpen:true},trigger(),backdrop(),child)
    return {
      closed:owner(trigger(),backdrop(),content()),
      inline:open(content()),
      portal:owner(trigger(),h(d.Portal,{},backdrop(),content())),
      nested:open(boundary(surface(...labels(),open(content())))),
      controlled:h(d.Context,{open:false,defaultOpen:true,modal:'trap-focus'},trigger(),content()),
      labelled:h(d.Context,{modal:false},h('input',{mix:d.focusOnHide()}),
        h('button',{type:'submit',mix:d.trigger()},'Submit'),
        boundary(h('article',{role:'alertdialog',tabIndex:3,'aria-label':'Alert','aria-describedby':'manual',
          'data-state':'authored',mix:[d.surface({initialFocus:false}),d.onDialogChange(()=>{})]},close()))),
      ...broken()
    }
  }
  const byId=id=>document.getElementById(id)
  const active=()=>document.activeElement?.id||document.activeElement?.tagName
  const settle=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))
  async function errors(){
    const cases={...broken(),
      'double surface':owner(boundary(surface(),surface())),
      'misplaced':owner(boundary(h(d.Portal,{},surface()))),
      'detached':owner(h(d.Portal,{container:document.createElement('aside')},boundary(surface())))
    }
    const rows={}
    for(const [name,node] of Object.entries(cases)){
      const main=document.body.appendChild(document.createElement('main'))
      const root=createRoot(main)
      rows[name]=[]
      // EventTarget setup failures reach the window, while render errors
      // are delivered to the root. Keep both paths scoped to this case.
      const capture=e=>{rows[name].push(String(e.error));e.preventDefault()}
      addEventListener('error',capture)
      root.addEventListener('error',e=>rows[name].push(String(e.error)))
      try{root.render(node);root.flush();await settle()}catch(error){rows[name].push(String(error))}
      removeEventListener('error',capture)
      root.dispose()
      main.remove()
    }
    return rows
  }
  function session(portal,modal){
    const main=document.body.appendChild(document.createElement('main'))
    const outlet=document.body.appendChild(document.createElement('aside'))
    const root=createRoot(main),rows=[]
    let ref,context,cancel=false,tracked
    const config={modal,ref:api=>{ref=api;rows.push(['ref',api.open])},
      onOpenChange(open,event){rows.push(['request',open,event.reason,event.defaultPrevented])},
      onOpenChangeComplete(open){rows.push(['done',open])}}
    function Probe(handle){context=handle.context.get(d.Context);return ()=>null}
    function event(e,signal){
      rows.push(['event',e.open,e.reason,e.sourceEvent?.type,e.cancelable,e.bubbles,
        e instanceof d.DialogChangeEvent,e.target===e.currentTarget,tracked?.aborted])
      if(cancel)e.preventDefault()
      tracked=signal
    }
    const input=id=>h('input',{id})
    let details=true,container=null
    async function render(options={},focus={}){
      Object.assign(config,options)
      const content=[backdrop(),boundary(h('article',{'data-surface':'',mix:[d.surface(focus),d.onDialogChange(event)]},
        h(Probe,{}),...(details?labels():[]),input('first'),
        h('input',{id:'target',mix:d.focusOnShow()}),close()))]
      root.render(h(d.Context,{...config},
        input('before'),trigger(),h('button',{id:'disabled','aria-disabled':'true',mix:d.trigger()},'Disabled'),
        h('input',{id:'return',mix:d.focusOnHide()}),
        portal?h(d.Portal,{container},...content):content,input('after'),
        h('div',{id:'live',role:'log'},'Live')))
      root.flush()
      await settle()
    }
    function snap(label){
      const button=byId('trigger'),node=byId(button.getAttribute('aria-controls')),shade=byId('shade')
      const activeNode=document.activeElement
      const style=getComputedStyle(node)
      const value=attr=>node.getAttribute(attr)
      const blocked=id=>[!!byId(id).closest('[inert]'),!!byId(id).closest('[aria-hidden=true]')]
      rows.push([label,activeNode===node?'panel':active(),ref.open,context.open,context.surface===node,
        context.triggers.size,context.backdrop===shade,context.showFocusTarget===byId('target'),
        context.hideFocusTarget===byId('return'),context.trigger?.id,context.closingReason,
        button.type,button.ariaHasPopup,button.ariaExpanded,button.dataset.state,
        node.dataset.state,node.hasAttribute('data-open'),node.role,node.tabIndex,value('aria-modal'),
        byId(value('aria-labelledby'))?.textContent,byId(value('aria-describedby'))?.textContent,
        style.position,style.display,node.hidden,node.style.getPropertyValue('--rmx-layer-order'),
        // The computed custom property drives layout after a portal moves.
        style.getPropertyValue('--dialog-open-descendant-depth'),shade.dataset.state,
        shade.hasAttribute('data-open'),shade.style.getPropertyValue('--rmx-layer-order'),
        getComputedStyle(document.documentElement).overflow,blocked('before'),blocked('live'),
        main.contains(node),outlet.contains(node),!!document.querySelector('[aria-owns]'),
        [...document.querySelectorAll('[data-rmx-focus-guard]')].map(n=>[n.tabIndex,n.role,n.ariaHidden])])
    }
    const act=async(label,fn)=>{fn();await settle();snap(label)}
    const escape=()=>document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))
    async function dispose(){
      root.dispose()
      ref.show()
      await settle()
      rows.push(['disposed',context.surface===null,context.backdrop===null,context.triggers.size,
        document.querySelectorAll('[data-rmx-focus-guard]').length,getComputedStyle(document.documentElement).overflow,
        main.childElementCount,outlet.childElementCount,tracked?.aborted])
      main.remove()
      outlet.remove()
      return rows
    }
    async function run(){
      await render()
      snap('closed')
      await act('disabled',()=>byId('disabled').click())
      cancel=true
      await act('veto',()=>byId('trigger').click())
      cancel=false
      await act('opened',()=>{byId('trigger').focus();byId('trigger').click()})
      await act('status',()=>byId('live').click())
      await act('escape',escape)
      await act('programmatic',()=>ref.show(byId('before')))
      await act('close',()=>byId('exit').click())
      await render({closeOnOutsideClick:false,closeOnEscape:false},{initialFocus:()=>byId('first'),finalFocus:()=>byId('before')})
      await act('explicit',()=>ref.show())
      await act('locked',()=>{escape();byId('shade').click()})
      await act('restored',()=>ref.close())
      details=false
      await render({closeOnOutsideClick:true,closeOnEscape:true})
      await act('missing labels',()=>ref.show())
      await act('dismiss',()=>byId('shade').click())
      await act('open again',()=>ref.show())
      await act('outside focus',()=>byId('after').focus())
      await act('reset',()=>ref.close())
      await render({open:false})
      await act('controlled',()=>ref.show())
      await render({open:true})
      snap('controlled open')
      await act('controlled escape',escape)
      await render({open:false})
      snap('controlled closed')
      if(portal){
        container=outlet
        await render({open:true,modal:false})
        snap('relocated')
        await render({modal:true})
        snap('modal')
        await render({modal:'trap-focus'})
        snap('focus only')
      }
      return dispose()
    }
    async function animations(){
      await render({defaultOpen:true})
      snap('start')
      const surface=document.querySelector('[data-surface]')
      const move=node=>node.animate({opacity:[1,0]},60000)
      const first=move(surface)
      await act('closing',()=>ref.close())
      await act('reopened',()=>ref.show())
      await act('interrupted',()=>first.cancel())
      const finite=move(byId('shade'))
      const infinite=surface.animate({opacity:[0,1]},{duration:60000,iterations:Infinity})
      await act('closing again',()=>ref.close())
      await act('finished',()=>finite.finish())
      infinite.cancel()
      return dispose()
    }
    return {run,render,dispose,animations,snap}
  }
  async function nested(initial=false){
    const region=document.body.appendChild(document.createElement('main'))
    const root=createRoot(region),rows=[],refs={}
    const layer=(id,child)=>h(d.Context,{defaultOpen:initial,ref:instance=>refs[id]=instance,
      onOpenChange:(open,e)=>rows.push(['request',id,open,e.reason])},
      trigger(id),h(d.Portal,{},boundary(h('article',{'data-name':id,mix:d.surface()},
        h('input',{id:id+'-text'}),child))))
    root.render(layer('outer',layer('inner',null)))
    root.flush()
    await settle()
    for(const request of initial?['mounted','escape','close parent']:['outer','inner','escape','inner','close parent','outer']){
      if(request==='escape')document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))
      else if(request==='close parent')refs.outer.close()
      else if(request!=='mounted')byId(request).click()
      await settle()
      rows.push([request,active(),...['outer','inner'].map(name=>{
        const panel=document.querySelector('[data-name="'+name+'"]')
        return [refs[name].open,panel.dataset.state,panel.hasAttribute('data-open'),panel.hasAttribute('data-nested'),
          panel.hasAttribute('data-child-dialog-open'),panel.style.getPropertyValue('--dialog-open-descendant-depth'),
          panel.style.getPropertyValue('--rmx-layer-order')]
      })])
    }
    root.dispose()
    region.remove()
    return rows
  }
  async function recovery(modal){
    const main=document.body.appendChild(document.createElement('main'))
    const root=createRoot(main),rows=[]
    const view=(open,show,focus)=>h(d.Context,{modal,open},trigger(),boundary(
      h('article',{mix:d.surface({initialFocus:focus,finalFocus:false})},
        show?h('input',{id:'edit',mix:d.focusOnShow()}):null,close())))
    function snap(label){
      const node=document.querySelector('[role=dialog]')
      rows.push([label,document.activeElement===node?'panel':active(),node.dataset.state,
        byId('trigger').inert,node.hasAttribute('data-open'),getComputedStyle(document.documentElement).overflow])
    }
    for(const [label,open,show,focus] of [
      ['closed',false,true,false],['no focus',true,true,false],['still open',true,true,false],
      ['dismissed',false,true,true],['focused',true,true,true],['target removed',true,false,true],
      ['closed again',false,false,true],['detached target',true,false,()=>document.createElement('button')]
    ]){
      root.render(view(open,show,focus))
      root.flush()
      await settle()
      snap(label)
    }
    root.dispose()
    main.remove()
    return rows
  }
  async function hydrate(markup){
    const rows=[]
    for(const [name,html] of Object.entries(markup)){
      const area=document.body.appendChild(document.createElement('main'))
      const tree=new DOMParser().parseFromString(html,'text/html')
      area.append(...tree.body.childNodes)
      const trigger=byId('trigger'),first=area.querySelector('[data-rmx-focus-guard]')
      const panel=area.querySelector('[role=dialog]')
      const root=createRoot(area)
      root.render(examples()[name]);root.flush();await settle()
      const node=document.querySelector('[role=dialog]')
      rows.push([name,trigger===byId('trigger'),first===area.querySelector('[data-rmx-focus-guard]'),
        panel===node,area.contains(node),trigger.getAttribute('aria-controls')===node.id,
        byId(node.getAttribute('aria-labelledby'))?.textContent,node.hasAttribute('data-open'),
        node.contains(document.activeElement)])
      root.dispose()
      area.remove()
    }
    return rows
  }
  function mixed(p){
    const rootNode=document.body.appendChild(document.createElement('main'))
    const root=createRoot(rootNode),rows=[]
    let api
    async function paint(open){
      const popup=h(p.Context,{},
        h('button',{id:'anchor',mix:[p.anchor({}),p.focusOnHide()]},'Help'),
        h(p.Portal,{},h(p.SurfaceContext,{},h('section',{
          mix:p.surface({open,onHide:request=>rows.push(['hide',request?.reason??'parent'])})
        },h('input',{id:'popup',mix:p.focusOnShow()})))))
      root.render(h(d.Context,{defaultOpen:true,ref:instance=>api=instance},
        trigger(),h(d.Portal,{},boundary(surface(...labels(),popup,close())))))
      root.flush()
      await settle()
    }
    function snap(label){
      const widget=byId('popup').parentElement
      rows.push([label,active(),api.open,widget.hasAttribute('data-open'),widget.style.getPropertyValue('--rmx-layer-order'),
        !!widget.closest('[inert]'),!!byId('anchor').closest('[inert]'),!!byId('trigger').closest('[inert]'),
        [...document.querySelectorAll('[data-rmx-focus-guard]')].map(node=>[node.tabIndex,!!node.closest('[inert]')])])
    }
    async function run(){
      await paint(false)
      snap('dialog')
      await paint(true)
      snap('popover')
    }
    async function finish(){
      await paint(false)
      snap('dismissed')
      await paint(true)
      api.close()
      await settle()
      snap('closed')
      root.dispose()
      rootNode.remove()
      return rows
    }
    return {run,snap,finish}
  }
  return {examples,session,errors,nested,settle,hydrate,recovery,mixed}
}

function render(cwd){
  const require=requireAt(cwd)
  const {renderToString}=require(host(cwd)+'/server')
  const tests=fixture(require(host(cwd)),require(pkg(cwd)+'/dialog')).examples()
  return async()=>{
    const rows={}
    for(const [name,node] of Object.entries(tests)){
      const errors=[],save=console.error
      console.error=error=>errors.push(String(error))
      try{rows[name]=[(await renderToString(node)).replace(/\bs[a-f0-9]{8}-/g,'scope-'),errors]}
      catch(error){rows[name]=[null,[String(error),...errors]]}
      finally{console.error=save}
    }
    return rows
  }
}

test('dialog shell, style ownership, generated IDs and provider failures',async()=>{
  const expected=await render(pinned)()
  assert.match(expected.inline[0],/aria-modal="true"/)
  assert.match(expected.labelled[0],/aria-label="Alert"/)
  assert.doesNotMatch(expected.portal[0],/Editor/)
  for(const key of ['missing provider','orphan portal','missing owner','missing boundary','wrong owner','duplicate portal']){
    assert.ok(expected[key][1].length,key)
  }
  const actual=await render(local)()
  for(const [name,row] of Object.entries(expected))assert.deepEqual(actual[name],row,name)
})

test('strict dialog declarations in combined and standalone installations',()=>{
  for(const cwd of [pinned,local,uiOnly]){
    const file=join(cwd,'dialog.mts')
    const good=[
      'import * as d from "'+pkg(cwd)+'/dialog"',
      'declare const node:HTMLButtonElement',
      'const modal:d.DialogModal="trap-focus"',
      'const target:d.DialogFocusTarget=()=>node',
      'const options:d.DialogSurfaceOptions={initialFocus:target,finalFocus:false}',
      'const ctx:d.DialogContextProps={modal,ref(instance:d.DialogRef){if(instance.open)instance.close();else instance.show(node)},onOpenChange(open,e){if(!open)e.preventDefault()}}',
      'const outlet:d.DialogPortalProps={container:null,children:"here"}',
      'const boundary:d.DialogSurfaceContextProps={children:outlet.children}',
      'const reason:d.DialogChangeReason="focus-out"',
      'const event:d.DialogChangeEvent=new d.DialogChangeEvent(true,reason,new Event("click"))',
      'node.addEventListener("rmx:dialog-change",e=>e.sourceEvent?.stopPropagation())',
      'd.onDialogChange<HTMLButtonElement>((e,signal)=>{e.currentTarget.disabled=signal.aborted},true)',
      'd.close();d.surface(options);d.title();d.backdrop();d.description();d.focusOnShow();d.focusOnHide()'
    ]
    if(cwd!==uiOnly)good.push('import {createElement as h} from "'+host(cwd)+'"',
      'h(d.Context,ctx,h("button",{mix:d.trigger()}),h(d.Portal,outlet,h(d.SurfaceContext,boundary,h("article",{mix:d.surface()}))))')
    if(cwd!==pinned)good.push('d.dialog(node,ctx).destroy();d.onDialogChange(node,e=>{e.currentTarget.disabled=e.open})()')
    const bad=['d.trigger(false)','d.surface({finalFocus:"none"})','d.title(node)','d.description(1)',
      'ctx.modal="modal"','ctx.open=0','outlet.container=document','new d.DialogChangeEvent(true,"click")',
      'd.onDialogChange<HTMLButtonElement>((e)=>{e.currentTarget.value=42})']
    writeFileSync(file,[...good,...bad].join('\n'))
    const program=ts.createProgram([file],{strict:true,noEmit:true,types:[],module:ts.ModuleKind.NodeNext,
      target:ts.ScriptTarget.ESNext,skipLibCheck:cwd===pinned})
    const diagnostics=ts.getPreEmitDiagnostics(program)
    const lines=diagnostics.map(d=>{
      assert.equal(d.file?.fileName,file,ts.flattenDiagnosticMessageText(d.messageText,' '))
      return d.file.getLineAndCharacterOfPosition(d.start).line
    })
    assert.deepEqual(lines,bad.map((_,index)=>good.length+index),pkg(cwd)+' '+diagnostics.map(e=>ts.flattenDiagnosticMessageText(e.messageText,' ')).join('\n'))
  }
})

for(const engine of [chromium,firefox,webkit])test(engine.name()+' installed dialog interactions, portals and cleanup',async()=>{
  const browser=await engine.launch()
  try{
    async function run(cwd){
      const page=await browser.newPage({viewport:{width:700,height:550}}),errors=[]
      page.on('pageerror',error=>errors.push(error.message))
      await page.route('https://dialog.invalid/',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><body></body>'}))
      await page.goto('https://dialog.invalid/')
      const contents='import * as c from "'+host(cwd)+'";import * as d from "'+pkg(cwd)+'/dialog";import * as p from "'+pkg(cwd)+'/popover";globalThis.popup=p;globalThis.api=('+fixture+')(c,d)'
      await page.addScriptTag({content:buildSync({absWorkingDir:cwd,bundle:true,write:false,platform:'browser',
        stdin:{resolveDir:cwd,contents}}).outputFiles[0].text})
      const result={}
      for(const [portal,modal] of [[false,true],[true,true],[true,'trap-focus'],[true,false]]){
        result['session '+portal+' '+modal]=await page.evaluate(([portal,modal])=>api.session(portal,modal).run(),[portal,modal])
      }
      for(const modal of [true,false,'trap-focus'])result['recovery '+modal]=await page.evaluate(modal=>api.recovery(modal),modal)
      const require=requireAt(cwd)
      const {renderToString}=require(host(cwd)+'/server')
      const examples=fixture(require(host(cwd)),require(pkg(cwd)+'/dialog')).examples()
      const html={}
      for(const name of ['closed','inline','portal'])html[name]=await renderToString(examples[name])
      result.hydration=await page.evaluate(markup=>api.hydrate(markup),html)
      result.animations=await page.evaluate(()=>api.session(true,true).animations())
      result.nested=await page.evaluate(()=>api.nested())
      result.initial=await page.evaluate(()=>api.nested(true))
      for(const modal of [true,false]){
        await page.evaluate(async mode=>{
          globalThis.demo=api.session(true,mode)
          await demo.render({defaultOpen:true})
          demo.snap('opened')
        },modal)
        for(const key of ['Tab','Tab','Shift+Tab','Shift+Tab','Shift+Tab','Escape']){
          await page.keyboard.press(key)
          await page.evaluate(async label=>{await api.settle();demo.snap(label)},key)
        }
        result['keyboard '+modal]=await page.evaluate(()=>demo.dispose())
      }
      await page.evaluate(async()=>{
        globalThis.group=api.mixed(popup)
        await group.run()
      })
      for(const key of ['Tab','Shift+Tab','Escape']){
        await page.keyboard.press(key)
        await page.evaluate(async key=>{await api.settle();group.snap(key)},key)
      }
      result.mixed=await page.evaluate(()=>group.finish())
      result.failures=await page.evaluate(()=>api.errors())
      await page.close()
      assert.deepEqual(errors,[])
      return result
    }
    const expected=await run(pinned),actual=await run(local)
    const reasons=new Set(Object.values(expected).flat().filter(row=>row[0]==='request').map(row=>row[2]))
    for(const reason of ['trigger','close','programmatic','outside-click','escape-key','focus-out'])assert.ok(reasons.has(reason),reason)
    for(const [key,errors] of Object.entries(expected.failures))assert.ok(errors.length,key)
    for(const key of Object.keys(expected)){
      if(key==='failures')assert.deepEqual(actual[key],expected[key])
      else for(let i=0;i<expected[key].length||i<actual[key].length;i++){
        assert.deepEqual(actual[key][i],expected[key][i],key+' step '+i)
      }
    }
    const page=await browser.newPage(),errors=[]
    page.on('pageerror',error=>errors.push(error.message))
    await page.setContent('<main></main>')
    async function install(cwd,contents){
      const script=buildSync({absWorkingDir:cwd,bundle:true,platform:'browser',write:false,
        stdin:{contents,resolveDir:cwd}}).outputFiles[0].text
      await page.addScriptTag({content:script})
    }
    await install(uiOnly,'import * as dialogs from "plasma-ui/dialog";globalThis.dialogs=dialogs')
    assert.deepEqual(await page.evaluate(async()=>{
      const panel=document.body.appendChild(document.createElement('section'))
      panel.tabIndex=-1
      const events=[]
      const stop=dialogs.onDialogChange(panel,event=>events.push([event.open,event.reason]))
      const instance=dialogs.dialog(panel)
      instance.show()
      events.push([instance.open,panel.hidden])
      instance.close()
      await new Promise(requestAnimationFrame)
      events.push([instance.open,panel.hidden])
      stop()
      instance.show()
      instance.destroy()
      panel.remove()
      return events
    }),[[true,'programmatic'],[true,false],[false,'programmatic'],[false,true]])
    const code=readFileSync(join(here,'dialog_example.mjs'),'utf8')
    assert.ok(readFileSync(join(here,'PACKAGE-PATHS.md'),'utf8').includes(code))
    await install(local,code)
    const opener=page.getByRole('button',{name:'Edit name'}),field=page.getByRole('textbox',{name:'Name'})
    const close=page.getByRole('button',{name:'Close'})
    await opener.click({timeout:3000})
    await field.waitFor({timeout:3000,state:'visible'})
    assert.equal(await field.evaluate(node=>node===document.activeElement),true)
    await page.keyboard.press('Escape')
    await field.waitFor({timeout:3000,state:'hidden'})
    assert.equal(await opener.evaluate(node=>node===document.activeElement),true)
    await opener.click({timeout:3000})
    await close.click({timeout:3000})
    await field.waitFor({timeout:3000,state:'hidden'})
    assert.deepEqual(errors,[])
    await page.close()
  }finally{await browser.close()}
})
