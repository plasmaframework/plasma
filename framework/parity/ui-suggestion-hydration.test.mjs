import assert from 'node:assert/strict'
import {test} from 'node:test'
import {chromium,firefox,webkit,installPage} from './ui-suggestions.mjs'
import {pinned,local,uiOnly,host,pkg,requireAt} from './ui-fixture.mjs'

function scenario({createElement:h,createRoot},ui){
  const combo=!!ui.hiddenInput
  const options=['Sydney','Perth','Darwin']
  const view=(portal,disabled)=>{
    const content=h(ui.PopoverContext,{},h('aside',{mix:ui.popover()},
      h('ul',{mix:ui.list()},options.map(value=>h('li',{key:value,
        mix:ui.option(combo?{value,label:value}:{value})},value)))))
    return h(ui.Context,{defaultValue:'Sydney',name:'city',disabled},
      h('form',{},h('input',{name:'label',mix:ui.input()}),
        combo?h('input',{mix:ui.hiddenInput()}):h('button',{mix:ui.clear()},'Clear'),
        portal?h(ui.Portal,{},content):content))
  }
  const cases=[
    [false,false],[true,false],[false,true],[true,true]
  ]
  const server=()=>cases.map(args=>view(...args))
  async function hydrate(markup){
    const result=[]
    for(const [index,[portalled,disabled]] of cases.entries())for(const edited of [false,true]){
      const container=document.body.appendChild(document.createElement('main'))
      const doc=new DOMParser().parseFromString(markup[index],'text/html')
      container.append(...doc.body.childNodes)
      const initial=container.querySelector('input')
      const surface=container.querySelector('aside')
      const form=initial.form
      if(edited){
        initial.focus()
        initial.value='Darwin'
        initial.setSelectionRange(1,2)
      }
      const root=createRoot(container)
      root.render(view(portalled,disabled))
      const state=label=>{
        const field=container.querySelector('input')
        const list=document.querySelector('[role=listbox]')
        const descendant=field.getAttribute('aria-activedescendant')
        result.push([label,portalled,disabled,edited,initial===field,form===field.form,field.value,field.defaultValue,
          field.disabled,field.selectionStart,field.selectionEnd,document.activeElement===field,
          [...new FormData(field.form)],!!list,surface===list?.parentNode,container.contains(list),
          field.getAttribute('aria-expanded'),field.getAttribute('aria-controls')===list?.id,
          descendant&&document.getElementById(descendant)?.textContent,
          document.querySelectorAll('[aria-owns]').length])
      }
      async function tick(){
        for(let i=0;i<4;i++){root.flush();await Promise.resolve()}
      }
      state('sync')
      await tick()
      state('bound')
      if(!disabled){
        for(const key of ['ArrowDown','Enter']){
          initial.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}))
          await tick()
          state(key)
        }
      }
      root.dispose()
      container.remove()
      result.push(['disposed',document.querySelectorAll('aside').length])
    }
    return result
  }
  return {server,hydrate}
}
for(const engine of [chromium,firefox,webkit])test(engine.name()+' suggestion hydration preserves node and field semantics for prior edits',async()=>{
  const browser=await engine.launch()
  try{
    for(const name of ['combobox','autocomplete']){
      async function run(cwd){
        const renderer=cwd===pinned?pinned:local
        const require=requireAt(renderer)
        const {renderToString}=require(host(renderer)+'/server')
        const trees=scenario(require(host(renderer)),requireAt(cwd)(pkg(cwd)+'/'+name)).server()
        const markup=await Promise.all(trees.map(tree=>renderToString(tree)))
        const page=await browser.newPage()
        const errors=[]
        page.on('pageerror',e=>errors.push(e.message))
        await installPage(page,cwd,name,`globalThis.exercise=(${scenario})(component,ui).hydrate`)
        const trace=await page.evaluate(html=>globalThis.exercise(html),markup)
        await page.close()
        assert.deepEqual(errors,[])
        return trace
      }
      const expected=await run(pinned)
      for(const cwd of [local,uiOnly]){
        const actual=await run(cwd)
        assert.equal(actual.length,expected.length)
        for(const [i,row] of expected.entries())assert.deepEqual(actual[i],row,name+' row '+i)
      }
      assert.equal(expected.filter(row=>row[0]==='bound').length,8)
      assert.equal(expected.filter(row=>row[0]==='disposed'&&row[1]===0).length,8)
    }
  }finally{await browser.close()}
})
