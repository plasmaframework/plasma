// Exercise real DOM state through a move, a second reorder and retirement.
// The parent override exercises browsers without Element.moveBefore.
export async function compare({createRoot},{jsx:h}) {
  const traces={}
  for(const realm of ['document','shadow','frame'])
  for(const kind of ['button','input','textarea','nested','outside'])
  for(const mode of ['native','fallback']){
    const outer=document.body.appendChild(document.createElement(realm==='frame'?'iframe':'section'))
    const boundary=realm==='shadow'?outer.attachShadow({mode:'open'}):
      realm==='frame'?outer.contentDocument:document
    const container=(boundary.body??boundary).appendChild((outer.contentDocument??document).createElement('section'))
    const outside=container.appendChild(container.ownerDocument.createElement('button'))
    const main=container.appendChild(container.ownerDocument.createElement('main'))
    if(mode==='fallback')Object.defineProperty(main,'moveBefore',{value:undefined})
    const root=createRoot(main)
    const render=keys=>root.render(keys.map(key=>{
      const tag=kind==='nested'||kind==='outside'?'textarea':kind
      const props={'data-key':key,style:{display:'block',height:'36px',width:'120px'}}
      if(kind!=='nested')return h(tag,props,key)
      return h('div',{children:[h('label',{children:key}),h(tag,props)]},key)
    }))
    try{
      main.style.cssText='height:48px;overflow:auto;overflow-anchor:none'
      render(['a','b','c'])
      const c=main.querySelector('[data-key=c]')
      const active=kind==='outside'?outside:c
      if('selectionStart' in active){
        active.value='abcdefghijk\n'.repeat(16)
        active.setSelectionRange(2,9,'backward')
        active.scrollTop=17
      }
      active.focus({preventScroll:true})
      main.scrollTop=12
      const read=()=>[boundary.activeElement===active,active.isConnected,
        c===main.querySelector('[data-key=c]'),active.selectionStart??null,
        active.selectionEnd??null,active.selectionDirection??null,
        active.scrollTop,main.scrollTop,Array.from(main.querySelectorAll('[data-key]'),e=>e.dataset.key).join('')]
      const rows=[read()]
      for(const keys of [['c','b','a'],['b','a','c'],['b','a']]){
        render(keys)
        rows.push(read())
      }
      traces[[realm,kind,mode].join('/')]=rows
    }finally{
      root.dispose()
      container.remove()
      outer.remove()
    }
  }
  return traces
}
