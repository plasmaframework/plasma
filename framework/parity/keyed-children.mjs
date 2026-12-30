export async function compare(api,{jsx:h},test) {
 const result={}
 const {Fragment}=api
 const fmt=String
 for (const [mode,patterns] of Object.entries({
  simple:[['A','B'],['B','A'],['B','C','A'],['C'],[]],
  keyRemoved:[['a'],[undefined],[undefined],['a']],
  keyAdded:[[undefined],['a'],[undefined]],
  nullKey:[[null],[undefined],[null]],
  zero:[[0,1],[1,0],[0,'1'],['1',0]],
  bigint:[[0n,1n],[1n,0n],[1,0]],
  mixed:[['a',undefined,'b'],['b','a',undefined],[undefined,'a','b'],['a','b']],
  mixed2:[[undefined,'a',undefined,'b'],['a',undefined,'b',undefined],[undefined,'a',undefined,'b']],
  unkeyed:[[undefined],[undefined,undefined],[undefined],[undefined,undefined]],
  fragment:[['a','b'],['b','a'],['a'],['z']],
  fragmentOne:[['a'],['b'],['a']],
  fragmentMixed:[['a',undefined,'b'],['b',undefined,'a'],['b','a',undefined],[]],
  fragmentInsert:[['x','y'],['x','z','y'],['z'],['z','k'],[]],
  fragmentSwitch:[[0,'0',1],['0',1,0],[1n,'0'],[1,'0']],
  fragmentUnkeyed:[[undefined,undefined],[undefined],[undefined,undefined]],
  conditional:[[false,'b'],['a','b'],[null,'b'],[undefined,'b'],[true,'b']],
  conditionalNested:[['a',false,'c'],['a','b','c'],['a',null,'c'],[false,'b','c']],
  fragmentNested:[['a','b'],['b','a'],['z','a','b'],['a']],
  dup:[['a','a'],['a','a'],['a']],
  keyedEmpty:[['',0,1],[1,'',0],['',0,1]],
 })) {
   let count=0
   const seen=[],life=[],states=[]
   function Card(handle) {
      const n=++count
      life.push('new-'+n)
      handle.signal.addEventListener('abort',()=>life.push('gone-'+n))
      return ()=>h('input',{'data-label':fmt(handle.props.value),'data-id':n})
   }
   function row(value){
     if(mode.startsWith('conditional'))return typeof value==='string'?h(Card,{value}):value
     if(!mode.startsWith('fragment'))return h(Card,{value},value)
     const children=[h(Card,{value}),h('span',{children:fmt(value)})]
     return h(Fragment,{children:mode==='fragmentNested'?h(Fragment,{children}):children},value)
   }
   const make=keys=>h('div',{children:mode==='conditionalNested'?[keys.map(row)]:keys.map(row)})
   const ctx=test.render(make(patterns[0]))
   try{
    for(let i=0;i<patterns.length;i++) {
     if(i) await ctx.act(()=>ctx.root.render(make(patterns[i])))
     const nodes=Array.from(ctx.$$('input'))
     states.push([nodes.map(n=>[n.dataset.label,n.dataset.id,n.value,seen.indexOf(n)]),life.splice(0)])
     if(mode.startsWith('fragment'))states.at(-1).push(Array.from(ctx.$$('span'),s=>s.textContent))
     for(const node of nodes)if(!seen.includes(node)){seen.push(node);node.value='user-'+node.dataset.id}
    }
   }finally{ctx.cleanup()}
   result[mode]=states
 }
 for(const children of [['a',1,2n],['a',null,'b'],['a',['b','c']]]){
   const ctx=test.render(h('div',{children}))
   try{result['text '+children.join('-')]=Array.from(ctx.$('div').childNodes,n=>[n.nodeType,n.textContent])}
   finally{ctx.cleanup()}
 }
 return Object.assign(result,textRuns(api,h))
}

// Adjacent text can occur after a partial document update. Adopt just
// the matching prefix, retaining the first node and the next unowned suffix.
function textRuns({createRoot,createRangeRoot},h) {
 const result={}
 for(const kind of ['root','range','nested'])for(const [mode,parts,value] of [
   ['merge',['A','B','C'],'ABC'],
   ['empty',['','A','','B','C'],'ABC'],
   ['split',['A','B','C'],['AB',null,'C']],
   ['continue',['A','BCDE','F'],['ABC',null,'DEF']],
   ['suffix',['A','BCDE','F'],'ABC'],
   ['comment',['A',null,'B','C'],'ABC'],
   ['changed',['A','B','X','C'],'ABC'],
   ['long',['ABCD','EF'],['AB',false,'CDEF']],
   ['missing',['A','B'],'ABC'],
   ['code point',['A','\ud83e','\udd98','C'],'A🦘C']
 ]){
   const outer=document.body.appendChild(document.createElement('main'))
   const host=kind==='nested'?outer.appendChild(document.createElement('section')):outer
   const nodes=parts.map(part=>part===null?document.createComment('stop'):document.createTextNode(part))
   // Matching text across the range end must remain outside the root.
   const start=document.createComment('start'),end=document.createTextNode('C')
   if(kind==='range')host.append(start,...nodes,end)
   else host.append(...nodes)
   const root=kind==='range'?createRangeRoot([start,end]):createRoot(outer)
   const view=kind==='nested'?h('section',{children:value}):value
   const read=()=>[outer.textContent,[...host.childNodes].map(n=>[nodes.indexOf(n),n.data])]
   let initial,repeated
   try{
     root.render(view)
     initial=read()
     root.render(view)
     repeated=read()
   }finally{root.dispose()}
   result['text '+kind+' '+mode]=[initial,repeated,outer.textContent,nodes.map(n=>n.isConnected),end.isConnected]
   outer.remove()
 }
 return result
}
