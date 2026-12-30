// Run against the separate, locally served browser builds in Chromium.
export async function compare(api,{jsx:h,Fragment},{render}){
  const {on,ref,attrs,createElement,clientEntry,createRangeRoot}=api
  const results={}
  const check=(label,...values)=>{results[label]=structuredClone(values)}
  const caught=async fn=>{try{await fn();return 'no error'}catch(e){return e.message}}
  function Item(handle){
    const {props}=handle
    return ()=>h('b',{children:[props.id,':',handle.context.get(Panel)]})
  }
  const events=[],tasks=[],lifetimes=[],updates=[],references=[]
  let instance,stable,setupCount=0,renderCount=0
  function Panel(handle){
    const {props}=handle
    setupCount++
    instance=handle
    stable??=props
    lifetimes.push(handle.signal)
    let votes=0
    handle.queueTask(signal=>tasks.push(signal))
    return ()=>{
      renderCount++
      handle.context.set(props.title)
      return h('section',{class:props.theme,children:[
        h('button',{type:'button',disabled:props.disabled,
          mix:[attrs({'data-label':'vote'}),ref((node,signal)=>references.push({node,signal})),
            on('click',(_,signal)=>{
              events.push(signal)
              votes++
              handle.queueTask(signal=>tasks.push(signal))
              updates.push(handle.update())
            })],
          children:[props.title,' ',votes]}),
        props.keys.map(id=>h(Item,{id},id))
      ]})
    }
  }
  for(const supplied of [false,true]){
    const prefix=supplied?'existing':'default'
    const options={}
    const host=document.createElement('aside')
    if(supplied){
      host.innerHTML='<section class="first"><button type="button" data-label="vote">Tea 0</button><b>a:Tea</b><b>b:Tea</b></section>'
      document.body.appendChild(host)
      options.container=host
    }
    const original=host.querySelector('button')
    setupCount=renderCount=0
    stable=null
    for(const values of [events,tasks,lifetimes,updates,references])values.length=0
    const props={theme:'first',title:'Tea',keys:['a','b']}
    const ctx=render(h(Panel,props),options)
    const {container,root}=ctx
    const button=ctx.$('button')
    const first=ctx.$('b')
    const view=()=>[container.textContent,ctx.$('section').className,ctx.$('button')===button,
      ctx.$('button').disabled,ctx.$('button').dataset.label,ctx.$$('b').length,setupCount,renderCount,
      stable===instance.props,events.map(x=>x.aborted),tasks.map(x=>x.aborted),
      lifetimes.map(x=>x.aborted),references.map(x=>[x.node===button,x.signal.aborted])]
    check(prefix+' init',container.isConnected,container.tagName,ctx.$('x')===null,ctx.$$('b') instanceof NodeList,
      original===button,root instanceof EventTarget,view())
    await ctx.act(()=>button.click())
    check(prefix+' sync',view(),(await updates[0]).aborted)
    await ctx.act(async()=>{await Promise.resolve();button.click()})
    check(prefix+' async',view(),(await updates[0]).aborted,(await updates[1]).aborted)
    await ctx.act(()=>root.render(h(Panel,{title:'Mint',keys:['b','c','a'],disabled:true})))
    check(prefix+' reorder',view(),ctx.$$('b')[2]===first,Object.hasOwn(stable,'theme'))
    await ctx.act(()=>root.reconcile())
    check(prefix+' reconcile',view())
    await ctx.act(()=>root.render(h(Panel,{...props,keys:['b']})))
    check(prefix+' prune',view(),first.isConnected)
    check(prefix+' thrown',await caught(()=>ctx.act(()=>{throw Error('test failure')})))
    const {cleanup}=ctx
    cleanup()
    cleanup()
    check(prefix+' cleanup',container.isConnected,lifetimes.map(x=>x.aborted),references.map(x=>x.signal.aborted),
      tasks.map(x=>x.aborted),events.map(x=>x.aborted),
      await Promise.all([()=>ctx.container,()=>ctx.root,()=>ctx.$('b'),()=>ctx.$$('b'),()=>ctx.act(()=>{})].map(caught)))
  }
  function Read(handle){return ()=>h('p',{children:handle.context.get(Panel)})}
  const ctx=render(h(Read,{}),{getContext:key=>key===Panel?'outer':'other'})
  check('external context',ctx.container.textContent)
  await ctx.act(()=>ctx.root.render(h(Fragment,{children:[true,null,0,'Hello',false,[h('strong',{children:'one'}),h('span',{children:'two'})]]})))
  check('fragment',ctx.container.innerHTML)
  await ctx.act(()=>ctx.root.render(h('svg',{children:h('circle',{cx:4})})))
  check('svg',ctx.$('circle').namespaceURI,ctx.$('circle').getAttribute('cx'))
  await ctx.act(()=>ctx.root.render(null))
  check('empty',ctx.container.childNodes.length)
  ctx.cleanup()
  const parent=document.createElement('div')
  parent.innerHTML='<i>X</i><!--start--><b>hello</b><!--end--><i>Y</i>'
  document.body.appendChild(parent)
  const old=parent.querySelector('b')
  const range=createRangeRoot([parent.childNodes[1],parent.childNodes[3]])
  range.render(h('b',{children:'hello'}))
  range.flush()
  check('adopt',old===parent.querySelector('b'),parent.textContent)
  range.render([h('b',{children:'updated'}),'!!'])
  range.flush()
  check('range',parent.textContent)
  range.dispose()
  check('disposed range',parent.textContent)
  parent.remove()
  const x=()=>()=>null
  check('entry',clientEntry('file:///x#X',x)===x,x.$entry,x.$entryId,await caught(()=>clientEntry('',x)))
  const node=createElement('div',{key:0,title:'Test'},[1,[false,'A']],null)
  check('create element',node.props,node.key,node.type)
  const pause=()=>new Promise(resolve=>setTimeout(resolve,15))
  const wait=async pred=>{for(let i=0;i<100&&!pred();i++)await pause();if(!pred())throw Error('Timed out waiting for frame')}
  const adopted=document.createElement('section')
  adopted.innerHTML='<style>i{color:blue}</style><b>start</b>'
  document.body.append(adopted)
  const calls=[]
  const app=render(h('b',{children:'next'}),{container:adopted,styleManager:{
    adoptServerStyles(scope){calls.push(scope===adopted);scope.querySelector('style').remove();return new Set()}
  }})
  check('style-manager',calls,app.container.innerHTML)
  app.cleanup()
  let outer,src='/a'
  function Named(handle){
    outer=handle
    return ()=>h('section',{children:['before',h(api.Frame,{name:'album',src,fallback:h('i',{children:'waiting'})}),'after']})
  }
  const requests=[]
  let release,held
  const test=render(h(Named,{}),{frameInit:{
    src:'/root',
    resolveFrame(url,{target,signal,method}){
      requests.push([url,target,method,signal.aborted])
      if(url==='/held')return new Promise(resolve=>{held=signal;release=resolve})
      if(url==='/b')return h('strong',{children:'two'})
      if(url==='/c')return new Response('<em>three</em>')
      return '<em>one</em>'
    }
  }})
  const frame=outer.frames.get('album')
  function record(){
    return [outer.frame===outer.frames.top,outer.frame.src,frame?.src,test.container.textContent,outer.frames.get('missing')===undefined]
  }
  check('standalone fallback',...record())
  await wait(()=>test.$('em'))
  check('standalone html',...record())
  src='/b'
  await test.act(()=>outer.update())
  await wait(()=>test.$('strong'))
  check('standalone jsx',...record())
  await frame.reload({src:'/c'})
  check('standalone response',...record())
  await frame.replace(h('span',{children:'local'}))
  await pause()
  check('standalone replace',...record())
  const pending=frame.reload({src:'/held'})
  await wait(()=>held)
  test.cleanup()
  release('<strong>late</strong>')
  await pending
  check('standalone cleanup',held.aborted,!!outer.frames.get('album'),requests,outer.signal.aborted)
  let coalesce,reason,draws=0
  function Batch(handle){
    coalesce=handle
    return ()=>{
      draws++
      try{handle.update()}catch(e){reason=e.message}
      return h('p',{children:draws})
    }
  }
  const batch=render(h(Batch,{}))
  const lifetimeSignal=coalesce.signal
  const first=coalesce.update(),second=coalesce.update()
  await batch.act(()=>{})
  const signal=await first
  check('coalesced',reason,first===second,signal===await second,draws,batch.container.textContent)
  batch.cleanup()
  check('post removal',lifetimeSignal.aborted,signal.aborted,(await coalesce.update()).aborted)
  return results
}
