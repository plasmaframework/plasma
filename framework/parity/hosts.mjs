export async function compare({Portal,createRoot,on,ref},{jsx:h}){
  const out={},errors=[],events=[]
  const main=document.createElement('main'),a=document.createElement('aside'),b=document.createElement('aside')
  document.body.append(main,a,b)
  a.innerHTML='<u>outside</u>'
  const root=createRoot(main)
  root.addEventListener('error',e=>errors.push(e.error?.message??e.message))
  const show=node=>{root.render(node);root.flush()}
  const snapshot=name=>out[name]=[main.innerHTML,a.innerHTML,b.innerHTML,events.splice(0),errors.splice(0)]
  let instances=0
  function Child(handle){
    const id=++instances
    handle.signal.addEventListener('abort',()=>events.push('removed '+id))
    return ()=>h('button',{mix:on('click',()=>events.push('click '+id)),children:handle.context.get(Tree)+handle.props.value})
  }
  function Tree(handle){
    return ()=>{
      const {to,value,keys}=handle.props
      handle.context.set('record ')
      return h('section',{mix:on('click',()=>events.push('owner')),children:[
        'start',...keys.map(key=>h(Portal,{container:to,children:h(Child,{value:value+key})},key)),'end'
      ]})
    }
  }
  a.addEventListener('click',()=>events.push('aside'))
  const portal=(to,value,keys)=>show(h(Tree,{to,value,keys}))
  portal(a,'A',[1,2])
  a.querySelector('button').click()
  const first=a.querySelector('button')
  snapshot('portals')
  portal(a,'B',[2,1])
  events.push(first===a.querySelector('button'))
  snapshot('reorder')
  portal(a,'C',[1])
  snapshot('one')
  portal(b,'D',[1])
  snapshot('move')
  b.querySelector('button').after(document.createElement('em'))
  show(null)
  snapshot('unmount')
  show(h(Portal,{children:h('p',{id:'default',children:'notice'})}))
  events.push(document.querySelector('#default')?.parentElement===document.body)
  snapshot('default')
  show(null)
  events.push(!document.querySelector('#default'))
  snapshot('default removed')
  const form=(controlled,value,checked)=>h('form',{children:[
    h('input',{name:'x',[controlled?'value':'defaultValue']:value}),
    h('textarea',{name:'y',[controlled?'value':'defaultValue']:value}),
    h('input',{name:'z',type:'checkbox',[controlled?'checked':'defaultChecked']:checked}),
    h('select',{name:'one',[controlled?'value':'defaultValue']:value,children:['A','B','C'].map(v=>h('option',{value:v,children:v}))}),
    h('select',{name:'many',multiple:true,[controlled?'value':'defaultValue']:[value,'C'],children:['A','B','C'].map(v=>h('option',{value:v,children:v}))})
  ]})
  function capture(label){
    const f=main.firstChild
    out[label]=[[...f.elements].map(el=>[el.value,el.defaultValue,el.checked,el.defaultChecked,el.getAttribute('value'),el.selectedOptions&&[...el.selectedOptions].map(o=>o.value)]),[...new FormData(f)],errors.splice(0)]
  }
  for(const controlled of [false,true]){
    show(form(controlled,'B',true))
    capture('initial '+controlled)
    for(const el of main.firstChild.elements){
      if(el.type==='checkbox')el.checked=false
      else el.value='C'
      for(const kind of ['input','change'])el.dispatchEvent(new Event(kind,{bubbles:true}))
    }
    await new Promise(resolve=>setTimeout(resolve,10))
    capture('edit '+controlled)
    show(form(controlled,'B',true))
    capture('same '+controlled)
    show(form(controlled,'A',false))
    capture('changed '+controlled)
    main.firstChild.reset()
    await new Promise(resolve=>setTimeout(resolve,10))
    capture('reset '+controlled)
    show(null)
  }
  root.dispose()
  return out
}
