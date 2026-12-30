export async function compare({createRoot,on,ref},{jsx:h}){
  const result={}
  for(const [type,original,edited] of [
    ['text','start','mine'],['textarea','start','mine'],['number','10','17'],
    ['checkbox',false,true],['checkbox',true,false],['radio',false,true],
    ['radio',true,false],['range','25','30'],['color','#aabbcc','#123456'],
    ['range','999','100'],['email','  a@b.com  ','a@b.com']
  ]){
    const flag=typeof original==='boolean'
    const key=flag?'checked':'value'
    for(const mode of ['uncontrolled','default','controlled','capture','focused','detached']){
      const container=document.createElement('section')
      if(mode!=='detached')document.body.append(container)
      const tag=type==='textarea'?type:'input'
      const field=document.createElement(tag)
      if(tag==='input')field.type=type
      const initial=flag?'defaultChecked':'defaultValue'
      field[initial]=original
      container.append(field)
      field[key]=edited
      if(mode==='focused')field.focus()
      const log=[]
      const snapshot=()=>[field[key],field[initial],container.firstChild===field]
      const record=name=>log.push([name,...snapshot()])
      let value=original
      const listen=e=>{
        record(e.type)
        if(mode==='capture'&&e.type==='input'){
          value=e.currentTarget[key]
          root.render(view())
        }
      }
      const view=()=>h(tag,{
        ...(tag==='input'?{type}:{}),
        ...(['controlled','capture'].includes(mode)?{[key]:value}:mode==='default'?{[initial]:value}:{}),
        mix:[ref(()=>record('insert')),on('input',listen),on('change',listen)]
      })
      const root=createRoot(container)
      root.render(view())
      record('render')
      await Promise.resolve()
      root.flush()
      record('settled')
      root.render(view())
      record('again')
      root.dispose()
      container.remove()
      result[[type,original,mode].join(' ')]=log
    }
  }
  return result
}
