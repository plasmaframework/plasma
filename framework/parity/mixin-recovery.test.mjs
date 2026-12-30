import assert from 'node:assert/strict'
import {test} from 'node:test'
import {buildSync} from 'esbuild'
import {chromium,firefox,webkit} from 'playwright'
import {local,pinned,host} from './ui-fixture.mjs'

async function exercise({createRoot,createElement:h,createMixin,on}){
  const results={}
  for(const mode of ['local','together','swap setup','swap render','move','hide','retry in handler',
    'setup update','failed task','swap later','move on failure','repeat','removed']){
    const box=document.body.appendChild(document.createElement('main'))
    const root=createRoot(box)
    const rows=results[mode]=[],events=[],errors=[],actions=new Map(),signals=[]
    const state={a:0,b:0}
    let first,old,bad=false,swap=false,version='blue'
    const mark=label=>events.push(label)
    const enqueue=(key,kind)=>{
      const update=actions.get(key)
      const job=update()
      mark([key,kind,job===old,update()===job])
      job.then(signal=>mark([key,'resolved '+kind,signal.aborted]))
      return job
    }
    root.addEventListener('error',e=>{
      errors.push(e.error.message)
      if(mode==='retry in handler'&&errors.length===1){
        bad=false
        state.a=2
        enqueue('a','handler')
      }
    })
    const leaf=label=>createMixin(handle=>{
      const signal=handle.signal,id=signals.push(signal)
      const who=handle.context.get(Scope)
      mark([id,'setup',label,who])
      signal.addEventListener('abort',()=>mark([id,'abort']))
      if(mode==='setup update')handle.update().then(signal=>mark([id,'initial',signal.aborted]))
      if(label==='new'&&bad&&mode==='swap setup')throw Error('setup failed')
      for(const event of ['insert','beforeUpdate','commit','remove']){
        handle.addEventListener(event,()=>mark([id,event,handle.context.get(Scope)]))
      }
      return key=>{
        const ctx=handle.context.get(Scope)
        const title=ctx+' '+key+state[key]
        mark([id,'render',title])
        if(mode==='failed task')handle.queueTask((node,life)=>mark([id,'task',node.title,life.aborted]))
        if(bad&&key==='a'&&mode!=='swap later')throw Error('paint failed')
        return h(handle.element,{title,mix:on('click',()=>mark(['click',title]))})
      }
    })
    const late=createMixin(handle=>{
      handle.addEventListener('insert',()=>mark('late inserted'))
      return key=>{if(key==='a'&&bad)throw Error('later failure')}
    })
    const original=leaf('old'),replacement=leaf('new')
    const parent=createMixin(handle=>{
      return key=>{
        actions.set(key,handle.update)
        return [(key==='a'&&swap?replacement:original)(key),mode==='swap later'&&late(key)]
      }
    })
    function Scope(handle){
      return ()=>{
        handle.context.set(handle.props.name)
        return handle.props.children
      }
    }
    function draw(order){
      root.render(h(Scope,{name:'outer'},h(Scope,{name:version},h('section',{},
        order.map(key=>h('button',{key,mix:parent(key)},key))
      ))))
      root.flush()
    }
    async function record(step){
      await Promise.resolve()
      root.flush()
      await Promise.resolve()
      const buttons=[...box.querySelectorAll('button')]
      for(const b of buttons)b.click()
      rows.push([step,buttons.map(b=>[b.textContent,b.title,first===b]),events.splice(0),errors.splice(0),signals.map(s=>s.aborted)])
    }
    draw(['a','b'])
    first=box.querySelector('button')
    await record('initial')
    state.a=1
    state.b=1
    bad=true
    swap=mode.startsWith('swap')
    if(mode==='move on failure'){version='red';draw(['b','a'])}
    else old=enqueue('a','failed')
    if(mode==='together')enqueue('b','other')
    root.flush()
    await record('failed')
    if(mode==='repeat'){
      enqueue('a','again')
      root.flush()
      await record('again')
    }
    bad=false
    state.a=2
    if(mode==='move'||mode==='hide'||mode==='move on failure'){
      version='orange'
      draw(mode==='hide'?['b']:['b','a'])
      await record('moved')
    }
    if(mode==='removed')draw(['b'])
    if(mode!=='hide')enqueue('a','retry')
    root.flush()
    await record('retried')
    root.dispose()
    await record('end')
    box.remove()
  }
  const box=document.body.appendChild(document.createElement('main'))
  const root=createRoot(box)
  const choices=results.choices=[]
  let refresh,choice='a'
  const select=createMixin(handle=>{
    refresh=handle.update
    return ()=>{
      if(choice==='missing')throw Error('missing choice')
      return h(handle.element,{value:choice})
    }
  })
  root.addEventListener('error',event=>choices.push(event.error.message))
  root.render(h('select',{mix:select()},h('option',{value:'a'},'One'),h('option',{value:'b'},'Two')))
  const field=box.querySelector('select')
  for(choice of ['missing','b','a']){
    refresh()
    root.flush()
    choices.push(field.value)
    field.value=field.value==='b'?'a':'b'
    field.dispatchEvent(new Event('change',{bubbles:true}))
    await Promise.resolve()
    choices.push(field.value)
  }
  root.dispose()
  box.remove()
  return results
}

for(const engine of [chromium,firefox,webkit])test(engine.name()+' mixin recovery after a failed host update',async()=>{
  const browser=await engine.launch()
  try{
    async function run(cwd){
      const page=await browser.newPage(),errors=[]
      page.on('pageerror',e=>errors.push(e.message))
      const contents='import * as api from "'+host(cwd)+'";globalThis.run=()=>('+exercise+')(api)'
      const script=buildSync({absWorkingDir:cwd,platform:'browser',bundle:true,write:false,
        stdin:{resolveDir:cwd,contents}}).outputFiles[0].text
      await page.addScriptTag({content:script})
      const result=await page.evaluate(()=>globalThis.run())
      await page.close()
      assert.deepEqual(errors,[])
      return result
    }
    const expected=await run(pinned),actual=await run(local)
    assert.deepEqual(expected.local[1][3],['paint failed'])
    assert.deepEqual(expected.local[2][2][0],['a','retry',false,true])
    assert.deepEqual(expected.local[2][1][0],['a','blue a2',true])
    assert.deepEqual(expected.together[1][1],[['a','blue a0',true],['b','blue b1',false]])
    assert.deepEqual(expected['swap setup'][1][4],[false,false,true])
    assert.deepEqual(expected['swap render'][1][4],[true,false,false])
    assert.ok(expected['swap later'][1][2].some(row=>row[1]==='insert'))
    assert.deepEqual(expected['move on failure'][1][1],[['a','blue a0',true],['b','red b1',false]])
    assert.deepEqual(expected['move on failure'][2][1],[['b','orange b1',false],['a','orange a2',true]])
    assert.equal(expected['retry in handler'][1][1][0][1],'blue a2')
    assert.equal(expected.repeat[2][3][0],'paint failed')
    assert.deepEqual(expected.choices,['missing choice','a','a','b','b','a','a'])
    for(const [mode,rows] of Object.entries(expected)){
      if(mode!=='choices')assert.ok(rows.at(-1)[4].every(Boolean),mode+' disposed')
      assert.deepEqual(actual[mode],rows,mode)
    }
    assert.deepEqual(Object.keys(actual),Object.keys(expected))
  }finally{await browser.close()}
})
