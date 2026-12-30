// A task belongs to the host scheduler, even if its descriptor subsequently
// throws or is replaced. Check the task/commit order without a UI component.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'
import {chromium,firefox,webkit} from 'playwright'
import {local,pinned,host} from './ui-fixture.mjs'

async function scenario({createRoot,createElement:h,createMixin}){
  const rows=[]
  for(const failure of ['setup','render','update','none']){
    const main=document.body.appendChild(document.createElement('main'))
    const root=createRoot(main),log=[]
    const mark=phase=>(node,signal)=>log.push([phase,node.localName,node.isConnected,signal.aborted])
    let queue
    const descriptor=createMixin(handle=>{
      queue=handle.queueTask
      queue(mark('setup'))
      if(failure==='setup')throw Error('setup failed')
      handle.addEventListener('insert',()=>{
        log.push(['insert'])
        queue(mark('after insert'))
      })
      return version=>{
        queue(mark('render '+version))
        if(failure==='render'||failure==='update'&&version===2)throw Error('render failed')
      }
    })
    root.addEventListener('error',event=>log.push(['error',event.error.message]))
    root.render(h('span',{mix:descriptor(1)}));root.flush()
    rows.push([failure,'mount',...log.splice(0)])
    if(failure==='none'||failure==='update'){
      queue(mark('later'))
      await Promise.resolve()
      root.flush()
      rows.push([failure,'later',...log.splice(0)])
      root.render(h('span',{mix:descriptor(2)}));root.flush()
      rows.push([failure,'update',...log.splice(0)])
      queue(mark('before disposal'))
      root.render(null);root.flush()
      rows.push([failure,'remove',...log.splice(0)])
    }
    root.dispose()
    main.remove()
  }
  for(const position of ['sibling','child','descriptor','provider','nested']){
    const main=document.body.appendChild(document.createElement('main'))
    const root=createRoot(main),log=[]
    const observe=createMixin(handle=>{
      handle.queueTask((node,signal)=>log.push(['task',node.localName,node.isConnected,signal.aborted]))
      handle.addEventListener('insert',()=>log.push(['insert']))
    })
    const fail=createMixin(()=>{throw Error('later failure')})
    const bad=h('em',{mix:fail()})
    const node=h('span',{mix:position==='descriptor'?[observe(),fail()]:observe()},
      position==='child'?bad:'')
    root.addEventListener('error',event=>log.push(['error',event.error.message]))
    const Wrapper=()=>()=>[node,bad]
    root.render(position==='sibling'?[node,bad]:position==='provider'?h(Wrapper,{}):
      position==='nested'?h('div',{},node,bad):node)
    root.flush()
    const html=main.innerHTML
    root.dispose()
    rows.push([position,...log,html,main.innerHTML])
    main.remove()
  }
  return rows
}
// A sibling may finish attaching before the provider's first render fails.
// Its mixin must still be able to read both contexts in insert and queueTask.
function prefixes({createRoot,createElement:h,createMixin,Portal}){
  const cases={}
  for(const mode of ['direct','host','portal','nested portal','child','mounted','mixin','retry','redraw','immediate','success']){
    const main=document.body.appendChild(document.createElement('main'))
    const outlet=document.body.appendChild(document.createElement('aside'))
    const root=createRoot(main),events=[],providers=[],controls=[]
    const observe=createMixin(handle=>{
      const context=()=>[handle.context.get(Outer)??null,handle.context.get(Inner)??null]
      controls.push({signal:handle.signal,context})
      for(const stage of ['insert','beforeRemove','remove']){
        handle.addEventListener(stage,e=>events.push([stage,e.node?.isConnected??null,...context()]))
      }
      handle.queueTask(node=>events.push(['task',node.isConnected,...context()]))
    })
    const fail=createMixin(()=>{throw Error('failed')})
    function Bad(handle){
      providers.push(handle.signal)
      throw Error('failed')
    }
    function Outer(handle){
      providers.push(handle.signal)
      handle.context.set('outer')
      return ()=>h(Inner,{bad:handle.props.bad})
    }
    function Inner(handle){
      providers.push(handle.signal)
      handle.context.set('inner')
      return ()=>{
        const bad=!handle.props.bad?null:mode==='mixin'?h('em',{mix:fail()}):h(Bad,{})
        const node=h('span',{mix:observe()},mode==='child'?bad:'ok')
        if(mode==='child')return node
        if(mode==='host')return h('div',{},node,bad)
        if(mode==='portal')return h(Portal,{container:outlet},node,bad)
        if(mode==='nested portal')return h(Portal,{container:outlet},h('div',{mix:observe()},node),bad)
        return [node,bad]
      }
    }
    root.addEventListener('error',e=>events.push(['error',e.error.message]))
    function snap(){
      return {html:main.innerHTML,outlet:outlet.innerHTML,events:events.splice(0),
        providers:providers.map(s=>s.aborted),controls:controls.map(h=>[h.signal.aborted,...h.context()])}
    }
    let current,bad
    function Replace(handle){
      current=handle
      return ()=>bad===undefined?h('i',{},'old'):h(Outer,{bad})
    }
    if(mode==='mounted')root.render(h('i',{},'old'))
    if(mode==='immediate')root.addEventListener('error',()=>root.dispose())
    if(mode==='redraw'){
      root.render(h(Replace,{}));root.flush()
      bad=true;void current.update()
    }else root.render(h(Outer,{bad:mode!=='success'}))
    root.flush()
    const mounted=snap()
    if(mode==='retry'){root.render(h(Outer,{bad:false}));root.flush()}
    if(mode==='redraw'){bad=false;void current.update();root.flush()}
    root.dispose()
    cases[mode]=[mounted,snap()]
    main.remove();outlet.remove()
  }
  return cases
}

function comparePrefixes(actual,expected){
  assert.deepEqual(actual.success,expected.success)
  const lookup=['outer','inner']
  const detached=[true,null,null]
  const cleanup=[['beforeRemove',null,...lookup],['remove',null,null,null]]
  for(const [mode,[reference,end]] of Object.entries(expected)){
    if(mode==='success')continue
    const [mounted,disposed]=actual[mode]
    assert.ok(reference.providers.every(aborted=>!aborted),mode)
    assert.ok(reference.events.some(e=>e[0]==='error'&&e[1]==='failed'),mode)
    // Plasma aborts uncommitted providers immediately. The pinned host can
    // leak these handles and orphaned controls, even after root.dispose().
    const immediate=mode==='immediate'
    const released=immediate||mode==='child'||mode.endsWith('portal')
    assert.deepEqual(mounted,{...reference,providers:reference.providers.map(()=>true),
      html:immediate?'':reference.html,events:immediate?[...reference.events,...cleanup]:reference.events,
      controls:released?reference.controls.map(()=>detached):[[false,...lookup]]},mode)
    if(mode==='retry'||mode==='redraw'){
      assert.deepEqual(end.controls,[[false,...lookup],detached])
      assert.deepEqual(disposed.events,[...cleanup,...end.events],mode)
    }else if(released){
      assert.deepEqual(disposed.events,[],mode)
    }else{
      assert.deepEqual(end.controls,[[false,...lookup]],mode)
      assert.deepEqual(disposed.events,cleanup,mode)
    }
    assert.equal(disposed.html,'',mode)
    assert.equal(disposed.outlet,'',mode)
    assert.deepEqual(disposed.providers,end.providers.map(()=>true),mode)
    assert.deepEqual(disposed.controls,end.controls.map(()=>detached),mode)
  }
}

for(const engine of [chromium,firefox,webkit])test(engine.name()+' host mixin tasks survive render errors and run in scheduler order',async()=>{
  const browser=await engine.launch()
  try{
    async function run(cwd){
      const page=await browser.newPage(),errors=[]
      page.on('pageerror',e=>errors.push(e.message))
      const contents='import * as api from "'+host(cwd)+'";globalThis.run=async()=>[await ('+scenario+')(api),('+prefixes+')(api)]'
      const script=buildSync({absWorkingDir:cwd,platform:'browser',bundle:true,write:false,
        stdin:{resolveDir:cwd,contents}}).outputFiles[0].text
      await page.addScriptTag({content:script})
      const rows=await page.evaluate(()=>globalThis.run())
      await page.close()
      assert.deepEqual(errors,[])
      return rows
    }
    const [expected,reference]=await run(pinned)
    assert.ok(expected[0].some(r=>r[1]==='Framework invariant'))
    assert.ok(expected.find(r=>r[1]==='later').some(r=>r[0]==='later'))
    const [actual,observed]=await run(local)
    // The pinned root leaves an orphaned prefix behind when disposed
    // after a failed first mount. Plasma retains ownership for cleanup.
    for(const [i,row] of expected.entries()){
      if(row[0]==='sibling'||row[0]==='provider'){
        assert.deepEqual(row.slice(-2),['<span></span>','<span></span>'])
        assert.deepEqual(actual[i],[...row.slice(0,-1),''])
      }else assert.deepEqual(actual[i],row)
    }
    assert.equal(actual.length,expected.length)
    comparePrefixes(observed,reference)
  }finally{await browser.close()}
})
