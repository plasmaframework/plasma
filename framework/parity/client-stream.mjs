// Drive a real byte stream with a producer-controlled tail and split UTF-8.
export async function compare({component:{run}}){
  const results=[]
  const turn=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
  for(const mode of ['defer','raw','split','failure','abort','replace']){
    document.body.innerHTML='<!-- rmx:f:f11111111 --><p>Start</p><!-- /rmx:f --><script type="application/json" id="rmx-data">{"f":{"f11111111":{"src":"/list","name":"list","status":"resolved"}}}</script>'
    const errors=[],done=[]
    const fault=Error('late failure')
    const encoder=new TextEncoder()
    let controller,signal,cancelled=false
    const app=run({loadModule(){throw Error('unexpected')},resolveFrame(src,opts){
      if(src==='/new')return '<b>New</b>'
      signal=opts.signal
      return new Response(new ReadableStream({
        start(c){controller=c},cancel(){cancelled=true}
      }),{headers:{'content-type':'text/html'}})
    }})
    app.addEventListener('error',e=>errors.push([e.error===fault,e.error.message]))
    await app.ready()
    const frame=app.frames.get('list')
    const snapshots=[]
    const snapshot=()=>snapshots.push([document.body.innerText,app.frames.get('item')?.src,
      signal.aborted,cancelled,document.querySelectorAll('template,script#rmx-data').length,[...done],[...errors]])
    const request=frame.reload().then(s=>done.push(s.aborted),e=>done.push(e.message))
    await turn()
    const nested='<!-- rmx:f:f22222222 --><b>Wait</b><!-- /rmx:f --><script type="application/json" id="rmx-data">{"f":{"f22222222":{"src":"/item","name":"item","status":"pending"}}}</script>'
    const first='<span>茶</span>'+nested+'<!-- rmx:flush fragment -->'
    const tail='<template id="f22222222"><i>Ready 🍵</i><!--rmx:template-end--></template>'
    if(mode==='raw')controller.enqueue(encoder.encode('<b>First</b>'))
    else if(mode==='split'){
      const bytes=encoder.encode(first)
      for(const n of bytes)controller.enqueue(new Uint8Array([n]))
    }else controller.enqueue(encoder.encode(first))
    await turn()
    snapshot()
    if(mode==='failure')controller.error(fault)
    else if(mode==='abort')app.dispose()
    else if(mode==='replace')await frame.reload({src:'/new'})
    else {
      if(mode==='raw')controller.enqueue(encoder.encode('<b>Second</b>'))
      else{
        const bytes=encoder.encode(tail)
        controller.enqueue(bytes.slice(0,16))
        await turn()
        snapshot()
        controller.enqueue(bytes.slice(16))
      }
      controller.close()
    }
    await turn()
    snapshot()
    if(!cancelled&&['abort','replace'].includes(mode))controller.close()
    await request
    snapshot()
    results.push([mode,...snapshots])
    app.dispose()
  }
  for(const mode of ['plain','early','same','empty','split','unknown','duplicate','truncated','utf8',
    'nested','flush','flush-split','unflushed','before','siblings']){
    results.push(await tails(run,mode,results.length))
  }
  return results
}

async function tails(run,mode,n){
  document.body.innerHTML='<!-- rmx:f:f11111111 --><p>Start</p><!-- /rmx:f --><script type="application/json" id="rmx-data">{"f":{"f11111111":{"src":"/list","name":"list","status":"resolved"}}}</script>'
  const id='f'+(n*2).toString(16).padStart(8,'0')
  const child='f'+(n*2+1).toString(16).padStart(8,'0')
  const pending=(key,name)=>'<!-- rmx:f:'+key+' --><em>Wait</em><!-- /rmx:f -->'+
    '<script type="application/json" id="rmx-data">'+JSON.stringify({f:{
      [key]:{src:'/'+name,name,status:'pending'}
    }})+'</script>'
  const flush='<!-- rmx:flush fragment -->'
  const shell='<b>Start</b>'+pending(id,'slot')+flush
  const template=(key,content,end=true)=>'<template id="'+key+'">'+content+
    (end?'<!--rmx:template-end-->':'')+'</template>'
  const tail=template(id,'<i>Tea 🍵</i>',mode!=='plain')
  const inside=template(id,'<i>Before</i>'+flush+'<i>After</i>')
  const split=inside.indexOf('After')
  const chunks={
    plain:[shell,tail],early:[tail,shell],same:[shell+tail],empty:[shell,template(id,'')],
    split:[shell,tail],unknown:[shell,template(child,'unused'),tail],
    duplicate:[shell,tail,template(id,'second')],truncated:[shell,tail.slice(0,-4)],
    utf8:[shell,'茶'],nested:[shell,template(child,'Grandchild'),template(id,pending(child,'deep'))],
    flush:[shell,inside],'flush-split':[shell,inside.slice(0,split),inside.slice(split)],
    unflushed:[shell.slice(0,-flush.length),tail],before:[tail+shell],
    siblings:[shell.slice(0,-flush.length)+pending(child,'deep')+flush,template(child,'B')+tail]
  }[mode]
  const errors=[]
  const app=run({loadModule(){throw Error('unexpected import')},resolveFrame(){
    const encoder=new TextEncoder()
    return new Response(new ReadableStream({start(controller){
      for(const chunk of chunks){
        const bytes=encoder.encode(chunk)
        if(mode==='split')for(const byte of bytes)controller.enqueue(Uint8Array.of(byte))
        else controller.enqueue(mode==='utf8'&&chunk==='茶'?bytes.slice(0,2):bytes)
      }
      controller.close()
    }}))
  }})
  app.addEventListener('error',event=>errors.push(event.error.message))
  try{
    await app.ready()
    const {aborted}=await app.frames.get('list').reload({src:'/tails'})
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
    return ['tail-'+mode,aborted,document.body.innerText,document.querySelectorAll('template').length,
      app.frames.get('slot')?.src,app.frames.get('deep')?.src,errors]
  }finally{app.dispose();document.body.replaceChildren()}
}
