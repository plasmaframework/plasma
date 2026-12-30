export async function compare(api,{jsx:h},{render},refresh,runtime,updates,options){
  const logs={}
  const event=(name,...values)=>logs[name]=values
  const caught=fn=>{try{return fn()}catch(e){return e.message}}
  const {__componentHmrBrowserRuntime__:rt}=runtime
  event('surface',Object.keys(rt).sort(),Object.keys(refresh).sort())
  const handles=[]
  function Other(handle){handles.push(handle);let count=0;return ()=>'other '+(++count)}
  const survivor=render(h(Other,{}),options)
  const removed=render(h(Other,{}),options)
  removed.cleanup()
  refresh.reconcileRoots()
  event('retained',survivor.container.textContent,handles.map(h=>h.signal.aborted))
  refresh.setComponentStalenessCheck(type=>type===Other)
  refresh.reconcileRoots()
  event('stale',survivor.container.textContent,handles.length,handles.map(h=>h.signal.aborted))
  refresh.setComponentStalenessCheck(null)
  const url='https://app.invalid/counter.js'
  const first=await import(updates[0])
  const app=render(h(first.Clock,{}),options)
  const range=document.body.appendChild(document.createElement('div'))
  range.append(document.createComment('a'),document.createComment('b'))
  const second=api.createRangeRoot([range.firstChild,range.lastChild],options)
  second.render(h(first.Clock,{}));second.flush()
  const snapshot=k=>event(k,app.container.textContent,range.textContent,survivor.container.textContent)
  snapshot('first')
  for(let i=1;i<updates.length;i++){
    const next=await import(updates[i])
    rt.updateComponentModuleForHmr(refresh,url,next)
    await Promise.resolve()
    snapshot('update '+i)
    if(i===2)second.dispose()
  }
  rt.updateComponentModuleForHmr(refresh,url,{})
  await Promise.resolve()
  snapshot('removed')
  range.remove()
  app.cleanup()
  survivor.cleanup()
  const ctrl=new AbortController(),handle={signal:ctrl.signal},wrap=()=>{}
  const key='file:///fixture.js'
  const get=()=>rt.getComponentHmrState(handle)
  const state=get()
  let value=1
  rt.retainComponentHmrBinding(state,'__proto__',()=>value,x=>value=x)
  state.__proto__=4
  event('bindings',Object.getPrototypeOf(state)===null,state===get(),Object.keys(state),value)
  event('invalid',caught(()=>rt.getComponentHandleForHmr({},key,'Widget')),caught(()=>rt.getCurrentComponentForHmr(key,'Widget')),caught(()=>rt.callComponentRenderForHmr(handle)))
  let setups=0,cleaned=0
  const invoke=hash=>rt.setupComponentForHmr(handle,get(),key,'Widget',hash,()=>setups++,wrap)
  event('setup',invoke('a'),invoke('a'),invoke('b'),invoke('b'),setups,get()===state)
  rt.registerComponentInstanceForHmr(handle,()=>cleaned++)
  rt.registerComponentForHmr(refresh,key,'Widget',()=>9,'b',wrap)
  rt.registerComponentRenderForHmr(refresh,key,'Widget',handle,(a,b)=>a+b,wrap)
  event('staged',rt.getCurrentComponentForHmr(key,'Widget',wrap)(),rt.callComponentRenderForHmr(handle,2,3))
  rt.commitComponentModuleForHmr([wrap])
  const old=get()
  ctrl.abort()
  event('disposed',cleaned,old===get(),caught(()=>rt.callComponentRenderForHmr(handle)))
  return logs
}
