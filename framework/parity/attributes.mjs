export async function compare({createRoot,css},{jsx:h}){
  const box=document.createElement('div')
  document.body.append(box)
  const root=createRoot(box)
  const result={},errors=[]
  root.addEventListener('error',e=>errors.push(e.error?.message??e.message))
  function test(key,tag,props){
    root.render(tag==='svg'?h('svg',{children:h('use',props)}):h(tag,props))
    root.flush()
    const node=tag==='svg'?box.firstChild.firstChild:box.firstChild
    result[key]=[[...node.attributes].map(a=>[a.name,a.namespaceURI,a.value]).sort(),errors.splice(0)]
  }
  for(const value of [true,false,null]){
    test('toggle '+value,'div',{hidden:value,draggable:value,spellCheck:value,contentEditable:value,'aria-expanded':value,'data-live':value,'data-rmx-document':value,'data-rmx-preserve-dom':value})
    test('button '+value,'button',{disabled:value,formNoValidate:value,autoFocus:value,tabIndex:0})
    test('svg '+value,'svg',{focusable:value,autoReverse:value,preserveAlpha:value,externalResourcesRequired:value})
  }
  test('svg geometry','svg',{strokeWidth:2,fillOpacity:0.25,viewBox:'0 0 4 4',xmlLang:'en',xlinkTitle:'record',xlinkHref:'#shape',strokeDasharray:'4 2',clipPath:'url(#clip)',className:'shape',preserveAspectRatio:'none'})
  test('svg update','svg',{strokeWidth:0,fillOpacity:null,viewBox:'0 0 8 8',xmlSpace:'preserve',xmlBase:'/',xlinkHref:'#other'})
  test('svg clear','svg',{})
  test('label','label',{class:'a',className:'b',htmlFor:'title',title:'name'})
  test('class toggled','label',{class:'a'})
  test('mixed class','label',{class:'a',className:'b',mix:css({opacity:.7})})
  test('form','form',{acceptCharset:'UTF-8',autoComplete:'off',method:'post'})
  test('renamed','meta',{httpEquiv:'x-custom',content:'y'})
  test('invalid','div',{'bad name':'bad',onFocus:'ignored',onclick:'ignored',foo:()=>1,'data-foo':'bar'})
  for(const [tag,key] of [['a','href'],['form','action'],['button','formAction'],['svg','xlinkHref']]){
    for(const value of ['#part','/records','  JaVaScRiPt:void(0)','ja\nva\tscript:void(0)',null]){
      test('url '+tag+' '+value,tag,{[key]:value})
    }
  }
  root.dispose()
  return result
}
