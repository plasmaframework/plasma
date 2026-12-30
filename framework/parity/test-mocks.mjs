// The same transcript runs under both Node and Chromium.
export async function transcript(mock){
  const rows=[]
  const log=(...args)=>rows.push(structuredClone(args))
  function attempt(run){
    try{log('return',run())}catch(e){log(e.name,e.message)}
  }
  function inspect({mock:m}){
    log(m.callCount(),m.calls.map(c=>[c.arguments,'result'in c,c.result,'error'in c,c.error?.message]))
  }
  const fn=mock.fn()
  fn(1)
  fn.mock.mockImplementation((a,b)=>a+b)
  fn.mock.mockImplementationOnce(()=>{throw Error('bad')},2)
  fn.mock.mockImplementationOnce(()=>5,3)
  attempt(()=>fn(2,3))
  attempt(()=>fn(7))
  attempt(()=>fn('x'))
  inspect(fn)
  fn.mock.restore()
  fn(2)
  inspect(fn)
  const list=fn.mock.calls
  fn.mock.resetCalls()
  log(list.length,fn.mock.callCount())
  for(const n of [null,-1,2.2,3,Infinity,2**53,'0',true])attempt(()=>fn.mock.mockImplementationOnce(()=>n,n))
  for(const value of [null,true,1,'a',{}]){
    attempt(()=>fn.mock.mockImplementation(value))
    attempt(()=>fn.mock.mockImplementationOnce(value))
  }
  const recurse=mock.fn(n=>n?1+recurse(n-1):0)
  log(recurse(4))
  inspect(recurse)
  const promise=mock.fn(async n=>n+1)
  const result=promise(2)
  log(result===promise.mock.calls[0].result,await result)
  for(const key of ['apply',Symbol('method')])for(const inherited of [true,false]){
    const parent={n:3,[key](m){return this.n+m}}
    const o=inherited?Object.create(parent):parent
    const one=mock.method(o,key)
    log(o[key](3))
    one.mock.mockImplementationOnce(function(){return this.n})
    log(o[key](4),o[key](5))
    inspect(one)
    const two=mock.method(o,key,()=>42)
    log(o[key]())
    one.mock.restore()
    log(o[key](1),Object.hasOwn(o,key))
    two.mock.restore()
    log(o[key](2),Object.hasOwn(o,key))
  }
  for(const inherited of [true,false])for(const backwards of [true,false]){
    let store=7
    const base={get x(){return store},set x(n){store=n}}
    const o=inherited?Object.create(base):base
    const get=mock.getter(o,'x',()=>1)
    const set=mock.setter(o,'x',n=>store=n*2)
    o.x=2
    log(o.x,store)
    inspect(get);inspect(set)
    const pair=backwards?[get,set]:[set,get]
    for(const slot of pair){
      slot.mock.restore()
      log(o.x,store,Object.hasOwn(o,'x'))
    }
  }
  for(const writable of [true,false])for(const key of ['amount',Symbol('amount')]){
    const o=Object.defineProperty({},key,{configurable:true,enumerable:false,writable,value:7})
    const p=mock.property(o,key,4)
    log(o[key],p[key],Object.keys(o))
    p.mock.mockImplementationOnce(9)
    p.mock.mockImplementationOnce(undefined,4)
    attempt(()=>o[key]=5)
    log(p[key],o[key],o[key])
    const accesses=p.mock.accesses
    log(p.mock.accessCount(),accesses.map(r=>[r.type,r.value,r.stack instanceof Error,Object.getPrototypeOf(r)===null]))
    accesses.pop()
    log(p.mock.accessCount())
    for(const i of [0,-1,1.5,'x',Infinity])attempt(()=>p.mock.mockImplementationOnce(6,i))
    p.mock.resetAccesses()
    log(p.mock.accessCount(),p[key])
    p.mock.restore()
    p.mock.restore()
    log(o[key],Object.getOwnPropertyDescriptor(o,key).writable)
  }
  const o={x:7,get count(){return this.x}}
  for(const options of [null,[],'get',{getter:1},{setter:'x'},{getter:true,setter:true}])attempt(()=>mock.method(o,'x',undefined,options))
  for(const op of [()=>mock.getter(null,'key'),()=>mock.setter(o,12),()=>mock.getter(o,'x'),()=>mock.setter(o,'count'),()=>mock.getter(o,'count',true),()=>mock.property([],0),()=>mock.property(o,1),()=>mock.property(o,'missing'),()=>mock.property(o,'count'),()=>mock.property(Object.freeze({x:0}),'x'),()=>mock.method(Object.freeze({x(){}}),'x')])attempt(op)
  return rows
}

// A property holding a function can be observed both as a value and as a
// method. The two observers have separate restore operations.
export function layers(mock,copy){
  const rows=[]
  for(const key of ['read',Symbol('read')]){
    for(const writable of [true,false]){
      const object=Object.defineProperty({},key,{value:()=>1,writable,configurable:true})
      const property=mock.property(object,key,()=>2)
      try{
        const method=mock.method(object,key,()=>3)
        rows.push(['method',object[key]()])
        method.mock.restore()
        rows.push(['restored',object[key]()])
      }catch(error){rows.push(['refused',error.name,error.message])}
      rows.push(['accesses',property.mock.accesses.map(a=>[a.type,a.value()])])
      property.mock.restore()
      rows.push(['original',object[key](),Object.getOwnPropertyDescriptor(object,key).writable])
    }
    for(const inherited of [false,true]){
      const events=[]
      let value=()=>1
      const owner={
        get [key](){events.push('read');return value},
        set [key](next){events.push(next());value=next}
      }
      const target=inherited?Object.create(owner):owner
      const method=mock.method(target,key,()=>2)
      rows.push(['setter',target[key]()])
      method.mock.restore()
      rows.push(['receiver',target[key](),Object.hasOwn(target,key),events])
      const hidden=Object.defineProperty({},key,{value:()=>4,writable:true,configurable:true})
      const regular=inherited?Object.create(hidden):hidden
      mock.method(regular,key,()=>8).mock.restore()
      rows.push(['enumerability',regular[key](),Object.getOwnPropertyDescriptor(regular,key).enumerable])
      const getter=mock.getter(target,key,()=>()=>3)
      const replace=mock.method(target,key,()=>6)
      rows.push(['accessor',target[key](),getter.mock.callCount()])
      getter.mock.restore()
      replace.mock.restore()
      rows.push(['getter restored',target[key](),Object.hasOwn(target,key)])
    }
    for(const order of [[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]]){
      const target={[key]:()=>0}
      const spies=[mock,copy,mock].map((api,index)=>api.method(target,key,()=>index+1))
      const values=[target[key]()]
      for(const i of order){
        spies[i].mock.restore()
        values.push(target[key]())
      }
      rows.push(['copies',order,values])
    }
    const owner={get [key](){return ()=>0}}
    const child=Object.create(owner)
    const getter=mock.getter(owner,key,()=>()=>1)
    const method=mock.method(child,key,()=>2)
    const property=mock.property(child,key,()=>3)
    for(const observer of [getter,method,property]){
      observer.mock.restore()
      rows.push(['shadow',child[key](),Object.hasOwn(child,key)])
    }
  }

  // A spy on a reflection primitive must not intercept its own bookkeeping.
  for(const Type of [Map,WeakMap]){
    const target=new Type(), key={}
    target.set(key,4)
    const spy=mock.method(Type.prototype,'get')
    try{
      const value=target.get(key)
      rows.push(['lookup',Type.name,value,spy.mock.callCount()])
    }catch(error){rows.push(['lookup',Type.name,error.name])}
    finally{spy.mock.restore()}
  }
  return rows
}
