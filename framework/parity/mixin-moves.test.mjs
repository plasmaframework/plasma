import assert from 'node:assert/strict'
import {test} from 'node:test'
import {buildSync} from 'esbuild'
import {chromium,firefox,webkit} from 'playwright'
import {local,pinned,host} from './ui-fixture.mjs'

// A failed positional edit leaves the next slot untouched, even if the
// request would have removed or replaced it. Observe live nodes on retry.
function positional({createRoot,createRangeRoot,createElement:h,createMixin,on,Portal}){
  const cases={}
  for(const kind of ['host','root','range','portal']){
    for(const [edit,fail,keyed] of [
      ['a',''],['a','',true],['cd',''],['a','a'],['ac','a'],['cb','b'],['cb','c'],['cd','c']
    ]){
      const box=document.body.appendChild(document.createElement('main'))
      const side=document.body.appendChild(document.createElement('aside'))
      const target=kind==='portal'?side:box
      if(kind==='range')box.innerHTML='<i>X</i><!-- start --><!-- end --><i>Y</i>'
      const root=kind==='range'?createRangeRoot([box.childNodes[1],box.childNodes[2]]):createRoot(box)
      const events=[],seen=[],rows=cases[[kind,edit,fail||'ok',keyed?'keyed':'positional'].join('/')]=[]
      let failed=''
      root.addEventListener('error',e=>events.push(e.error.message))
      const track=createMixin(handle=>{
        let id
        for(const event of ['insert','beforeRemove','remove'])handle.addEventListener(event,()=>events.push(event+' '+id))
        return key=>{id=key}
      })
      const types={}
      for(const id of 'abcd')types[id]=handle=>{
        events.push('setup '+id)
        handle.signal.addEventListener('abort',()=>events.push('abort '+id))
        return ()=>{
          events.push('render '+id)
          if(failed===id)throw Error('failed '+id)
          return h('button',{mix:[track(id),on('click',()=>events.push('click '+id))]},id)
        }
      }
      function draw(order){
        const list=Array.from(order,id=>h(types[id],keyed?{key:id}:{}))
        root.render(kind==='host'?h('section',{},list):kind==='portal'?h(Portal,{container:side},list):list)
        root.flush()
        const nodes=Array.from(target.querySelectorAll('button'),node=>{
          if(!seen.includes(node))seen.push(node)
          node.click()
          return seen.indexOf(node)
        })
        rows.push([target.textContent,nodes,events.splice(0)])
      }
      draw('ab')
      failed=fail
      draw(edit)
      failed=''
      draw(fail==='a'?'ab':edit)
      root.dispose()
      rows.push([target.textContent,events.splice(0)])
      box.remove()
      side.remove()
    }
  }
  return cases
}

async function duplicateKeys({createRoot,createRangeRoot,createElement:h,Portal,on}){
  const cases={},warn=console.warn
  const warnings=[]
  console.warn=message=>warnings.push(message)
  try{
    for(const kind of ['root','range','host','portal']){
      const box=document.body.appendChild(document.createElement('main'))
      const side=document.body.appendChild(document.createElement('aside'))
      const target=kind==='portal'?side:box
      if(kind==='range')box.innerHTML='<i>A</i><!-- left --><!-- right --><i>B</i>'
      const root=kind==='range'?createRangeRoot([box.childNodes[1],box.childNodes[2]]):createRoot(box)
      const rows=cases[kind]=[],seen=[],clicks=[]
      root.addEventListener('error',e=>{throw e.error})
      function record(){
        const ids=Array.from(target.querySelectorAll('button'),node=>{
          if(!seen.includes(node))seen.push(node)
          return seen.indexOf(node)
        })
        for(const id of ids)seen[id].click()
        const active=clicks.splice(0)
        for(const node of seen)if(!node.isConnected)node.click()
        rows.push({ids,warnings:warnings.splice(0),active,detached:clicks.splice(0)})
      }
      for(const [step,keys] of [
        'abbc','abbc','axbbc','xabcb','xbcb','acb','ccb','cc',
        [1,'1',1n],[1,'1',1n,'1',1n,1],['a',null,'a','b','b','a'],['z']
      ].entries()){
        const list=Array.from(keys,(key,i)=>h('button',{key,mix:on('click',()=>clicks.push([step,i]))}))
        root.render(kind==='host'?h('section',{},list):kind==='portal'?h(Portal,{container:side},list):list)
        record()
      }
      root.dispose()
      record()
      if(kind==='range'&&box.textContent!=='AB')throw Error('range escaped')
      box.remove()
      side.remove()
    }
  }finally{console.warn=warn}
  return cases
}

async function shutdown({createRoot,createRangeRoot,createElement:h,on,ref}){
  const cases={}
  for(const kind of ['root','range']){
    for(const stage of ['ordinary','late','setup','render','insert','task','failure']){
      const box=document.body.appendChild(document.createElement('main'))
      const range=kind==='range'
      if(range)box.innerHTML='<i>A</i><!-- left --><!-- right --><i>B</i>'
      const root=range?createRangeRoot([box.childNodes[1],box.childNodes[2]]):createRoot(box)
      const errors=[],clicks=[],nodes=new Set()
      let handle,signal
      root.addEventListener('error',event=>errors.push(event.error.message))
      function Failed(){
        root.dispose()
        return ()=>{throw Error('failed sibling')}
      }
      function Content(hook){
        handle=hook
        if(stage!=='late')signal=handle.signal
        if(stage==='setup')root.dispose()
        if(stage==='task')handle.queueTask(()=>root.dispose())
        return ()=>{
          if(stage==='render')root.dispose()
          const button=h('button',{key:'a',mix:[on('click',()=>clicks.push('first')),ref(node=>{
            nodes.add(node)
            if(stage==='insert')root.dispose()
          })]},'first')
          return stage==='failure'?[button,h(Failed,{key:'b'})]:button
        }
      }
      function snapshot(){
        root.flush()
        for(const node of box.querySelectorAll('button'))nodes.add(node)
        for(const node of nodes)node.click()
        return [box.textContent,handle.signal.aborted,clicks.splice(0),errors.splice(0)]
      }
      root.render(h(Content))
      if(stage==='ordinary'||stage==='late')root.dispose()
      const before=snapshot()
      if(signal&&signal!==handle.signal)throw Error('lifetime changed')
      root.render(h('button',{mix:on('click',()=>clicks.push('next'))},'next'))
      root.reconcile()
      const after=snapshot()
      root.dispose()
      cases[kind+' '+stage]=[before,after,snapshot()]
      box.remove()
    }
  }
  return cases
}

// An animation in one list must not change the sibling matcher of a
// separate list owned by the same root.
async function disjoint({createRoot,createElement:h,createMixin}){
  const main=document.body.appendChild(document.createElement('main'))
  const root=createRoot(main),gate=Promise.withResolvers(),started=Promise.withResolvers()
  const delayed=createMixin(handle=>{
    handle.addEventListener('beforeRemove',event=>event.persistNode(()=>{
      started.resolve()
      return gate.promise
    }))
    return ()=>null
  })
  function render(show,keys){
    root.render(h('div',{},h('aside',{},show?h('p',{key:'exit',mix:delayed()}):null),
      h('section',{},[...keys].map(key=>h('input',{key})))))
    root.flush()
  }
  try{
    render(true,'abbc')
    const original=[...main.querySelectorAll('input')]
    render(false,'abbc')
    await started.promise
    render(false,'abbcx')
    return Array.from(main.querySelectorAll('input'),node=>original.indexOf(node))
  }finally{
    gate.resolve()
    root.dispose()
    main.remove()
  }
}

async function retained({createRoot,createRangeRoot,createElement:h,createMixin,on,Portal}){
  const cases={}
  for(const boundary of ['section','root','portal','range']){
    for(const [initial,trim,edit,fail,retry] of [
      ['abc','ac','abc','b','abc'],['abc','ac','abc','b','ac'],
      ['abc','ac','bca','b','cab'],['abc','ac','abc','c','abc'],
      ['abcd','ad','cbad','a','abcd'],['abcd','bd','cadb','c','bd'],
      ['abbc','abbc','acb','','acb'],['abbc','abbc','abdc','','abdc'],
      ['abc','abc','abbc','','abc'],['abbc','abbc','bca','c','abc'],
    ]){
      const rows=cases[[boundary,initial,trim,edit,fail,retry].join('/')]=[]
      const box=document.body.appendChild(document.createElement('main'))
      const side=document.body.appendChild(document.createElement('aside'))
      const target=boundary==='portal'?side:box
      box.innerHTML=boundary==='range'?'<i>A</i><!-- start --><!-- end --><i>B</i>':''
      const root=boundary==='range'?createRangeRoot([box.childNodes[1],box.childNodes[2]]):createRoot(box)
      const tasks=[],signals=[],events=[],errors=[],seen=new Map()
      root.addEventListener('error',e=>errors.push(e.error.message))
      const persist=createMixin(handle=>{
        const id=signals.push(handle.signal)
        for(const kind of ['insert','remove','reclaimed'])handle.addEventListener(kind,()=>events.push([id,kind]))
        handle.addEventListener('beforeRemove',event=>{
          events.push([id,'exit'])
          event.persistNode(signal=>{
            const task=Promise.withResolvers()
            tasks.push({...task,signal,id})
            return task.promise
          })
        })
        return (key,step)=>{
          if(key===fail&&step===2)throw Error('failed '+key)
          return h(handle.element,{'data-step':step,mix:on('click',()=>events.push([id,'click',step]))})
        }
      })
      async function record(){
        await new Promise(resolve=>setTimeout(resolve,0))
        root.flush()
        const state=Array.from(target.querySelectorAll('input'),node=>{
          if(!seen.has(node))seen.set(node,seen.size)
          return [node.id,seen.get(node),node.dataset.step]
        })
        for(const node of seen.keys())node.dispatchEvent(new Event('click'))
        rows.push({state,events:events.splice(0),errors:errors.splice(0),
          handles:signals.map(s=>s.aborted),exits:tasks.map(t=>[t.id,t.signal.aborted])})
      }
      for(const [step,keys] of [initial,trim,edit,retry].entries()){
        const list=[...keys].map(key=>h('input',{key,id:key,mix:persist(key,step)}))
        root.render(boundary==='section'?h('section',{},list):boundary==='portal'?h(Portal,{container:side},list):list)
        root.flush()
        await record()
      }
      for(const task of tasks)task.resolve()
      await record()
      root.dispose()
      await record()
      for(const task of tasks)task.resolve()
      await record()
      if(boundary==='range'&&box.textContent!=='AB')throw Error('range escaped')
      box.remove()
      side.remove()
    }
  }
  return cases
}

async function exercise({createRoot,createRangeRoot,createElement:h,createMixin,on,Portal}){
  const results={}
  for(const boundary of ['section','root','portal','range','nested']){
    for(const [requested,fail,retry=requested] of [
      ['cba','a'],['cad','c'],['bd','d'],['ab','a'],['cabx','a'],['bxc','x'],
      ['cxb','x'],['cxba','a'],['xbc','c'],['bdxa','x'],['cayxb','x'],['xdyac','c'],
      ['abcxy','y'],['acxy','c'],['xbcd','b'],['abcdxy','y'],['xy','y'],
      ['xydc','c'],['cda','d'],['xyabcd','x'],['bcda','a'],
      ['cba','a','abcd'],['cxba','a','abcd'],['xbc','c','bc'],['bxc','x','a'],
    ]){
      const name=[boundary,requested,fail,retry].join(' ')
      const rows=results[name]=[],events=[],errors=[],signals=[]
      const main=document.body.appendChild(document.createElement('main'))
      const side=document.body.appendChild(document.createElement('aside'))
      if(boundary==='range')main.innerHTML='<i>start</i><!-- start --><!-- end --><i>end</i>'
      const root=boundary==='range'?createRangeRoot([main.childNodes[1],main.childNodes[2]]):createRoot(main)
      const target=boundary==='portal'?side:main
      root.addEventListener('error',e=>errors.push(e.error.message))
      const behaviour=createMixin(handle=>{
        const id=signals.push(handle.signal)
        events.push([id,'setup'])
        handle.signal.addEventListener('abort',()=>events.push([id,'abort']))
        for(const event of ['insert','beforeRemove','remove','commit']){
          handle.addEventListener(event,e=>{
            const provider=handle.context.get(Scope)
            events.push([id,event,e.node?.isConnected,provider?.version,provider?.signal.aborted])
          })
        }
        return (key,version)=>{
          if(key===fail&&version===1)throw Error('failed '+key)
          return h(handle.element,{'data-version':version,mix:on('click',()=>events.push([id,'click',version]))})
        }
      })
      function Scope(handle){
        return ()=>{
          handle.context.set({version:handle.props.version,signal:handle.signal})
          return handle.props.children
        }
      }
      const render=(order,version)=>{
        const nodes=[...order].map(key=>h('input',{key,id:key,mix:behaviour(key,version)}))
        const list=boundary==='root'||boundary==='range'?nodes:
          boundary==='portal'?h(Portal,{container:side},nodes):h('section',{},nodes)
        const scope=h(Scope,{version},list)
        root.render(boundary==='nested'?h('article',{},scope):scope)
        root.flush()
      }
      const inputs=()=>[...target.querySelectorAll('input')]
      render('abcd',0)
      const initial=inputs()
      const focus=initial.find(el=>el.id==='b')
      const prefix=new Map(),seen=new Set()
      focus.focus()
      focus.value='typed'
      focus.setSelectionRange(1,4)
      function record(label){
        const nodes=inputs()
        for(const node of nodes)seen.add(node)
        // Keep references to removed controls to expose stale listeners.
        for(const node of label==='dispose'?seen:nodes)node.dispatchEvent(new Event('click'))
        if(boundary==='range'&&(main.firstChild.textContent!=='start'||main.lastChild.textContent!=='end'))throw Error('range escaped')
        if(label==='failure')for(const node of nodes)if(!initial.includes(node))prefix.set(node.id,node)
        const state=nodes.map(node=>[node.id,Number(node.dataset.version),initial.indexOf(node),node===prefix.get(node.id)])
        rows.push({label,state,focus:[document.activeElement===focus,focus.value,focus.selectionStart,focus.selectionEnd],
          events:events.splice(0),errors:errors.splice(0),signals:signals.map(signal=>signal.aborted)})
      }
      record('initial')
      render(requested,1)
      record('failure')
      render(retry,2)
      record('retry')
      root.dispose()
      record('dispose')
      main.remove()
      side.remove()
    }
  }
  return results
}
for(const engine of [chromium,firefox,webkit])test(engine.name()+' keyed and positional edits around a failed sibling',async()=>{
  const browser=await engine.launch()
  try{
    async function run(cwd){
      const page=await browser.newPage(),errors=[]
      page.on('pageerror',e=>errors.push(e.message))
      const checks=[exercise,retained,disjoint,duplicateKeys,shutdown,positional].map(check=>'await ('+check+')(api)')
      const contents='import * as api from "'+host(cwd)+'";globalThis.run=async()=>['+checks.join(',')+']'
      const script=buildSync({absWorkingDir:cwd,platform:'browser',bundle:true,write:false,
        stdin:{resolveDir:cwd,contents}}).outputFiles[0].text
      await page.addScriptTag({content:script})
      const result=await page.evaluate(()=>globalThis.run())
      await page.close()
      assert.deepEqual(errors,[])
      return result
    }
    const [expected,refRetained,refOrder,refKeys,refStop,refSlots]=await run(pinned)
    const [actual,localRetained,order,keys,stop,slots]=await run(local)
    assert.equal(Object.keys(refSlots).length,32)
    assert.deepEqual(refSlots['host/a/ok/positional'][1][2],['render a','beforeRemove b','abort b','remove b','click a'])
    assert.deepEqual(refSlots['host/a/ok/keyed'][1][2],['beforeRemove b','abort b','render a','remove b','click a'])
    assert.deepEqual(refSlots['host/a/a/positional'][1],['ab',[0,1],['render a','failed a','click a','click b']])
    for(const [mode,rows] of Object.entries(refSlots)){
      if(mode.split('/')[2]!=='c')continue
      // Plasma cancels the uncommitted replacement's lifetime immediately.
      const events=rows[1][2]
      assert.deepEqual(events,['beforeRemove a','abort a','setup c','render c','failed c','remove a','click b'])
      events.splice(4,0,'abort c')
    }
    assert.deepEqual(slots,refSlots)
    for(const kind of ['root','range','host','portal']){
      const rows=refKeys[kind]
      const simple=kind==='root'||kind==='range'
      assert.deepEqual(rows[0].warnings,simple?[]:['Duplicate keys detected in siblings: "b". Keys should be unique.'])
      assert.deepEqual(rows[1].warnings,[])
      assert.deepEqual(rows[9].warnings,simple?[]:['Duplicate keys detected in siblings: "1", "1", "1". Keys should be unique.'])
      assert.deepEqual(rows[10].warnings,['Duplicate keys detected in siblings: "a", "b". Keys should be unique.'])
      assert.deepEqual(rows[3].ids,[4,0,2,3,5])
      // The pin leaves direct handlers bound to detached buttons. Preserve
      // the same live controls and diagnostics while releasing every old one.
      assert.ok(rows.at(-1).detached.length>0,kind)
      assert.deepEqual(keys[kind],rows.map(row=>({...row,detached:[]})),kind)
    }
    assert.equal(Object.keys(refStop).length,14)
    assert.deepEqual(Object.keys(stop),Object.keys(refStop))
    for(const [mode,[before,after]] of Object.entries(refStop)){
      const [kind,stage]=mode.split(' ')
      const empty=kind==='range'?'AB':''
      const label=text=>kind==='range'?'A'+text+'B':text
      const failed=stage==='failure'?['failed sibling']:[]
      const disposed=[empty,true,[],[]]
      if(['setup','render','failure'].includes(stage)){
        assert.deepEqual(before,[label('first'),false,['first'],failed],mode)
      }else assert.deepEqual(before,[empty,stage!=='late',[],[]],mode)
      assert.ok(after[0].includes('next'),mode)
      // Plasma treats disposal as terminal. The first render cannot
      // strand a listener or recreate a root via reconcile() afterwards.
      assert.deepEqual(stop[mode],[[empty,true,[],failed],disposed,disposed],mode)
    }
    assert.deepEqual(refOrder,[0,1,2,3,-1])
    assert.deepEqual(order,refOrder)
    assert.equal(Object.keys(refRetained).length,40)
    assert.deepEqual(Object.keys(localRetained),Object.keys(refRetained))
    for(const [mode,rows] of Object.entries(refRetained))compareExits(mode,rows,localRetained[mode])
    assert.equal(Object.keys(expected).length,125)
    assert.deepEqual(Object.keys(actual),Object.keys(expected))
    for(const [mode,rows] of Object.entries(expected))compare(mode,rows,actual[mode])
  }finally{await browser.close()}
})

function compareExits(mode,reference,local){
  const [,initial,trim,edit,fail,retry]=mode.split('/')
  if(!fail)return assert.deepEqual(local,reference,mode)
  assert.deepEqual(reference[2].errors,['failed '+fail],mode)
  assert.deepEqual(local.slice(0,3),reference.slice(0,3),mode)
  const clicks=row=>row.events.filter(([,kind])=>kind==='click')
  if(initial===trim){
    // After a failed duplicate-key edit, the reference's first exit
    // removes both controls with that key, including the surviving one.
    assert.deepEqual(reference[4].state.map(([key])=>key),['a','c'],mode)
    assert.deepEqual(clicks(reference[6]),[],mode)
  }else{
    // The reference loses ownership of a reclaimed host on failure. Its
    // click listener survives disposal even when the portal is detached.
    const reclaimed=[...edit.slice(0,edit.indexOf(fail)+1)].filter(key=>!trim.includes(key))
    assert.deepEqual(clicks(reference[6]),reclaimed.map(key=>[
      initial.indexOf(key)+1,'click',key===fail?0:2
    ]).sort(([a],[b])=>a-b),mode)
    for(const key of reclaimed)assert.equal(reference[6].handles[initial.indexOf(key)],false,mode)
  }
  const expected=[...retry].map(key=>[key,initial.lastIndexOf(key),'3'])
  assert.deepEqual(local[4].state,expected,mode)
  assert.deepEqual(clicks(local[4]),expected.map(([,id])=>[id+1,'click',3]).sort(([a],[b])=>a-b),mode)
  for(const row of local.slice(3))assert.deepEqual(row.errors,[],mode)
  assert.deepEqual(local[6].state,[],mode)
  assert.deepEqual(clicks(local[6]),[],mode)
  assert.ok(local[6].handles.every(Boolean),mode)
}

// All observable states up to the throw are compared, including input
// selection, old host identity, placement, listener data and event order.
// Keep the reference's duplicate and detached-node failures observable.
function compare(mode,reference,local){
  const [boundary,requested,failed,retry]=mode.split(' ')
  const original='abcd'
  const inserted=[...requested.slice(0,requested.indexOf(failed))].filter(key=>!original.includes(key))
  const reintroduced=[...retry].filter(key=>original.includes(key)&&!requested.includes(key))
  const [,failure,recovered,disposed]=local
  const [,failedRef,retryRef,disposedRef]=reference
  assert.deepEqual(local[0],reference[0],mode)
  assert.deepEqual(failedRef.errors,['failed '+failed],mode)
  const comparable=structuredClone(reference)
  if(!original.includes(failed)){
    // A setup whose first render failed never mounted. The pinned runtime
    // leaves this signal live even after disposal. Plasma aborts it now.
    const id=failedRef.signals.length
    assert.equal(disposedRef.signals[id-1],false,mode)
    const position=failedRef.events.findIndex(([slot,type])=>slot===id&&type==='setup')
    assert.ok(position>=0,mode)
    comparable[1].events.splice(position+1,0,[id,'abort'])
    for(const row of comparable.slice(1))row.signals[id-1]=true
  }
  assert.deepEqual(failure,comparable[1],mode)
  if(!inserted.length&&!reintroduced.length){
    assert.deepEqual(local,comparable,mode)
  }
  for(const key of inserted){
    const orphan=row=>row.state.filter(([id])=>id===key)
    assert.equal(orphan(retryRef).length,1+Number(retry.includes(key)),mode)
    assert.ok(orphan(retryRef).some(([,version,,retained])=>version===1&&retained),mode)
    assert.equal(orphan(disposedRef).length,Number(boundary==='root'||boundary==='range'),mode)
    const id=original.length+inserted.indexOf(key)
    assert.equal(disposedRef.signals[id],false,mode)
  }
  if(reintroduced.length){
    assert.equal(retryRef.errors.length,1,mode)
    assert.match(retryRef.errors[0],/Expected mounted host node to have a DOM parent/,mode)
    for(const key of reintroduced)assert.ok(!retryRef.state.some(([id])=>key===id),mode)
  }else assert.deepEqual(retryRef.errors,[],mode)
  assert.deepEqual(recovered.errors,[],mode)
  assert.deepEqual(recovered.state,[...retry].map(key=>[
    key,2,requested.includes(key)?original.indexOf(key):-1,inserted.includes(key)
  ]),mode)
  assert.deepEqual(recovered.focus,retryRef.focus,mode)
  const clicks=recovered.events.filter(([,event])=>event==='click')
  assert.deepEqual(clicks.map(([,type,version])=>version),Array(retry.length).fill(2),mode)
  assert.equal(new Set(clicks.map(([id])=>id)).size,retry.length,mode)
  assert.deepEqual(disposed.state,[],mode)
  assert.deepEqual(disposed.errors,[],mode)
  assert.equal(disposed.events.filter(([,event])=>event==='click').length,0,mode)
  assert.equal(disposedRef.events.filter(([,event])=>event==='click').length,inserted.length,mode)
  for(const [,type,,version,aborted] of disposed.events){
    if(type==='beforeRemove')assert.deepEqual([version,aborted],[2,false],mode)
    if(type==='remove')assert.equal(version,undefined,mode)
  }
  assert.ok(disposed.signals.every(Boolean),mode+' released all descriptors')
}
