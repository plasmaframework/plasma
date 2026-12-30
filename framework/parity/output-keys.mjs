// The single value returned by a render is a different boundary from a
// host or fragment's list of children. Track handles and native input state.
export async function compare(api,{jsx:h}){
  const results={}
  for(const rootType of ['document','range','adopted']){
    for(const parent of ['root','component','host','fragment','array','mixed']){
      for(const child of ['host','component','fragment']){
        const box=document.body.appendChild(document.createElement('div'))
        if(rootType==='range')box.innerHTML='<!--start--><!--end-->'
        if(rootType==='adopted')box.innerHTML=(parent==='host'?'<section><input></section>':'<input>')
        const app=rootType==='range'?api.createRangeRoot([box.firstChild,box.lastChild]):api.createRoot(box)
        const states=[],events=[],seen=[]
        let setups=0
        function Card(handle){
          const id=++setups
          events.push('setup '+id)
          handle.signal.addEventListener('abort',()=>events.push('dispose '+id))
          return ()=>h('input',{'data-id':id,'aria-label':handle.props.label})
        }
        function Wrapper(handle){return ()=>handle.props.output}
        function view(key,index){
          const props={label:String(index)}
          const item=child==='host'?h('input',{'aria-label':props.label},key):
            child==='component'?h(Card,props,key):h(api.Fragment,{children:h(Card,props)},key)
          if(parent==='component')return h(Wrapper,{output:item})
          if(parent==='host')return h('section',{children:item})
          if(parent==='fragment')return h(api.Fragment,{children:item})
          if(parent==='array')return [item]
          if(parent==='mixed'){
            if(index===1||index===3)return [item]
            if(index===2)return h(api.Fragment,{children:item})
          }
          return item
        }
        const keys=[undefined,'a','a','a',undefined,0,'0','b']
        const initial=box.querySelector('input')
        for(const [i,key] of keys.entries()){
          app.render(view(key,i))
          const input=box.querySelector('input')
          if(!seen.includes(input))seen.push(input)
          states.push([seen.indexOf(input),input===initial,input.value,input.getAttribute('aria-label'),
            input.dataset.id??null,document.activeElement===input,events.splice(0)])
          input.value='edit '+i
          input.focus()
        }
        app.render(h('p',{children:'finished'},'b'))
        states.push([box.textContent,events.splice(0),box.querySelectorAll('input').length])
        app.dispose()
        box.remove()
        results[[rootType,parent,child].join('/')]=states
      }
    }
  }
  return results
}
