// These browser probes use the same views and measurements for both packages.
export async function placement(anchor) {
  document.body.style.cssText='margin:0;min-height:1300px'
  const rows=[], calls=[]
  const wait=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))
  const element=(style,parent=document.body)=>{
    const node=document.createElement('div')
    node.style.cssText=style
    parent.append(node)
    return node
  }
  const record=(name,node,scroll=node)=>{
    const rect=node.getBoundingClientRect()
    const style=node.style
    rows.push([name,node.dataset.anchorPlacement,style.position,style.display,style.maxWidth,style.maxHeight,
      style.left,style.top,rect.x,rect.y,rect.width,rect.height,scroll.scrollLeft,scroll.scrollTop,calls.splice(0)])
  }
  for(const [floating,target] of [[{},{}],[document.body,null],[document.body,{x:3}],
      [document.body,Object.assign(()=>{},{x:1,y:2})],[document.body,{x:2,y:3,height:null}]]){
    try {const stop=anchor(floating,target); stop(); rows.push(['accepted'])}
    catch(error){rows.push([error.name,error.message])}
  }
  const offset=(name,amount)=>node=>{
    calls.push([name,node.offsetWidth,node.style.maxWidth,node.style.display])
    return amount
  }
  const sheet=element('position:fixed;display:none;width:140px;height:100px;max-width:48px')
  const point={x:202.5,y:145.25,width:78,height:15}
  const options={placement:'right-end',offset:offset('gap',6),offsetX:offset('x',3),offsetY:offset('y',-2)}
  let stop=anchor(sheet,point,options)
  record('hidden',sheet)
  sheet.style.display='block'
  options.offset=offset('replaced',99)
  window.dispatchEvent(new Event('resize'))
  record('resize',sheet)
  point.x+=.6
  point.width+=.6
  await wait()
  record('right edge moved',sheet)
  stop()
  stop()
  point.x+=20
  window.dispatchEvent(new Event('scroll'))
  await wait()
  record('stopped',sheet)
  sheet.remove()

  const box=element('position:relative;left:52px;top:33px;width:400px;height:260px;border:3px solid;overflow:auto;transform:translate(3px, 5px)')
  const source=element('position:absolute;left:97px;top:85px;width:55px;height:32px',box)
  element('height:850px;width:850px',box)
  box.scrollTo(34,13)
  for (const mode of ['absolute','fixed']) {
    const panel=element('position:'+mode+';width:110px;height:95px;margin:3px;',box)
    stop=anchor(panel,source,{placement:'top-end',preferStablePlacement:true})
    record('parent '+mode,panel)
    box.scrollTo(52,55)
    await wait()
    record('parent scrolled '+mode,panel)
    source.style.top='190px'
    window.dispatchEvent(new Event('scroll'))
    record('remember '+mode,panel)
    stop()
    panel.remove()
    source.style.top='85px'
    box.scrollTo(34,13)
  }
  box.remove()

  const relative=element('position:fixed;width:160px;height:136px;padding:9px;overflow:auto')
  const scroller=element('margin:6px;width:124px;height:93px;overflow:auto',relative)
  const inner=element('width:660px;height:740px;position:relative',scroller)
  const match=element('width:73px;height:26px;position:absolute;top:322px;left:100px',inner)
  match.id='here'
  for(const placement of ['left-start','left-end','right','right-end','top-start','bottom-end']){
    scroller.scrollTo(65,120)
    stop=anchor(relative,{x:107,y:123,width:22,height:13},{placement,relativeTo:'#here',inset:true})
    record('nested '+placement,relative,scroller)
    stop()
  }
  stop=anchor(relative,{x:150,y:170},{relativeTo:'#here',offset:offset('gap',3)})
  record('before replacement',relative,scroller)
  match.remove()
  await wait()
  record('no match',relative,scroller)
  inner.append(match)
  await wait()
  record('match restored',relative,scroller)
  stop()
  relative.remove()
  const off=element('position:fixed;width:180px;height:50px')
  for(const [x,y] of [[100,100],[730,-22],[-40,600],[1,1]]){
    for(const side of ['top','bottom','left','right'])for(const edge of ['','-start','-end']){
      stop=anchor(off,{x,y,width:31,height:12},{placement:side+edge,inset:true,offset:4,offsetY:1})
      record([side+edge,x,y],off)
      stop()
    }
  }
  off.remove()
  return rows
}

export async function choreography(component, motion) {
  const {createElement:h,createRoot}=component
  const container=document.createElement('section')
  document.body.append(container)
  const root=createRoot(container),rows=[],effects=[],requests=[]
  const original=Element.prototype.animate
  Element.prototype.animate=function(frames,options) {
    const effect=original.call(this,frames,options)
    // Keep actual Web Animations alive and seek explicitly before interruptions.
    effect.playbackRate=.00001
    const keys=frames.map(frame=>Object.keys(frame).filter(key=>frame[key]!=null).sort())
    effects.push([this.id,keys,options])
    return effect
  }
  const wait=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))
  const finish=()=>{for(const animation of document.getAnimations())animation.finish()}
  const seek=node=>{
    for(const animation of node.getAnimations()) animation.currentTime=animation.effect.getTiming().duration/2
  }
  const animations=node=>node?.getAnimations().map(animation=>{
    const timing=animation.effect.getTiming()
    return [Math.sign(animation.playbackRate),timing.duration,timing.delay,timing.fill,timing.easing,
      animation.effect.getKeyframes().map(frame=>[
        frame.opacity==null ? null : Math.round(Number(frame.opacity)*100),
        frame.transform?.replace(/-?\d+(?:\.\d+)?/g,number=>String(Math.round(Number(number)*100)/100)),
        frame.transformOrigin
      ])]
  })
  const card=()=>container.querySelector('#card')
  const tile=()=>container.querySelector('#tile')
  let saved
  async function snapshot(label) {
    await wait()
    rows.push([label,!!card(),card()===saved,animations(card()),animations(tile()),
      effects.splice(0),requests.splice(0),tile()?.style.transformOrigin])
  }
  function show(visible,enter,exit){
    root.render(h('div',{},visible ? h('div',{key:'card',id:'card',mix:[
      motion.animateEntrance(enter),motion.animateExit(exit)
    ]},'card') : null))
  }
  const enter={duration:500,opacity:0,initial:false}
  show(true,enter,false)
  await snapshot('initial')
  show(false)
  await snapshot('removed')
  show(true,enter,false)
  await snapshot('subsequent')
  finish()
  await snapshot('enter done')
  show(true,true,true)
  saved=card()
  show(false)
  await snapshot('exit')
  seek(saved)
  show(true,true,true)
  await snapshot('reclaimed')
  finish()
  await snapshot('reclaim done')
  show(false)
  finish()
  await snapshot('released')
  const custom={duration:780,opacity:0,transform:'translateY(4px)',easing:'linear',
    transition:{opacity:{duration:440,delay:4}}}
  const leave=node=>{
    requests.push(node.id)
    return {...custom,width:'0px',transition:{...custom.transition,width:{duration:0}}}
  }
  show(true,custom,leave)
  await snapshot('grouped entrance')
  saved=card()
  seek(saved)
  show(false)
  await snapshot('reversed entrance')
  seek(saved)
  show(true,custom,leave)
  await snapshot('interrupted groups')
  finish()
  await snapshot('groups done')
  show(false)
  await snapshot('grouped exit')
  finish()
  await snapshot('deleted')
  show(true,false,()=>false)
  await snapshot('disabled')
  show(false)
  await snapshot('no exit')
  const grouped={duration:600,offset:.75,opacity:0,'--accentTone':'orange',
    transition:{opacity:{duration:300},'--accentTone':{duration:400}}}
  show(true,grouped,grouped)
  saved=card()
  saved.style.setProperty('--accentTone','navy')
  await snapshot('offset entrance')
  finish()
  await wait()
  show(false)
  await snapshot('offset exit')
  seek(saved)
  show(true,grouped,grouped)
  await snapshot('offset reclaim')
  finish()
  await wait()
  show(false)
  finish()
  await snapshot('offset released')
  show(true,false,{duration:600,opacity:0,transform:'none',transition:{transform:{duration:-1}}})
  saved=card()
  show(false)
  await snapshot('rejected exit')
  show(true,false,false)
  await snapshot('replacement')
  show(false)
  const position=(left,width,config)=>root.render(h('div',{},h('article',{
    id:'tile',mix:motion.animateLayout(config),
    style:{position:'relative',left:left+'px',width:width+'px',height:'32px'}
  },'layout')))
  position(0,80)
  await snapshot('layout initial')
  position(120,160)
  await snapshot('projected')
  const first=tile().getAnimations()[0]
  seek(tile())
  position(120,160)
  await snapshot('same target')
  rows.push(['same animation',first===tile().getAnimations()[0]])
  seek(tile())
  position(30,120,{duration:420,easing:'linear'})
  await snapshot('redirected')
  finish()
  await snapshot('layout done')
  position(90,200,{size:false})
  await snapshot('translation')
  finish()
  await snapshot('translated')
  position(90,180,{size:false})
  await snapshot('ignored resize')
  position(120,190,false)
  await snapshot('disabled layout')
  position(165,160,true)
  await snapshot('enabled layout')
  root.dispose()
  await wait()
  rows.push(['disposed',container.childElementCount,document.getAnimations().length])
  Element.prototype.animate=original
  container.remove()
  return rows
}

export async function directControllers(motion) {
  const target=document.createElement('button')
  document.body.append(target)
  await motion.animateEntrance(target,{duration:0,opacity:0})
  const layout=motion.animateLayout(target,()=>{target.style.marginLeft='48px'},{duration:350})
  const live=layout instanceof Animation
  layout.finish()
  await layout.finished
  await motion.animateExit(target,node=>({duration:0,opacity:node===target?0:1}))
  return [live,target.isConnected]
}

// Drive one real host through the mixin lifecycle. A second retention owner
// can remove, reclaim or abort it after WAAPI has already finished.
export async function exitRecovery(motion,direct=false){
  const results={}
  const cases=['split','invalidOffset','invalidTiming','offsetOnly']
  if(!direct)cases.push('single','aborted','detached','retained','superseded')
  for(const mode of cases){
    const node=document.body.appendChild(document.createElement('section'))
    node.style.setProperty('--accentTone','navy')
    const calls=results[mode]=[]
    const animate=node.animate.bind(node)
    node.animate=(frames,options)=>{
      const frame=frames[options.fill==='forwards'?frames.length-1:0]
      calls.push(['request',options.duration,frame.offset,frame['--accentTone']])
      const effect=animate(frames,options)
      effect.playbackRate=.00001
      const cancel=effect.cancel.bind(effect)
      effect.cancel=()=>{calls.push(['cancel',options.duration]);cancel()}
      return effect
    }
    const handle=Object.assign(new EventTarget(),{element:'section'})
    const send=(type,fields={})=>handle.dispatchEvent(Object.assign(new Event(type),{node,...fields}))
    const split=mode!=='single'
    const config=mode==='offsetOnly'?{duration:600,offset:.5}:{
      duration:600,opacity:0,'--accentTone':'orange',
      offset:mode==='invalidOffset'?1.2:.75,
      transition:split?{opacity:{duration:300},'--accentTone':{duration:mode==='invalidTiming'?-1:400}}:undefined
    }
    const controller=new AbortController()
    let persist
    if(!direct){
      const descriptor=motion.animateExit(config)
      descriptor.type(handle,'section')(...descriptor.args,{})
      send('insert')
      send('beforeRemove',{persistNode:fn=>{persist=fn}})
    }
    if(mode==='aborted')controller.abort()
    if(mode==='detached')node.remove()
    try{
      const done=direct?motion.animateExit(node,config):persist(controller.signal)
      if(mode==='split'||mode==='single'){
        for(const a of node.getAnimations())a.currentTime=a.effect.getTiming().duration*.8
        calls.push(['computed',getComputedStyle(node).getPropertyValue('--accentTone')])
        controller.abort()
        if(direct)void motion.animateEntrance(node)
        else send('reclaimed')
        calls.push(['inline',node.style.getPropertyValue('--accentTone')])
        for(const a of node.getAnimations())a.finish()
      }else if(mode==='superseded'){
        send('beforeRemove',{persistNode:fn=>{persist=fn}})
        controller.abort()
        await persist(AbortSignal.abort())
      }else{
        for(const a of node.getAnimations())a.finish()
      }
      await done
    }catch(error){calls.push(['failed',error.name])}
    send('remove')
    controller.abort()
    calls.push(['after',node.getAnimations().length])
    node.remove()
  }
  return results
}
