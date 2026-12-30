export function fixture(component,menu){
  const {createElement:h,createRoot}=component
  const item=(name,options={},attrs={})=>h('div',{mix:menu.item({name,...options}),...attrs},name)
  const trigger=context=>h('button',{mix:context?menu.contextTrigger():menu.trigger()},'Actions')
  const panel=entries=>h(menu.PopoverContext,{},h('section',{mix:menu.popover()},h('div',{mix:menu.list()},...entries)))
  const bad=()=>({
    boundary:h(menu.PopoverContext,{}),portal:h(menu.Portal,{}),
    trigger:trigger(false),contextTrigger:trigger(true),item:item('Orphan'),
    surface:h(menu.Context,{},h('div',{mix:menu.popover()})),
    wrong:h(menu.Context,{},h(menu.PopoverContext,{},h(menu.Context,{},h('div',{mix:menu.popover()})))),
    list:h('div',{mix:menu.list()}),submenu:h('div',{mix:menu.submenuTrigger({})}),
    duplicate:h(menu.Context,{},h(menu.Portal,{}),h(menu.Portal,{}))
  })
  function ssr(){
    const entries=[item('Open'),item('Invisible',{}, {hidden:true}),
      item('Grid',{type:'checkbox',checked:true,disabled:true}),item('Sort',{type:'radio'}),
      h(menu.Context,{label:'Files'},h('div',{mix:menu.submenuTrigger({disabled:true})},'Save'),
        panel([item('Cloud')]))]
    return {
      inline:h(menu.Context,{},trigger(false),panel(entries)),
      context:h(menu.Context,{label:'Edit'},trigger(true),panel(entries)),
      omitted:h(menu.Context,{},trigger(false),panel([
        h('div',{mix:menu.item()},'Unnamed'),
        h(menu.Context,{},h('div',{mix:menu.submenuTrigger()},'More'),panel([item('More')]))])),
      untyped:h(menu.Context,{},panel([item('Unknown',{type:'custom'})])),
      authored:h(menu.Context,{},h('a',{href:'/edit',id:'edit',mix:menu.trigger()}),
        panel([item('Edit',{}, {id:'edit-item',role:'option',tabIndex:4,'aria-disabled':'true'})])),
      portalled:h(menu.Context,{},trigger(false),h(menu.Portal,{},panel(entries))),
      ...bad()
    }
  }
  async function hydrate(html){
    const region=document.body.appendChild(document.createElement('main'))
    const parsed=new DOMParser().parseFromString(html,'text/html')
    region.append(...parsed.body.childNodes)
    const root=createRoot(region),nodes=[...region.querySelectorAll('*')]
    const button=region.querySelector('button'),list=region.querySelector('[role=menu]')
    root.render(ssr().inline)
    root.flush()
    const key=new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true})
    button.dispatchEvent(key)
    root.flush()
    await Promise.resolve()
    await Promise.resolve()
    const snapshot=[nodes.every(n=>region.contains(n)),key.defaultPrevented,
      button.getAttribute('aria-controls')===list.id,button.getAttribute('aria-expanded'),
      list.getAttribute('aria-labelledby')===button.id,list.parentElement.hasAttribute('data-open'),
      document.activeElement===list.firstElementChild,list.firstElementChild.dataset.highlighted]
    root.dispose()
    region.remove()
    return snapshot
  }
  function failures(){
    const rows=[]
    for(const [name,view] of Object.entries(bad())){
      const main=document.body.appendChild(document.createElement('main'))
      const root=createRoot(main)
      root.addEventListener('error',event=>rows.push([name,event.error.name,
        event.error instanceof TypeError?'':event.error.message]))
      root.render(view)
      root.flush()
      root.dispose()
      main.remove()
    }
    return rows
  }

  function app(portalled){
    const main=document.body.appendChild(document.createElement('main'))
    const root=createRoot(main),logs=[],refs={}
    const outlet=document.body.appendChild(document.createElement('aside'))
    let extra=[],disabled=true,locked=false
    function Observe(handle) {
      refs[handle.props.id]=handle.context.get(menu.Context)
      return ()=>null
    }
    const read=id=>document.getElementById(id)
    function label(node){
      if(!node)return null
      return node.id==='before'||node.id==='after'?node.id:
        node===document.body?'body':node.role==='menu'?'list':node.textContent.trim()
    }
    const event=phase=>(e,signal)=>{
      const {id,name,type,value,checked,label:text}=e.item
      logs.push([phase,e instanceof menu.MenuSelectEvent,e.bubbles,e.cancelable,id===e.target.id,
        e.currentTarget.role,name,text,type,value,checked??null])
      signal.addEventListener('abort',()=>logs.push(['abort',phase,signal.reason.name]))
    }
    function surface(key,children,transport){
      const suffix=key==='child'?{container:outlet}:{}
      const content=h(menu.PopoverContext,{},h('section',{mix:menu.popover()},
        h('div',{mix:[menu.list(),menu.onMenuSelect(event('capture'),true),menu.onMenuSelect(event('bubble'))]},...children)))
      return transport?h(menu.Portal,suffix,content):content
    }
    function actions(key){
      const context=key==='context'
      const entries=[item('Open'),item('Locked',{disabled}),item('Hidden',{}, {hidden:true}),
        item('Grid',{type:'checkbox',checked:false,value:'grid'}),
        item('Sort',{type:'radio',checked:true,searchValue:['Sort','Order']})]
      if(!context){
        entries.push(h(menu.Context,{},h(Observe,{id:'child'}),
          h('div',{mix:menu.submenuTrigger({disabled:locked,searchValue:'Write'})},'Save'),
          surface('child',[item('Local'),item('Cloud'),item('Other',{disabled:true})],true)))
        for(const {name,...options} of extra)entries.push(item(name,options))
      }
      return h(menu.Context,{label:context?'Actions':undefined},
        h(Observe,{id:key}),h('div',{},h('button',{mix:context?menu.contextTrigger():menu.trigger()},key),
          surface(key,entries,!context&&portalled)))
    }
    function render(){
      root.render(h('nav',{},h('input',{id:'before'}),actions('main'),h('input',{id:'after'}),actions('context')))
      root.flush()
    }
    render()
    const ctx=id=>refs[id??'main']
    const trigger=id=>ctx(id).triggerNode
    const list=id=>read(ctx(id).listId)
    const option=(text,id)=>Array.from(list(id).children).find(n=>n.textContent.trim()===text)
    function run([op,key,arg,extraArg]){
      switch(op){
        case 'focus':(read(key)??trigger(key)).focus();break
        case 'trigger':trigger(key).click();break
        case 'click':option(key,arg).click();break
        case 'menu':{
          const e=new MouseEvent('contextmenu',{clientX:key,clientY:arg,bubbles:true,cancelable:true})
          trigger('context').dispatchEvent(e)
          logs.push(['contextmenu',e.defaultPrevented])
          break
        }
        case 'edit':extra=key;disabled=arg??true;locked=extraArg??false;render();break
        case 'move':{
          const [x,y]=arg??[5,5]
          const target=key==='page'?document.body:option(key,extraArg)
          target.dispatchEvent(new PointerEvent('pointermove',{pointerType:'mouse',clientX:x,clientY:y,bubbles:true}))
          break
        }
        case 'aim':{
          const from=trigger('child'),to=ctx('child').surfaceNode
          const event=new PointerEvent('pointerleave',{pointerType:key,relatedTarget:to})
          const detached=document.createElement('span')
          logs.push(['aim',key,ctx().startHoverAim(from,to,event),
            ctx().startHoverAim(detached,to,event),ctx().startHoverAim(null,to,event)])
          break
        }
        case 'leave':{
          const source=trigger('child'),surface=ctx('child').surfaceNode
          const a=source.getBoundingClientRect,b=surface.getBoundingClientRect
          source.getBoundingClientRect=()=>new DOMRect(0,0,100,40)
          surface.getBoundingClientRect=()=>new DOMRect(175,0,120,130)
          source.dispatchEvent(new PointerEvent('pointerleave',{relatedTarget:option(key,arg),
            pointerType:'mouse',clientX:98,clientY:20}))
          source.getBoundingClientRect=a
          surface.getBoundingClientRect=b
          break
        }
        case 'key':{
          const event=new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...arg})
          document.activeElement.dispatchEvent(event)
          logs.push(['key',key,event.defaultPrevented])
          break
        }
        case 'transition':{
          const target=arg?option(arg):ctx().surfaceNode
          target.dispatchEvent(new TransitionEvent('transition'+key,{bubbles:true}))
          break
        }
        case 'highlight':ctx().highlight(option(key).id,{focus:true});break
        case 'activate':void ctx().activateItem(option(key).id);break
        case 'command':void ctx()[key](arg);break
        case 'outside':read('before').click();break
        case 'dispose':root.dispose();main.remove();outlet.remove();break
        default:throw Error('unknown menu command '+op)
      }
    }
    function snapshot(){
      const attrs=(node,names)=>names.split(' ').map(name=>node.getAttribute(name))
      return [label(document.activeElement),logs.splice(0),
        getComputedStyle(document.documentElement).overflow,
        [...document.querySelectorAll('[aria-owns]')].map(n=>[n.role,!!read(n.getAttribute('aria-owns'))]),
        ...['main','child','context'].map(key=>{
          const api=ctx(key),button=trigger(key),box=list(key),surface=api.surfaceNode
          return [api.isOpen,api.isRoot,api.label??null,api.state,api.closeAnimation,api.root===ctx(key==='child'?'main':key),
            api.hasOpenChild(),api.getOpenChild()===ctx('child'),label(read(api.activeId)),label(read(api.flashingId)),
            api.flashingChecked??null,api.triggerId===button?.id,
            button?[button.getAttribute('aria-controls')===api.listId,...attrs(button,'aria-expanded aria-haspopup')]:null,
            box?[box.getAttribute('aria-labelledby')===button?.id,...attrs(box,'role tabindex aria-label')]:null,
            surface?[...attrs(surface,'data-state data-open data-menu-submenu data-close-animation'),
              surface.style.getPropertyValue('--rmx-layer-order'),surface.hasAttribute('data-open')?
                [surface.dataset.anchorPlacement,surface.style.left,surface.style.top]:null]:null,
            box?[...box.children].filter(n=>n.role?.startsWith('menuitem')).map(n=>[label(n),
              ...attrs(n,'role aria-disabled aria-checked data-highlighted data-menu-flash data-submenu-state')]):null]
        })]
    }
    return {run,snapshot}
  }
  return {ssr,app,hydrate,failures}
}

export const steps=[
  ['focus','main'],'ArrowDown','ArrowUp','ArrowDown','ArrowDown','ArrowDown','ArrowDown','Home',
  'End','ArrowRight','ArrowDown','ArrowLeft','ArrowRight','End','Enter',40,75,
  ['trigger'],'ArrowDown','ArrowDown','Enter',40,80,['focus','main'],'ArrowDown','o','r','Backspace','Enter',125,
  ['trigger'],['click','Locked'],['click','Hidden'],['move','Grid'],['click','Grid'],125,
  ['trigger'],['click','Sort'],135,
  ['focus','main'],'ArrowUp','Shift+Tab',65,['focus','main'],'ArrowDown','End','ArrowRight','Tab',70,
  ['focus','context'],'Shift+F10','ArrowDown','End','Escape',80,
  ['menu',150,105],'Home','Enter',140,['focus','context'],['key','ContextMenu'],'Escape',80,
  ['edit',[{name:'Bookmark',type:'checkbox',value:'star',searchValue:['Add','Mark']},{name:'Queue',disabled:true}],false],
  ['focus','main'],'ArrowDown','ArrowDown','End','Home','m','Enter',135,
  ['trigger'],['move','Bookmark'],['click','Bookmark'],135,
  ['edit',[{name:'Archive',label:'  Zip    files  '},{name:'Résumé',searchValue:'Another'}]],
  ['trigger'],'z','Enter',135,['trigger'],'a','Enter',145,['edit',[]],
  ['trigger'],['move','Save'],280,30,['aim','touch'],['aim','mouse'],['aim','pen'],
  ['leave','Sort'],['move','Sort',[115,25]],['move','Sort',[135,34]],125,
  ['move','Sort',[145,40]],['move','Save'],310,['leave','Sort'],['move','Sort',[103,65]],
  ['move','Save'],310,['leave','Sort'],['move','Sort',[112,22]],['move','Sort',[112,22]],['move','Sort',[112,22]],
  ['move','Save'],310,['leave','Local','child'],['move','Local',[185,10],'child'],'Escape',110,
  ['command','open',{strategy:'first'}],['highlight','Locked'],['activate','Hidden'],['command','navigate','last'],
  ['command','openActiveSubmenu'],['command','closeAll'],95,
  ['edit',[],true,true],['trigger'],['move','Save'],['click','Save'],325,['key',' '],['outside'],80,
  ['edit',[]],['trigger'],['command','closeAll'],['transition','run'],125,
  ['transition','end','Open'],['transition','cancel'],65,
  ['trigger'],['command','closeAll'],['transition','run'],125,['transition','end'],65,
  ['command','open',{strategy:'none',focus:true}], 'End','ArrowRight','Shift+Tab',110,
  ['menu',115,465],['menu',215,164],['key','ArrowLeft'],'End','ArrowDown',['outside'],85,
  ['trigger'],['click','Save'],['click','Open'],135,
  ['trigger'],['click','Save'],['trigger'],130,
  ['command','open',{strategy:'last'}],['command','openActiveSubmenu'],['command','closeBranch',{focusTrigger:true}],130,
  ['command','open',{strategy:'last',focus:false}],['command','highlightSearchMatch','w'],['command','activateActive'],['outside'],130,
  ['trigger'],'End','ArrowRight','ArrowLeft','ArrowUp','ArrowRight','Shift+Tab',130,
  ['trigger'],'g','r','i','d','Backspace','Backspace',750,'o','Enter',150,
  ['trigger'],['move','Save'],260,['edit',[],true,true],120,['outside'],100,['edit',[]],
  ['trigger'],['move','Save'],50,['dispose'],400
]
