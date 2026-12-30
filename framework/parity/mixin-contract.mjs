export async function compare(api,{jsx:h},test){
  const {createMixin,attrs,on,ref,css}=api
  const events=[],types=new Map(),result={}
  const apply=createMixin((handle,tag)=>{
    const element=handle.element
    events.push(['mount',tag,typeof element,element.__rmxMixinElementType,
      !types.has(tag)||types.get(tag)===element])
    types.set(tag,element)
    handle.signal.addEventListener('abort',()=>events.push(['abort',tag]))
    return value=>h(element,{'data-id':value})
  })
  const describe=createMixin((handle,tag)=>value=>h(handle.element,{'data-tag':tag+value}))
  const view=(tag,value)=>h(tag,{children:'edited',mix:[
    {...attrs({title:'copy'})},{...apply('original'),args:[value]},
    {type:describe(value).type,args:[value]},
    {...ref((node,signal)=>{
      events.push(['ref',node.localName])
      signal.addEventListener('abort',()=>events.push(['released',tag]))
    })},
    {...on('click',()=>events.push(['click',value]))},
    {...css({color:'red'})}
  ]})
  const ctx=test.render(view('button',1))
  try{
    for(const [i,tag] of ['button','button','span','button'].entries()){
      if(i)await ctx.act(()=>ctx.root.render(view(tag,i+1)))
      const el=ctx.$(tag)
      el.click()
      result['render '+i]=[el.title,el.dataset.id,el.dataset.tag,el.className,events.splice(0)]
    }
    await ctx.act(()=>ctx.root.render(null))
    result.removed=events.splice(0)
  }finally{ctx.cleanup()}
  return result
}
