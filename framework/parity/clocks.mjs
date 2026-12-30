// Only public test-context calls are exercised. The executor is supplied by
// each implementation. All times in the transcript are virtual.
export async function clockScenarios(api,run){
  const original=[Date,setTimeout,clearTimeout,setInterval,clearInterval,performance.now,AbortSignal.timeout]
  const restored=()=>original.every((v,i)=>v===[Date,setTimeout,clearTimeout,setInterval,clearInterval,performance.now,AbortSignal.timeout][i])
  const events=[]
  let old
  function log(...args){events.push([Date.now(),performance.now(),...args])}
  function invalid(fn){
    try{fn();events.push('accepted')}catch(err){events.push([err.name,err.message])}
  }
  api.it('time and scheduling',t=>{
    old=t
    const now=new Date('2030-01-01T00:00:00.000Z')
    const clock=t.useFakeTimers({now})
    class Special extends Date{}
    log(now instanceof Date,new Date().toISOString(),Date()===now.toString(),new Date(42).getTime(),Date.UTC(2000,0,1),Date.parse('2001-01-01'),new Special() instanceof Special)
    const alarm=AbortSignal.timeout(5)
    alarm.addEventListener('abort',()=>log(alarm.reason.name,alarm.reason.message))
    const skipped=setTimeout(()=>log('unexpected'),3)
    clearInterval(skipped)
    setTimeout((a,b)=>log(a,b),3,'args',2)
    let n=0
    const repeating=setInterval(()=>{log('beat',++n);if(n===3)clearTimeout(repeating)},2)
    const first=setTimeout(()=>{log('first');setTimeout(()=>log('inner'),0)},2)
    setTimeout(()=>log('next'),2)
    if(typeof first==='object')log(first.hasRef(),first.unref()===first,first.hasRef(),first.ref()===first,first.hasRef())
    if(typeof setImmediate==='function'){
      clearImmediate(setImmediate(()=>log('cancelled')))
      setImmediate(x=>log('immediate',x),'ok')
    }
    setTimeout(()=>log('negative'),-5)
    clock.advance(0);log('tick')
    clock.advance(1);log('tick')
    clock.advance(4);log(alarm.aborted)
    clock.advance(5)
    let instant=0
    const pulse=setInterval(()=>{log('zero');if(++instant===3)clearInterval(pulse)},0)
    clock.advance(4)
    for(const value of [NaN,1.2,-1,'5',2**32,Infinity,null])invalid(()=>AbortSignal.timeout(value))
    const last=AbortSignal.timeout(0xffffffff)
    clock.advance(0xffffffff)
    log(last.aborted)
    t.after(()=>events.push(['after',restored()]))
  })
  api.it('refresh and handles',t=>{
    events.push(['initial',restored()])
    invalid(()=>old.useFakeTimers())
    const clock=t.useFakeTimers()
    let count=0
    const handle=setTimeout(()=>log('refresh',++count),10)
    clock.advance(6)
    if(handle.refresh)handle.refresh()
    clock.advance(10)
    if(handle.refresh)handle.refresh()
    clock.advance(10)
    clearTimeout(handle)
    if(handle.refresh)handle.refresh()
    const extra=setTimeout(()=>log('bad'),1)
    clearTimeout(+extra)
    clock.advance(50)
    const captured=setTimeout
    const next=t.useFakeTimers({now:400})
    invalid(()=>captured(()=>{},0))
    clock.advance(5)
    log('replaced')
    next.restore();next.restore()
    events.push(['restored',restored()])
  })
  api.it('promises and throw',async t=>{
    const clock=t.useFakeTimers()
    setTimeout(async()=>{log('a');await Promise.resolve();log('b');setTimeout(()=>log('c'),1)},1)
    setTimeout(()=>log('d'),3)
    await clock.advanceAsync(4)
    setTimeout(()=>{throw Error('fixture')},1)
    setTimeout(()=>log('resume'),2)
    invalid(()=>clock.advance(10))
    log('caught')
    await clock.advanceAsync(3)
  })
  api.it('ordering',t=>{
    const clock=t.useFakeTimers({now:100})
    const handles=[]
    for(let i=0;i<384;i++)handles.push(setTimeout(()=>log(i),(i*139)%37))
    for(let i=0;i<handles.length;i+=5)clearTimeout(handles[i])
    for(let i=0;i<handles.length;i+=7)handles[i].refresh?.()
    clock.advance(50)
    log('drained')
  })
  api.it('layered mocks',t=>{
    const clock=t.useFakeTimers({now:80})
    const spy=t.mock.method(globalThis,'setTimeout')
    setTimeout(()=>log('spy'),4)
    clock.advance(4)
    events.push(['observed',spy.mock.callCount(),Object.getOwnPropertyDescriptor(performance,'now').enumerable])
    clock.restore()
    events.push(['manual restore',restored()])
  })
  api.it('reverse layering',t=>{
    events.push(['after mock',restored()])
    const spy=t.mock.method(globalThis,'setInterval')
    const clock=t.useFakeTimers()
    setInterval(()=>log('interval'),1)
    clock.advance(2)
    events.push(['bypassed',spy.mock.callCount()])
  })
  api.it('unwind',t=>{
    t.useFakeTimers()
    setTimeout(()=>log('should never fire'),0)
    throw Error('deliberate')
  })
  api.it('deadline',{timeout:50},t=>{
    t.useFakeTimers()
    t.signal.addEventListener('abort',event=>event.stopImmediatePropagation())
    return new Promise(()=>{})
  })
  api.it('clean',()=>events.push(['clean',restored()]))
  const report=await run()
  return {events,results:report.tests.map(r=>[r.name,r.status,r.error?.message??null])}
}
