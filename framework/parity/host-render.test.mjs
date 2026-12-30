import assert from 'node:assert/strict'
import {test} from 'node:test'
import {buildSync} from 'esbuild'
import {chromium,firefox,webkit} from 'playwright'
import {local,pinned,requireAt} from './ui-fixture.mjs'

const lib=dir=>dir===pinned?'remix':'plasma'

// Exercise author spellings including SVG attributes whose DOM names must
// remain camelCase, alternate hyphenated names and XML namespaces.
function markup(h){
  const svg=(tag,props)=>h('svg',{viewBox:'0 0 24 24',children:h(tag,props)})
  return {
    marker:svg('marker',{markerUnits:'strokeWidth',markerWidth:8,markerHeight:4,orient:'auto',refX:1,refY:2}),
    type:svg('text',{textLength:24,lengthAdjust:'spacingAndGlyphs',textAnchor:'middle',textRendering:'auto',
      xmlSpace:'preserve',fontFamily:'system-ui',glyphRef:'mark',children:'Value'}),
    fonts:svg('g',{glyphName:'x',vMathematical:2,vHanging:3,vAlphabetic:4,vIdeographic:5,horizAdvX:7,
      capHeight:8,xHeight:12,vertOriginY:3,glyphOrientationHorizontal:90}),
    paint:svg('path',{fillOpacity:0.5,fillRule:'evenodd',strokeDasharray:'2 3',strokeWidth:0,
      markerStart:'url(#head)',markerMid:'url(#joint)',markerEnd:'url(#tail)',clipPathUnits:'userSpaceOnUse'}),
    namespace:svg('use',{xmlBase:'/',xmlLang:'en',xlinkHref:'#icon',xlinkTitle:'A & B',xmlnsXlink:'http://www.w3.org/1999/xlink'}),
    misc:svg('g',{strokeURL:'test',fontXMLName:'name',velocityX:5,whiteSpace:'pre',fillURL:'url(#paint)',vectorEffect:'none'}),
    geometry:svg('linearGradient',{gradientTransform:'scale(2)',gradientUnits:'objectBoundingBox',spreadMethod:'pad',x1:0,x2:'100%'}),
    composite:svg('feComposite',{colorInterpolationFilters:'sRGB',in2:'SourceGraphic',operator:'over',kernelUnitLength:2}),
    foreign:svg('foreignObject',{height:32,width:32,children:h('label',{htmlFor:'count',className:'status',
      children:[h('input',{type:'number',defaultValue:5}),svg('text',{textLength:9,children:'Five'})]})}),
    math:h('math',{display:'block',children:h('mo',{stretchy:false,fence:true,accent:false,children:'('})}),
    custom:h('x-price',{'data-orderID':'A&B','aria-descriptionText':'"quoted"',amount:3,active:true,animate:true,label:'Price'}),
    flags:h('span',{'data-rmx-document':true,'data-rmx-DOCUMENT':false,'aria-live':'polite',draggable:false,hidden:'until-found'}),
    aliases:h('form',{acceptCharset:'utf-8',noValidate:true,autoComplete:'off',children:h('label',{htmlFor:'x',class:'base',className:'current'})}),
    style:h('section',{style:{borderTopWidth:2,strokeWidth:3,margin:0,opacity:0.4,'--accent':'red',lineHeight:1.5,msFlexGrow:2}}),
    ignored:h('button',{onClick:'ignored',onclick:'ignored',animate:{size:true},'bad key':'x',children:'click'}),
  }
}

function duplicateOptions(h){
  const select=props=>h('select',{...props,children:['x','x','y'].map((value,i)=>h('option',{value,children:i}))})
  return {
    single:select({value:'x'}),
    scalar:select({multiple:true,value:'x'}),
    array:select({multiple:true,value:['x']}),
    initial:select({multiple:true,defaultValue:'x'}),
    cleared:select({value:null}),
  }
}

async function ssr(dir,trees=markup){
  const require=requireAt(dir),pkg=lib(dir)
  const {renderToString}=require(pkg+'/component/server')
  const {jsx}=require(pkg+'/component/jsx-runtime')
  const out={}
  for(const [name,node] of Object.entries(trees(jsx)))out[name]=await renderToString(node)
  return out
}

function hosts({createRoot,createRangeRoot,Portal,on,ref,css},h,markup,duplicates,html){
  const holder=document.createElement('div')
  document.body.append(holder)
  const result={},errors=[]
  const root=createRoot(holder)
  root.addEventListener('error',e=>errors.push(e.error?.message??e.message))
  function draw(node){
    root.render(node)
    root.flush()
    return holder.firstElementChild
  }
  function snapshot(node){
    return [node.localName,node.namespaceURI,[...node.attributes].map(attr=>
      [attr.name,attr.namespaceURI,attr.value]).sort(),[...node.children].map(snapshot)]
  }
  function record(key,node,fields=[]){
    const el=draw(node)
    const values=fields.map(key=>el[key] instanceof Blob?'blob':el[key]??null)
    result[key]=[snapshot(el),values,errors.splice(0)]
  }
  for(const [key,tree] of Object.entries(markup(h)))record(key,tree)
  const svg=(props)=>h('svg',{children:h('use',props)})
  record('use first',svg({xlinkHref:'#a',xmlLang:'en',xlinkTitle:'a',strokeWidth:2,markerWidth:8}))
  record('use aliases',svg({href:'#b','xml:lang':'ja','xlink:title':'b','stroke-width':3,markerHeight:9}))
  record('use remove',svg({}))

  const calls=[]
  class PriceTag extends HTMLElement {
    #values
    get values(){return this.#values}
    set values(value){calls.push(['values',value?.amount]);this.#values=value}
    set notify(fn){calls.push(['notify',typeof fn]);if(typeof fn==='function')fn('loaded')}
    set active(value){calls.push(['active',typeof value,value]);this.enabled=value}
    set broken(value){throw Error('unsupported attribute')}
    set value(value){this.raw=value}
    get value(){return this.raw}
  }
  customElements.define('x-price-control',PriceTag)
  const payload={amount:3},notify=value=>calls.push(['callback',value])
  const custom=(key,props)=>{
    const el=draw(h('x-price-control',props))
    result[key]=[snapshot(el),el.values===payload,el.enabled??null,el.raw??null,calls.splice(0),errors.splice(0)]
  }
  custom('set',{values:payload,notify,active:'',broken:'fallback',value:7,'data-x':'one',unknown:'not registered'})
  custom('same',{values:payload,notify,active:'',value:7})
  custom('change',{values:{amount:4},notify:()=>calls.push(['second']),active:false,value:0})
  custom('clear',{})
  const media=['volume','playbackRate','defaultPlaybackRate','muted','defaultMuted']
  record('audio',h('audio',{volume:0.25,playbackRate:1.2,defaultPlaybackRate:1.1,muted:true,defaultMuted:true}),media)
  record('audio update',h('audio',{volume:'0.7',playbackRate:0.8,muted:false}),media)
  record('audio remove',h('audio',{}),media)
  record('invalid volume',h('video',{volume:2,playbackRate:1.2}),['volume','playbackRate'])
  record('video remove',h('video',{}),['volume','playbackRate'])
  record('class',h('div',{className:'title',class:'item',animate:true,innerText:'sample'}),['textContent'])
  record('popover',h('div',{popover:true,inert:true,hidden:'until-found',contentEditable:'plaintext-only'}))
  record('style',h('div',{style:{marginTop:12,color:'navy',opacity:1,'--token':'base'}}))
  holder.firstChild.style.color='purple'
  record('style update',h('div',{style:{marginTop:3,color:'navy',opacity:0,'--token':'value'}}))
  record('style replace',h('div',{style:'color: orange;'}))
  record('style clear',h('div',{style:{}}))
  record('style alias',h('div',{style:{cssFloat:'right',marginInlineStart:7,'padding-top':'3px'}}))
  record('style alias clear',h('div',{style:{paddingTop:6}}))
  record('role',h('button',{ariaChecked:'mixed',ariaLabel:'label',ariaDisabled:'true',ariaValueNow:2}))
  record('role restore',h('button',{ariaLabel:'new'}))
  record('role clear',h('button',{}))
  const controls=['type','value','checked','indeterminate']
  record('input',h('input',{type:'checkbox',checked:true,indeterminate:true,name:'key',value:'v'}),controls)
  record('input restore',h('input',{type:'checkbox',checked:false,indeterminate:false,name:'key',value:'x'}),controls)
  record('button',h('button',{commandFor:'box',popoverTarget:'menu',popoverTargetAction:'show',formNoValidate:true}))
  record('fields',h('textarea',{defaultValue:'x',placeholder:'sample',dirName:'dir',rows:4}),['rows','defaultValue','value'])
  record('button label',h('label',{htmlFor:'one'}))
  record('button label next',h('label',{for:'two'}))
  record('button label old',h('label',{htmlFor:'three'}))
  record('select',h('select',{multiple:true,defaultValue:[1,2],children:[1,2,3].map(n=>h('option',{value:n,children:n}))}),['selectedIndex','value'])
  record('select single',h('select',{multiple:false,defaultValue:2,children:[1,2,3].map(n=>h('option',{value:n,children:n}))}),['selectedIndex','value'])
  record('select multi',h('select',{multiple:true,defaultValue:[3],children:[1,2,3].map(n=>h('option',{value:n,children:n}))}),['selectedIndex','value'])
  record('pair of aliases',svg({strokeWidth:1,'stroke-width':2,xlinkHref:'#a',href:'#b',xmlLang:'en','xml:lang':'ja'}))
  record('drop aliases',svg({strokeWidth:3,xlinkHref:'#c',xmlLang:'de'}))
  record('style hydration reset',h('div',{style:{color:'purple',background:'red'}}))
  record('style normalization',h('div',{style:{color:'purple',padding:6}}))
  holder.firstChild.style.padding='8px'
  record('style same units',h('div',{style:{color:'navy',padding:'6px'}}))
  record('style null',h('div',{style:null}))
  record('style shorthand',h('div',{style:{padding:12,'--amount':0.5,opacity:0.5,margin:3}}))
  record('style omit and longhand',h('div',{style:{padding:NaN,paddingTop:4,'--amount':false,opacity:Infinity,margin:null}}))
  record('style reapply',h('div',{style:{padding:'5px',opacity:'0.25','--amount':2}}))
  record('style reset',h('div',{style:{padding:false,opacity:undefined,'--amount':-Infinity}}))
  record('form names',h('button',{type:'button',formAction:'#save',popovertarget:'menu',disabled:true,value:'save'}))
  record('label pair',h('label',{htmlFor:'one',for:'two'}))
  record('label switch',h('label',{htmlFor:'three'}))
  record('control text',h('output',{defaultValue:'start',name:'sum'}),['value','defaultValue'])
  record('control value',h('output',{value:5,defaultValue:'reset',name:'sum'}),['value','defaultValue'])
  record('control clear',h('output',{}),['value','defaultValue'])
  for(const tag of ['input','textarea']){
    record(tag+' null',h(tag,{value:null,defaultValue:'base'}),['value','defaultValue'])
    record(tag+' checked',h(tag,{defaultValue:'new',value:'filled'}),['value','defaultValue'])
    record(tag+' removed',h(tag,{defaultValue:'clean'}),['value','defaultValue'])
  }
  const choices=labels=>labels.map(value=>h('option',{value,children:value}))
  const select=(key,props,labels=['a','b','c'])=>{
    const el=draw(h('select',{...props,children:choices(labels)}))
    result[key]=[el.value,el.selectedIndex,[...el.options].map(o=>[o.value,o.selected,o.defaultSelected]),errors.splice(0)]
  }
  select('controlled',{value:'b'})
  select('change to uncontrolled',{multiple:true,defaultValue:['b','c']})
  select('uncontrolled next',{defaultValue:'a'})
  select('none on multiple',{multiple:true})
  select('no defaults',{})
  select('controlled options',{multiple:true,value:['a','c']})
  select('new defaults',{defaultValue:'d'},['d','e'])
  select('multiple new',{multiple:true,defaultValue:['x','y']},['e','x','y'])
  select('controlled scalar',{multiple:true,value:'e'},['e','x','y'])
  select('clear controlled',{multiple:true},['e','x','y'])
  // Equal values can mask different live selections. Check the actual
  // options before and after a fresh commit, adoption, re-render and reset.
  for(const [name,node] of Object.entries(duplicates(h)))for(const adopt of [false,true]){
    const form=document.body.appendChild(document.createElement('form'))
    if(adopt)form.innerHTML=html[name]
    const original=form.firstElementChild
    if(original)original.options[1].selected=true
    const view=createRoot(form)
    view.render(node)
    view.flush()
    const field=form.firstElementChild
    const state=()=>[...field.options].map(o=>[o.selected,o.defaultSelected])
    const trace=[field===original,state()]
    field.options[1].selected=true
    if(field.multiple)field.options[2].selected=true
    view.render(duplicates(h)[name])
    view.flush()
    trace.push(state())
    form.reset()
    trace.push(state())
    result['duplicate '+name+' '+adopt]=trace
    view.dispose()
    form.remove()
  }
  // Async option lists can commit without re-rendering their select.
  for(const owner of ['child','root','range','portal']){
    let labels=['wanted'],update
    function Options(handle){
      update=()=>handle.update()
      return ()=>choices(labels)
    }
    const menu=value=>h('select',{multiple:true,value,children:
      h('optgroup',{children:owner==='child'?h(Options,{}):null})},owner)
    const field=draw(menu(['wanted']))
    const group=field.firstElementChild
    const state=()=>[...field.selectedOptions].map(o=>o.value)
    let view
    if(owner==='portal'){
      view=createRoot(document.createElement('div'))
      view.render(h(Portal,{container:group,children:h(Options,{})}))
    }else if(owner!=='child'){
      if(owner==='range'){
        group.append(document.createComment('start'),document.createComment('end'))
        view=createRangeRoot([group.firstChild,group.lastChild])
      }else view=createRoot(group)
      view.render(h(Options,{}))
    }
    const trace=[state()]
    for(const next of [['other'],['other','wanted'],['wanted','wanted']]){
      labels=next
      update()
      ;(view??root).flush()
      trace.push(state())
    }
    draw(menu(undefined))
    field.selectedIndex=-1
    labels=['wanted','wanted','wanted']
    update()
    ;(view??root).flush()
    trace.push(state())
    view?.dispose()
    result['nested '+owner]=trace
  }
  const hydrate=(key,html,node)=>{
    const outside=document.body.appendChild(document.createElement('div'))
    outside.innerHTML=html
    const original=outside.firstElementChild
    const observer=new MutationObserver(()=>{})
    observer.observe(original,{attributes:true,subtree:true})
    const r=createRoot(outside)
    r.render(node)
    r.flush()
    result[key]=[outside.firstElementChild===original,snapshot(outside.firstElementChild),
      observer.takeRecords().map(m=>m.attributeName)]
    observer.disconnect()
    r.dispose()
    outside.remove()
  }
  hydrate('div hydration','<div id="a" class="red" style="opacity: 1; color: navy;" aria-live="polite"></div>',
    h('div',{id:'a',className:'red',style:{opacity:1,color:'navy'},'aria-live':'polite'}))
  hydrate('button hydration','<button disabled name="go" title="Ready" data-x="x"></button>',
    h('button',{disabled:true,name:'go',title:'Ready','data-x':'x'}))
  hydrate('style hydration','<div style="color: blue; width: 20px"></div>',h('div',{style:{color:'red'}}))
  hydrate('svg hydration','<svg><use href="#a" xlink:title="a" xml:lang="en"></use></svg>',
    svg({xlinkHref:'#a',xlinkTitle:'a',xmlLang:'en'}))
  class DataField extends HTMLElement {
    listener=null
    get value(){throw Error('write-only value')}
    set value(v){throw Error('cannot use this setter')}
    get count(){throw Error('write-only count')}
    set count(v){throw Error('cannot use this setter')}
  }
  customElements.define('x-data-field',DataField)
  const field=(name,props)=>{
    try{
      const el=draw(h('x-data-field',props))
      result[name]=[el.listener?.(),snapshot(el),errors.splice(0)]
    }catch(e){result[name]=[e.message,errors.splice(0)]}
  }
  field('field one',{listener:()=>1})
  field('field two',{listener:()=>2})
  field('field count',{count:5})
  field('field value',{value:'name'})
  const events=[]
  const listener=(name,eventName='click',capture=false)=>on(eventName,(event,signal)=>{
    events.push([name,event.type,event.currentTarget.localName,event.eventPhase,signal.aborted])
    signal.addEventListener('abort',()=>events.push([name,'aborted',signal.reason.name,signal.reason.message]))
  },capture)
  const tap=tag=>ref(node=>events.push([tag,node.localName]))
  const action=(mix,parent)=>draw(h('section',{mix:parent,children:h('button',{mix,children:'Tap'})})).firstElementChild
  const click=node=>node.dispatchEvent(new Event('click',{bubbles:true}))
  const row=key=>result[key]=events.splice(0)
  const first=action(listener('first'),[listener('before','click',true),listener('after')])
  click(first)
  click(first)
  row('event phases')
  const second=action(listener('second'))
  events.push(['identity',first===second])
  click(second)
  row('replace')
  const third=action(listener('third','click',true))
  click(third)
  row('capture')
  const fourth=action([listener('fourth','input'),listener('fifth')])
  fourth.dispatchEvent(new Event('input'))
  click(fourth)
  row('input + click')
  const mixed=action([listener('mixed','input'),tap('reference')])
  mixed.dispatchEvent(new Event('input'))
  row('mixed')
  const changed=action([listener('changed','change',true),tap('reference 2')])
  changed.dispatchEvent(new Event('change'))
  row('mixed rebind')
  const detached=action(undefined)
  click(detached)
  row('detached')
  const styled=action([listener('styled'),css({opacity:0.5})])
  click(styled)
  row('styled event')
  const moved=action([css({opacity:0.4}),listener('moved')])
  click(moved)
  row('moved event')
  const arr=action([listener('one'),listener('two'),css({opacity:0.4})])
  click(arr)
  row('split group')
  const over=action([listener('over')])
  click(over)
  row('remove css')
  const final=action(listener('end'))
  click(final)
  row('before disposal')
  root.dispose()
  row('cleanup')
  click(final)
  row('disposed')
  for(const key of ['srcdoc','srcDoc','srcDOC','SRCDOC']){
    const box=document.createElement('div')
    const view=createRoot(box)
    const rejected=[]
    view.addEventListener('error',event=>rejected.push(event.error.message))
    try{
      view.render(h('iframe',{sandbox:'',[key]:'<p>inert</p>'}))
      view.flush()
    }catch(e){rejected.push(e.message)}
    result['guard '+key]=[rejected,box.firstElementChild?.getAttribute('srcdoc')??null]
    view.dispose()
  }
  holder.remove()
  return result
}

function mixinElements({createElement:h,createRoot,createMixin}){
  const events=[]
  const host=document.body.appendChild(document.createElement('main'))
  const root=createRoot(host)
  const old=console.error
  const paint=createMixin(handle=>mode=>{
    const children=mode==='empty'?[]:mode==='invalid'?[{}]:['ignored']
    const node=h(handle.element,{key:0,title:mode},...children)
    events.push([mode,Object.keys(node.props),node.key])
    return node
  })
  try{
    console.error=error=>events.push(['error',error.message])
    for(const mode of ['empty','text','invalid']){
      root.render(h('span',{mix:paint(mode)},'original'))
      events.push([host.textContent,host.firstElementChild?.title])
    }
    try{h('span',{},h(7,{}))}
    catch(error){events.push(['rejected',error.message])}
  }finally{
    console.error=old
    root.dispose()
    host.remove()
  }
  return events
}

function validation({createRoot,createRangeRoot,Frame,Portal,Fragment,unsafeHTML},h){
  const result={}
  const raw=unsafeHTML('<b>authorised</b>')
  const invalid={
    'copied HTML':h('div',{innerHTML:{...raw}}),
    'copied iframe':h('iframe',{sandbox:'',srcDoc:Object.assign({},raw)}),
    'copied embedded source':h('iframe',{sandbox:'',srcdoc:{...raw}}),
    'empty frame':h(Frame,{src:''}),
    'missing frame':h(Frame,{}),
    'number frame':h(Frame,{src:42}),
    'nested frame':h('section',{children:['ready',h(Frame,{src:null})]}),
    'portal target':h(Portal,{container:document.createTextNode('no')}),
    'portal content':h(Portal,{children:{}}),
    'host content':h('div',{children:[1,{}]}),
    'fragment content':h(Fragment,{children:()=>null}),
    'hidden content':h('div',{innerHTML:unsafeHTML('<b>ok</b>'),children:Symbol()}),
    'bad HTML':h('span',{innerHTML:'<b>bad</b>'}),
    'bad outer':h('span',{outerHTML:null}),
    'bad frame HTML':h('iframe',{srcDoc:'inert'}),
    'mix item':h('button',{mix:[{args:[],type:'bad'}]}),
    'mix group':h('button',{mix:[{},{}]}),
    'node':{},
    'array':[h('span',{}),[Symbol()]],
    'tag':h(7,{}),
    'function':()=>null,
    'forged':{[Symbol.for('remix.element')]:true,type:'em',props:null},
  }
  for(const range of [false,true]){
    const host=document.body.appendChild(document.createElement('main'))
    if(range)host.innerHTML='<!--left--><!--right-->'
    const root=range?createRangeRoot([host.firstChild,host.lastChild]):createRoot(host)
    const events=[]
    root.addEventListener('error',event=>events.push(['error',event.error.message]))
    const attempt=node=>{
      try{root.render(node);events.push('returned')}
      catch(error){events.push(['threw',error.message])}
      root.flush()
    }
    function Active(handle){
      handle.signal.addEventListener('abort',()=>events.push('abort'))
      return ()=>h('input',{title:handle.props.label})
    }
    const prefix=range?'range ':'root '
    root.render(h(Active,{label:'original'}))
    const input=host.querySelector('input')
    input.value='edited'
    for(const [name,node] of Object.entries(invalid)){
      attempt(node)
      try{root.reconcile();events.push('reconciled')}
      catch(error){events.push(['threw',error.message])}
      root.render(h(Active,{label:name}))
      result[prefix+name]=[events.splice(0),host.querySelector('input')===input,input.title,input.value]
    }
    const props={innerHTML:unsafeHTML('<b>ok</b>')}
    root.render(h('span',props))
    result[prefix+'trusted']=[events.splice(0),host.querySelector('span').innerHTML]
    props.innerHTML='untrusted'
    try{root.reconcile();events.push('returned')}
    catch(error){events.push(['threw',error.message])}
    result[prefix+'mutated']=[events.splice(0),host.querySelector('span').innerHTML]
    root.dispose()
    host.remove()
  }
  // Errors hidden behind a component render are reported to the root.
  // There is no user setup or application callback in the validation pass.
  for(const [name,node] of Object.entries(invalid)){
    const host=document.body.appendChild(document.createElement('main'))
    const root=createRoot(host)
    const events=[]
    root.addEventListener('error',event=>events.push(['error',event.error.message]))
    function Lazy(){events.push('setup');return ()=>node}
    try{root.render(h(Lazy,{}));events.push('returned')}
    catch(error){events.push(['threw',error.message])}
    root.render(h('b',{children:'again'}))
    result['component '+name]=[events,host.textContent]
    root.dispose()
    host.remove()
  }
  return result
}

async function controlGetters({createRoot,on},h){
  const result={}
  for(const kind of ['input','textarea','checkbox','select','option']){
    const form=document.body.appendChild(document.createElement('form'))
    const menu=kind==='select'||kind==='option',check=kind==='checkbox'
    form.innerHTML=menu?'<select><option value="a">A</option><option value="b">B</option></select>':
      check?'<input type="checkbox">':kind==='textarea'?'<textarea>a</textarea>':'<input value="a">'
    const field=form.firstElementChild
    const target=kind==='option'?field.options[1]:field
    const prop=check?'checked':'value'
    const edit=check?true:'edited'
    if(!menu)target[prop]=edit
    const replay=[],errors=[]
    for(const type of ['input','change'])form.addEventListener(type,()=>replay.push([type,target[prop]]))
    const root=createRoot(form)
    root.addEventListener('error',event=>errors.push(event.error.message))
    let reads=0,current=check?false:'b',expired=false
    function view(){
      const props={get [prop](){
        reads++
        if(expired)throw Error('read outside render')
        return current
      }}
      if(check)return h('input',Object.assign(props,{type:'checkbox'}))
      if(!menu)return h(kind,props)
      const children=[h('option',{value:'a',children:'A'}),
        h('option',Object.assign(kind==='option'?props:{value:'b'},{children:'B'}))]
      return h('select',Object.assign(kind==='select'?props:{},{children}))
    }
    function draw(){root.render(view());root.flush()}
    draw()
    const initial=target[prop]
    const committed=reads
    current=check?true:'a'
    await Promise.resolve()
    const adoption=[field===form.firstElementChild,initial,target[prop],replay.splice(0)]
    async function change(next=menu?'a':edit){
      target[prop]=next
      for(const type of ['input','change'])target.dispatchEvent(new Event(type,{bubbles:true}))
      await Promise.resolve()
      return target[prop]
    }
    const mutated=await change()
    expired=true
    const released=await change()
    const lateReads=reads-committed
    expired=false
    draw()
    const updated=await change(check?false:'b')
    const pending=change(check?false:'b')
    root.dispose()
    // Detect writes even when a detached control normalises them to its
    // existing value. Disposing the root must invalidate the pending edit.
    const descriptor=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target),prop)
    const writes=[]
    Object.defineProperty(target,prop,{
      get:descriptor.get,set(value){writes.push(value);descriptor.set.call(this,value)}
    })
    await pending
    result[kind]={adoption,mutated,released,lateReads,updated,disposed:[target.isConnected,writes],errors}
    form.remove()
  }
  // Getter values can change during a commit. Exercise actual DOM writes
  // and restoration on a later edit, including a reused props object.
  const revisions={}
  for(const mode of ['mount','adopt','edited','listener','checked','select','throws']){
    const holder=document.body.appendChild(document.createElement('div'))
    if(mode==='adopt'||mode==='edited')holder.innerHTML='<input value="early">'
    if(mode==='edited')holder.firstChild.value='typed'
    const root=createRoot(holder),errors=[],trace=[]
    root.addEventListener('error',event=>errors.push(event.error.message))
    const key=mode==='checked'?'checked':'value'
    let reads=0
    function props(){
      const fields={get [key](){
        reads++
        if(mode==='throws'&&reads===3)throw Error('control lookup')
        return key==='checked'?reads%2===0:String(reads)
      }}
      if(mode==='checked')fields.type='checkbox'
      if(mode==='listener')fields.mix=on('input',()=>{})
      if(mode==='select')fields.children=Array.from({length:20},(_,n)=>h('option',{children:String(n+1)}))
      return fields
    }
    const first=props()
    for(const fields of [first,props(),first,first]){
      root.render(h(mode==='select'?'select':'input',fields))
      root.flush()
      if(errors.length)break
      const target=holder.firstChild
      const painted=target[key]
      await Promise.resolve()
      const settled=target[key]
      target[key]=key==='checked'?!settled:'edited'
      target.dispatchEvent(new Event('change',{bubbles:true}))
      await Promise.resolve()
      trace.push([painted,settled,target[key],reads])
    }
    revisions[mode]=[trace,errors]
    root.dispose()
    holder.remove()
  }
  result.revisions=revisions
  // Native controls beyond text inputs can also expose a live value.
  const values={}
  for(const tag of ['button','output','meter','progress','data','li']){
    const holder=document.body.appendChild(document.createElement('div'))
    const root=createRoot(holder)
    root.render(h(tag,{max:10,value:'3'}))
    root.flush()
    const target=holder.firstChild
    const painted=target.value
    target.value='5'
    target.dispatchEvent(new Event('input',{bubbles:true}))
    await Promise.resolve()
    values[tag]=[painted,target.value]
    root.dispose()
    holder.remove()
  }
  result.values=values
  // Hydration reads the option descriptor, but an early selection must
  // survive even if the getter reports a render failure.
  const holder=document.body.appendChild(document.createElement('div'))
  holder.innerHTML='<select><option>A</option><option>B</option></select>'
  holder.firstElementChild.selectedIndex=1
  const root=createRoot(holder),errors=[]
  root.addEventListener('error',event=>errors.push(event.error.message))
  root.render(h('select',{children:[h('option',{children:'A'}),h('option',{
    get selected(){throw Error('selection unavailable')},children:'B'
  })]}))
  root.flush()
  result.failure=[holder.firstElementChild.selectedIndex,errors]
  root.dispose()
  holder.remove()
  return result
}

// Detaching a host releases its bindings without dismantling its subtree.
// A nested portal owns a separate DOM range at the destination.
function detachedHosts({createRoot,Portal,Fragment},h){
  const result={}
  for(const action of ['replace','dispose','children','adoption']){
    const main=document.body.appendChild(document.createElement('main'))
    const aside=document.body.appendChild(document.createElement('aside'))
    aside.innerHTML='<i>Existing</i>'
    if(action==='adoption')main.innerHTML='<article><label>City</label><select><option>A</option><option>B</option></select></article>'
    const root=createRoot(main),errors=[],signals=[]
    root.addEventListener('error',e=>errors.push(e.error.message))
    function Field(handle){
      signals.push(handle.signal)
      return ()=>h(Fragment,{children:[
        h('label',{children:'City'}),
        h('select',{children:['A','B'].map(text=>h('option',{children:text}))}),
        h(Portal,{container:aside,children:h('section',{children:h('button',{children:'Close'})})})
      ]})
    }
    root.render(h('article',{children:h(Field,{})}))
    root.flush()
    const parent=main.firstElementChild,field=parent.querySelector('select')
    const option=field.options[1],panel=aside.querySelector('section'),button=panel.firstChild
    field.value='B'
    if(action==='replace')root.render(h('p',{children:'Saved'}))
    else if(action==='children')root.render(h('article',{children:null}))
    else root.dispose()
    root.flush()
    result[action]=[main.innerHTML,aside.innerHTML,parent.isConnected,field.isConnected,panel.isConnected,
      field.options[1]===option,field.value,field.parentNode===parent,
      panel.firstChild===button,panel.textContent,signals.map(s=>s.aborted),errors]
    root.dispose()
    main.remove();aside.remove()
  }
  return result
}

async function run(browser,dir){
  const pkg=lib(dir)+'/component'
  const script=buildSync({absWorkingDir:dir,platform:'browser',bundle:true,write:false,
    stdin:{resolveDir:dir,contents:
      'import * as api from "'+pkg+'"; import {jsx} from "'+pkg+'/jsx-runtime";'+
      'globalThis.exercise=async html=>({...('+hosts+')(api,jsx,('+markup+'),('+duplicateOptions+'),html),'+
      'validation:('+validation+')(api,jsx),mixinElements:('+mixinElements+')(api),'+
      'controls:await ('+controlGetters+')(api,jsx),retainedHosts:('+detachedHosts+')(api,jsx)})'}})
  const page=await browser.newPage()
  try{
    const leaks=[]
    page.on('pageerror',e=>leaks.push(e.message))
    await page.addScriptTag({content:script.outputFiles[0].text})
    const result=await page.evaluate(html=>globalThis.exercise(html),await ssr(dir,duplicateOptions))
    assert.deepEqual(leaks,[])
    return result
  }finally{await page.close()}
}
test('installed SSR geometry, namespaced attributes, default fields and flag aliases',async()=>{
  const expected=await ssr(pinned)
  assert.match(expected.marker,/markerUnits="strokeWidth" markerWidth="8" markerHeight="4"/)
  assert.match(expected.type,/textLength="24"/)
  assert.match(expected.foreign,/<label for="count" class="status">/)
  assert.match(expected.custom,/data-orderID="A&amp;B"/)
  assert.deepEqual(await ssr(local),expected)
  assert.deepEqual(await ssr(local,duplicateOptions),await ssr(pinned,duplicateOptions))
})

test('raw HTML belongs to the original wrapper in server renders',async()=>{
  for(const dir of [pinned,local]){
    const from=requireAt(dir),pkg=lib(dir)
    const {renderToString}=from(pkg+'/component/server')
    const {jsx}=from(pkg+'/component/jsx-runtime')
    const {unsafeHTML}=from(pkg+'/component')
    const value=unsafeHTML('<b>authorised</b>')
    assert.equal(Object.isFrozen(value),true)
    for(const key of ['innerHTML','srcDoc','srcdoc']){
      const render=raw=>renderToString(jsx(key==='innerHTML'?'div':'iframe',{[key]:raw}))
      const original=await render(value)
      assert.match(original,/authorised/)
      for(const copy of [{...value},Object.assign({},value),structuredClone(value)]){
        await assert.rejects(render(copy),/expected a value created with unsafeHTML/)
      }
      assert.equal(await render(value),original)
    }
    assert.equal(Reflect.ownKeys(value).length,0)
  }
})

test('an iframe source requires an explicit HTML value regardless of attribute casing',async()=>{
  const raw='<p>inert</p>'
  for(const dir of [pinned,local]){
    const require=requireAt(dir),pkg=lib(dir)
    const {renderToString}=require(pkg+'/component/server')
    const {jsx}=require(pkg+'/component/jsx-runtime')
    const {unsafeHTML}=require(pkg+'/component')
    const render=(name,value)=>renderToString(jsx('iframe',{sandbox:'',[name]:value}))
    const trusted=await render('srcDoc',unsafeHTML(raw))
    assert.match(trusted,/srcdoc="&lt;p&gt;inert&lt;\/p&gt;"/)
    for(const name of ['srcdoc','srcDoc','srcDOC','SRCDOC']){
      // HTML folds mixed-case attribute names. The reference validates
      // only two spellings. Avoid that bypass in a JS props object.
      if(dir===pinned&&name!=='srcdoc'&&name!=='srcDoc'){
        assert.equal(await render(name,raw),trusted)
      }else{
        await assert.rejects(render(name,raw),/expected a value created with unsafeHTML/)
        assert.equal(await render(name,unsafeHTML(raw)),trusted)
      }
    }
  }
})

function verify(expected,actual){
  assert.deepEqual(Object.keys(actual),Object.keys(expected))
  assert.deepEqual(expected.controls.input.adoption,[true,'edited','b',[['input','edited'],['change','edited']]])
  const {revisions,values}=expected.controls
  assert.deepEqual(revisions.mount[0][0],['1','1','4',4])
  assert.deepEqual(revisions.edited[0][0],['typed','4','4',4])
  assert.deepEqual(revisions.throws,[[],['control lookup']])
  assert.deepEqual(values,{button:['3','3'],output:['3','3'],meter:[3,3],progress:[3,5],data:['3','3'],li:[3,3]})
  assert.deepEqual(expected.controls.failure,[1,['selection unavailable']])
  for(const [action,row] of Object.entries(expected.retainedHosts)){
    const html=action==='replace'?'<p>Saved</p>':action==='children'?'<article></article>':''
    assert.deepEqual(row,[html,'<i>Existing</i>',action==='children',false,false,
      true,'B',action!=='children',true,'Close',[true],[]],action)
  }
  for(const kind of ['input','textarea','checkbox','select','option']){
    const {mutated,released,lateReads,updated,disposed,errors}=expected.controls[kind]
    const committed=kind==='checkbox'?false:'b'
    assert.deepEqual([mutated,released,lateReads,updated,disposed,errors],
      [committed,committed,0,kind==='checkbox'?true:'a',[false,[]],[]],kind)
  }
  assert.equal(expected.set[1],true)
  assert.equal(expected.set[3],7)
  assert.deepEqual(expected.same[4],[])
  assert.equal(expected['multiple new'][0],'x')
  assert.deepEqual(expected['duplicate single true'][1],[[true,true],[false,false],[false,false]])
  assert.deepEqual(expected['duplicate scalar false'][3],[[true,true],[false,false],[false,false]])
  assert.deepEqual(expected['duplicate array true'][2],[[true,true],[true,true],[false,false]])
  assert.deepEqual(expected['duplicate initial true'][2],[[true,true],[true,true],[true,false]])
  for(const owner of ['child','root','range','portal'])
    assert.deepEqual(expected['nested '+owner],[['wanted'],[],['wanted'],['wanted','wanted'],[]])
  assert.deepEqual(expected['button hydration'][2],[])
  assert.deepEqual(expected['svg hydration'][2],[])
  assert.ok(expected.replace.some(row=>row[2]==='EventReentry'))
  const cases=expected.validation
  assert.equal(Object.keys(cases).length,70)
  assert.equal(expected.mixinElements.filter(row=>row[0]==='error').length,2)
  assert.deepEqual(expected.mixinElements.slice(-3),[
    ['invalid',['title'],0],['original','invalid'],['rejected','Framework invariant: Invalid child node']
  ])
  for(const [name,row] of Object.entries(cases)){
    if(name.startsWith('component ')){
      assert.deepEqual([row[0][0],row[0][1][0],row[0][2],row[1]],['setup','error','returned','again'],name)
    }else if(name.endsWith(' trusted')){
      assert.deepEqual(row,[['abort'],'<b>ok</b>'])
    }else if(name.endsWith(' mutated')){
      assert.deepEqual(row[0],[cases['root bad HTML'][0][0]])
      assert.equal(row[1],'<b>ok</b>')
    }else{
      assert.equal(row[0].length,2,name)
      assert.equal(row[0][0][0],'threw',name)
      assert.deepEqual(row[0][1],row[0][0])
      assert.match(row[0][0][1],/^Framework invariant:/)
      assert.deepEqual(row.slice(1),[true,name.slice(name.indexOf(' ')+1),'edited'])
    }
  }
  for(const [key,reference] of Object.entries(expected)){
    const value=structuredClone(reference)
    if(key==='math'){
      // Keep actual MathML elements when constructing a new browser tree.
      for(const node of [value[0],value[0][3][0]]){
        assert.equal(node[1],'http://www.w3.org/1999/xhtml')
        node[1]='http://www.w3.org/1998/Math/MathML'
      }
    }else if(key==='role restore'||key==='role clear'){
      // IDL properties reflect to hyphenated DOM attributes. The pinned
      // renderer retains stale accessible names after removing the prop.
      const stale=expected.role[0][2].map(([name,ns,v])=>[name,ns,name==='aria-label'?'new':v])
      assert.deepEqual(value[0][2],stale)
      value[0][2]=key==='role restore'?[['aria-label',null,'new']]:[]
    }else if(key==='disposed'){
      // A node retained by user code must not fire an abandoned handler.
      assert.deepEqual(expected.cleanup,[['end','aborted','AbortError','']])
      assert.deepEqual(value,[expected['before disposal'].at(-1)])
      assert.deepEqual(actual[key],[])
      continue
    }else if(key.startsWith('guard ')){
      const name=key.slice(6)
      if(name==='srcDOC'||name==='SRCDOC')assert.deepEqual(value,[[],'<p>inert</p>'])
      else assert.deepEqual(actual[key],value)
      const [errors,html]=actual[key]
      assert.equal(html,null)
      assert.equal(errors.length,1)
      assert.match(errors[0],/expected a value created with unsafeHTML/)
      continue
    }
    assert.deepEqual(actual[key],value,key)
  }
}

for(const engine of [chromium,firefox,webkit]){
  test(engine.name()+' host properties, CSS diffs, adoption, selection changes and listener ownership',async()=>{
    const browser=await engine.launch()
    try{verify(await run(browser,pinned),await run(browser,local))}finally{await browser.close()}
  })
}
