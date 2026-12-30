const fields=[
  'aria-label','ARIA-checked','aria-disabled','data-state','DATA-state',
  'data-rmx-document','data-rmx-preserve-dom','data-rmx-foo','contentEditable',
  'contenteditable','draggable','spellCheck','spellcheck','translate','hidden',
  'inert','focusable','disabled','checked','selected','indeterminate','defaultChecked',
  'defaultValue','popover','multiple','readOnly','autoFocus','tabIndex','value',
  'required','htmlFor','open','role','className','class','style','autoReverse',
  'data','download','capture'
]

export async function compare(api,{jsx:h},test) {
  const result={}
  for(const tag of ['input','option','button','div','svg','textarea']){
    for(const field of fields){
      const make=value=>h(tag,{[field]:value,...(tag==='input'?{type:'checkbox'}:{})})
      const states=[]
      const ctx=test.render(make(true))
      try{
        for(const value of [true,false,'true','false','',undefined,null,true]){
          await ctx.act(()=>ctx.root.render(make(value)))
          const node=ctx.$(tag)
          const attrs=[...node.attributes].map(a=>[a.name,a.value]).sort()
          const row=[attrs]
          if(['string','boolean','number'].includes(typeof node[field]))row.push(node[field])
          states.push(row)
        }
      }finally{ctx.cleanup()}
      result[tag+' '+field]=states
    }
  }
  return result
}
