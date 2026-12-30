export async function compare({createRoot,Portal},{jsx:h}){
  const result={}
  for(const mode of ['first','update','move','detached','self','invalid']){
    const box=document.createElement('main'),a=document.createElement('aside'),b=document.createElement('aside')
    a.innerHTML='<i>X</i>'
    b.innerHTML='<i>Y</i>'
    document.body.append(box,a,b)
    const root=createRoot(box),errors=[],events=[]
    root.addEventListener('error',e=>{errors.push(e.error?.message??e.message);e.preventDefault()})
    function Child(handle){
      const label=handle.props.label
      events.push('setup '+label)
      handle.signal.addEventListener('abort',()=>events.push('abort '+label))
      return ()=>{
        if(handle.props.bad)throw Error('deliberate')
        return h('span',{children:handle.props.label})
      }
    }
    function draw(target,label,bad=false){
      try{
        root.render(h(Portal,{container:target,children:h(Child,{label,bad})}))
        root.flush()
      }catch(error){errors.push(error.message)}
      result[mode+' '+label]=[a.innerHTML,b.innerHTML,events.splice(0),errors.splice(0)]
    }
    if(mode!=='first')draw(a,'A')
    if(mode==='detached')a.querySelector('i').nextSibling.remove()
    const target=mode==='move'?b:mode==='self'?a.querySelector('span'):mode==='invalid'?document.createTextNode('no'):a
    draw(target,'B',['first','update','move'].includes(mode))
    draw(a,'C')
    draw(b,'D')
    root.dispose()
    result[mode+' end']=[a.innerHTML,b.innerHTML,events.splice(0),errors.splice(0)]
    box.remove();a.remove();b.remove()
  }
  for(const mode of ['siblings','nested','nestedPortal','detachedContainer','foreignContainer']){
    const box=document.createElement('main'),a=document.createElement('aside'),b=document.createElement('aside')
    document.body.append(box,a,b)
    const root=createRoot(box),errors=[],events=[]
    root.addEventListener('error',event=>{errors.push(event.error?.message??event.message);event.preventDefault()})
    function Part(handle){
      const id=handle.props.id
      events.push('setup '+id)
      handle.signal.addEventListener('abort',()=>events.push('abort '+id))
      return ()=>{
        events.push('render '+id+' '+handle.props.label)
        if(handle.props.fail)throw Error('fail '+id)
        return h('span',{children:handle.props.label},id)
      }
    }
    function children(label,fail){
      const parts=[h(Part,{id:'one',label:label+'1'},'one'),h(Part,{id:'two',label:label+'2',fail},'two')]
      if(mode==='nested')return h('section',{children:parts})
      if(mode==='nestedPortal')return [parts[0],h(Portal,{container:b,children:parts[1]},'inner')]
      return parts
    }
    function draw(container,label,fail=false){
      root.render(h(Portal,{container,children:children(label,fail)}))
      root.flush()
      result[mode+' '+label]=[a.innerHTML,b.innerHTML,events.splice(0),errors.splice(0)]
    }
    draw(a,'A')
    let container=a
    if(mode==='detachedContainer'){a.remove();container=a}
    if(mode==='foreignContainer')container=document.implementation.createHTMLDocument().body
    draw(container,'B',true)
    draw(a,'C')
    root.dispose()
    result[mode+' end']=[a.innerHTML,b.innerHTML,events.splice(0),errors.splice(0)]
    box.remove();a.remove();b.remove()
  }
  return result
}
