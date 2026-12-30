import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {buildSync} from 'esbuild'
import ts from 'typescript'
import {chromium,firefox,webkit} from 'playwright'
import {here,local,uiOnly,pinned,pkg,host,requireAt} from './ui-fixture.mjs'

function scenario(component,box){
  const {createElement:h}=component
  const names=['Red','Rose','Blue','Hidden','Grey','Yellow']
  const field=name=>({value:name,label:name,disabled:name==='Grey',
    textValue:name==='Blue'?['Sky','Azure']:undefined})
  const props={value:'Rose',activeValue:'Blue'}
  function view(settings={},order=names,attrs={}){
    return h(box.Context,{...props,...settings},
      h('div',{mix:box.list(),...attrs},order.map(name=>
        h('div',{key:name,hidden:name==='Hidden',mix:box.option(field(name))},name))))
  }
  const ssr=()=>[view(),view({activeValue:null},['Rose'],{role:'menu',tabIndex:4}),
    h('div',{mix:box.option(field('Red'))})]
  async function interact(){
    const trace=[],options=[],scroll=[]
    const container=document.body.appendChild(document.createElement('main'))
    const root=component.createRoot(container)
    let ref,refs=0
    function record(type){
      return (value,item)=>trace.push([type,value,item?.label??null,item===ref.options.find(o=>o.value===value)])
    }
    const state={...props,ref:api=>{ref=api;refs++},onHighlight:record('highlight'),onSelect:record('select')}
    function render(changes={},order){
      Object.assign(state,changes)
      root.render(view(state,order))
      root.flush()
    }
    const snapshot=()=>{
      trace.push(['state',refs,ref.active?.value??null,ref.selected?.value??null,
        ref.options.map(item=>{
          const n=item.node
          if(!options.includes(n))options.push(n)
          return [item.value,item.hidden,item.disabled,item.id===n.id,options.indexOf(n),
            ...['role','aria-disabled','aria-selected','data-highlighted'].map(key=>n.getAttribute(key))]
        })])
    }
    render()
    snapshot()
    const list=container.firstChild
    for(const o of ref.options)o.node.scrollIntoView=init=>scroll.push([o.value,init.block,init.inline])
    const key=(key,init={})=>{
      const event=new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...init})
      list.dispatchEvent(event)
      trace.push(['key',key,event.defaultPrevented])
    }
    list.focus()
    trace.push(['focus',document.activeElement===list,list.tabIndex,list.role])
    for(const k of ['ArrowDown','ArrowUp','Tab','Home','End','Enter',' ','Escape','r','o','Backspace'])key(k)
    key('x',{ctrlKey:true})
    list.blur()
    key('a')
    for(const needle of ['','r','R','b','sky','Azu','zz','grey','hidden']){
      for(const start of [undefined,'Red','Rose',null]){
        trace.push(['match',needle,start,ref.matchSearchText(needle,start)?.value??null])
      }
    }
    for(const item of ref.options){
      const {node,value}=item
      ref.select(value)
      ref.highlight(value)
      for(const event of ['mousemove','mouseleave','click'])node.dispatchEvent(new MouseEvent(event,{bubbles:event!=='mouseleave'}))
    }
    ref.select('unknown')
    ref.highlight(null)
    for(const activeValue of ['Red','Yellow','Grey','Hidden',null]){
      render({activeValue,value:'Blue'})
      ref.navigateFirst();ref.navigateLast();ref.navigatePrevious();ref.navigateNext()
      ref.selectActive();ref.scrollActiveOptionIntoView();ref.highlightSearchMatch('sky')
    }
    const old=ref.options
    render({activeValue:'Red'},['Yellow','Red','Grey','Blue'])
    snapshot()
    trace.push(['new options',ref.options!==old,ref.active!==old[0]])
    const removed=old[1].node
    removed.click()
    const red=ref.active
    red.node.hidden=true
    ref.selectActive()
    ref.navigateNext()
    red.node.hidden=false
    ref.selectActive()
    red.node.remove()
    ref.selectActive()
    ref.navigatePrevious()
    trace.push(['scroll',scroll])
    root.dispose()
    const length=trace.length
    list.dispatchEvent(new KeyboardEvent('keydown',{key:'Home'}))
    ref.selectActive()
    trace.push(['dispose',container.childElementCount,trace.length===length])
    return trace
  }
  return {ssr,interact}
}

test('installed listbox exports, server markup and absent context errors',async()=>{
  async function render(cwd){
    const require=requireAt(cwd)
    const box=require(pkg(cwd)+'/listbox')
    const {renderToString}=require(host(cwd)+'/server')
    const {ssr}=scenario(require(host(cwd)),box)
    const result=[],log=console.error
    try{
      console.error=error=>result.push(String(error))
      for(const vnode of ssr()) result.push((await renderToString(vnode)).replace(/\bs[a-f\d]{8}\b/g,'generated'))
    }finally{console.error=log}
    return result
  }
  const expected=await render(pinned)
  assert.match(expected[0],/role="listbox"/)
  assert.match(expected[1],/role="menu"/)
  assert.ok(expected.some(value=>value.includes('TypeError')))
  assert.deepEqual(await render(local),expected)
})

for(const engine of [chromium,firefox,webkit]) test(engine.name()+' listbox registration, commands, typing and detached nodes',async()=>{
  const browser=await engine.launch()
  try{
    async function run(cwd){
      const page=await browser.newPage(),errors=[]
      page.on('pageerror',e=>errors.push(e.message))
      await page.route('https://lists.invalid/',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><body></body>'}))
      await page.goto('https://lists.invalid/')
      const contents='import * as component from "'+host(cwd)+'";import * as box from "'+pkg(cwd)+'/listbox";globalThis.run=('+scenario+')(component,box).interact'
      const bundle=buildSync({absWorkingDir:cwd,bundle:true,write:false,platform:'browser',stdin:{resolveDir:cwd,contents}})
      await page.addScriptTag({content:bundle.outputFiles[0].text})
      const rows=await page.evaluate(()=>globalThis.run())
      await page.close()
      assert.deepEqual(errors,[])
      return rows
    }
    const expected=await run(pinned)
    assert.ok(expected.length>90)
    console.log(engine.name(), expected.length, 'listbox steps')
    assert.ok(expected.some(r=>r[0]==='match'&&r[1]==='sky'&&r[3]==='Blue'))
    assert.deepEqual(expected.at(-1),['dispose',0,true])
    assert.ok(expected.every(r=>r[0]!=='select'||!['Hidden','Grey'].includes(r[1])))
    const actual=await run(local)
    for(let i=0;i<Math.max(expected.length,actual.length);i++)assert.deepEqual(actual[i],expected[i],'step '+i)
    // Check the exact manual snippet with genuine key events. The callback
    // schedules a component render on each highlight and selection.
    const page=await browser.newPage()
    await page.setContent('<main></main>')
    const contents=readFileSync(join(here,'listbox_example.mjs'),'utf8')
    const script=buildSync({absWorkingDir:local,bundle:true,write:false,platform:'browser',
      stdin:{resolveDir:local,contents}}).outputFiles[0].text
    await page.addScriptTag({content:script})
    const box=page.getByRole('listbox')
    await box.focus({timeout:3000})
    for(const [key,city] of [['ArrowDown','Sydney'],['d','Darwin'],['ArrowDown','Sydney']]){
      await page.keyboard.press(key)
      const item=page.getByRole('option',{name:city})
      await item.and(page.locator('[data-highlighted=true]')).waitFor({timeout:3000})
      await page.keyboard.press('Enter')
      await item.and(page.locator('[aria-selected=true]')).waitFor({timeout:3000})
      assert.equal(await page.locator('output').textContent(),city)
    }
    await page.close()
  }finally{await browser.close()}
})

test('listbox type contract in a combined and standalone installation',()=>{
  for(const cwd of [pinned,local,uiOnly]){
    const lines=['import * as l from "'+pkg(cwd)+'/listbox"',
      'declare const ref:l.ListboxRef',
      'declare const ctx:l.ListboxContext',
      'const config:l.ListboxProviderProps={value:null,activeValue:"a",onSelect(v,o){o?.node.focus()},onHighlight(v){v?.toLowerCase()},ref(r){r.highlight(null)}}',
      'const option:l.ListboxOption={id:"id",label:"A",value:"a",textValue:["A","B"]}',
      'const selected:l.ListboxRegisteredOption|undefined=ref.selected',
      'const name:l.ListboxValue=ref.matchSearchText("a")?.value??null',
      'ctx.navigate("next");ref.navigatePrevious();l.list();l.option(option)']
    const bad=['ref.highlight(true)','ctx.navigate("up")','l.option({value:"a"})','ref.options.push(option)',
      'l.option({value:"a",label:"A",disabled:"no"})','ref.matchSearchText(1)']
    const file=join(cwd,'list.mts')
    writeFileSync(file,[...lines,...bad].join('\n'))
    const program=ts.createProgram([file],{strict:true,noEmit:true,types:[],module:ts.ModuleKind.NodeNext,
      target:ts.ScriptTarget.ESNext,skipLibCheck:cwd===pinned})
    assert.deepEqual(ts.getPreEmitDiagnostics(program).map(d=>{
      assert.equal(d.file?.fileName,file,ts.flattenDiagnosticMessageText(d.messageText,' '))
      return d.file.getLineAndCharacterOfPosition(d.start).line
    }),bad.map((_,i)=>lines.length+i))
  }
})
