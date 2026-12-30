// The same application is rendered by the locked reference and the installed
// packages. Browser steps advance a virtual clock so each timer edge is visible.
export function scenario(component,tip){
  const {createElement:h,createRoot}=component
  function ssr(){
    const trigger=h('button',{mix:tip.trigger()})
    const arrow=h('span',{mix:tip.arrow()})
    const popup=h('div',{mix:tip.popup()},arrow)
    const pair=(options,extra=[])=>h(tip.Context,options,trigger,popup,...extra)
    return {
      closed:pair({}),open:pair({defaultOpen:true}),disabled:pair({open:true,disabled:true}),
      group:h(tip.GroupContext,{},pair({defaultOpen:true,open:false}),pair({open:true})),
      authored:h(tip.Context,{open:true},
        h('button',{mix:tip.trigger(),'data-state':'custom','aria-describedby':'description'}),
        h('aside',{id:'description',className:'popup',role:'tooltip',tabIndex:3,mix:tip.popup({placement:'bottom'})},
          h('span',{'aria-hidden':'false',mix:tip.arrow({padding:0})}))),
      orphanTrigger:trigger,orphanPopup:popup,orphanArrow:arrow
    }
  }
  const id=name=>document.getElementById(name)
  function hydrate(html) {
    const region=document.body.appendChild(document.createElement('main'))
    const parsed=new DOMParser().parseFromString(html,'text/html')
    region.append(...parsed.body.childNodes)
    const originals=[...region.querySelectorAll('*')]
    const root=createRoot(region)
    root.render(ssr().open);root.flush()
    const result=[...originals.map(node=>region.contains(node)),
      originals[0].dataset.state,originals[1].hasAttribute('data-open'),originals[2].ariaHidden]
    root.dispose()
    region.remove()
    return result
  }
  function application() {
    const main=document.body.appendChild(document.createElement('main'))
    const root=createRoot(main)
    const state={one:{},two:{},fixed:{open:false},blocked:{disabled:true}}
    const settings={delay:200,closeDelay:55,timeout:400}
    const events=[],signals=[],api={}
    let group
    function Observe(handle){
      api[handle.props.name]=handle.context.get(tip.Context)
      group=handle.context.get(tip.GroupContext)
      return ()=>null
    }
    const listener=phase=>(event,signal)=>{
      events.push([phase,event.target.id,event.open,event.reason,event.currentTarget.id,
        event instanceof tip.TooltipOpenChangeEvent,event.bubbles,event.cancelable])
      signal.addEventListener('abort',()=>signals.push([phase,signal.reason?.name]))
    }
    function item(name){
      const {position,padding,portal,hidden,...options}=state[name]
      const text=h('div',{id:name+'-hint',role:'tooltip',mix:tip.popup(position)},'A useful hint',
        h('span',{mix:tip.arrow({padding})}))
      return h(tip.Context,{...options,key:name,onOpenChange:(open,reason)=>events.push(['callback',name,open,reason])},
        h(Observe,{name}),
        h('button',{id:name,'aria-describedby':name+'-hint',mix:tip.trigger()},name),
        hidden?null:portal?h(component.Portal,{},text):text)
    }
    function render(){
      root.render(h('article',{id:'owner',mix:[tip.onTooltipOpenChange(listener('capture'),true),
        tip.onTooltipOpenChange(listener('bubble'))]},
        h('input',{id:'before'}),h(tip.GroupContext,settings,...Object.keys(state).map(item)),
        h('input',{id:'after'})))
      root.flush()
    }
    function action([op,name,arg,kind]){
      const node=id(name)
      switch(op){
        case 'change':Object.assign(state[name],arg);render();break
        case 'group':Object.assign(settings,name);render();break
        case 'focus':node.focus();break
        case 'window':window.dispatchEvent(new Event('blur'));break
        case 'escape':document.activeElement.dispatchEvent(new KeyboardEvent('keydown',
          {key:'Escape',bubbles:true,cancelable:true,...name}));break
        case 'hide':case 'show':case 'dismiss':api[name][op](arg);break
        case 'move':case 'enter':case 'leave':case 'down':{
          const source=node??document.body
          const [clientX=0,clientY=0,related]=arg??[]
          source.dispatchEvent(new PointerEvent('pointer'+op,{pointerType:kind??'mouse',
            clientX,clientY,relatedTarget:id(related),bubbles:op==='move'||op==='down',composed:true}))
          break
        }
        case 'css':Object.assign(node.style,arg);break
        case 'animate':node.animate({opacity:[0.9,1]},{duration:60000,iterations:arg?Infinity:1});break
        case 'cancel':for(const a of node.getAnimations())a.cancel();break
        case 'finish':for(const a of node.getAnimations())if(a.effect.getComputedTiming().endTime!==Infinity)a.finish();break
        case 'dispose':root.dispose();break
        default:throw Error('unknown tooltip action '+op)
      }
    }
    function snapshot(){
      return [document.activeElement.id,events.splice(0),signals.splice(0),group.warm,group.delay,group.closeDelay,
        getComputedStyle(document.documentElement).overflow,...Object.keys(state).map(name=>{
          const context=api[name],trigger=id(name),popup=id(name+'-hint'),arrow=popup?.querySelector('span')
          return [context.open,context.disabled,context.instant,context.trigger===trigger,
            context.popup===popup,context.arrow?.node===arrow,context.arrow?.padding??null,
            trigger?.dataset.state??null,trigger?.getAttribute('aria-describedby')??null,
            popup?.role??null,popup?.tabIndex??null,popup?.dataset.state??null,
            popup?.hasAttribute('data-open')??false,popup?.hasAttribute('data-instant')??false,
            popup?.style.getPropertyValue('--rmx-layer-order')??'',
            popup?.getClientRects().length?[popup.dataset.anchorPlacement,popup.style.left,popup.style.top,
              arrow.dataset.side,arrow.hasAttribute('data-uncentered'),arrow.style.left,arrow.style.top,arrow.ariaHidden,
              getComputedStyle(arrow).pointerEvents]:null]
        })]
    }
    render()
    return {action,snapshot}
  }
  async function insidePopover(p) {
    const container=document.body.appendChild(document.createElement('main'))
    const root=createRoot(container),log=[]
    function render(open){
      const content=h(tip.Context,{delay:0,onOpenChange:(open,reason)=>log.push(['hint',open,reason])},
        h('button',{id:'child',mix:tip.trigger()},'Help'),
        h(component.Portal,{},h('div',{id:'hint',mix:tip.popup()},'Detail')))
      root.render(h(p.Context,{},h('button',{id:'source',mix:p.anchor({})},'Entry'),
        h(p.SurfaceContext,{},h('section',{id:'owner',
          mix:p.surface({open,onHide:r=>log.push(['owner',r.reason])})},content))))
      root.flush()
    }
    async function state(){
      await Promise.resolve()
      root.flush()
      const read=node=>[node.hasAttribute('data-open'),node.style.getPropertyValue('--rmx-layer-order')]
      log.push([read(id('owner')),read(id('hint')),getComputedStyle(document.documentElement).overflow])
    }
    const enter=()=>id('child').dispatchEvent(new PointerEvent('pointerenter',{pointerType:'mouse'}))
    render(true)
    enter()
    await state()
    for(let i=0;i<2;i++){
      document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))
      await state()
    }
    id('child').dispatchEvent(new PointerEvent('pointerleave',{pointerType:'mouse'}))
    enter()
    await state()
    document.body.dispatchEvent(new PointerEvent('pointerdown',{pointerType:'mouse',bubbles:true}))
    document.body.click()
    await state()
    enter()
    await state()
    render(false)
    await state()
    root.dispose();container.remove()
    return log
  }
  function failures(){
    const trigger=h('button',{mix:tip.trigger()}),popup=h('div',{mix:tip.popup()})
    const cases={trigger,popup,arrow:h('span',{mix:tip.arrow()}),
      missingTrigger:h(tip.Context,{open:true},popup),
      leavingWindow:h(tip.Context,{open:true},trigger,popup)}
    const rows=[]
    for(const [name,view] of Object.entries(cases)){
      const region=document.body.appendChild(document.createElement('main'))
      const root=createRoot(region)
      const record=source=>event=>{
        rows.push([name,source,event.error?.name])
        event.preventDefault()
      }
      const uncaught=record('window')
      root.addEventListener('error',record('root'))
      window.addEventListener('error',uncaught)
      try{
        root.render(view);root.flush()
        if(name==='leavingWindow')region.firstChild.dispatchEvent(
          new PointerEvent('pointerleave',{pointerType:'mouse',relatedTarget:window}))
        rows.push([name,'state',region.childElementCount,!!region.querySelector('[data-open]')])
      }finally{
        root.dispose()
        region.remove()
        window.removeEventListener('error',uncaught)
      }
    }
    return rows
  }
  return {ssr,hydrate,application,insidePopover,failures}
}

export const steps=[
  ['focus','before'],'Tab',['focus','one'],['escape',{repeat:true}],['escape'],['window'],['focus','after'],
  ['enter','one',[],'touch'],250,['enter','one'],100,['leave','one'],210,
  ['enter','one'],198,2,['enter','two'],['leave','two'],55,
  ['enter','blocked'],400,['enter','fixed'],200,['change','fixed',{open:true}],['escape'],
  ['change','fixed',{open:false}],['change','blocked',{disabled:false,delay:0}],['enter','blocked'],
  ['change','blocked',{disabled:true}],['change','blocked',{disabled:true}],['enter','one'],['down','after'],
  ['leave','one'],500,['enter','one'],200,['down','one'],['enter','one'],300,['leave','one'],
  ['enter','one'],250,['down','one',[],'touch'],['leave','one'],
  ['focus','before'],['focus','one'],['focus','one-hint'],['focus','after'],
  ['change','fixed',{open:true}],['change','fixed',{disabled:true}],['change','fixed',{disabled:true}],
  ['change','fixed',{disabled:false}],['change','fixed',{open:false}],490,
  ['group',{delay:10,closeDelay:10,timeout:60}],['enter','one'],10,['leave','one',[320,180]],10,60,
  ['change','one',{delay:0,closeDelay:0,position:{placement:'bottom',offset:40}}],
  ['css','one',{position:'fixed',left:'120px',top:'120px'}],
  ['enter','one'],20,['leave','one',[160,152]],['move',null,[160,160]],119,1,
  ['enter','one'],['leave','one',[160,152]],['move',null,[160,160]],['move',null,[160,160]],['move',null,[160,160]],
  ['enter','one'],['leave','one',[160,152]],['move',null,[360,168]],
  ['enter','one'],['leave','one',[160,152]],['move',null,[160,164],'pen'],
  ['enter','one'],['leave','one',[160,152]],['move',null,[160,158]],['enter','one-hint'],320,
  ['leave','one-hint',[160,193,'one']],['enter','one'],['down','after'],
  ['show','one','trigger-hover'],['animate','one-hint'],['hide','one','trigger-hover'],
  ['show','one','trigger-focus'],['cancel','one-hint'],['animate','one-hint'],
  ['hide','one','trigger-hover'],['enter','two'],['finish','one-hint'],['down','after'],
  ['change','one',{position:{placement:'right-start'},portal:true,padding:12}],
  ['show','one','trigger-focus'],36,['css','one-hint',{transform:'scale(0.8)'}],36,
  ['css','one',{left:'580px',top:'0px'}],36,['animate','one-hint',true],['hide','one','trigger-hover'],
  ['show','one','trigger-hover'],['change','one',{hidden:true}],['change','one',{hidden:false}],
  ['hide','one','trigger-focus'],['enter','one'],['dispose'],800
]
