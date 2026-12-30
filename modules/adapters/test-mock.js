// Browser and Node test doubles. Capture reflection primitives before any
// fixture replaces them. A descriptor chain belongs to one object and key.
const own=Object.getOwnPropertyDescriptor, define=Object.defineProperty
const parent=Object.getPrototypeOf, write=Reflect.set, del=Reflect.deleteProperty
const array=Array.isArray,safe=Number.isSafeInteger,OriginalError=Error
// A loader and a test module may each import their own copy in one realm.
// Capture the lookup functions before a fixture spies on WeakMap itself.
function registry(){
  const key=Symbol.for('plasma.test.mockLayers.v1')
  const entry=own(globalThis,key)
  if(entry?.value instanceof WeakMap){
    try{WeakMap.prototype.has.call(entry.value,registry);return entry.value}catch{}
  }
  const layers=new WeakMap()
  if(!entry&&Object.isExtensible(globalThis))define(globalThis,key,{value:layers})
  return layers
}
const installed=registry()
const lookup=WeakMap.prototype.get.bind(installed),remember=WeakMap.prototype.set.bind(installed)
function callable(fn){
  if(typeof fn!=='function')throw new TypeError('implementation must be a function')
}
function indexFor(index,next,label){
  index??=next
  if(typeof index!=='number')throw new TypeError(label+' must be a number')
  if(index<next||!safe(index))throw new RangeError(label+(label==='onCall'
    ?' must be a safe integer at or after the next call index'
    :' must be an integer at or after the next access index'))
  return index
}
function spy(initial){
  const once={__proto__:null}
  let run=initial
  function invoke(...args){
    const i=state.calls.length
    const call={arguments:args}
    const fn=once[i]??run
    delete once[i]
    state.calls.push(call)
    if(!fn)return
    try{return call.result=fn.apply(this,args)}
    catch(error){call.error=error;throw error}
  }
  const state=invoke.mock={
    calls:[],
    mockImplementation(fn){callable(fn);run=fn},
    mockImplementationOnce(fn,n){
      callable(fn)
      once[indexFor(n,state.calls.length,'onCall')]=fn
    },
    resetCalls(){state.calls=[]},
    callCount(){return state.calls.length},
    restore(){run=initial}
  }
  return invoke
}
function reinstate(target,key,descriptor){
  while(descriptor){
    let removed
    for(const slot of ['value','get','set']){
      const item=lookup(descriptor[slot])
      if(item?.slot===slot&&item.layer.done&&item.layer.target===target&&item.layer.key===key){
        removed=item.layer
        break
      }
    }
    if(!removed)break
    descriptor=removed.previous
  }
  if(descriptor)define(target,key,descriptor)
  else if(!del(target,key))throw new TypeError('Unable to restore the property')
  return descriptor
}
function save(target,key,previous,slots,accessor=false){
  const layer={target,key,previous,done:false,accessor}
  for(const [slot,fn] of slots)remember(fn,{slot,layer})
  return ()=>{
    if(layer.done){
      const current=own(target,key)
      if(!slots.some(([slot,fn])=>current?.[slot]===fn))return
    }
    reinstate(target,key,previous)
    layer.done=true
  }
}
// Methods may be stored by a setter without acquiring an own descriptor.
// Follow the original function in that case too, including a clock layer.
function replacement(target,key,fn,original,undo,slot,previous){
  const layer={target,key,original,undo,previous,done:false}
  remember(fn,{slot,layer})
  return ()=>{
    let live=layer
    while(typeof live.original==='function'){
      const below=lookup(live.original)?.layer
      if(!below?.done||!below.undo||below.target!==target||below.key!==key)break
      live=below
    }
    live.undo()
    layer.done=true
  }
}
export function replaceFunction(target,key,value){
  const original=target[key]
  const previous=own(target,key)
  define(target,key,{value,writable:previous?.writable??true,
    enumerable:previous?.enumerable??true,configurable:previous?.configurable??true})
  return replacement(target,key,value,original,()=>reinstate(target,key,previous))
}
function dataProperty(target,key,values){
  if(!target||typeof target!=='object'||array(target))throw new TypeError('object must be a non-array object')
  if(!['string','symbol'].includes(typeof key))throw new TypeError('propertyName must be a string or symbol')
  const before=own(target,key)
  if(!before)throw new TypeError('propertyName must be an existing own data property')
  if(!before.configurable)throw new TypeError('propertyName must be configurable')
  if(!('value'in before))throw new TypeError('Use mock.getter() or mock.setter() to mock an accessor property')
  let value=values.length?values[0]:before.value
  const history=[],once={__proto__:null}
  function record(type,next){
    const n=history.length
    if(n in once){next=once[n];delete once[n]}
    history.push({__proto__:null,type,value:next,stack:new OriginalError()})
    return next
  }
  const get=()=>record('get',value)
  const set=v=>{
    if(!before.writable)throw new TypeError('propertyName cannot be set')
    value=record('set',v)
  }
  const mock={
    get accesses(){return history.slice()},
    accessCount:()=>history.length,
    mockImplementation:set,
    mockImplementationOnce(v,n){once[indexFor(n,history.length,'onAccess')]=v},
    resetAccesses(){history.length=0},
    restore:save(target,key,before,[['get',get],['set',set]])
  }
  define(target,key,{get,set,configurable:true,enumerable:before.enumerable})
  return new Proxy(target,{get:(object,name,receiver)=>name==='mock'?mock:Reflect.get(object,name,receiver)})
}
function method(target,key,fn,getter,setter){
  if(getter||setter){
    if(!target||!['object','function'].includes(typeof target))throw new TypeError('object must be an object or function')
    if(!['string','symbol'].includes(typeof key))throw new TypeError('methodName must be a string or symbol')
    if(fn!==undefined)callable(fn)
  }
  const original=getter||setter?undefined:target[key]
  const before=own(target,key)
  let descriptor=before
  for(let obj=parent(target);!descriptor&&obj;obj=parent(obj))descriptor=own(obj,key)
  if(getter||setter){
    const slot=getter?'get':'set'
    if(typeof descriptor?.[slot]!=='function')throw new TypeError('methodName must identify a method or the selected accessor')
    const wrapped=spy(fn??descriptor[slot])
    define(target,key,{...descriptor,configurable:before?.configurable??true,[slot]:wrapped})
    wrapped.mock.restore=save(target,key,before,[[slot,wrapped]],true)
    return wrapped
  }
  const wrapped=spy(fn??original)
  // Only a mocked getter needs a shadow. A data-property observer must
  // still see both writes, and can reject a read-only assignment.
  const observed=lookup(descriptor?.get)
  const shadow=observed?.slot==='get'&&observed.layer.accessor
  if(shadow)define(target,key,{enumerable:descriptor.enumerable,writable:true,configurable:true,value:wrapped})
  else if(!write(target,key,wrapped))throw new TypeError('Unable to mock the method')
  const previous=before??(shadow?undefined:{configurable:true,enumerable:true,writable:true,value:original})
  wrapped.mock.restore=replacement(target,key,wrapped,original,()=>{
    const restored=before||shadow?reinstate(target,key,before):undefined
    if(!shadow&&(!restored||!('value'in restored))&&!write(target,key,original))
      throw new TypeError('Unable to restore the method')
  },shadow||!before||'value'in before?'value':undefined,previous)
  return wrapped
}
export function createMockTracker(register=()=>{},legacy=register){
  function track(value,add=register){add(value.mock.restore);return value}
  function observe(target,key,fn,options={}){
    if(!options||typeof options!=='object'||array(options))throw new TypeError('options must be an object')
    const {getter=false,setter=false}=options
    if(typeof getter!=='boolean'||typeof setter!=='boolean')throw new TypeError('getter and setter options must be booleans')
    if(getter&&setter)throw new TypeError('getter and setter cannot both be true')
    return track(method(target,key,fn,getter,setter),getter||setter?register:legacy)
  }
  return {
    fn:fn=>track(spy(fn),legacy),
    method:observe,
    getter:(obj,key,fn)=>observe(obj,key,fn,{getter:true}),
    setter:(obj,key,fn)=>observe(obj,key,fn,{setter:true}),
    property:(obj,key,...args)=>track(dataProperty(obj,key,args))
  }
}
export const mock=createMockTracker()
