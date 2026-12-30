// Compare each independently mounted subscription across dispatches and teardown.
const events = {
  controls: [
    ['toggle','ToggleChange',[true]],
    ['accordion','AccordionChange',[['Sydney'],{accordionType:'multiple',itemValue:'Sydney'}]],
    ['tabs','TabsChange',['Sydney','Darwin']]
  ],
  feedback: [
    ['form','InputValidation',[{field:'airport',errorId:'airport-errors',errors:['Required'],touched:true}]]
  ],
  picker: [
    ['select','SelectChange',[{value:'SYD',label:'Sydney',optionId:'airport'}]],
    ['combobox','ComboboxChange',[{value:null,label:null,optionId:null}]],
    ['autocomplete','AutocompleteValueChange',[{value:'Perth',reason:'input'}]],
    ['autocomplete','AutocompleteQueryChange',[{query:'per',signal:new AbortController().signal}]],
    ['menu','MenuSelect',[{name:'Open',type:'item'}]],
    ['tooltip','TooltipOpenChange',[true,'trigger-hover']],
    ['dialog','DialogChange',[false,'escape-key',new KeyboardEvent('keydown',{key:'Escape'})]]
  ]
}
export async function subscriptions(reference, group) {
  const targets = {controls:'/ui.js',picker:'/choices.js',feedback:'/bindings.js'}
  const trace = {}
  for(const [file,name,args] of events[group]) {
    const path = reference?'/ui/dist/'+file+'.js':targets[group]
    const api = await import(path)
    const subscribe = api['on'+name]
    const EventType = api[name+'Event']
    for(const capture of [true,false]) for(const unmount of [false,true]) {
      const host=document.createElement('aside')
      document.body.append(host)
      let stop,dispose
      const steps=[]
      const signals=[]
      const changed=(event,signal)=>{
        steps.push([event.type,event.eventPhase,event.bubbles,event.composed,event.cancelable,
          event.currentTarget===host.firstElementChild,event.target===host.querySelector('span'),
          event.checked,event.value,event.itemValue,event.accordionType,event.activeTab,
          event.previousActiveTab,event.label,event.optionId,event.open,event.reason,
          event.sourceEvent?.key,event.item,event.query,event.signal?.aborted,
          event.signal!==signal,signal instanceof AbortSignal,event.field,event.errorId,event.touched,
          event.errors,event.errors!==args[0]?.errors])
        signals.push(signal)
        signal?.addEventListener('abort',()=>steps.push(signal.reason.name))
      }
      if(reference) {
        const {createElement:h,createRoot}=await import('@remix-run/component')
        const root=createRoot(host)
        const render=mix=>root.render(h('div',{mix},h('span',{},'event target')))
        render(subscribe(changed,capture))
        stop=()=>render(undefined)
        dispose=()=>root.dispose()
      } else {
        const parent=document.createElement('div')
        parent.append(document.createElement('span'))
        host.append(parent)
        stop=subscribe(parent,changed,capture)
        dispose=()=>{stop();parent.remove()}
      }
      const child=host.querySelector('span')
      for(let i=0;i<2;i++){
        child.dispatchEvent(new EventType(...args))
        steps.push(signals.map(s=>s?.aborted))
      }
      if(!unmount) {
        stop()
        if(child!==host.querySelector('span')) throw Error('replaced subscription target')
        child.dispatchEvent(new EventType(...args))
      }
      dispose()
      steps.push(signals.map(s=>s?.aborted))
      host.remove()
      trace[[name,capture,unmount].join(' ')]=steps
    }
  }
  return trace
}
