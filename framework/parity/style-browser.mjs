export async function compare({css,createRoot,attrs},{jsx:h},{createStyleManager}){
  const out={}, manager=createStyleManager()
  const rootNode=document.createElement('div')
  document.body.append(rootNode)
  const root=createRoot(rootNode,{styleManager:manager})
  const errors=[]
  root.addEventListener('error',event=>errors.push(event.error.message))
  function record(name){
    const sheets=document.adoptedStyleSheets.map(sheet=>Array.from(sheet.cssRules,r=>r.cssText))
    out[name]=[rootNode.innerHTML,[...manager.selectors()],sheets,
      [...rootNode.children].filter(el=>el.tagName==='DIV').map(el=>{
        const s=getComputedStyle(el)
        return [s.paddingTop,s.marginLeft,s.opacity,s.color,s.lineHeight,s.fontWeight,s.getPropertyValue('--gap')]
      }),errors.slice()]
  }
  const box=(style,inline,key=0)=>h('div',{className:'base',style:inline,mix:[css(style)],children:'card'},key)
  const a={color:'red',padding:3},b={color:'green',marginLeft:4,'&:hover':{opacity:0.4}},
    c={'@media (width > 10px)':{fontWeight:600},lineHeight:1.5,'--gap':4},
    inline={opacity:0.5,paddingTop:17,'--gap':2}
  function show(name,node){root.render(node);root.flush();record(name)}
  show('start',[box(a),box(a,inline,1),box(b,undefined,2)])
  show('shared',[box(b,undefined,2),box(a)])
  show('conditional',[box(c),box(a,inline,1)])
  show('replace',[box(b),box(c,undefined,1)])
  show('empty',box({}))
  show('inline',box(a,{fontWeight:600,marginLeft:5,opacity:0,'--gap':3}))
  show('removed',box(a,{paddingTop:0}))
  show('combined',h('div',{className:'card',mix:[css(a),css(b),css(c)]}))
  show('mixed',h('div',{mix:[attrs({title:'hello'}),css(b),css(a)]}))
  const mutable={padding:4}
  show('mutable',box(mutable))
  mutable.padding=21
  show('changed',box(mutable))
  show('keyframes',box({'@keyframes pulse':{from:{opacity:0},to:{opacity:1}},color:'orange'}))
  show('reset-pre',box(a))
  manager.reset()
  show('reset-post',box(a))
  const name=[...manager.selectors()][0]
  function tag(key,text,parent){
    const style=document.createElement('style')
    style.dataset.rmxStyle=key
    style.textContent=text
    parent?.append(style)
    return style
  }
  const old=tag(name,'@layer rmx { .'+name+' {color:red;} }',document.head)
  const detached=tag('unused','.unused {color:purple}')
  const extra=tag('extra','@layer rmx {.extra {color:red} .extra b {margin:2px}}',document.head)
  const blank=tag('empty','',document.head)
  out.adopt=[[...manager.adoptServerStyles([extra,old,detached,blank])],old.isConnected,extra.isConnected,blank.isConnected]
  show('pinned',[])
  show('reuse',box(a))
  root.dispose()
  record('disposed')
  manager.dispose()
  record('released')
  return out
}
