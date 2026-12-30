import {test} from 'node:test'
import assert from 'node:assert/strict'
import {chromium,firefox,webkit,compareServer,compareBrowser,declarations} from './ui-suggestions.mjs'

function autocomplete(component,ui){
  const {createElement:h}=component
  const entries=['Apple','Orange','Pear','Peach','Plum']
  let api,field,clear,popup,refCount=0,options=entries,fallback='',hidden=false
  let querySignal,queryEventSignal,valueEventSignal,remount=false
  const trace=[]
  const reason=signal=>signal?.reason?.name
  const settings={
    defaultValue:'Another',announcement:'Try <fruit>',inlinePreview:true,
    ref(next){refCount++;api=next},
    onHighlightChange(value,reason){trace.push(['highlight',value,reason])},
    onOpenChange(open,reason){trace.push(['open',open,reason])},
    onQueryChange(text,signal){
      trace.push(['query',text,reason(querySignal),signal.aborted])
      querySignal=signal
    },
    onValueChange(value,cause){trace.push(['value',value,cause,field.value,api.value,reason(querySignal)])}
  }
  function changed(event,signal){
    trace.push(['valueEvent',event.value,event.reason,event.currentTarget===field,
      event instanceof ui.AutocompleteValueChangeEvent,reason(valueEventSignal),event.bubbles])
    valueEventSignal=signal
  }
  function searched(event,signal){
    trace.push(['queryEvent',event.query,event.signal===querySignal,event.currentTarget===field,
      event instanceof ui.AutocompleteQueryChangeEvent,reason(queryEventSignal),event.eventPhase])
    queryEventSignal=signal
  }
  function content(){
    return h(ui.PopoverContext,{},h('aside',{mix:ui.popover({placement:'bottom-end',offset:2})},
      h('ul',{mix:ui.list()},options.map(value=>h('li',{key:value+String(remount),
        'data-key':value,...(value==='Peach'?{hidden:true}:{}),
        mix:ui.option({value,disabled:value==='Orange'})},value))),
      h('span',{hidden},fallback)))
  }
  function view(portalled,props={},input={},button={}){
    return h(ui.Context,{...settings,...props},
      h('form',{},h('input',{name:'fruit',style:{width:160},
        mix:[ui.input(),ui.onAutocompleteQueryChange(searched,true),ui.onAutocompleteValueChange(changed)],...input}),
        h('button',{mix:ui.clear(),...button},'clear'),
        portalled?h(ui.Portal,{container:portalled===true?null:portalled},content()):content()))
  }
  function ssr(){
    return [
      view(false),view(true,{defaultValue:''}),view(false,{open:true,value:'Pear',disabled:true}),
      view(false,{defaultOpen:true,inlinePreview:false},{type:'search',defaultValue:'yes',autocomplete:'on',
        'aria-autocomplete':'none',readOnly:true},{tabIndex:0,type:'reset'}),
      h(ui.Context,{},h('input',{mix:ui.input()}),h('button',{mix:ui.clear()})),
      h(ui.PopoverContext,{}),h(ui.Portal,{}),h(ui.Context,{},h('div',{mix:ui.popover()})),
      h('input',{mix:ui.input()}),h('button',{mix:ui.clear()}),h('div',{mix:ui.list()}),
      h('li',{mix:ui.option({value:'Orphan'})}),
      h(ui.Context,{},h(ui.PopoverContext,{},h(ui.Context,{},h('div',{mix:ui.popover()}))))
    ]
  }
  async function interact(portalled){
    const target=document.body.appendChild(document.createElement('main'))
    const destination=document.body.appendChild(document.createElement('div'))
    const root=component.createRoot(target)
    async function tick(){
      for(let i=0;i<4;i++){root.flush();await Promise.resolve()}
    }
    async function settle(){
      await tick()
      for(let i=0;i<3;i++)await new Promise(requestAnimationFrame)
      await tick()
    }
    function render(props,input){
      root.render(view(portalled?destination:false,props,input))
      field=target.querySelector('input')
      clear=target.querySelector('button')
      popup=(portalled?destination:target).querySelector('aside')
    }
    render()
    await settle()
    const list=()=>popup.querySelector('ul')
    const all=()=>[...list().children]
    const option=name=>all().find(n=>n.dataset.key===name)
    const keyOf=id=>id==null?null:all().find(n=>n.id===id)?.dataset.key??'missing'
    const attrs=(node,...names)=>names.map(name=>node.getAttribute(name))
    async function state(name){
      await tick()
      trace.push([name,portalled,api.isOpen,api.value,field.value,keyOf(api.highlightedOptionId),
        keyOf(field.getAttribute('aria-activedescendant')),api.listId===list().id,
        field.getAttribute('aria-controls')===list().id,refCount,document.activeElement===field,
        field.disabled,field.readOnly,clear.hidden,clear.disabled,clear.tabIndex,clear.type,
        ...attrs(field,'aria-expanded','aria-autocomplete','role','autocomplete','type','aria-haspopup','data-popover-side'),
        list().hasAttribute('data-empty'),popup.dataset.state,
        popup.style.getPropertyValue('--autocomplete-input-width')===field.offsetWidth+'px',
        all().map(n=>[n.dataset.key,n.hidden,...attrs(n,'role','aria-disabled','aria-selected','data-highlighted')]),
        target.querySelector('[role=status]')?.textContent,document.querySelectorAll('[aria-owns]').length,
        Array.from(document.querySelectorAll('[data-rmx-focus-guard]'),n=>n.tabIndex)])
    }
    function key(key,init={}){
      const event=new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...init})
      field.dispatchEvent(event)
      trace.push(['key',key,event.defaultPrevented])
    }
    function pointer(node,button){
      const event=new PointerEvent('pointerdown',{button,bubbles:true,cancelable:true})
      node.dispatchEvent(event)
      trace.push(['pointer',button,event.defaultPrevented])
    }
    const text=value=>{field.value=value;field.dispatchEvent(new Event('input',{bubbles:true}))}
    await state('initial')
    field.focus()
    field.click()
    key('ArrowDown',{isComposing:true})
    key('ArrowDown',{keyCode:229})
    for(const modifier of ['shiftKey','altKey','ctrlKey','metaKey'])key('ArrowUp',{[modifier]:true})
    await state('guarded')
    key('ArrowDown')
    await state('first')
    key('ArrowDown')
    await state('preview')
    key('ArrowDown')
    await state('last')
    key('ArrowDown')
    await state('returned')
    key('Enter')
    await state('dismissed')
    key('ArrowUp')
    await state('from-end')
    field.dispatchEvent(new Event('compositionstart'))
    await state('composition')
    field.dispatchEvent(new Event('compositionend'))
    key('Escape')
    await state('escaped')
    await api.open()
    await state('programmatic')
    field.click()
    await state('anchor')
    target.querySelector('[role=status]').click()
    await state('announcement')
    document.body.click()
    await state('outside')
    text('p')
    await state('free')
    text('p')
    text('pe')
    await state('refine')
    key('ArrowDown')
    await state('keyboard')
    option('Pear').dispatchEvent(new MouseEvent('mousemove'))
    await state('pointer-hover')
    option('Pear').dispatchEvent(new MouseEvent('mouseleave'))
    await state('pointer-away')
    pointer(option('Orange'),0)
    option('Orange').click()
    await state('disabled-option')
    pointer(option('Pear'),1)
    pointer(option('Pear'),0)
    option('Pear').click()
    await state('selected')
    text('new')
    await state('typed')
    pointer(clear,0)
    clear.click()
    await state('clear')
    text('filled')
    await state('before-reset')
    field.form.reset()
    await state('reset')
    render({value:'locked',open:true})
    text('free')
    await state('controlled-input')
    field.form.reset()
    await state('controlled-reset')
    render({open:false,value:'locked'})
    await state('reset-feedback')
    render()
    await state('reset-release')
    render({autoHighlight:true,loopHighlight:false,announcement:'Five'})
    text('a')
    await state('auto')
    key('ArrowUp')
    await state('clamped')
    remount=true
    render({autoHighlight:true,loopHighlight:false})
    await state('remount')
    key('Enter')
    await state('commit')
    render({autoHighlight:'always',openOnInputClick:true})
    field.click()
    await state('auto-click')
    key('ArrowUp')
    await state('auto-return')
    text('')
    await state('auto-empty')
    options=[]
    render({autoHighlight:true})
    await state('removed')
    text('next')
    await state('pending')
    options=['Plum','Pear']
    render({autoHighlight:true})
    await state('resolved')
    options=[]
    render()
    await state('empty')
    key('Escape')
    options=entries
    render()
    await state('cancelled')
    options=[]
    hidden=true
    fallback='Loading'
    render()
    text('no')
    await state('hidden-fallback')
    hidden=false
    render()
    await state('fallback')
    field.blur()
    await state('blur')
    fallback=''
    options=entries
    render({open:false,value:'held'})
    field.focus()
    text('trial')
    await state('refused')
    key('ArrowUp')
    render({open:true,value:'accepted'})
    await state('accepted')
    api.close()
    await state('controlled-close')
    render({open:false,value:'accepted'})
    await state('closed')
    await api.open('first')
    render({open:true,value:'accepted'})
    await state('controlled-first')
    render({open:true,value:'replaced'})
    await state('replaced-value')
    render({open:true,value:'replaced',disabled:true})
    await state('disabled')
    text('reject')
    key('ArrowDown')
    await state('blocked')
    render({}, {readOnly:true})
    await state('readonly')
    text('reject')
    await state('blocked-readonly')
    render({inlinePreview:false},{disabled:false,readOnly:false})
    await settle()
    await api.open('last')
    await state('no-preview')
    field.style.width='210px'
    await settle()
    await state('resized')
    key('Enter')
    await state('chosen')
    render({inlinePreview:true,defaultValue:'again'},{disabled:false})
    await api.open('first')
    await state('restored')
    render({}, {disabled:false,readOnly:true})
    key('Enter')
    await state('read-only-blocking')
    render({}, {disabled:false,readOnly:false})
    await state('editable')
    field.focus()
    text('final')
    await state('final')
    root.dispose()
    field.dispatchEvent(new ui.AutocompleteValueChangeEvent({value:'late',reason:'clear'}))
    trace.push(['disposed',reason(querySignal),reason(queryEventSignal),reason(valueEventSignal),
      target.childElementCount,destination.childElementCount])
    target.remove()
    destination.remove()
    return trace
  }
  return {ssr,interact}
}
test('autocomplete SSR labels, access, defaults, live region, portalled content and owner errors',async()=>{
  const result=await compareServer('autocomplete',autocomplete)
  assert.equal(result.length,13)
  assert.match(result[0][0],/role="status"[^>]*>Try &lt;fruit&gt;/)
  assert.doesNotMatch(result[1][0],/<aside/)
  for(const [message,errors] of result.slice(5,7)){
    assert.match(message,/^Error: autocomplete\.(PopoverContext|Portal) requires an autocomplete\.Context ancestor$/)
    assert.deepEqual(errors,[])
  }
  for(const [,errors] of result.slice(7)){
    assert.equal(errors.length,1)
    assert.match(errors[0],/^(Type)?Error:/)
  }
})

function standalone(ui){
  const form=document.body.appendChild(document.createElement('form'))
  form.innerHTML='<input role="combobox"><button data-clear type="button"></button>'+
    '<aside data-popover><ul role="listbox" id="fruit"></ul></aside><div role="status"></div>'
  const control=ui.autocomplete(form)
  const field=form.querySelector('input')
  const results=[]
  const stop=ui.onAutocompleteQueryChange(form,e=>results.push(e.query))
  const release=ui.onAutocompleteValueChange(form,e=>results.push(e.reason))
  for(const value of ['first','second']){
    field.value=value
    field.dispatchEvent(new Event('input',{bubbles:true}))
    stop()
    release()
  }
  control.destroy()
  form.remove()
  return [...results,control.listId,control.value]
}
for(const engine of [chromium,firefox,webkit])test(engine.name()+' autocomplete editing, query lifetime, controlled feedback and portal',async()=>{
  const trace=await compareBrowser(engine,'autocomplete',autocomplete,standalone,
    result=>assert.deepEqual(result,['first','input','fruit','second']),async page=>{
      const field=page.getByRole('combobox',{name:'Fruit'})
      await field.fill('pe',{timeout:3000})
      await page.getByRole('status').filter({hasText:'2 results'}).waitFor({timeout:3000})
      await field.press('ArrowDown')
      assert.equal(await field.inputValue(),'Pear')
      await field.press('Escape')
      assert.equal(await field.inputValue(),'pe')
      await field.press('ArrowUp')
      await field.press('Enter')
      assert.equal(await field.inputValue(),'Peach')
      await page.getByRole('button',{name:'Clear'}).click({timeout:3000})
      assert.equal(await field.inputValue(),'')
    })
  const disposed=trace.filter(row=>row[0]==='disposed')
  assert.equal(disposed.length,2)
  for(const row of disposed)assert.deepEqual(row.slice(1,4),['AbortError','AbortError','AbortError'])
  assert.ok(trace.some(row=>row[0]==='open'&&row[2]==='outside-click'))
  assert.ok(trace.some(row=>row[0]==='query'&&row[2]==='EventReentry'))
  assert.ok(trace.some(row=>row[0]==='preview'&&row[3]==='Another'&&row[4]==='Pear'))
  assert.ok(trace.some(row=>row[0]==='resolved'&&row[2]&&row[5]==='Plum'))
  assert.ok(trace.some(row=>row[0]==='value'&&row[2]==='option-select'&&row.at(-1)==='AbortError'))
})
test('autocomplete types cover controls, reasons, anchor options, host context and event targets',()=>{
  declarations('autocomplete',(full,reference)=>({
    positive:[
      'const auto:ui.AutocompleteAutoHighlight="always"',
      'const cfg:ui.AutocompleteContextProps={autoHighlight:auto,onQueryChange:async(q,s)=>{s.throwIfAborted()},onOpenChange(open,reason){const cause:ui.AutocompleteOpenChangeReason=reason},onHighlightChange(value,reason){const cause:ui.AutocompleteHighlightChangeReason=reason},onValueChange(value,reason){const cause:ui.AutocompleteValueChangeReason=reason}}',
      'const strategy:ui.AutocompleteOpenStrategy="none"',
      'declare const api:ui.AutocompleteHandle',
      'api.open(strategy).then(()=>api.close())',
      'const item:ui.AutocompleteOptionOptions={value:"Apple",disabled:true}',
      'const popup:ui.AutocompletePopoverOptions={placement:"bottom-end",offset:node=>node.offsetWidth}',
      'const surface:ui.AutocompletePopoverContextProps={children:api.value}',
      'const portal:ui.AutocompletePortalProps={container:document.body}',
      'const change=ui.onAutocompleteValueChange<HTMLInputElement>((e,s)=>{e.currentTarget.select();e.value.toUpperCase();s.throwIfAborted()})',
      'const search=ui.onAutocompleteQueryChange<HTMLInputElement>((e,s)=>{e.signal.throwIfAborted();e.query.toUpperCase()},true)',
      'document.body.addEventListener("rmx:autocomplete-query-change",e=>e.query)',
      'document.body.addEventListener("rmx:autocomplete-value-change",e=>e.reason)',
      'ui.input();ui.clear();ui.option(item);ui.list();ui.popover(popup);ui.popover()',
      ...full?[
        'h.context.get(ui.Context).open("first","arrow-key")',
        'h.context.get(ui.PopoverContext).owner.navigate("previous")',
        'const input:MixInput<HTMLInputElement>=[ui.input(),search,change]',
        'const clear:MixInput<HTMLButtonElement>=ui.clear()'
      ]:[],
      ...reference?[]:[
        'ui.autocomplete(document.body,{...cfg,position:popup}).destroy()',
        'ui.onAutocompleteQueryChange(document.body,e=>{e.signal.throwIfAborted()})()'
      ]
    ],
    negative:[
      'api.value="bad"','api.open("up")','ui.option({})',
      'const invalid:ui.AutocompleteContextProps={value:null}',
      'ui.popover({placement:"centre"})','const mode:ui.AutocompleteAutoHighlight="sometimes"',
      'ui.onAutocompleteQueryChange<HTMLDivElement>(e=>{e.currentTarget.select()})',
      'new ui.AutocompleteValueChangeEvent({value:"a",reason:"paste"})',
      ...full?['h.context.get(ui.Context).open("none","pointer")','const wrong:MixInput<HTMLDivElement>=ui.clear()']:[]
    ]
  }))
})
