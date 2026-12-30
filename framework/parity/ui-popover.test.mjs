import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {buildSync} from 'esbuild'
import ts from 'typescript'
import {chromium,firefox,webkit} from 'playwright'
import {here,local,uiOnly,pinned,pkg,host,requireAt} from './ui-fixture.mjs'

function exercise(component,p){
  const {createElement:h,createRoot}=component
  const trigger=()=>h('button',{id:'trigger',mix:[p.anchor({placement:'bottom-start',offset:6}),p.focusOnHide()]},'Show')
  const surface=(options,children='Content',attrs={})=>h('div',{mix:p.surface(options),...attrs},children)
  const wrap=child=>h(p.Context,{},trigger(),child)
  const boundary=child=>h(p.SurfaceContext,{},child)
  const options={open:true,onHide(){}}
  const invalid=()=>({
    'no owner':boundary(surface(options)),
    'orphan portal':h(p.Portal,{}),
    'no boundary':wrap(surface(options)),
    'different owner':wrap(boundary(h(p.Context,{},surface(options)))),
    'two portals':wrap([h(p.Portal,{}),h(p.Portal,{})]),
  })
  function ssr(){
    return {
      closed:wrap(boundary(surface({...options,open:false}))),
      open:wrap(boundary(surface(options,h('button',{mix:p.focusOnShow()},'Content')))),
      authored:wrap(boundary(surface(options,'Title',{className:'custom','data-state':'manual'}))),
      portal:wrap(h(p.Portal,{},boundary(surface(options)))),
      ...invalid(),
    }
  }
  const settle=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))
  const byId=id=>document.getElementById(id)
  const active=()=>document.activeElement?.id??''
  async function hydrate(markup){
    const rows=[]
    for(const [name,html] of Object.entries(markup)){
      const region=document.body.appendChild(document.createElement('main'))
      const tree=new DOMParser().parseFromString(html,'text/html')
      region.append(...tree.body.childNodes)
      const trigger=byId('trigger'),guard=region.querySelector('[data-rmx-focus-guard]')
      const original=region.querySelector('[data-popover]')
      const root=createRoot(region)
      root.render(ssr()[name]);root.flush();await settle()
      const popup=document.querySelector('[data-popover]')
      rows.push([name,byId('trigger')===trigger,guard===region.querySelector('[data-rmx-focus-guard]'),
        popup===original,region.contains(popup),popup.hasAttribute('data-open'),popup.contains(document.activeElement)])
      root.dispose()
      region.remove()
    }
    return rows
  }
  async function nested(){
    const region=document.body.appendChild(document.createElement('main'))
    const root=createRoot(region),log=[]
    const button=id=>h('input',{id,mix:[p.anchor({}),p.focusOnHide()]})
    const layer=(id,open,children)=>h(p.Context,{},button(id+'button'),h(p.Portal,{},
      boundary(surface({open,onHide:r=>log.push(['dismiss',id,r?.reason??'parent'])},children,{id}))))
    function snap(){
      log.push(['tree',active(),getComputedStyle(document.documentElement).overflow,
        ...['outer','inner'].map(id=>{
          const el=byId(id)
          return [el?.dataset.state,el?.hasAttribute('data-open'),el?.style.getPropertyValue('--rmx-layer-order')]
        })])
    }
    async function render(outer,inner){
      root.render(layer('outer',outer,layer('inner',inner,h('input',{id:'nested',mix:p.focusOnShow()}))))
      root.flush()
      await settle()
      snap()
    }
    for(const [outer,inner] of [[true,true],[false,true],[false,false],[true,false],[true,true],[true,false],[false,false]]){
      await render(outer,inner)
      document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))
    }
    root.dispose()
    region.remove()
    return log
  }
  async function failures(){
    const cases={...invalid(),
      'missing anchor':h(p.Context,{},boundary(surface(options))),
      'two surfaces':wrap(boundary([surface(options),surface(options)])),
      'misplaced boundary':wrap(boundary(h(p.Portal,{},surface(options)))),
      'detached portal':wrap(h(p.Portal,{container:document.createElement('div')},boundary(surface(options)))),
      'two boundaries':wrap(h(p.Portal,{},boundary(surface(options)),boundary(surface(options)))),
    }
    const result={}
    for(const [name,element] of Object.entries(cases)){
      const container=document.body.appendChild(document.createElement('main'))
      const root=createRoot(container),errors=[]
      root.addEventListener('error',event=>errors.push(String(event.error)))
      try{root.render(element);root.flush();await settle()}catch(error){errors.push(String(error))}
      result[name]=errors
      root.dispose()
      container.remove()
    }
    return result
  }
  function session(portal){
    const log=[]
    const region=document.body.appendChild(document.createElement('main'))
    const root=createRoot(region)
    const destination=document.body.appendChild(document.createElement('aside'))
    destination.id='outlet'
    let owner,scope,anchorRef,firstNode
    const state={open:false,onHide:request=>log.push(['hide',request?.reason,request?.target?.id??null])}
    let target=null
    function Observe(handle){
      owner=handle.context.get(p.Context)
      scope=handle.context.get(p.SurfaceContext)
      return ()=>null
    }
    const content=()=>[
      h(Observe,{}),
      h('input',{id:'first',mix:p.focusOnShow()}),
      h('input',{id:'skip',disabled:true}),
      h('input',{id:'last',tabIndex:0})
    ]
    async function render(changes={},container=target){
      Object.assign(state,changes)
      target=container
      const pane=boundary(surface({...state},content(),{id:'panel'}))
      root.render(h(p.Context,{},h('input',{id:'before'}),trigger(),
        portal?h(p.Portal,{container},pane):pane,h('input',{id:'after'})))
      root.flush()
      await settle()
      firstNode??=byId('panel')
      anchorRef??=owner.anchor?.target
    }
    const snap=label=>{
      const panel=byId('panel'),style=getComputedStyle(panel)
      const owns=document.querySelector('[aria-owns]')
      log.push([label,active(),panel.dataset.state,panel.hasAttribute('data-open'),
        panel.hidden,style.display,style.position,panel.dataset.anchorPlacement??null,
        panel.style.left,panel.style.top,panel.style.getPropertyValue('--rmx-layer-order'),
        getComputedStyle(document.documentElement).overflow,
        byId('first').getAttribute('tabindex'),byId('last').getAttribute('tabindex'),
        [...document.querySelectorAll('[data-rmx-focus-guard]')].map(n=>[n.tabIndex,n.role,n.ariaHidden]),
        !!owns,owns?.getAttribute('aria-owns')===panel.parentElement.id,region.contains(panel),destination.contains(panel),
        panel===firstNode,scope.owner===owner,owner.surface===panel,owner.anchor.target===anchorRef,
        owner.hideFocusTarget===byId('trigger'),owner.showFocusTarget===byId('first')])
    }
    const dispose=async()=>{
      root.dispose()
      await settle()
      log.push(['disposed',!!byId('panel'),region.childElementCount,destination.childElementCount,
        document.querySelectorAll('[data-rmx-focus-guard]').length,owner.surface===null,
        getComputedStyle(document.documentElement).overflow])
      destination.remove();region.remove()
    }
    const escape=(props={})=>{
      const key=new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true,...props})
      document.activeElement.dispatchEvent(key)
      log.push(['key',key.defaultPrevented])
    }
    async function run(){
      await render()
      snap('closed')
      byId('trigger').focus()
      await render({open:true})
      snap('opened')
      escape({repeat:true});escape({isComposing:true});escape()
      const outside=byId('after')
      outside.addEventListener('click',()=>log.push(['propagated']))
      outside.click()
      byId('trigger').click()
      await render({closeOnAnchorClick:false,ignoreOutsideClick:node=>node===outside})
      byId('trigger').click();outside.click()
      const link=region.appendChild(document.createElement('a'))
      const child=link.appendChild(document.createElement('span'))
      link.addEventListener('click',()=>log.push(['ignored ancestor']))
      await render({ignoreOutsideClick:node=>node===link})
      child.click()
      link.remove()
      await render({stopOutsideClickPropagation:false,ignoreOutsideClick:undefined})
      byId('first').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))
      outside.click()
      outside.click()
      const live=region.appendChild(document.createElement('div'))
      live.setAttribute('role','log');live.click();live.remove()
      byId('last').focus()
      await render({open:false})
      snap('hidden')
      await render({open:true})
      outside.focus()
      await render({open:false})
      snap('external focus')
      await render({open:true,restoreFocusOnHide:false})
      await render({open:false})
      snap('no restore')
      await render({open:true,restoreFocusOnHide:true})
      const closing=byId('panel').animate({opacity:[1,0]},60000)
      await render({open:false})
      snap('closing')
      await render({open:true})
      closing.cancel()
      await settle()
      snap('reclaimed')
      const finite=byId('panel').animate({opacity:[1,0]},60000)
      const infinite=byId('panel').animate({opacity:[0,1]},{duration:60000,iterations:Infinity})
      await render({open:false})
      finite.finish()
      await settle()
      snap('finished')
      infinite.cancel()
      if(portal){
        await render({open:true},destination)
        snap('retarget')
        byId('after').focus()
        await settle()
        snap('outside')
        const extra=byId('panel').appendChild(document.createElement('input'))
        byId('last').tabIndex=5
        await settle()
        log.push(['added',extra.tabIndex,byId('last').tabIndex])
        byId('first').focus()
        await settle()
        log.push(['returned',extra.getAttribute('tabindex'),byId('last').tabIndex])
        extra.remove()
        await render({},null)
        snap('default')
      }
      await dispose()
      return log
    }
    return {render,snap,log,dispose,run}
  }
  return {ssr,session,failures,settle,hydrate,nested}
}

test('host capability stays private and identity-safe for separately installed UI packages',async()=>{
  const require=requireAt(local)
  const hostApi=require(host(local))
  const popup=require(pkg(local)+'/popover')
  const {renderToString}=require(host(local)+'/server')
  const key=Symbol.for('plasma.component')
  let capabilities
  function Probe(handle){
    capabilities=handle[key]
    assert.ok(!Object.prototype.propertyIsEnumerable.call(handle,key))
    return ()=>null
  }
  await renderToString(hostApi.createElement(Probe,{}))
  assert.ok(Object.isFrozen(capabilities))
  assert.equal(capabilities.Portal,hostApi.Portal)
  assert.equal(capabilities.css,hostApi.css)
  const detached={context:{get(){return {}}}}
  assert.throws(()=>popup.Portal(detached),/renderer with Portal and css/)
  assert.throws(()=>popup.SurfaceContext(detached),/renderer with Portal and css/)
})

test('popover SSR renders inline boundaries, omits portal children and rejects malformed trees',async()=>{
  async function render(cwd){
    const require=requireAt(cwd)
    const {renderToString}=require(host(cwd)+'/server')
    const {ssr}=exercise(require(host(cwd)),require(pkg(cwd)+'/popover'))
    const rows={}
    for(const [name,element] of Object.entries(ssr())){
      const save=console.error,errors=[]
      console.error=e=>errors.push(String(e))
      try{rows[name]=[await renderToString(element),errors]}
      catch(error){rows[name]=[null,[String(error),...errors]]}
      finally{console.error=save}
    }
    return rows
  }
  const expected=await render(pinned)
  assert.match(expected.open[0],/data-state="open"/)
  assert.match(expected.closed[0],/data-state="closed"/)
  assert.match(expected.authored[0],/data-state="manual"/)
  assert.doesNotMatch(expected.portal[0],/Content/)
  assert.ok(expected['no boundary'][1][0].includes('matching popover.SurfaceContext'))
  assert.deepEqual(await render(local),expected)
})

test('popover public types and legacy overloads in combined and standalone installs',()=>{
  for(const cwd of [pinned,local,uiOnly]){
    const ui=pkg(cwd)+'/popover'
    const lines=['import * as p from "'+ui+'"',
      'declare const node:HTMLElement',
      'declare const context:p.PopoverContext',
      'const cfg:p.PopoverSurfaceOptions={open:true,onHide(request?:p.PopoverHideRequest){request?.target?.parentNode},ignoreOutsideClick:n=>node.contains(n)}',
      'context.anchor={source:node,target:{x:2,y:3},options:{placement:"right-end",offset:el=>el.clientHeight}}',
      'context.surface?.focus();p.surface(cfg);p.anchor({placement:"bottom-start"});p.focusOnHide();p.focusOnShow()',
      'const pov:p.PopoverProps={children:"content"}',
      'const surface:p.PopoverSurfaceContextProps=pov',
      'const portal:p.PopoverPortalProps={...surface,container:node}']
    lines.push('const attachment:ReturnType<typeof p.anchor>=p.anchor({})')
    if(cwd!==pinned)lines.push('p.anchor(node,{x:1,y:2})();p.popover(node,{target:node}).destroy()')
    if(cwd!==uiOnly)lines.push('import {createElement as h} from "'+host(cwd)+'"',
      'h(p.Context,{},h(p.Portal,portal,h(p.SurfaceContext,surface,h("div",{mix:p.surface(cfg)}))))')
    const bad=['p.anchor({placement:"centre"})','p.anchor()','p.surface({open:true})',
      'p.surface({...cfg,open:0})','p.focusOnShow(node)','p.focusOnHide(1)','portal.container=document',
      'const wrong:p.PopoverHideRequest={reason:"click"}','context.anchor={target:node}']
    const file=join(cwd,'popover.mts')
    writeFileSync(file,[...lines,...bad].join('\n'))
    const program=ts.createProgram([file],{strict:true,noEmit:true,types:[],module:ts.ModuleKind.NodeNext,
      target:ts.ScriptTarget.ESNext,skipLibCheck:cwd===pinned})
    assert.deepEqual(ts.getPreEmitDiagnostics(program).map(d=>{
      assert.equal(d.file?.fileName,file,ts.flattenDiagnosticMessageText(d.messageText,' '))
      return d.file.getLineAndCharacterOfPosition(d.start).line
    }),bad.map((_,i)=>lines.length+i),pkg(cwd))
  }
})

// The browser can report tabIndex=-1 for an editing host even though Tab
// reaches it. Exercise the two ends of a portal and the modal focus loop.
function editingHosts({createElement:h,createRoot},p,d){
  const settle=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))
  let root
  const input=id=>h('input',{id})
  const editor=(id,contentEditable,attrs={})=>h('div',{id,contentEditable,...attrs},id)
  async function mount(dialog,content){
    root?.dispose()
    root=createRoot(document.querySelector('main'))
    const radio=(id,defaultChecked=false)=>h('input',{type:'radio',id,name:'delivery method',defaultChecked})
    let children=[
      editor('hidden','true',{hidden:true}),editor('inherit','inherit'),editor('skip','true',{tabIndex:-1}),
      editor('rich','TRUE'),input('middle'),editor('plain','plaintext-only'),editor('off','false')
    ]
    if(content==='details')children=[
      h('details',{tabIndex:0},h('summary',{id:'summary'},'More'),input('collapsed')),input('last')
    ]
    if(content==='delivery'||content==='empty')children=[
      radio('standard'),radio('express',content==='delivery'),input('last')
    ]
    root.render(dialog
      ? h(d.Context,{open:true},h(d.Portal,{},h(d.SurfaceContext,{},
          h('section',{mix:d.surface(),'aria-label':'Editor'},...children))))
      : h(p.Context,{},h('input',{id:'before',mix:p.anchor({})}),h(p.Portal,{},h(p.SurfaceContext,{},
          h('section',{mix:p.surface({open:true,onHide(){}})},...children))),input('after')))
    root.flush()
    await settle()
    return document.activeElement.id
  }
  return {mount,settle,dispose:()=>root.dispose()}
}

for(const engine of [chromium,firefox,webkit]) test(engine.name()+' editing hosts at popover and dialog focus boundaries',async()=>{
  const browser=await engine.launch()
  try{
    async function run(cwd){
      const page=await browser.newPage(),errors=[]
      page.on('pageerror',error=>errors.push(error.message))
      await page.setContent('<main></main>')
      const contents=`
        import * as component from '${host(cwd)}'
        import * as p from '${pkg(cwd)}/popover'
        import * as d from '${pkg(cwd)}/dialog'
        globalThis.editor=(${editingHosts})(component,p,d)
      `
      const bundle=buildSync({absWorkingDir:cwd,bundle:true,write:false,platform:'browser',stdin:{resolveDir:cwd,contents}})
      await page.addScriptTag({content:bundle.outputFiles[0].text})
      const trace=[]
      async function move(id,key){
        await page.evaluate(async id=>{document.getElementById(id).focus();await editor.settle()},id)
        await page.keyboard.press(key)
        trace.push(await page.evaluate(async()=>{await editor.settle();return document.activeElement.id}))
      }
      await page.evaluate(()=>editor.mount(false))
      await move('before','Tab')
      await move('after','Shift+Tab')
      await page.evaluate(()=>{
        document.getElementById('rich').tabIndex=-1
        document.getElementById('plain').contentEditable='false'
      })
      await move('before','Tab')
      await move('after','Shift+Tab')
      trace.push(await page.evaluate(()=>editor.mount(true)))
      await move('rich','Shift+Tab')
      await move('plain','Tab')
      trace.push(await page.evaluate(()=>editor.mount(true,'details')))
      trace.push(await page.evaluate(()=>editor.mount(true,'delivery')))
      await move('last','Tab')
      trace.push(await page.evaluate(()=>editor.mount(true,'empty')))
      await page.evaluate(()=>editor.dispose())
      await page.close()
      assert.deepEqual(errors,[])
      return trace
    }
    const expected=await run(pinned)
    assert.deepEqual(expected,['rich','plain','middle','middle','rich','plain','rich','summary','express','express','standard'])
    assert.deepEqual(await run(local),expected)
  }finally{await browser.close()}
})

function slottedFields({createElement:h,createRoot},p,d){
  customElements.define('address-fields',class extends HTMLElement{
    constructor(){
      super()
      this.attachShadow({mode:'open'}).innerHTML=
        '<slot name="start"></slot><input id="city"><slot name="end"></slot>'
    }
  })
  const root=createRoot(document.querySelector('main'))
  const settle=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))
  let field=document.createElement('input')
  field.id='postcode'
  field.slot='start'
  const render=open=>root.render(h(p.Context,{},
    h('input',{id:'before',mix:[p.anchor({}),p.focusOnHide()]}),
    h(p.Portal,{},h(p.SurfaceContext,{},
      h('section',{mix:p.surface({open,onHide:()=>render(false)})},
        h('address-fields',{id:'fields'})))),
    h('input',{id:'after'})))
  render(true)
  root.flush()
  let fields=document.getElementById('fields')
  fields.append(field)
  async function read(){
    await settle()
    const city=fields.shadowRoot.getElementById('city')
    return [fields.shadowRoot.activeElement?.id??document.activeElement.id,
      field.getAttribute('tabindex'),city.getAttribute('tabindex')]
  }
  function modal(){
    root.render(h(d.Context,{open:true},h(d.Portal,{},h(d.SurfaceContext,{},
      h('section',{mix:d.surface(),'aria-label':'Delivery address'},
        h('address-fields',{id:'fields'},h('input',{id:'postcode',slot:'end',tabIndex:2})))))))
    root.flush()
    fields=document.getElementById('fields')
    field=document.getElementById('postcode')
    return read()
  }
  return {read,modal,field,fields,dispose:()=>root.dispose()}
}

for(const engine of [chromium,firefox,webkit]) test(engine.name()+' popover Tab order follows reassigned slots and wraps in a dialog',async()=>{
  const browser=await engine.launch()
  try{
    async function run(cwd){
      const page=await browser.newPage(),errors=[]
      page.on('pageerror',e=>errors.push(e.message))
      await page.setContent('<main></main>')
      const contents=`
        import * as component from '${host(cwd)}'
        import * as p from '${pkg(cwd)}/popover'
        import * as d from '${pkg(cwd)}/dialog'
        globalThis.form=(${slottedFields})(component,p,d)
      `
      const bundle=buildSync({absWorkingDir:cwd,bundle:true,write:false,platform:'browser',stdin:{resolveDir:cwd,contents}})
      await page.addScriptTag({content:bundle.outputFiles[0].text})
      const rows=[]
      async function press(key,origin){
        if(origin)await page.locator('#'+origin).focus()
        await page.keyboard.press(key)
        rows.push(await page.evaluate(()=>form.read()))
      }
      await page.locator('#before').focus()
      rows.push(await page.evaluate(()=>form.read()))
      await press('Tab')
      await press('Shift+Tab','after')
      rows.push(await page.evaluate(()=>{
        document.getElementById('before').focus()
        form.field.remove()
        return form.read()
      }))
      await press('Tab')
      await page.evaluate(()=>{
        form.field.slot='end'
        // The positive index orders fields inside this slot only.
        form.field.tabIndex=2
        form.fields.append(form.field)
      })
      await press('Shift+Tab','after')
      await press('Tab','before')
      await press('Escape')
      rows.push(await page.evaluate(()=>form.modal()))
      await press('Shift+Tab')
      await press('Tab')
      await page.evaluate(()=>form.dispose())
      await page.close()
      assert.deepEqual(errors,[])
      return rows
    }
    const expected=await run(pinned)
    assert.deepEqual(expected,[
      ['before','-1','-1'],['postcode',null,null],['city',null,null],['before',null,'-1'],
      ['city',null,null],['postcode','2',null],['city','2',null],['before','2',null],
      ['city','2',null],['postcode','2',null],['city','2',null]
    ])
    assert.deepEqual(await run(local),expected)
  }finally{await browser.close()}
})

for(const engine of [chromium,firefox,webkit]) test(engine.name()+' popover transport, focus, dismissal and cleanup',async()=>{
  const browser=await engine.launch()
  try{
    async function run(cwd){
      const page=await browser.newPage({viewport:{width:640,height:480}}),errors=[]
      page.on('pageerror',e=>errors.push(e.message))
      await page.route('https://popup.invalid/',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><body></body>'}))
      await page.goto('https://popup.invalid/')
      const contents='import * as component from "'+host(cwd)+'";import * as p from "'+pkg(cwd)+'/popover";globalThis.api=('+exercise+')(component,p)'
      const bundle=buildSync({absWorkingDir:cwd,bundle:true,write:false,platform:'browser',stdin:{resolveDir:cwd,contents}})
      await page.addScriptTag({content:bundle.outputFiles[0].text})
      const inline=await page.evaluate(()=>api.session(false).run())
      const portal=await page.evaluate(()=>api.session(true).run())
      const nested=await page.evaluate(()=>api.nested())
      const require=requireAt(cwd)
      const {renderToString}=require(host(cwd)+'/server')
      const ssr=exercise(require(host(cwd)),require(pkg(cwd)+'/popover')).ssr()
      const markup={open:await renderToString(ssr.open),portal:await renderToString(ssr.portal)}
      const hydration=await page.evaluate(html=>api.hydrate(html),markup)
      await page.evaluate(async()=>{
        globalThis.demo=api.session(true)
        await demo.render({open:true})
        document.getElementById('trigger').focus()
        await api.settle()
        demo.snap('start')
      })
      for(const key of ['Tab','Tab','Tab','Shift+Tab','Shift+Tab','Shift+Tab']){
        await page.keyboard.press(key)
        await page.evaluate(async key=>{await api.settle();demo.snap(key)},key)
      }
      const navigation=await page.evaluate(async()=>{await demo.dispose();return demo.log})
      const failures=await page.evaluate(()=>api.failures())
      await page.close()
      assert.deepEqual(errors,[])
      return {inline,portal,navigation,failures,nested,hydration}
    }
    const expected=await run(pinned)
    assert.ok(expected.inline.some(row=>row[0]==='hide'&&row[1]==='escape-key'))
    assert.ok(expected.portal.some(row=>row[0]==='opened'&&row[1]==='first'))
    assert.ok(expected.portal.some(row=>row[0]==='ignored ancestor'))
    assert.ok(expected.nested.some(row=>row[0]==='dismiss'&&row[2]==='parent'))
    assert.ok(expected.hydration.every(([,trigger,guard])=>trigger&&guard))
    assert.ok(expected.navigation.some(row=>row[0]==='Tab'&&row[1]==='last'))
    for(const [name,list] of Object.entries(expected.failures))assert.ok(list.length,name)
    const actual=await run(local)
    for(const key of ['inline','portal','navigation','nested','hydration']){
      const rows=actual[key],ref=expected[key]
      for(let i=0;i<Math.max(rows.length,ref.length);i++)assert.deepEqual(rows[i],ref[i],key+' step '+i)
    }
    assert.deepEqual(actual.failures,expected.failures)
    const page=await browser.newPage(),errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.setContent('<main></main>')
    async function install(cwd,contents){
      const script=buildSync({absWorkingDir:cwd,bundle:true,write:false,platform:'browser',
        stdin:{resolveDir:cwd,contents}}).outputFiles[0].text
      await page.addScriptTag({content:script})
    }
    await install(uiOnly,'import * as popup from "plasma-ui/popover";globalThis.ui=popup')
    assert.deepEqual(await page.evaluate(()=>{
      const trigger=document.body.appendChild(document.createElement('button'))
      const popup=document.body.appendChild(document.createElement('section'))
      const cancel=ui.anchor(popup,trigger,{placement:'right'})
      cancel()
      const control=ui.popover(popup,{target:trigger})
      const result=[typeof cancel,control.open,popup.hidden]
      control.show()
      result.push(control.open,popup.hidden)
      control.destroy()
      result.push(control.open,popup.hidden)
      popup.remove();trigger.remove()
      return result
    }),['function',false,true,true,false,false,true])
    const example=readFileSync(join(here,'popover_example.mjs'),'utf8')
    assert.ok(readFileSync(join(here,'PACKAGE-PATHS.md'),'utf8').includes(example))
    await install(local,example)
    const help=page.getByRole('button',{name:'Help'}),dismiss=page.getByRole('button',{name:'Dismiss'})
    await help.click({timeout:3000})
    await dismiss.waitFor({state:'visible',timeout:3000})
    assert.equal(await dismiss.evaluate(n=>n===document.activeElement),true)
    await page.keyboard.press('Escape')
    await dismiss.waitFor({state:'hidden',timeout:3000})
    assert.equal(await help.evaluate(n=>n===document.activeElement),true)
    await help.click({timeout:3000})
    await dismiss.click({timeout:3000})
    await dismiss.waitFor({state:'hidden',timeout:3000})
    assert.deepEqual(errors,[])
    await page.close()
  }finally{await browser.close()}
})
