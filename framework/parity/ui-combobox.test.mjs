import {test} from 'node:test'
import assert from 'node:assert/strict'
import {chromium,firefox,webkit,compareServer,compareBrowser,declarations} from './ui-suggestions.mjs'

function combobox(component,ui){
  const {createElement:h}=component
  const entries=[
    {value:'SYD',label:'Sydney',searchValue:['Sydney','Kingsford','SYD']},
    {value:'NEW',label:'Newcastle',disabled:true},
    {value:'PER',label:'Perth'},
    {value:'PEN',label:'Penrith'},
    {value:'WOL',label:'Wollongong'},
    {value:'MEL',label:'Melbourne'}
  ]
  let api,field,hidden,popup,refs=0,options=entries,signal
  const trace=[]
  function change(event,next){
    trace.push(['change',event.value,event.label,event.optionId===null?null:
      popup.querySelector('#'+CSS.escape(event.optionId))?.dataset.key,
      event.currentTarget===field,event instanceof ui.ComboboxChangeEvent,
      event.eventPhase,signal?.aborted,field.value,hidden.value])
    signal=next
  }
  const settings={name:'city',defaultValue:'PER',ref:value=>{refs++;api=value}}
  function content(){
    return h(ui.PopoverContext,{},h('aside',{mix:ui.popover()},
      h('ul',{mix:ui.list()},options.map(entry=>h('li',{key:entry.value,
        'data-key':entry.value,...(entry.value==='WOL'?{hidden:true}:{}),mix:ui.option(entry)},entry.label))),
      h('button',{id:'extra'},'Info')))
  }
  function view(portalled,props={},input={}){
    return h(ui.Context,{...settings,...props},
      h('form',{},h('input',{style:{width:173},mix:[ui.input(),ui.onComboboxChange(change,true)],...input}),
        h('input',{mix:ui.hiddenInput()}),
        portalled?h(ui.Portal,{container:portalled===true?null:portalled},content()):content()))
  }
  function ssr(){
    return [
      view(false),view(true),view(false,{disabled:true},{type:'search',role:'searchbox',autocomplete:'on'}),
      view(false,{defaultValue:null,name:'cities'},{'aria-controls':'override'}),
      h(ui.PopoverContext,{}),h(ui.Portal,{}),
      h(ui.Context,{},h('div',{mix:ui.popover()})),
      h('input',{mix:ui.input()}),h('input',{mix:ui.hiddenInput()}),h('div',{mix:ui.list()}),
      h('li',{mix:ui.option(entries[0])}),
      h(ui.Context,{},h(ui.PopoverContext,{},h(ui.Context,{},h('div',{mix:ui.popover()}))))
    ]
  }
  async function interact(portalled){
    const target=document.body.appendChild(document.createElement('main'))
    const destination=document.body.appendChild(document.createElement('div'))
    const root=component.createRoot(target)
    const tick=async()=>{
      root.flush()
      await Promise.resolve()
      root.flush()
      await Promise.resolve()
      root.flush()
    }
    const settle=async()=>{
      await tick()
      for(let i=0;i<3;i++)await new Promise(requestAnimationFrame)
      await tick()
    }
    function render(props){
      root.render(view(portalled?destination:false,props))
      field=target.querySelector('input')
      hidden=target.querySelector('[type=hidden]')
      popup=(portalled?destination:target).querySelector('aside')
    }
    render()
    await settle()
    const list=()=>popup.querySelector('ul')
    const all=()=>[...list().children]
    const keyOf=id=>id==null?null:all().find(n=>n.id===id)?.dataset.key??'missing'
    const attrs=(node,...names)=>names.map(name=>node.getAttribute(name))
    async function state(name){
      await tick()
      trace.push([name,portalled,refs,api.isOpen,api.inputText,api.value,api.label,keyOf(api.activeOptionId),
        field.value,hidden.value,hidden.name,field.disabled,hidden.disabled,document.activeElement===field,
        field.selectionStart,field.selectionEnd,api.id===list().id,field.getAttribute('aria-controls')===list().id,
        keyOf(field.getAttribute('aria-activedescendant')),...attrs(field,'aria-expanded','aria-autocomplete',
          'aria-haspopup','autocomplete','type','role','data-surface-visible'),
        ...attrs(popup,'data-show-reason','data-state'),popup.style.minWidth===field.offsetWidth+'px',
        all().map(n=>[n.dataset.key,n.hidden,...attrs(n,'role','aria-disabled','aria-selected','data-highlighted')]),
        Array.from(document.querySelectorAll('[data-rmx-focus-guard]'),n=>n.tabIndex),
        document.querySelectorAll('[aria-owns]').length,popup.querySelector('button').tabIndex])
    }
    const key=(key,init={})=>{
      const event=new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...init})
      field.dispatchEvent(event)
      trace.push(['key',key,event.defaultPrevented])
    }
    const text=value=>{field.value=value;field.dispatchEvent(new Event('input',{bubbles:true}))}
    await state('initial')
    field.focus()
    key('ArrowDown',{isComposing:true})
    key('Enter',{keyCode:229})
    field.click()
    await state('click')
    key('ArrowDown')
    await state('next')
    key('Enter')
    await state('selected')
    await settle()
    await state('settled')
    text('ki')
    await state('alias')
    key('ArrowDown')
    await state('matching')
    key('Enter')
    await settle()
    await state('committed')
    text('New')
    await state('disabled match')
    key('ArrowDown')
    key('Enter')
    await state('disabled enter')
    key('Escape')
    await settle()
    await state('cancel')
    text('xyz')
    await state('missing')
    key('ArrowUp')
    await state('last')
    api.close()
    await tick()
    popup.dispatchEvent(new TransitionEvent('transitionrun'))
    await settle()
    await state('pending transition')
    await api.open('first')
    popup.dispatchEvent(new TransitionEvent('transitioncancel'))
    await settle()
    await state('reopened')
    text('Pe')
    await state('prefix')
    text('')
    await state('empty')
    text('sYd')
    await state('exact')
    field.blur()
    await settle()
    await state('blur')
    field.focus()
    key('ArrowDown')
    await state('exact open')
    key('Escape')
    await settle()
    await state('exact escape')
    for(const strategy of ['first','last','selected','selected-or-none']){
      await api.open(strategy)
      await state(strategy)
      api.close()
      await settle()
    }
    text('p')
    await tick()
    const pen=all().find(n=>n.dataset.key==='PEN')
    pen.dispatchEvent(new MouseEvent('mousemove',{bubbles:true}))
    await state('hover')
    for(const button of [0,2]){
      const e=new PointerEvent('pointerdown',{button,bubbles:true,cancelable:true})
      pen.dispatchEvent(e)
      trace.push(['pointer',button,e.defaultPrevented])
    }
    pen.click()
    await settle()
    await state('clicked')
    options=[...entries].reverse().map(x=>x.value==='PEN'?{...x,label:'New Penrith'}:x)
    render({name:'alternate',defaultValue:'MEL'})
    await state('reorder')
    render({disabled:true})
    await api.open('first')
    await state('disabled')
    options=[]
    render()
    await api.open()
    await state('none')
    options=entries
    render()
    await api.open()
    await state('present')
    root.dispose()
    field.dispatchEvent(new ui.ComboboxChangeEvent({value:null,optionId:null,label:null}))
    trace.push(['disposed',signal?.aborted,target.childElementCount,destination.childElementCount])
    target.remove()
    destination.remove()
    return trace
  }
  return {ssr,interact}
}

test('combobox server defaults, overrides, ownership failures and portalled markup',async()=>{
  const expected=await compareServer('combobox',combobox)
  assert.equal(expected.length,12)
  assert.match(expected[0][0],/name="city" type="hidden" value="PER"/)
  assert.doesNotMatch(expected[1][0],/<aside/)
  assert.ok(expected.filter(([,errors])=>errors.length>0).length>=6)
})
function standalone(ui){
  const node=document.body.appendChild(document.createElement('form'))
  node.innerHTML='<input role="combobox"><input type="hidden"><aside data-popover><ul role="listbox" id="cities"></ul></aside>'
  const control=ui.combobox(node)
  let log=''
  const stop=ui.onComboboxChange(node,e=>{log+=e.label})
  const event=new ui.ComboboxChangeEvent({label:'City',value:'1',optionId:'x'})
  node.dispatchEvent(event)
  stop()
  node.dispatchEvent(event)
  control.destroy()
  node.remove()
  return [log,control.id,control.value]
}
for(const engine of [chromium,firefox,webkit])test(engine.name()+' combobox selection, hidden field timing and virtual portal',async()=>{
  const trace=await compareBrowser(engine,'combobox',combobox,standalone,
    result=>assert.deepEqual(result,['City','cities',null]),async page=>{
      const input=page.getByRole('combobox',{name:'City'})
      await input.fill('King',{timeout:3000})
      await input.press('ArrowDown')
      await input.press('Enter')
      assert.equal(await input.inputValue(),'Sydney')
      assert.equal(await page.locator('[name=city]').inputValue(),'SYD')
    })
  assert.equal(trace.filter(x=>x[0]==='disposed').length,2)
  assert.ok(trace.some(row=>row[0]==='change'&&row[1]==='PEN'&&row.at(-1)==='PEN'))
  assert.ok(trace.some(row=>row[0]==='change'&&row[1]===null))
})
test('combobox declarations preserve option aliases, handles, event targets and host constraints',()=>{
  declarations('combobox',(full,reference)=>({
    positive:[
      'const item:ui.ComboboxOptionOptions={label:"Sydney",value:"SYD",searchValue:["Sydney","Kingsford"]}',
      'const open:ui.ComboboxOpenStrategy="selected-or-none"',
      'const context:ui.ComboboxContextProps={defaultValue:null,name:"city",ref(api){api.open(open).then(()=>api.close())}}',
      'declare const api:ui.ComboboxHandle',
      'const event=new ui.ComboboxChangeEvent({label:api.label,value:api.value,optionId:api.activeOptionId})',
      'const surface:ui.ComboboxPopoverContextProps={children:event.label}',
      'const move:ui.ComboboxPortalProps={container:document.body}',
      'const change=ui.onComboboxChange<HTMLInputElement>((e,s)=>{e.currentTarget.select();e.optionId?.toUpperCase();s.throwIfAborted()},true)',
      'document.body.addEventListener("rmx:combobox-change",e=>e.value?.length)',
      'ui.input();ui.hiddenInput();ui.list();ui.option(item);ui.popover()',
      ...full?[
        'h.context.get(ui.Context).openFromArrow("first")',
        'h.context.get(ui.PopoverContext).owner.navigateNext()',
        'const input:MixInput<HTMLInputElement>=[ui.input(),change]',
        'const option:MixInput<HTMLLIElement>=ui.option(item)'
      ]:[],
      ...reference?[]:[
        'ui.combobox(document.body,{ref:api=>api.close()}).destroy()',
        'ui.onComboboxChange(document.body,(e,s)=>{e.label?.toUpperCase();s.aborted})()'
      ]
    ],
    negative:[
      'api.value="bad"','api.open("invalid")','event.optionId=null','ui.option({label:"Missing"})',
      'ui.option({...item,searchValue:[1]})','ui.onComboboxChange<HTMLDivElement>(e=>{e.currentTarget.checked})',
      'const wrong:ui.ComboboxPortalProps={container:document}','const invalid:ui.ComboboxContextProps={defaultValue:1}',
      ...full?['h.context.get(ui.Context).openFromArrow("selected")','const bad:MixInput<HTMLButtonElement>=ui.input()']:[]
    ]
  }))
})
