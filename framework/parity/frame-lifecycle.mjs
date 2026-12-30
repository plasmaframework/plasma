// Exercise public handles with both fresh and reused server marker IDs.
const html=body=>'<!doctype html><html><head></head><body>'+body+'</body></html>'
const entries=(n,mode='normal')=>{
  const f={}
  function frame(name,content,src='/'+name,status='resolved'){
    const id='f'+(n*10+Object.keys(f).length).toString(16).padStart(8,'0')
    f[id]={src,name,status}
    return '<!-- rmx:f:'+id+' -->'+content+'<!-- /rmx:f -->'
  }
  const child=frame('inner','<input value="child'+n+'"><em>'+n+'</em>')
  const detail='<article>'+child+'</article>'
  const data=()=>'<script type="application/json" id="rmx-data">'+JSON.stringify({f})+'</script>'
  if(mode==='nested')return detail+data()
  const outer=frame('outer',detail,mode==='source'?'/changed':'/outer')
  const side=frame('side','<b>Side '+n+'</b>')
  return html((mode==='remove'?side:mode==='swap'?side+outer:outer+side)+data())
}
function observe(frame,key,events,outcomes){
  frame.addEventListener('reloadStart',event=>{
    events.push([key,event.src,event.method,event.encType,event.formData?.get('q')??null,
      event.element===null,event.submitter===null,event.formData===null])
    const i=outcomes.push([key,'pending'])-1
    event.finished.then(signal=>outcomes[i][1]=signal.aborted?'aborted':'finished',
      error=>outcomes[i][1]=error.message)
  })
  frame.addEventListener('reloadComplete',()=>events.push(key))
}
async function lifecycle(run,mode){
  const events=[],outcomes=[],requests=[],errors=[]
  const gate=Promise.withResolvers(),entered=Promise.withResolvers()
  let n=1
  const app=run({
    loadModule(){throw Error('Unexpected import')},
    async resolveFrame(src,opts){
      requests.push([src,opts.target??null])
      if(src==='/hold'){
        entered.resolve()
        return gate.promise
      }
      if(mode==='error')throw Error('Album failed')
      if(opts.target)return '<strong>Independent</strong>'
      return entries(++n,mode)
    }
  })
  app.addEventListener('error',e=>errors.push(e.error.message))
  try{
    await app.ready()
    await app.frames.top.replace(entries(1))
    const names=['outer','inner','side']
    const old=names.map(name=>app.frames.get(name))
    const field=document.querySelector('input')
    field.value='edited'
    observe(app.frames.top,'top',events,outcomes)
    old.forEach((item,i)=>observe(item,names[i],events,outcomes))
    const initial=new FormData()
    initial.set('q','music')
    const first=mode==='supersede'?app.frames.top.reload({src:'/hold'}):null
    if(first)await entered.promise
    let failure
    try{
      if(mode==='replace')await app.frames.top.replace(entries(2))
      else if(mode==='direct')await old[0].reload({src:'/outer'})
      else await app.frames.top.reload({src:'/albums',method:'post',body:initial})
    }catch(error){failure=error.message}
    gate.resolve(entries(9))
    const aborted=first?(await first).aborted:null
    await new Promise(resolve=>requestAnimationFrame(resolve))
    const current=document.querySelector('input')
    return {events,outcomes,requests,errors,failure:failure??null,aborted,
      retained:names.map((name,i)=>app.frames.get(name)===old[i]),
      content:document.body.innerText,field:[!!current&&current===field,current?.value??null]}
  }finally{gate.resolve('');app.dispose()}
}

// Control response order independently of the request and event order.
// The child and the sibling both retain their original source URL.
async function overlap(run,order,first,fail,generation=2){
  const events=[],outcomes=[],requests=[],errors=[],results=[]
  const gates=Object.fromEntries(order.map(name=>[name,Promise.withResolvers()]))
  const app=run({loadModule(){throw Error('unexpected import')},resolveFrame(src,{target,signal}){
    const name=target??'top'
    requests.push({src,name,signal})
    return gates[name].promise
  }})
  app.addEventListener('error',event=>errors.push(event.error.message))
  try{
    await app.ready()
    await app.frames.top.replace(entries(1))
    const handles={top:app.frames.top}
    for(const name of ['outer','inner','side'])handles[name]=app.frames.get(name)
    for(const [name,handle] of Object.entries(handles))observe(handle,name,events,outcomes)
    const pending={}
    for(const name of order){
      pending[name]=handles[name].reload(name==='top'?{src:'/albums'}:undefined)
        .then(signal=>signal.aborted?'aborted':'finished',error=>error.message)
    }
    const phases=[]
    for(const name of [first,...order.filter(item=>item!==first)]){
      if(name===fail)gates[name].reject(Error(name+' failed'))
      else gates[name].resolve(name==='top'?entries(generation):
        name==='outer'?entries(3,'nested'):'<b>'+name+' direct</b>')
      results.push([name,await pending[name]])
      await Promise.resolve()
      phases.push([document.body.innerText,requests.map(item=>item.signal.aborted),
        structuredClone(outcomes),events.filter(event=>typeof event==='string')])
    }
    return {events,results,errors,phases,requests:requests.map(({name,src})=>[name,src]),
      retained:['outer','inner','side'].map(name=>app.frames.get(name)===handles[name])}
  }finally{
    for(const gate of Object.values(gates))gate.resolve('')
    app.dispose()
  }
}

// The inner frame can inherit a request from two ancestors in succession.
// Compare every intermediate outcome while those ancestors compete.
async function nested(run,rows){
  for(const order of [['outer','top'],['top','outer'],['inner','outer','top'],['top','outer','inner']]){
    for(const first of order){
      for(const fail of ['none',...order]){
        for(const generation of [1,2]){
          const key=[order.join('+'),first,fail,generation].join('-')
          rows['nested-'+key]=await overlap(run,order,first,fail,generation)
        }
      }
    }
  }
}

async function takeover(run,mode){
  const events=[],outcomes=[],errors=[],requests=[],starts=[]
  const early=Promise.withResolvers(),late=Promise.withResolvers()
  let replacement,inner
  function restart(at){
    if(replacement||mode!==at)return
    starts.push(at)
    replacement=inner.reload({src:'/new'})
  }
  const app=run({loadModule(){throw Error('unexpected import')},resolveFrame(src,{signal}){
    requests.push(src)
    if(src==='/inner'){
      signal.addEventListener('abort',()=>restart('abort'),{once:true})
      return early.promise
    }
    if(src==='/new')return late.promise
    return entries(mode==='same'?1:2)
  }})
  app.addEventListener('error',e=>errors.push(e.error.message))
  try{
    await app.ready()
    const top=app.frames.top
    await top.replace(entries(1))
    inner=app.frames.get('inner')
    observe(top,'top',events,outcomes)
    observe(inner,'inner',events,outcomes)
    inner.addEventListener('reloadComplete',()=>restart('complete'),{once:true})
    const first=inner.reload()
    await top.reload({src:'/albums',method:'post',body:new FormData()})
    const during=[structuredClone(outcomes),inner.src,document.body.innerText]
    early.resolve('<b>Earlier</b>')
    const previous=await first
    late.resolve('<b>Replacement</b>')
    const after=await replacement
    return {events,errors,requests,starts,during,outcomes:structuredClone(outcomes),
      aborted:[previous.aborted,after?.aborted??null],text:document.body.innerText,
      retained:app.frames.get('inner')===inner}
  }finally{early.resolve('');late.resolve('');app.dispose()}
}

async function siblings(run){
  const app=run({loadModule(){throw Error('unexpected import')}})
  try{
    await app.ready()
    const content=keys=>keys.map(key=>'<label data-rmx-key="'+key+'"><input value="'+key+'"></label>').join('')
    const rows={}
    for(const [before,after] of [['abcd','dabc'],['abc','cad'],['abc','cba'],['abbc','bbac'],['abc','cbba'],['abc','cabd']]){
      await app.frames.top.replace(html(''))
      await app.frames.top.replace(html(content([...before])))
      const original=Array.from(document.querySelectorAll('input'))
      original.forEach((node,i)=>node.value='local'+i)
      original[0].focus()
      await app.frames.top.replace(html(content([...after])))
      rows[before+'-'+after]=Array.from(document.querySelectorAll('input'),
        el=>[original.indexOf(el),el.value,document.activeElement===el,el.parentNode.dataset.rmxKey])
    }
    await app.frames.top.replace(html('<details title="local" data-x="old"><summary>Before</summary></details><dialog></dialog><input type="checkbox"><input value="old">'))
    const [details,dialog,box,text]=document.body.children
    details.open=true
    dialog.show()
    box.checked=true
    text.value='local'
    await app.frames.top.replace(html('<details title="server" data-rmx-preserve-attrs="title data-x"><summary>After</summary></details><dialog></dialog><input type="checkbox"><input value="new">'))
    rows.live=[details.open,details.title,details.dataset.x,details.innerText,dialog.open,box.checked,box.defaultChecked,text.value,text.defaultValue]
    const meta=name=>'<meta name="'+name+'" content="new">'
    await app.frames.top.replace(html('').replace('</head>',meta('description')+meta('colour')+'</head>'))
    const original=Array.from(document.head.querySelectorAll('meta'))
    await app.frames.top.replace(html('').replace('</head>',meta('added')+meta('colour')+meta('description')+'</head>'))
    rows.head=Array.from(document.head.querySelectorAll('meta'),el=>[el.name,original.indexOf(el)])
    return rows
  }finally{app.dispose()}
}

const turn=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
async function client({run,createElement:h,Frame},mode){
  const events=[],outcomes=[],requests=[],errors=[]
  let count=0
  const app=run({loadModule(){throw Error('Module')},resolveFrame(src,options){
    requests.push([src,options.target??null,options.method??null])
    if(options.target){
      count++
      if(mode==='failure'&&count===2)throw Error('Nested failure')
      return '<strong>'+count+'</strong>'
    }
    const changed=mode==='change'&&count>0
    return h('main',null,h(Frame,{name:'detail',src:changed?'/other':'/detail',
        fallback:mode==='fallback'?h('i',null,'Loading'):undefined}))
  }})
  try{
    app.addEventListener('error',event=>errors.push(event.error.message))
    await app.ready()
    await app.frames.top.reload({src:'/initial'})
    await turn()
    const old=app.frames.get('detail')
    observe(old,'child',events,outcomes)
    observe(app.frames.top,'parent',events,outcomes)
    const body=new FormData()
    body.set('q','one')
    let failure
    try{await app.frames.top.reload({src:'/again',method:'post',body})}
    catch(error){failure=error.message}
    await turn()
    return {errors,requests,outcomes:structuredClone(outcomes),events,
      retained:app.frames.get('detail')===old,content:document.body.innerText,failure:failure??null}
  }finally{app.dispose()}
}
async function pending(run,mode){
  const events=[],outcomes=[],requests=[],errors=[]
  const shell=(id,status)=>html('<!-- rmx:f:'+id+' --><input value="server"><i>'+status+'</i><!-- /rmx:f -->'+
    '<script type="application/json" id="rmx-data">'+JSON.stringify({f:{[id]:{name:'slot',src:'/child',status}}})+'</script>')
  let sender
  const app=run({loadModule(){throw Error('Module')},resolveFrame(src,options){
    requests.push([src,options.target??null])
    if(options.target)return '<b>Independent</b>'
    if(src==='/now')return shell('f12340003','resolved')
    return new Response(new ReadableStream({start(controller){sender=controller}}))
  }})
  try{
    app.addEventListener('error',e=>errors.push(e.error.message))
    await app.ready()
    await app.frames.top.replace(shell('f12340001','resolved'))
    const old=app.frames.get('slot')
    const input=document.querySelector('input')
    input.value='local'
    observe(old,'child',events,outcomes)
    observe(app.frames.top,'parent',events,outcomes)
    const change=app.frames.top.reload({src:'/refresh'}).catch(error=>error)
    const send=text=>sender.enqueue(new TextEncoder().encode(text))
    send(shell('f12340002','pending')+'<!-- rmx:flush document -->')
    await turn()
    const before=[document.body.innerText,input.isConnected,structuredClone(outcomes)]
    const tail='<template id="f12340002"><input value="updated"><i>Final</i><!--rmx:template-end--></template>'
    if(mode==='fail')sender.error(Error('Late failure'))
    else if(mode==='supersede')await app.frames.top.reload({src:'/now'})
    else{
      if(mode==='independent')await old.reload()
      send(tail)
      sender.close()
    }
    const signal=await change
    await turn()
    return {errors,requests,events,outcomes:structuredClone(outcomes),before,
      aborted:signal.aborted??signal.message,retained:app.frames.get('slot')===old,
      content:document.body.innerText,field:[input.isConnected,document.querySelector('input')?.value??null]}
  }finally{app.dispose()}
}

async function lazy({run,Frame,createElement:h},render,mode){
  const requests=[],errors=[],events=[],outcomes=[]
  let page=0,count=0
  const app=run({loadModule(){throw Error('module')},resolveFrame(src,options){
    requests.push([src,options.target??null])
    if(options.target){
      count++
      if(mode==='reject'&&count===1)throw Error('lazy failure')
      return '<b>Resolved '+count+'</b>'
    }
    page++
    const name='photo',next=page>1&&mode==='source'
    const target=next?'/photo-b':'/photo'
    const eager=page>1&&mode==='eager'
    const tag=page===1?'span':'aside'
    if(render==='client')return h('main',null,h('div',{style:{height:'5000px'}}),
      h(Frame,{name,src:target,loading:eager?'eager':'lazy',fallback:h(tag,null,'Fallback '+page)}))
    const id='f9999000'+page
    const f={[id]:{name,src:target,status:eager?'resolved':'lazy'}}
    return html('<main><div style="height:5000px"></div><!-- rmx:f:'+id+' --><'+tag+'>'+
      (eager?'Server':'Fallback '+page)+'</'+tag+'><!-- /rmx:f --></main>'+
      '<script id="rmx-data" type="application/json">'+JSON.stringify({f})+'</script>')
  }})
  try{
    app.addEventListener('error',e=>errors.push(e.error.message))
    await app.ready()
    await app.frames.top.reload({src:'/first'})
    window.scrollTo(0,0)
    await turn()
    const original=app.frames.get('photo')
    observe(original,'photo',events,outcomes)
    const snapshot=()=>[document.querySelector('main').textContent,count,app.frames.get('photo')===original]
    const initial=snapshot()
    async function reveal(){
      document.querySelector('main').lastElementChild.scrollIntoView()
      await turn()
      await turn()
    }
    if(mode==='loaded'||mode==='reject'){
      await reveal()
      window.scrollTo(0,0)
      await turn()
    }
    const before=snapshot()
    await app.frames.top.reload({src:'/second'})
    await turn()
    const after=snapshot()
    await reveal()
    return {initial,before,after,visible:snapshot(),events,errors,requests,outcomes:structuredClone(outcomes)}
  }finally{app.dispose();window.scrollTo(0,0)}
}

export async function compare(api){
  const {run}=api
  const rows={}
  for(const mode of ['normal','swap','replace','source','remove','direct','error','supersede']){
    rows[mode]=await lifecycle(run,mode)
  }
  for(const mode of ['same','change','failure','fallback'])rows['client-'+mode]=await client(api,mode)
  for(const mode of ['tail','independent','fail','supersede'])rows['pending-'+mode]=await pending(run,mode)
  for(const render of ['server','client']){
    for(const mode of ['pending','source','eager','loaded','reject']){
      rows[render+'-lazy-'+mode]=await lazy(api,render,mode)
    }
  }
  rows.siblings=await siblings(run)
  await nested(run,rows)
  for(const mode of ['abort','complete','same'])rows['takeover-'+mode]=await takeover(run,mode)
  for(const order of [['inner','side','top'],['top','inner','side']]){
    for(const first of ['top','inner','side']){
      for(const fail of ['none','top','inner']){
        rows['overlap-'+order[0]+'-'+first+'-'+fail]=await overlap(run,order,first,fail)
      }
    }
  }
  rows.submissions=await submissions(run)
  rows.invalid=await invalidReload(run)
  for(const mode of ['on-start','on-abort','dispose','replace','reject','completed','dispose-failed']){
    rows['race-'+mode]=await interrupt(run,mode)
  }
  return rows
}

async function submissions(run){
  const events=[],outcomes=[],requests=[],states=[]
  const body=new FormData()
  body.append('q','a b')
  body.append('q','&+☂')
  body.append('new\nline','a\rb\n')
  body.append('file',new File(['data'],'test.txt'))
  const app=run({loadModule(){throw Error('unexpected import')},resolveFrame(src,options){
    requests.push([src,Object.keys(options),options.target??null,options.method??null,
      options.encType??null,options.formData===body,options.signal.aborted])
    return html('<main>Page '+requests.length+'</main>')
  }})
  try{
    await app.ready()
    const top=app.frames.top
    observe(top,'top',events,outcomes)
    let previous
    for(const options of [undefined,{}, {body},{method:'GET',body},{method:'GET',body:new FormData()},
        {method:'PUT',body},{method:'post'},{method:'pOsT',encType:'text/plain'},
        {method:'POST',body},{method:'POST',body,encType:'MULTIPART/FORM-DATA'},
        {method:'POST',body,encType:'text/plain'},{method:'POST',body,encType:'application/json'}]){
      top.src='/albums?old=1#list'
      const result=await top.reload(options)
      states.push([top.src,result.aborted,previous?.aborted??null,document.body.textContent])
      previous=result
    }
    return {requests,events,outcomes:structuredClone(outcomes),states}
  }finally{app.dispose()}
}

// An invalid invocation cannot invalidate a pending valid transition.
async function invalidReload(run){
  const events=[],outcomes=[],errors=[],requests=[],invalid=[]
  const pending=Promise.withResolvers()
  const app=run({loadModule(){throw Error('unexpected import')},resolveFrame(src,opts){
    requests.push(src)
    return src==='/valid'?pending.promise:html('<main>Other</main>')
  }})
  app.addEventListener('error',e=>errors.push(e.error.name))
  try{
    await app.ready()
    const top=app.frames.top
    observe(top,'top',events,outcomes)
    const active=top.reload({src:'/valid'})
    for(const args of [{src:'http://[',body:new FormData()},{src:'/bad',method:17},
        {src:'/bad',method:'post',encType:{},body:new FormData()},
        {src:'/bad',body:{[Symbol.iterator](){throw RangeError('bad form')}}}]){
      try{await top.reload(args);invalid.push('accepted')}
      catch(error){invalid.push([error.name,top.src,events.length])}
    }
    pending.resolve(html('<main>Valid</main>'))
    const result=await active
    return {invalid,requests,errors,events,outcomes:structuredClone(outcomes),
      aborted:result.aborted,src:top.src,content:document.body.textContent}
  }finally{app.dispose()}
}

// The previous resolver and reloadStart listeners can issue a new navigation
// synchronously. No clocks are needed to order these calls.
async function interrupt(run,mode){
  const events=[],outcomes=[],requests=[],errors=[],log=[]
  const deferred=Promise.withResolvers()
  let later,top,initial,disposed=false
  const app=run({loadModule(){throw Error('unexpected import')},resolveFrame(src,{signal}){
    requests.push(src)
    if(src!=='/first')return html('<main>'+src+'</main>')
    initial=signal
    signal.addEventListener('abort',()=>{
      log.push(['abort',top.src])
      if(mode==='on-abort')later=top.reload({src:'/third'})
      if(mode==='dispose'){disposed=true;app.dispose()}
    },{once:true})
    return deferred.promise
  }})
  app.addEventListener('error',e=>errors.push(e.error.message))
  try{
    await app.ready()
    top=app.frames.top
    observe(top,'top',events,outcomes)
    top.addEventListener('reloadStart',e=>{
      if(mode==='on-start'&&e.src==='/first')later=top.reload({src:'/third'})
    })
    const first=top.reload({src:'/first'})
    if(mode==='completed'){
      deferred.resolve(html('<main>First</main>'))
      await first
    }
    if(mode==='replace'){
      await top.replace(html('<main>Immediate</main>'))
      log.push(['replace',top.src,document.body.textContent,initial.aborted])
    }else if(mode==='dispose-failed'){
      app.dispose()
      disposed=true
      log.push(['after disposal',(await top.reload({src:'http://[',body:new FormData()})).aborted])
    }else if(mode!=='on-start'){
      const second=await top.reload({src:'/second'})
      log.push(['second',second.aborted])
    }
    if(mode==='reject'||mode==='dispose-failed')deferred.reject(Error('superseded'))
    else deferred.resolve(html('<main>First</main>'))
    const result=await first
    if(later)log.push(['later',(await later).aborted])
    return {requests,events,outcomes:structuredClone(outcomes),errors,log:structuredClone(log),
      first:result.aborted,same:result===initial,src:top.src,content:document.body.textContent}
  }finally{if(!disposed)app.dispose()}
}
