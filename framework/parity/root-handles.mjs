export async function compare(api,{jsx:h}){
  const {createRoot,createRangeRoot,createScheduler,TypedEventTarget}=api
  const result={}
  for(const variant of ['empty','existing','text','init','range','blank','nested','siblings']){
    const outer=document.body.appendChild(document.createElement('main'))
    const events=[]
    const scheduler=createScheduler(document,new EventTarget())
    const init=variant==='init'?{src:'/albums',resolveFrame:()=>''}:undefined
    const opts={scheduler,frameInit:init}
    let root
    if(['range','blank','nested','siblings'].includes(variant)){
      outer.innerHTML=variant==='blank'?'<!-- start --><b>ready</b><!-- end -->':
        '<!-- rmx:h:album99 --><b>ready</b><!-- /rmx:h -->'
      root=createRangeRoot([outer.firstChild,outer.lastChild],opts)
    }else{
      if(variant==='existing')outer.innerHTML='<b>ready</b>'
      if(variant==='text')outer.textContent='hello'
      root=createRoot(outer,opts)
    }
    const first=outer.querySelector('b')
    root.addEventListener('error',e=>events.push(['error',e.error?.message,e.message]))
    const emit=()=>outer.dispatchEvent(new ErrorEvent('error',{error:Error('source'),message:'wrapper'}))
    emit()
    function Entry(handle){
      const f=handle.frame,r=f.$runtime
      events.push([f instanceof TypedEventTarget,f.src,handle.frames.top===f,handle.id==='album99',
        !!r,r?.scheduler===scheduler,r?.frameInit===init,r?.styleRoot===outer,r?.errorTarget===root,typeof r?.resolveFrame,
        Object.keys(f)])
      return ()=>h('b',{children:'ready'})
    }
    const row=h(Entry,{})
    root.render(variant==='nested'?h('div',{children:row}):variant==='siblings'?[row,h(Entry,{})]:row)
    events.push([outer.textContent,first===outer.querySelector('b')])
    emit()
    root.dispose()
    emit()
    events.push(outer.textContent)
    outer.remove()
    result[variant]=events
  }
  for(const [name,html,children] of [
    ['style','<style></style><b>old</b>',h('b',{children:'new'})],
    ['ignored comment','<!-- author --><b>old</b>',h('b',{children:'new'})],
    ['leading','<i>A</i><b>old</b>',h('b',{children:'new'})],
    ['trailing','<b>old</b><i>A</i>',h('b',{children:'new'})],
    ['leading text','word<b>old</b>',h('b',{children:'new'})],
    ['nested trailing','<b>old<i>extra</i></b>',h('b',{children:'new'})],
    ['no children','<b>old</b>',h('b',{})],
    ['split','<b>123</b>',h('b',{children:['1',null,'2',null,'3']})],
    ['prefix','<b>123</b>',h('b',{children:'12'})],
    ['missing text','<b><i>ok</i></b>',h('b',{children:['start',h('i',{children:'ok'})]})],
    ['text before','<b>old</b>','new'],
    ['between','<b>1</b><i>2</i><b>3</b>',[h('b',{children:'a'}),h('b',{children:'b'})]]
  ]){
    const container=document.body.appendChild(document.createElement('main'))
    container.innerHTML=html
    const old=[...container.querySelectorAll('b,i')]
    const root=createRoot(container),log=[]
    for(let i=0;i<2;i++){
      root.render(children)
      log.push([container.innerHTML,old.map(n=>n.isConnected)])
    }
    root.dispose()
    result[name]=[...log,container.innerHTML]
    container.remove()
  }
  const detached=document.createComment('A'),b=document.createComment('B')
  for(const name of ['detached','different parents']){
    if(name==='different parents')document.createElement('div').append(b)
    try{createRangeRoot([detached,b]);result[name]='accepted'}
    catch(error){result[name]=[error.name,error.message]}
  }
  return result
}
