// Run the same pure ECMAScript cases in Node and the browser.
export async function outcomes(api,other){
  const results=[]
  const {expect}=api
  function describe(v){
    if(typeof v==='function')return 'fn '+v.name
    if(v instanceof RegExp)return String(v)+' '+v.lastIndex
    if(v instanceof Error)return v.name+' '+v.message
    if(typeof v==='number'&&Object.is(v,-0))return '-0'
    if(v instanceof Map||v instanceof Set)return [v.constructor.name,...v].map(String)
    try{return typeof v+':'+JSON.stringify(v)}catch{return String(v)}
  }
  async function run(label,call){
    try{results.push([label,'pass',describe(await call())])}
    catch(e){
      results.push([label,'throw',e?.name,e?.code,e?.operator,e?.message,
        e?.generatedMessage,describe(e?.actual),describe(e?.expected),e instanceof api.AssertionError])
    }
  }
  const sym=Symbol.for('a')
  const cycle=n=>{const o={n};o.next=o;return o}
  const extra=x=>Object.assign(x,{[sym]:1})
  const obj=()=>Object.assign(Object.create(null),{n:1})
  const err=()=>Object.assign(new TypeError('bad',{cause:new Error('inner')}),{code:'X'})
  const binary=a=>new Uint8Array([8,...a,9]).subarray(1,a.length+1)
  class Seconds extends Date {
    valueOf(){return Math.floor(this.getTime()/1000)}
  }
  class Measurement extends Number {
    valueOf(){
      const value=super.valueOf()
      if(!Number.isFinite(value))throw Error('Missing measurement')
      return value
    }
  }
  // The actual collection exposes its entries/values, while the expected
  // collection can project a different public view through its iterator.
  class OneBasedMap extends Map {
    *[Symbol.iterator](){for(const [index,value] of this.entries())yield [index+1,value]}
  }
  class OneBasedSet extends Set {
    *[Symbol.iterator](){for(const index of this.values())yield index+1}
  }
  class StreamedMap extends Map {
    *[Symbol.iterator](){for(const entry of this.entries())yield entry.values()}
  }
  // A test runner and the app it loads can have different globals. Values
  // still share a tag, but built-in constructors belong to separate realms.
  const foreign=[
    [new Map([[1,2]]),new other.Map([[1,3]])],
    [new Set([1]),new other.Set([2])],
    [/left/g,new other.RegExp('right','g')],
    [new Error('one'),new other.Error('two')],
  ]
  const namedBytes={[Symbol.toStringTag]:'Uint8Array'}
  const pairs=[
    ...foreign,...foreign.map(([local,remote])=>[remote,local]),
    [namedBytes,new Uint8Array()],[new Uint8Array(),namedBytes],
    [0,-0],[NaN,NaN],[1,'1'],[0n,0n],[1n,1],[false,0],[undefined,null],[null,null],[sym,sym],[sym,Symbol('a')],
    [cycle(0),cycle(0)],[cycle(1),cycle(2)],[()=>{},()=>{}],[obj(),{n:1}],[obj(),obj()],
    [Object.defineProperty({},'x',{value:1}),{x:1}], [extra({}),{}],[extra({}),extra({})],[{},extra({})],[{x:{y:2,z:1}},{x:{y:2}}],
    [[1,2,3],[1,3]],[[1,2],[2,1]],[[,2],[undefined,2]],[[,2],[2]],[[,],[,,]], [extra([1,2]),extra([2])],
    [new Date(NaN),new Date(NaN)],[new Date(1),new Date(2)],[/x/g,/x/g],[Object.assign(/x/g,{lastIndex:2}),/x/g],
    [err(),err()],[err(),new TypeError('bad')],[new Error('ok'),new EvalError('ok')],[new AggregateError([err()]),new AggregateError([])],
    [binary([1,2,3]),binary([1,3])],[binary([0]),new Int8Array([0])],[binary([3]),binary([4])],
    [binary([1]).buffer,binary([1]).buffer],[new DataView(binary([1]).buffer),new DataView(binary([2]).buffer)],
    [new Set([1,2]),new Set([2,1])],[new Set([{n:1},{}]),new Set([{n:1}])],
    [new Map([[{n:1},2]]),new Map([[{n:1},2]])],[new Map([[0,2]]),new Map([[0,3]])],
    [Object(1),Object(2)],[Object(true),Object(true)],[Object(sym),Object(Symbol('a'))],
    [Promise.resolve(2),Promise.resolve(2)],[new WeakSet(),new WeakSet()],[new WeakMap(),new WeakMap()],
    [new URL('https://example.test'),new URL('https://example.test/a')],[new URLSearchParams('a=1'),new URLSearchParams('b=2')],
    [new Seconds(1500),new Seconds(1600)],[new Seconds(1500),new Seconds(1500)],
    [new Measurement(1),new Measurement(1)],[new Measurement(NaN),new Measurement(1)],
    [new Measurement(1),new Measurement(NaN)],
    [new OneBasedMap([[1,'row']]),new OneBasedMap([[0,'row']])],
    [new OneBasedMap([[0,'row']]),new OneBasedMap([[0,'row']])],
    [new OneBasedSet([1]),new OneBasedSet([0])],
    [new OneBasedSet([0]),new OneBasedSet([0])],
    [new StreamedMap([[1,'a'],[2,'b']]),new StreamedMap([[2,'b'],[1,'a']])],
  ]
  for(const [i,[x,y]]of pairs.entries()){
    for(const op of ['equal','notEqual','deepEqual','notDeepEqual','partialDeepEqual']){
      await run(op+i,()=>api[op](x,y))
    }
  }
  for(const message of [undefined,'','custom',3,new Error('bad message')]){
    for(const [op,args]of [['ok',[0]],['assert',[false]],['default',[true]],['fail',[]],['equal',[1,2]],['notEqual',[2,2]],['deepEqual',[{},[]]],['partialDeepEqual',[[],[1]]],['notDeepEqual',[{},{}]],['match',['q',/a/]],['doesNotMatch',['a',/a/]]]){
      await run(op+describe(message),()=>api[op](...args,message))
    }
    await run('custom',()=>{throw new api.AssertionError({message,operator:'compare',actual:3,expected:4})})
  }
  for(const op of ['match','doesNotMatch']){
    for(const [x,y]of [['tea',/tea/],[null,/a/],[false,'abc'],['abc',null],[{},true],[1,{}]]){
      await run(op,()=>api[op](x,y))
    }
  }
  for(const op of ['throws','doesNotThrow','rejects','doesNotReject']){
    const asyncOp=/reject/i.test(op)
    for(const fn of [()=>{},()=>{throw err()},()=>{throw undefined},()=>{throw 'bad'}]){
      for(const spec of [undefined,null,'msg',TypeError,Error,SyntaxError,err(),/bad/,/none/,{},{code:'X'},{message:/bad/},{code:'Y'},()=>true,()=>1,()=>false,23]){
        const call=asyncOp?async()=>fn():fn
        await run(op+' '+describe(spec),()=>api[op](call,spec))
      }
      await run(op+' custom',()=>api[op](asyncOp?async()=>fn():fn,RangeError,'custom'))
    }
    for(const other of [123,null,'test',{}])await run(op+' invalid',()=>api[op](other))
    if(asyncOp){
      await run(op+' return value',()=>api[op](()=>1))
      await run(op+' sync',()=>api[op](()=>{throw err()}))
      await run(op+' rejection',()=>api[op](Promise.reject(err()),TypeError))
      await run(op+' success',()=>api[op](Promise.resolve(1)))
    }
  }
  const mock=Object.assign(function mock(){},{mock:{calls:[{arguments:[{color:'gold'}]},{arguments:[NaN]}]}})
  const checks=[
    ['toBe',-0,0],['toBe',NaN,NaN],['toEqual',cycle(1),cycle(1)],
    ['toEqual',{a:{b:1,c:2}},expect.objectContaining({a:{b:1}})],
    ['toEqual',{a:1},expect.objectContaining({b:1})],
    ['toBeNull',0],['toBeUndefined',undefined],['toBeDefined',null],['toBeTruthy',''],
    ['toBeInstanceOf',err(),Error],['toBeGreaterThan',2,2],['toBeGreaterThanOrEqual',2,2],
    ['toBeLessThan','2',3],['toBeLessThanOrEqual',2,2],['toBeCloseTo',1.001,1],['toBeCloseTo',0.5,0,0],
    ['toContain','abc','bc'],['toContain',new Set([1]),1],['toContain',[NaN],NaN],['toContain',[,],undefined],
    ['toMatch','a.b','a.b'],['toMatch','a+b$','a+b$'],['toMatch','a',/bb/],['toHaveLength','abc',2],
    ['toHaveProperty',{a:[{b:true}]},'a.0.b',true],['toHaveProperty',{a:undefined},'a',undefined],['toHaveProperty',{},'a',undefined],
    ['toMatchObject',{a:[{b:1,c:2}]},{a:[{b:1}]}],['toMatchObject',{a:[1,2]},{a:[1]}],
    ['toThrow',()=>1,TypeError],['toThrow',()=>{throw err()},'bad'],['toThrow',()=>{throw err()},/no/],['toThrow',null],
    ['toHaveBeenCalled',mock],['toHaveBeenCalledTimes',mock,2],['toHaveBeenCalledWith',mock,{color:'gold'}],
    ['toHaveBeenNthCalledWith',mock,3,NaN],['toHaveBeenNthCalledWith',mock,2,NaN],['toHaveBeenCalled',()=>{}]
  ]
  for(const [name,x,...args] of checks){
    const m=expect(x)
    await run(name,()=>m[name](...args))
    await run('not.'+name,()=>m.not[name](...args))
    if(name in m.resolves){
      await run('resolved.'+name,()=>expect(()=>Promise.resolve(x)).resolves[name](...args))
      await run('rejected.'+name,()=>expect(()=>Promise.reject(x)).rejects[name](...args))
    }
  }
  await run('wrong resolve',()=>expect(async()=>{throw err()}).resolves.toBe(1))
  await run('wrong reject',()=>expect(Promise.resolve(2)).rejects.toThrow())
  for(const y of [undefined,TypeError,Error,RangeError,'bad',/bad/,()=>true,()=>false,err()]){
    await run('throw',()=>expect(()=>{throw err()}).toThrow(y))
    await run('async throw',()=>expect(Promise.reject(err())).rejects.toThrow(y))
  }
  return results
}
