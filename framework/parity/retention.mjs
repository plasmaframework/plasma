// Keep a dirty input, a focused control and a running client entry mounted
// while their server-owned siblings change.
export async function compare({component:{run,createElement:h,on}}){
  const snapshots=[],errors=[],loads=[],components=[]
  let serial=0
  function Vote(handle){
    const id=++serial
    components.push([id,handle.signal])
    let votes=handle.props.votes
    return ()=>h('button',{id:'vote',mix:[on('click',()=>{votes++;handle.update()})]},handle.props.label+' '+votes)
  }
  function markup(n,tag='section',module='Vote'){
    const id='h1111111'+n
    const payload={h:{[id]:{moduleUrl:'/vote.js',exportName:module,props:{label:'Row '+n,votes:n}}}}
    return '<'+tag+' id="pane" data-step="'+n+'"><p>Before '+n+'</p>'+
      '<input id="q" value="server'+n+'"><input type="checkbox" id="tick" '+(n%2?'checked':'')+'>'+
      '<textarea id="note">memo '+n+'</textarea>'+
      '<select><option value="a">A</option><option value="b">B</option></select>'+
      '<!-- rmx:h:'+id+' --><button id="vote">Row '+n+' '+n+'</button><!-- /rmx:h -->'+
      '<i>End '+n+'</i></'+tag+'><script type="application/json" id="rmx-data">'+JSON.stringify(payload)+'</script>'
  }
  document.body.innerHTML='<!-- rmx:f:fabcdef01 -->'+markup(1)+'<!-- /rmx:f -->'+
    '<script type="application/json" id="rmx-data">'+JSON.stringify({f:{fabcdef01:{status:'resolved',name:'detail',src:'/start'}}})+'</script>'
  const app=run({
    async resolveFrame(src){
      if(src==='/error')throw new RangeError('local route failed')
      if(src==='/empty')return ''
      const [n,tag,mod]=src.slice(1).split('/')
      return new Response(markup(+n,tag,mod),{headers:{'content-type':'text/html'}})
    },
    async loadModule(url,name){loads.push([url,name]);return Vote}
  })
  app.addEventListener('error',e=>errors.push([e.constructor.name,e.error?.message]))
  await app.ready()
  const frame=app.frames.get('detail')
  const get=id=>document.querySelector(id)
  const tracked=['#pane','p','#q','#tick','#note','select','#vote','i']
  const originals=tracked.map(get)
  const snapshot=(label,err=null)=>{
    const q=get('#q')
    snapshots.push([label,err,tracked.map((s,i)=>get(s)===originals[i]),
      get('#pane')?.dataset.step,get('p')?.textContent,get('i')?.textContent,
      get('#vote')?.textContent,document.activeElement?.id,q?.value,q?.defaultValue,
      q?.selectionStart,q?.selectionEnd,get('#tick')?.checked,get('#tick')?.defaultChecked,
      get('#note')?.value,get('#note')?.defaultValue,get('select')?.value,
      components.map(([id,s])=>[id,s.aborted]),loads.splice(0),errors.splice(0)])
  }
  snapshot('initial')
  get('#vote').click()
  get('#vote').click()
  app.flush()
  get('#q').focus()
  get('#q').value='local edit'
  get('#q').setSelectionRange(1,5)
  get('#tick').checked=false
  get('#note').value='memo'
  get('select').value='b'
  snapshot('edited')
  for(const path of ['/2','/3','/error','/4/section/Other','/5/article','/empty']){
    let error
    try{await frame.reload({src:path})}catch(e){error=e.message}
    await new Promise(r=>requestAnimationFrame(r))
    app.flush()
    snapshot(path,error)
  }
  app.dispose()
  return snapshots
}
