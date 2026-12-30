export async function compare({createRoot,on},{jsx:h}){
  const result={}
  for(const multiple of [true,false]){
    for(const mode of ['plain','option','controlled','default']){
      for(const user of [true,false]){
        const el=document.body.appendChild(document.createElement('div'))
        el.innerHTML='<select '+(multiple?'multiple':'')+'><option value="a" selected>A</option><option value="b">B</option><option value="c">C</option></select>'
        const select=el.firstChild
        if(user){
          select.options[0].selected=false
          select.options[1].selected=true
          if(multiple)select.options[2].selected=true
        }
        const root=createRoot(el),events=[]
        const snap=phase=>events.push([phase,select===el.firstChild,
          Array.from(select.options,opt=>[opt.selected,opt.defaultSelected])])
        const view=k=>h('select',{multiple,
          ...(mode==='controlled'?{value:multiple?[k]:k}:mode==='default'?{defaultValue:k}:{}),
          mix:[on('change',()=>snap('change')),on('input',()=>snap('input'))],
          children:['a','b','c'].map(value=>h('option',{
            value,children:value.toUpperCase(),...(mode==='option'?{selected:value===k}:{})
          }))
        })
        root.render(view('a'))
        snap('hydrated')
        await Promise.resolve()
        snap('settled')
        root.render(view('c'))
        snap('update')
        select.value='a'
        select.dispatchEvent(new Event('change',{bubbles:true}))
        await Promise.resolve()
        snap('restored')
        result[[multiple,mode,user].join('/')]=events
        root.dispose()
        el.remove()
      }
    }
  }
  return result
}
