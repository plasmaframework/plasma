import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {buildSync} from 'esbuild'
import ts from 'typescript'
import {chromium,firefox,webkit} from 'playwright'
import {here,local,pinned,uiOnly,pkg,host,requireAt} from './ui-fixture.mjs'

function scenario({createElement:h,createRoot},s){
  let state, disabled=false, destination, extra=false
  const log=[],signals=[]
  function Status(handle){
    const owner=handle.context.get(s.Context)
    state=owner
    return ()=>h('output',{},owner.displayedLabel)
  }
  const locations=[
    ['syd','Sydney'],['mel','Melbourne',true],['brs','Brisbane'],['per','Perth'],['adl','Adelaide']
  ]
  function view(portal,options={}){
    const panel=h(s.PopoverContext,{},
      h('section',{mix:s.popover()},
        h('div',{mix:s.list(),'aria-label':'Cities'},
          locations.map(([value,label,disabled],index)=>h('div',{
            key:value,hidden:index===3&&!extra,
            mix:s.option({value,label,disabled,textValue:index?label:[label,'Harbour']})
          },label)))))
    return h(s.Context,{name:'city',defaultLabel:'Sydney',defaultValue:'syd',disabled,...options},
      h('form',{mix:s.onSelectChange((event,signal)=>{
        log.push([event.type,event.value,event.label,event.optionId===document.querySelector('[aria-selected=true]')?.id,
          event.target.localName,event.currentTarget.localName,event instanceof s.SelectChangeEvent,event.cancelable,
          event.currentTarget.querySelector('input').value])
        signals.push(signal)
      })},
        h('button',{type:'button',mix:s.trigger()},'City'),
        h('input',{mix:s.hiddenInput()}),h(Status,{}),
        portal?h(s.Portal,{container:destination},panel):panel,
        h('a',{href:'#next'},'After')))
  }
  function cases(){
    return {
      inline:view(false), portal:view(true), disabled:view(false,{disabled:true}),
      none:view(false,{defaultValue:null}), unknown:view(true,{defaultValue:'missing'}),
      orphan:h(s.PopoverContext,{}),unowned:h(s.Portal,{}),
      boundary:h(s.Context,{defaultLabel:'x'},h('div',{mix:s.popover()})),
      trigger:h('button',{mix:s.trigger()}), hidden:h('input',{mix:s.hiddenInput()}),
      list:h('div',{mix:s.list()}),
      nested:h(s.Context,{defaultLabel:'x'},h(s.PopoverContext,{},h(s.Context,{defaultLabel:'y'},
        h('div',{mix:s.popover()}))))
    }
  }
  function mount(portal){
    destination=document.querySelector('aside')
    const root=createRoot(document.querySelector('main'))
    const render=()=>root.render(view(portal))
    render()
    const selected=id=>id?document.getElementById(id)?.textContent??'missing':null
    const read=()=>{
      const button=document.querySelector('button'), input=document.querySelector('input')
      const list=document.querySelector('[role=listbox]'), panel=document.querySelector('section')
      const active=document.activeElement
      return [
        state.value,state.displayedLabel,state.isOpen,state.isExpanded,state.disabled,
        state.restoreFocusOnHide,selected(state.activeId),selected(state.selectedId),
        button.disabled,button.getAttribute('aria-describedby')===state.selectedId,
        button.getAttribute('aria-expanded'),button.getAttribute('aria-controls')===list.id,
        input.disabled,input.value,new FormData(input.form).get('city'),
        selected(list.getAttribute('aria-activedescendant')),
        panel.dataset.state,panel.closest('aside')!==null,panel.style.minWidth,
        active===button?'trigger':active===list?'list':active.localName,
        Array.from(list.children,o=>[o.textContent,o.getAttribute('aria-selected'),o.dataset.highlighted]),
        log.splice(0),signals.map(s=>s.aborted)
      ]
    }
    return {
      read,change(patch){if('disabled' in patch)disabled=patch.disabled
        if('extra' in patch)extra=patch.extra
        if(patch.move)destination=document.querySelector('footer')
        render()},
      dispose(){root.dispose();return [document.querySelectorAll('[role=listbox]').length,signals.map(s=>s.aborted)]}
    }
  }
  return {cases,mount}
}

test('installed select namespace, SSR, field defaults and invalid provider boundaries',async()=>{
  async function ssr(cwd){
    const req=requireAt(cwd),ui=req(pkg(cwd)+'/select')
    const {renderToString}=req(host(cwd)+'/server')
    assert.equal(ui.option,req(pkg(cwd)+'/listbox').option)
    const result={}
    for(const [key,view] of Object.entries(scenario(req(host(cwd)),ui).cases())){
      const errors=[],save=console.error
      console.error=e=>errors.push(String(e))
      let html
      try{html=await renderToString(view)}catch(e){errors.push(String(e))}finally{console.error=save}
      const ids=new Map()
      result[key]=[html?.replace(/\b[a-z][a-f\d]{8}\b/g,id=>{
        if(!ids.has(id))ids.set(id,'id'+ids.size)
        return ids.get(id)
      }),errors]
    }
    return result
  }
  const expected=await ssr(pinned)
  assert.match(expected.inline[0],/aria-selected="true"/)
  assert.doesNotMatch(expected.portal[0],/Melbourne/)
  assert.match(expected.boundary[1].join(),/matching select.PopoverContext/)
  const actual=await ssr(local)
  for(const key of Object.keys(expected))assert.deepEqual(actual[key],expected[key],key)
})

const bundle=(cwd,contents)=>buildSync({absWorkingDir:cwd,bundle:true,write:false,format:'iife',
  platform:'browser',stdin:{resolveDir:cwd,contents}}).outputFiles[0].text

test('a bundled select can omit unused link, listener and focus factories',()=>{
  const example=readFileSync(join(here,'select_example.mjs'),'utf8')
  function measure(extra=''){
    const {metafile}=buildSync({absWorkingDir:local,format:'esm',platform:'browser',target:'es2022',
      treeShaking:true,minify:true,metafile:true,bundle:true,write:false,
      stdin:{resolveDir:local,contents:example+'\n'+extra}})
    const [output]=Object.values(metafile.outputs)
    assert.deepEqual(output.imports,[])
    return output
  }
  const app=measure()
  const expanded=measure(`
    export {link} from 'plasma/component'
    export {onSelectChange} from 'plasma-ui/select'
    export {anchor,focusOnHide,focusOnShow} from 'plasma-ui/popover'
  `)
  assert.deepEqual(app.exports,[])
  assert.deepEqual(expanded.exports.toSorted(),['anchor','focusOnHide','focusOnShow','link','onSelectChange'])
  // Compare the same modules, excluding the overhead of the export statement.
  for(const name of ['plasma/navigation','plasma/mixins','plasma-ui/ui-control','plasma-ui/ui-popover']){
    const key='node_modules/'+name+'.js'
    assert.ok((app.inputs[key]?.bytesInOutput??0)<expanded.inputs[key].bytesInOutput,name)
  }
})

for(const engine of [chromium,firefox,webkit])test(engine.name()+' selection, typeahead, Tab exit and event identities',async()=>{
  const browser=await engine.launch()
  try{
    async function run(cwd,portal){
      const page=await browser.newPage()
      page.setDefaultTimeout(3000)
      const errors=[]
      page.on('pageerror',e=>errors.push(e.message))
      await page.setContent('<main></main><aside></aside><footer></footer>')
      await page.addScriptTag({content:bundle(cwd,`import * as c from '${host(cwd)}'
        import * as s from '${pkg(cwd)}/select'
        globalThis.model=(${scenario})(c,s).mount(${portal})`)})
      const rows=[]
      const snapshot=async name=>rows.push([name,...await page.evaluate(async()=>{
        for(let i=0;i<4;i++)await new Promise(requestAnimationFrame)
        return model.read()
      })])
      const trigger=page.getByRole('button'),key=async value=>{await page.keyboard.press(value);await snapshot(value)}
      await snapshot('initial')
      await trigger.focus()
      await key('b')
      await key('Escape')
      await key('h')
      await key('ArrowDown')
      await key('ArrowDown')
      await key('End')
      await key('Enter')
      await trigger.click()
      await snapshot('click')
      await key('Home')
      await key('Escape')
      await trigger.focus()
      await key('ArrowUp')
      await key('Tab')
      await trigger.focus()
      await key('ArrowDown')
      await key('Shift+Tab')
      await page.evaluate(()=>model.change({disabled:true}))
      await snapshot('disabled')
      await trigger.dispatchEvent('click')
      await snapshot('disabled click')
      await page.evaluate(()=>model.change({disabled:false,extra:true,move:true}))
      await snapshot('restored')
      await trigger.click()
      await snapshot('reopen')
      await page.locator('[role=option]').filter({hasText:'Melbourne'}).dispatchEvent('click')
      await snapshot('disabled option')
      await page.locator('[role=option]').filter({hasText:'Perth'}).click()
      await snapshot('select Perth')
      await trigger.click()
      await snapshot('open before dispose')
      // Make the closing transition observable without a wall-clock delay.
      const closing=await page.evaluate(async()=>{
        const panel=document.querySelector('section')
        const settle=async()=>{for(let i=0;i<4;i++)await new Promise(requestAnimationFrame)}
        const report=[]
        document.querySelector('[role=option]').click()
        panel.dispatchEvent(new TransitionEvent('transitionrun'))
        await settle()
        report.push(model.read())
        panel.firstElementChild.dispatchEvent(new TransitionEvent('transitionend',{bubbles:true}))
        await settle()
        report.push(model.read())
        panel.dispatchEvent(new TransitionEvent('transitioncancel'))
        await settle()
        report.push(model.read())
        return report
      })
      rows.push(...closing.map(record=>['transition',...record]))
      await trigger.click()
      await snapshot('dispose while open')
      rows.push(['dispose',...await page.evaluate(async()=>{
        const panel=document.querySelector('section')
        panel.querySelector('[role=option]').click()
        panel.dispatchEvent(new TransitionEvent('transitionrun'))
        await new Promise(requestAnimationFrame)
        const result=model.dispose()
        panel.dispatchEvent(new TransitionEvent('transitionend'))
        await new Promise(requestAnimationFrame)
        return [...result,document.querySelectorAll('[data-rmx-focus-guard]').length]
      })])
      await page.close()
      assert.deepEqual(errors,[])
      return rows
    }
    const example=await browser.newPage()
    example.setDefaultTimeout(3000)
    await example.setContent('<main></main>')
    await example.addScriptTag({content:bundle(local,readFileSync(join(here,'select_example.mjs'),'utf8'))})
    await example.getByRole('button',{name:'Choose a city'}).click()
    await example.getByRole('listbox').waitFor({state:'visible'})
    await example.keyboard.press('End')
    await example.keyboard.press('Enter')
    await example.getByRole('button',{name:'Perth'}).waitFor()
    await example.evaluate(()=>document.forms[0].addEventListener('submit',event=>{
      event.preventDefault()
      globalThis.submitted=Array.from(new FormData(event.target,event.submitter))
    }))
    await example.getByRole('button',{name:'Save'}).click()
    assert.deepEqual(await example.evaluate(()=>globalThis.submitted),[['city','Perth']])
    await example.close()
    const standalone=await browser.newPage()
    await standalone.setContent('<button>City</button><section></section>')
    await standalone.addScriptTag({content:bundle(uiOnly,`import * as s from 'plasma-ui/select'
      globalThis.selection=s`)})
    assert.deepEqual(await standalone.evaluate(()=>{
      const s=globalThis.selection
      const button=document.querySelector('button')
      const seen=[],signals=[]
      const stop=s.onSelectChange(button,function(event,signal){
        seen.push([this===button,event.currentTarget===button,event.value])
        signals.push(signal)
      },{capture:true})
      const choose=value=>button.dispatchEvent(new s.SelectChangeEvent({value,label:value,optionId:null}))
      choose('SYD')
      choose('PER')
      const current=signals.map(signal=>signal.aborted)
      stop()
      choose('MEL')
      const popup=s.popover(document.querySelector('section'),{target:button})
      popup.show()
      const shown=popup.open
      popup.hide()
      const hidden=!popup.open
      popup.destroy()
      return [seen,current,signals.map(signal=>signal.reason.name),shown,hidden]
    }),[[[true,true,'SYD'],[true,true,'PER']],[true,false],['EventReentry','AbortError'],true,true])
    await standalone.close()
    for(const portal of [false,true]){
      const expected=await run(pinned,portal)
      assert.equal(expected[1][1],'brs')
      assert.equal(expected[3][1],'syd')
      assert.equal(expected.find(r=>r[0]==='select Perth')[1],'per')
      assert.deepEqual(expected.filter(r=>r[0]==='transition').map(r=>[r[3],r[4]]),
        [[false,true],[false,true],[false,false]])
      assert.equal(expected.at(-1)[1],0)
      assert.equal(expected.at(-1).at(-1),0)
      const actual=await run(local,portal)
      for(let i=0;i<expected.length;i++)assert.deepEqual(actual[i],expected[i],(portal?'portal':'inline')+' '+i+' '+expected[i][0])
    }
  }finally{await browser.close()}
})

test('select declarations, native listeners and rejected consumer programs',()=>{
  for(const cwd of [pinned,local,uiOnly]){
    const good=[
      `import * as s from '${pkg(cwd)}/select'`,
      "const settings:s.SelectContextProps={name:'city',defaultLabel:'Choose',defaultValue:null,disabled:false}",
      "const destination:s.SelectPortalProps={container:document.body}",
      "const boundary:s.SelectPopoverContextProps={children:'cities'}",
      "const selection=new s.SelectChangeEvent({value:null,label:'None',optionId:null})",
      "s.onSelectChange<HTMLFormElement>((e,life)=>{e.currentTarget.reset();life.aborted;const value:string|null=e.value},true)",
      "document.body.addEventListener('rmx:select-change',e=>{const change:s.SelectChangeEvent=e})",
      "s.trigger();s.popover();s.list();s.hiddenInput()",
      "s.option({value:'a',textValue:['A','Alternate'],disabled:true,label:'A'})",
      ...cwd===pinned?[]:[
        "const control=s.select(document.body,{container:document.body})",
        "control.update({disabled:true});control.open();control.close();control.destroy()",
        "const stop=s.onSelectChange(document.body,(e,signal)=>{e.optionId;signal.aborted});stop()"
      ]
    ]
    const bad=[
      "const noLabel:s.SelectContextProps={name:'city'}",
      "const invalid:s.SelectContextProps={defaultLabel:'X',defaultValue:123}",
      "const container:s.SelectPortalProps={container:window}",
      "s.hiddenInput({})","s.trigger(1)","s.list('value')","s.popover(42)",
      "s.option({label:'missing value'})","s.option({id:'x',label:'a',value:'a'})",
      "s.onSelectChange((e,s)=>{e.value='other'})","s.onSelectChange(22)",
      "new s.SelectChangeEvent({value:'a'})",
    ]
    const file=join(cwd,'select.mts')
    writeFileSync(file,[...good,...bad].join('\n'))
    const program=ts.createProgram([file],{strict:true,noEmit:true,types:[],module:ts.ModuleKind.NodeNext,
      target:ts.ScriptTarget.ESNext,skipLibCheck:false})
    const diagnostics=ts.getPreEmitDiagnostics(program)
    const lines=[...new Set(diagnostics.map(d=>d.file?.fileName===file?
      d.file.getLineAndCharacterOfPosition(d.start).line:-1))]
    assert.deepEqual(lines,bad.map((_,i)=>i+good.length),pkg(cwd)+' '+diagnostics.filter(d=>d.file?.fileName!==file||
      d.file.getLineAndCharacterOfPosition(d.start).line<good.length).map(d=>ts.flattenDiagnosticMessageText(d.messageText,' ')).join('\n'))
  }
})
