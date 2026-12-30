const pinned = location.hostname === 'reference.invalid'
const [component, runtime, dev, test, refresh] = pinned ? await Promise.all([
  import('remix/component'), import('remix/component/jsx-runtime'), import('remix/component/jsx-dev-runtime'),
  import('remix/component/test'), import('remix/component/dev/refresh')
]) : await Promise.all([
  import('/modules/component.js'), import('/modules/jsx-runtime.js'), import('/modules/jsx-dev-runtime.js'),
  import('/modules/component-test.js'), import('/modules/refresh.js')
])

function capture(fn) {
  try { fn(); return 'ok' } catch (e) { return [e.name,e.message] }
}

export function elements() {
  const rows = []
  const mark = Symbol.for('remix.element'), mix = Symbol.for('remix.toMixin'), flag = Symbol('flag')
  const item = {type(){}, args:[1]}
  const chain = (n, value) => n ? {[mix]:() => chain(n-1, value)} : value
  const Mixer = () => () => null
  const nested = {...runtime.jsx('section', {}), [mix](){throw Error('wrongly expanded')}}
  const values = [null,undefined,false,true,0,'',NaN,0n,item,[],Array(3),[item],[item,item],[0,[[],item]],
    chain(32,item),chain(2,[chain(1,item),false]),[item,chain(3,null)],nested,
    {[mark]:true,type:'a',props:null,[mix]:()=>item}]
  const props = [undefined,null,Object.freeze({}),Object.freeze({children:['text',0]}),
    Object.create({mix:[item]}),Object.create({mix:undefined}),
    ...values.map(mix=>Object.freeze({mix,[flag]:true,children:['Child',1n]}))]
  for (const api of [runtime,dev]) {
    rows.push([Object.keys(api).sort(),api.Fragment === runtime.Fragment,api.jsx === api.jsxDEV,
      api.jsx === api.jsxs,api.Fragment({})(),api.jsx('a').props===api.jsx('b',null).props])
    for (const make of [api.jsx,api.jsxs,api.jsxDEV]) {
      for (const type of ['em',Mixer]) for (const input of props) for (const key of [null,undefined,1n,0,'id',false]) {
        const el = make(type,input,key,true,{line:3},{})
        const {props:p} = el
        rows.push([Reflect.ownKeys(el).map(String),el.$rmx,el[mark],{...el}[mark],el.type===type,el.key===key,p===input,Object.isFrozen(p),
          p.children===input?.children,p[flag],Object.hasOwn(p,'mix'),p.mix===input?.mix,
          p.mix?.map(v=>v===item?'action':v===nested?'element':typeof v)])
      }
      for (const invalid of [chain(33,item),chain(20,[chain(13,item)]),{[mix](){return this}},{[mix](){throw new RangeError('mixin failed')}}]) {
        rows.push(capture(()=>make('button',{mix:invalid})))
      }
    }
  }
  return rows
}

export async function roots() {
  const rows = [Object.keys(test),Object.keys(refresh).sort()]
  const {jsx:h} = runtime
  const {render} = test
  for (const supplied of [false,true]) {
    let clicks=0, disposed=false
    function Theme(){}
    function Panel(handle) {
      const theme=handle.context.get(Theme)
      handle.signal.addEventListener('abort',()=>{disposed=true})
      return ()=>h('button',{mix:component.on('click',()=>{clicks++; handle.update()}),children:theme+' '+clicks})
    }
    const container = supplied ? document.body.appendChild(document.createElement('aside')) : undefined
    const scheduler = component.createScheduler(document)
    const ctx = render(h(Panel,{}),{container,scheduler,getContext:type=>type===Theme?'dark':undefined})
    const node=ctx.container
    rows.push([node.tagName,node===container,node.isConnected,ctx.$('button').textContent,ctx.$('missing'),
      ctx.$$('button') instanceof NodeList,ctx.$$('button').length,ctx.root.scheduler===scheduler])
    await ctx.act(()=>ctx.$('button').click())
    rows.push(ctx.$('button').textContent)
    await ctx.act(async()=>{await Promise.resolve();ctx.$('button').click()})
    rows.push(ctx.$('button').textContent)
    for(const fail of [()=>{throw Error('sync')},async()=>{throw Error('async')}]){
      try{await ctx.act(fail)}catch(e){rows.push(e.message)}
    }
    rows.push(capture(()=>ctx.$('['))[0])
    await ctx.act(()=>ctx.root.render(h('span',{children:'updated'})))
    rows.push([node.textContent,disposed,ctx.$$('button').length])
    ctx.cleanup(); ctx.cleanup()
    rows.push([node.isConnected,capture(()=>ctx.root),capture(()=>ctx.container),capture(()=>ctx.$('b')),capture(()=>ctx.$$('b'))])
    try{await ctx.act(()=>{})}catch(e){rows.push(e.message)}
  }
  const handles=[]
  function Counter(handle){
    let n=0
    handles.push(handle)
    return ()=>handle.props.name+' '+(++n)
  }
  function Other(){let n=0;return ()=>'other '+(++n)}
  const first=render(h(Counter,{name:'a'})), second=render(h(Counter,{name:'b'})), third=render(h(Other,{}))
  const boundary=document.body.appendChild(document.createElement('aside'))
  boundary.append('before',document.createComment('a'),document.createComment('b'),'after')
  const range=component.createRangeRoot([boundary.childNodes[1],boundary.childNodes[2]])
  range.render(h(Counter,{name:'range'}))
  range.flush()
  const snapshot=()=>rows.push([first.container.textContent,third.container.textContent,boundary.textContent,
    handles.map(handle=>handle.signal.aborted)])
  snapshot()
  second.cleanup()
  refresh.reconcileRoots()
  snapshot()
  refresh.setComponentStalenessCheck(type=>type===Counter)
  refresh.reconcileRoots()
  snapshot()
  refresh.setComponentStalenessCheck(null)
  range.dispose()
  refresh.reconcileRoots()
  snapshot()
  first.cleanup(); third.cleanup(); boundary.remove()
  refresh.reconcileRoots()
  rows.push([document.querySelectorAll('button,aside,span,div').length,handles.map(handle=>handle.signal.aborted)])
  return rows
}

export async function compiler() {
  const values=[]
  for(const path of ['/compiled-0.mjs','/compiled-1.mjs']) {
    const mod=await import(path)
    const root=test.render(mod.default)
    values.push(root.container.innerHTML)
    root.cleanup()
  }
  return values
}

// Verify the component's public fields and the record that receives each
// render. Keep the first read of an ID independent of the mount order.
export async function handles(legacy) {
  const {jsx:h}=runtime
  const options=legacy&&!pinned?{compatibility:'remix-3.5.0'}:{}
  const rows=[],handles=[]
  function Card(handle) {
    handles.push(handle)
    return ()=>handle.props.label
  }
  const a=test.render(h(Card,{label:'first'}),options)
  const b=test.render(h(Card,{label:'second'}),options)
  const [first,second]=handles
  const signal=first.signal
  const errors=[]
  a.root.addEventListener('error',event=>errors.push(event.error.name))
  try {
    if(legacy){
      rows.push([second.id,first.id,second.id])
      rows.push(Object.keys(first))
      // Assigning an accessor's own value is still a write.
      rows.push(...['id','signal','context','update','queueTask','frames','props','frame'].map(
        key=>[key,Reflect.set(first,key,first[key])]))
    }
    rows.push(['container',Reflect.set(a,'container',a.container)],['root',Reflect.set(a,'root',a.root)])
    const old=first.props
    const supplied={label:'local',draft:true}
    first.props=supplied
    const snapshot=()=>rows.push([a.container.textContent,old.label,first.props===supplied,
      first.props.label,'draft' in first.props,signal===first.signal])
    snapshot()
    await a.act(()=>{void first.update()})
    snapshot()
    await a.act(()=>a.root.render(h(Card,{label:'parent'})))
    snapshot()
    first.props=Object.freeze({label:'frozen'})
    await a.act(()=>a.root.render(h(Card,{label:'blocked'})))
    rows.push([a.container.textContent,...errors])
    first.props={}
    await a.act(()=>a.root.render(h(Card,{label:'recovered'})))
    snapshot()
  } finally {
    b.cleanup()
    a.cleanup()
  }
  rows.push([handles.length,signal.aborted])
  return rows
}
