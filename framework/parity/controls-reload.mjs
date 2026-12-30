export async function compare({component:{run}}){
  const rows=[]
  const markup=(n,type='text',name='q',id='query')=>'<form data-n="'+n+'"><input type="'+type+'" name="'+name+'" id="'+id+'" value="s'+n+'" '+(n===2?'disabled':'')+'><input type="checkbox" '+(n%2?'checked':'')+'><textarea>v'+n+'</textarea><select><option value="a">A</option><option value="b" '+(n%2?'selected':'')+'>B</option></select></form>'
  const get=()=>[...document.querySelectorAll('input,textarea,select')]
  for(const edit of [false,true]){
    document.body.innerHTML='<!-- rmx:f:f1111abcd -->'+markup(1)+'<!-- /rmx:f --><script type="application/json" id="rmx-data">{"f":{"f1111abcd":{"status":"resolved","src":"/x","name":"box"}}}</script>'
    const app=run({loadModule(){throw Error('module')},resolveFrame:async src=>src})
    await app.ready()
    const box=app.frames.get('box')
    const initial=get()
    if(edit){
      initial[0].value='draft'
      initial[1].checked=false
      initial[2].value='draft'
      initial[3].value='a'
    }
    for(const args of [[2],[3],[4,'text','kw','field'],[5,'search','kw','field'],[6,'text','q']]){
      await box.reload({src:markup(...args)})
      const [input,tick,memo,menu]=get()
      rows.push([edit,args,get().map((x,i)=>x===initial[i]),input.value,input.defaultValue,input.disabled,input.type,input.name,input.id,tick.checked,tick.defaultChecked,memo.value,memo.defaultValue,menu.value,menu.lastChild.defaultSelected])
    }
    app.dispose()
  }
  return rows
}
