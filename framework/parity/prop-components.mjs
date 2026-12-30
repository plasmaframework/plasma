// Build the same component definitions on either side of the HTTP boundary.
export function components({clientEntry, Fragment, Frame, Portal, css, on}, {jsx: h}){
  const Child=clientEntry('/entries.js#Child',function Child(handle){
    let clicks=0
    return ()=>h('button',{mix:on('click',()=>{ clicks++; handle.update() }),
      children:handle.props.label+' '+clicks})
  })
  const Panel=clientEntry('/entries.js#Panel',function Panel(handle){
    let show=false
    return ()=>{
      const {item,others,badge,detail,invalid,portal,frame,hidden}=handle.props
      return h('section',{children:[
        h('output',{children:JSON.stringify([item,others,portal?.type===Portal,frame?.type===Frame,
          badge?.type===Fragment,badge?.key,typeof detail?.type,hidden?.key])}),
        badge,
        h('button',{id:'show',mix:on('click',()=>{show=!show;handle.update()}),children:'Toggle'}),
        show?[detail,invalid]:null
      ]})
    }
  })
  const Hidden=clientEntry('/entries.js#Hidden',function Hidden(){throw Error('unused')})
  function tree(mode){
    return h(Panel,{
      item:{$rmx:true,type:'script',props:{children:'</script>'},$rmxObject:{$rmxFrame:true}},
      others:[{$rmxEntry:'missing'},{$rmxPortal:true},{$rmxMixin:'css'},{$rmxFragment:true},
        JSON.parse('{"__proto__":{"poison":true}}')],
      badge:h(Fragment,{children:[h('strong',{mix:css({color:'rgb(22, 44, 66)'}),children:'茶'})]},'a'),
      detail:h(Child,{label:mode==='updated'?'Updated':'Child'},'key'),
      frame:h(Frame,{src:'/unused'}),
      portal:h(Portal,{children:'hello'}),
      invalid:mode==='invalid'?h('b',{mix:on('click',()=>{}),children:'bad'}):null,
      hidden:h(Hidden,{},17)
    })
  }
  return {Panel,Child,Hidden,tree}
}
