import {replaceFunction} from './test-mock.js'
// A clock belongs to one test realm. Each live timer has one indexed heap
// entry. Refresh and cancellation remove that entry without retaining stale
// closures until the old deadline.
const stateKey=Symbol.for('plasma.test.clock')
const first=1e12
const state=globalThis[stateKey]??={next:first}
const later=(a,b)=>a.at>b.at||(a.at===b.at&&a.order>b.order)
function agenda(){
  const heap=[]
  let sequence=0
  function put(i,entry){
    heap[i]=entry
    entry.index=i
  }
  function sift(i,entry){
    while(i>0){
      const up=(i-1)>>1
      if(!later(heap[up],entry))break
      put(i,heap[up])
      i=up
    }
    for(let next=2*i+1;next<heap.length;next=2*i+1){
      if(next+1<heap.length&&later(heap[next],heap[next+1]))next++
      if(!later(entry,heap[next]))break
      put(i,heap[next])
      i=next
    }
    put(i,entry)
  }
  function remove(entry){
    const i=entry.index
    if(heap[i]!==entry)return
    entry.index=-1
    const last=heap.pop()
    if(last!==entry)sift(i,last)
  }
  return {
    add(entry,at){
      remove(entry)
      entry.at=at
      entry.order=sequence++
      sift(heap.length,entry)
    },
    remove,
    first:()=>heap[0],
    clear:()=>{heap.length=0}
  }
}
export function installClock(options={}){
  const epoch=Number(options.now??0)
  if(state.owner)throw Error('Another fake timer clock is already active')
  const RealDate=Date,queue=agenda(),timers=new Map(),undo=[]
  let elapsed=0,closed=false,handles=false
  function replace(object,key,value){
    undo.push(replaceFunction(object,key,value))
  }
  function restore(){
    closed=true
    elapsed=0
    queue.clear()
    timers.clear()
    const errors=[]
    for(let i=undo.length-1;i>=0;i--){
      try{undo[i]();undo.splice(i,1)}catch(error){errors.push(error)}
    }
    if(!undo.length&&state.owner===restore)delete state.owner
    if(errors.length===1)throw errors[0]
    if(errors.length)throw new AggregateError(errors,'Failed to restore fake timers')
  }
  class Handle{
    #active=true
    #entry
    constructor(entry){this.#entry=entry}
    ref(){this.#active=true;return this}
    unref(){this.#active=false;return this}
    hasRef(){return this.#active}
    refresh(){
      const entry=this.#entry
      if(!closed&&!entry.cancelled){
        timers.set(entry.id,entry)
        queue.add(entry,elapsed+entry.delay)
      }
      return this
    }
    [Symbol.toPrimitive](){return this.#entry.id}
    static entry(handle){return handle.#entry}
  }
  function schedule(fn,ms,args,repeat){
    if(closed)throw Error('Fake timers have been restored')
    const delay=Math.max(0,Number(ms)||0)
    const entry={id:state.next++,args,repeat,delay:repeat?Math.max(1,delay):delay,
      callback:typeof fn==='function'?fn:()=>{}}
    timers.set(entry.id,entry)
    queue.add(entry,elapsed+delay)
    return handles?new Handle(entry):entry.id
  }
  function clearer(original){
    return handle=>{
      const object=handle instanceof Handle
      const id=object?Number(handle):handle
      if(typeof id!=='number'||id<first||id>=state.next)return original(handle)
      const entry=object?Handle.entry(handle):timers.get(id)
      if(!entry)return
      entry.cancelled=true
      timers.delete(id)
      queue.remove(entry)
    }
  }
  function fire(end){
    const entry=queue.first()
    if(closed||!entry||!(entry.at<=end))return false
    elapsed=entry.at
    queue.remove(entry)
    if(entry.repeat)queue.add(entry,elapsed+entry.delay)
    else timers.delete(entry.id)
    entry.callback(...entry.args)
    return true
  }
  function ClockDate(...args){
    if(!new.target)return new RealDate(epoch+elapsed).toString()
    return Reflect.construct(RealDate,args.length?args:[epoch+elapsed],new.target)
  }
  ClockDate.prototype=RealDate.prototype
  Object.assign(ClockDate,{now:()=>epoch+elapsed,parse:RealDate.parse,UTC:RealDate.UTC})
  state.owner=restore
  try{
    const sample=setTimeout(()=>{},0)
    handles=typeof sample==='object'
    clearTimeout(sample)
    for(const type of ['Timeout','Interval','Immediate']){
      if(typeof globalThis['set'+type]!=='function')continue
      replace(globalThis,'clear'+type,clearer(globalThis['clear'+type]))
      replace(globalThis,'set'+type,type==='Immediate'
        ? (fn,...args)=>schedule(fn,0,args,false)
        : (fn,ms,...args)=>schedule(fn,ms,args,type==='Interval'))
    }
    if(typeof globalThis.AbortSignal?.timeout==='function'){
      replace(AbortSignal,'timeout',ms=>{
        if(typeof ms!=='number')throw TypeError('The timeout must be a number')
        if(!Number.isInteger(ms)||ms<0||ms>0xffffffff)throw RangeError('The timeout must be an integer between 0 and 4294967295')
        const controller=new AbortController()
        schedule(()=>controller.abort(new DOMException('signal timed out','TimeoutError')),ms,[],false)
        return controller.signal
      })
    }
    replace(globalThis,'Date',ClockDate)
    if(globalThis.performance?.now)replace(performance,'now',()=>elapsed)
  }catch(error){
    try{restore()}catch(failure){throw new AggregateError([error,failure],'Failed to install and restore fake timers')}
    throw error
  }
  return {
    restore,
    advance(ms){
      const end=elapsed+ms
      while(fire(end)){}
      if(!closed)elapsed=end
    },
    async advanceAsync(ms){
      const end=elapsed+ms
      while(fire(end))await Promise.resolve()
      if(!closed)elapsed=end
    }
  }
}
