// The same views are rendered by both packages in clean, independent pages.
export function controls({component, tabs, accordion, toggle, button}) {
  const h=component.createElement
  const keys=['Sydney & north','Darwin','Київ']
  const trace=[], signals=[]
  const track=(event,signal) => {
    const name=event.type.slice(4)
    trace.push([name,event.currentTarget===event.target,event.activeTab,event.previousActiveTab,
      event.value,event.itemValue,event.accordionType,event.checked,event.eventPhase])
    signals.push(signal)
    signal.addEventListener('abort',()=>trace.push([name,'abort',signal.reason.name]))
  }
  function tabView(props={}, names=keys) {
    return h(tabs.Context,{
      onActiveTabChange:name=>trace.push(['tab request',name]), ...props
    }, h('section',{mix:[tabs.root(),tabs.onTabsChange(track,true)]},
      h('nav',{mix:tabs.list()},names.map(name=>h('button',{
        key:name,mix:tabs.tab({name,disabled:name===keys[1]})
      }, name))),
      names.map(name=>h('article',{key:name,mix:tabs.panel({name})},'panel '+name))))
  }
  function accordionView(props={}, names=keys) {
    return h(accordion.Context,{
      onValueChange:value=>trace.push(['accordion request',value]), ...props
    }, h('section',{mix:[accordion.root(),accordion.onAccordionChange(track)]},
      names.map(name=>h(accordion.ItemContext,{key:name,value:name,disabled:name===keys[1]},
        h('article',{mix:accordion.item()},
          h('button',{mix:accordion.trigger()},name),
          h('aside',{mix:accordion.content()},'panel '+name))))))
  }
  function switchView(tag,props={},host={}) {
    const options={
      inputRef:(node,signal)=>{
        trace.push(['input',node.type])
        signal.addEventListener('abort',()=>trace.push(['input','removed']))
      },
      onCheckedChange:value=>trace.push(['checked',value]), ...props
    }
    return h(tag,{...host,mix:[toggle.toggle(options),toggle.onToggleChange(track)]})
  }
  function buttonView(tag,options,props={}) {
    return h('form',{action:'/received'},h(tag,{
      ...props,mix:[
        component.on('click',event=>{
          trace.push(['click',event.shiftKey,event.ctrlKey,event.detail,event.composed])
          event.preventDefault()
        }),
        button.button(options)
      ]
    },h('span',{},'Save')))
  }
  const ssr=[
    tabView(),tabView({disabled:true}),tabView({activeTab:keys[2]}),
    accordionView(),accordionView({type:'multiple',defaultValue:[keys[0],keys[2]]}),
    accordionView({collapsible:false,value:keys[2]}),accordionView({disabled:true}),
    switchView('input',{defaultChecked:true,disabled:true,name:'send',value:'yes',required:true}),
    switchView('input',{readOnly:true,tabIndex:-1}),switchView('button'),switchView('div',{disabled:true}),
    buttonView('button',{disabled:true}),buttonView('a',{disabled:true},{href:'/test'}),
    buttonView('div',{focusableWhenDisabled:true,disabled:true}),buttonView('span',{}, {tabindex:4}),
    h('button',{mix:toggle.toggle()}),h('button',{mix:toggle.toggle(undefined)}),
    h('button',{mix:tabs.tab({name:'no context'})}),h('button',{mix:accordion.trigger()})
  ]
  async function interact() {
    const container=document.createElement('main')
    document.body.append(container)
    const root=component.createRoot(container)
    const all=selector=>Array.from(container.querySelectorAll(selector))
    const get=selector=>container.querySelector(selector)
    const wait=async()=>{await Promise.resolve(); await new Promise(resolve=>requestAnimationFrame(resolve))}
    const render=async view=>{root.render(view); await wait()}
    const key=(node,name,type='keydown',options={})=>{
      const event=new KeyboardEvent(type,{key:name,bubbles:true,cancelable:true,...options})
      node.dispatchEvent(event)
      trace.push([type,name,event.defaultPrevented])
    }
    const press=async (node,name,options)=>{
      key(node,name,'keydown',options)
      key(node,name,'keyup',options)
      await wait()
    }
    const attr=node=>['role','aria-selected','aria-checked','aria-expanded','aria-disabled','aria-hidden',
      'aria-readonly','aria-required','tabindex','type','data-disabled','data-state','data-type',
      'disabled','hidden','inert','required','readonly','name','value'].map(name=>node.getAttribute(name))
    const group=()=>{
      const buttons=all('button')
      const panels=all('[role="tabpanel"],aside')
      trace.push(['group',buttons.indexOf(document.activeElement),attr(get('section')),
        get('nav') && attr(get('nav')),buttons.map((node,i)=>{
          const panel=panels[i]
          return [node.textContent,attr(node),attr(panel),node.getAttribute('aria-controls')===panel.id,
            panel.getAttribute('aria-labelledby')===node.id,!!node.id,!!panel.id]
        })])
    }
    await render(tabView())
    group()
    const first=get('button')
    trace.push(['escaped',first.id.endsWith('-Sydney-20-26-20north-tab')])
    first.focus()
    for(const name of ['ArrowRight','ArrowDown','ArrowLeft','Home','End','Enter',' ','Escape']){
      await press(document.activeElement,name)
      group()
    }
    await render(tabView({},keys.toReversed()))
    get('button').click()
    await wait()
    group()
    await render(tabView({activeTab:keys[0]}))
    all('button')[2].click()
    await wait()
    group()
    await render(tabView({disabled:true}))
    all('button')[0].click()
    await wait()
    group()
    await render(accordionView({defaultValue:keys[0],collapsible:false}))
    group()
    first.dispatchEvent(new MouseEvent('click',{bubbles:true}))
    get('button').focus()
    get('button').click()
    await wait()
    group()
    for(const name of ['ArrowUp','ArrowDown','End','Home','ArrowLeft']){
      await press(document.activeElement,name)
      group()
    }
    all('button')[2].click()
    await wait()
    group()
    await render(accordionView({type:'multiple',defaultValue:[keys[0]]}))
    for(const i of [2,0,2]) {
      all('button')[i].click()
      await wait()
      group()
    }
    await render(accordionView({value:keys[2]}))
    all('button')[0].click()
    await wait()
    group()
    await render(accordionView({disabled:true}))
    group()
    for(const tag of ['div','button','input']){
      for(const props of [{defaultChecked:true},{readOnly:true},{disabled:true},{checked:true},{required:true}]){
        await render(switchView(tag,props))
        const node=get('[role=switch]')
        const state=()=>trace.push(['switch',tag,attr(node),node.checked])
        state()
        node.click()
        await wait()
        state()
        await press(node,' ')
        state()
      }
    }
    for(const tag of ['div','button','a']){
      for(const options of [{},{disabled:true},{disabled:true,focusableWhenDisabled:true},{}]){
        await render(buttonView(tag,options,tag==='a'?{href:'#link'}:{}))
        const node=get('form').firstElementChild
        trace.push(['button',tag,attr(node)])
        node.click()
        await press(node,'Enter',{shiftKey:true})
        await press(node,' ',{ctrlKey:true})
        key(node,' ','keydown')
        node.dispatchEvent(new FocusEvent('blur'))
        key(node,' ','keyup')
        key(node,'Enter','keydown',{isComposing:true})
        key(get('span'),'Enter')
        for(const type of ['mousedown','pointerdown']) {
          const event=new MouseEvent(type,{cancelable:true,bubbles:true})
          trace.push([type,node.dispatchEvent(event)])
        }
        if(tag==='button') {
          const event=new SubmitEvent('submit',{submitter:node,bubbles:true,cancelable:true})
          trace.push(['submit',node.form.dispatchEvent(event)])
        }
      }
    }
    // Exercise the public context methods from a user-authored child.
    // The two Context exports have independent provider identities.
    let groupApi, itemApi, tabsApi
    function Inspector(handle) {
      groupApi=handle.context.get(accordion.Context)
      itemApi=handle.context.get(accordion.ItemContext)
      tabsApi=handle.context.get(tabs.Context)
      return ()=>null
    }
    await render(h(tabs.Context,{},h('section',{mix:tabs.root()},
      h('button',{mix:tabs.tab({name:'city'})},'City'),
      h(accordion.Context,{collapsible:false},h('div',{mix:accordion.root()},
        h(accordion.ItemContext,{value:'inside'},
          h('button',{mix:accordion.trigger()},'Inside'),h(Inspector,{})))))))
    const context=()=>trace.push(['context',groupApi.type,groupApi.isOpen('inside'),
      itemApi.open,itemApi.disabled,itemApi.lockedOpen,Reflect.set(itemApi,'open',!itemApi.open),
      itemApi.value,groupApi.getTriggerId('inside')===itemApi.triggerId,
      groupApi.getTriggerId('other')===undefined,groupApi.getPanelId('inside').endsWith('-inside-panel'),
      tabsApi.activeTab,tabsApi.isActiveTab('city'),tabsApi.getTabId('city')===get('button').id])
    context()
    groupApi.toggleItem('inside')
    await wait()
    context()
    groupApi.toggleItem('inside')
    tabsApi.activateTab('elsewhere')
    await wait()
    context()
    tabsApi.activateTabInDirection('elsewhere','previous')
    await wait()
    context()
    root.dispose()
    await wait()
    trace.push(['dispose',signals.length,signals.every(signal=>signal.aborted),container.childElementCount])
    return JSON.parse(JSON.stringify(trace))
  }
  return {ssr,interact}
}
