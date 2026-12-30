import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {test} from 'node:test'
import ts from 'typescript'
import {local,pinned} from './ui-fixture.mjs'

// Keep the two global JSX declarations in separate compiler programs. Use
// the public npm entry points in both automatic JSX modes.
const setup=[
  'import {type Props,type Handle,type HostProps,type CSSMixinDescriptor,type UnsafeHTML,css,ref,on,unsafeHTML} from "LIB/component"',
  'type HTML=JSX.IntrinsicHTMLElements',
  'type SVG=JSX.IntrinsicSVGElements',
  'type MathML=JSX.IntrinsicMathMLElements',
  'type All=JSX.IntrinsicElements',
  'declare class PriceTag extends HTMLElement { amount:number }',
  'declare global {interface HTMLElementTagNameMap {"x-price":PriceTag;"x-registered-only":HTMLElement}}',
  'declare global {namespace JSX {interface IntrinsicElements {"x-price":HostProps<PriceTag>&{currency:"AUD"|"NZD";amount:number}}}}',
  'declare global {namespace JSX {interface IntrinsicAttributes {sourceId?:"catalogue"|"search"}}}',
  'declare global {namespace JSX {interface IntrinsicHTMLElements {"x-panel":{label:string}}}}',
  'declare global {namespace JSX {interface IntrinsicSVGElements {"x-tick":{x:number}}}}',
  'declare global {namespace JSX {interface IntrinsicMathMLElements {"x-value":{n:bigint}}}}',
  'const prices=[1,"two"] as const',
  'const amount=ref<PriceTag>(node=>node.amount.toFixed())',
  'declare const activate:"click"|"keydown"',
  'declare const selectAction:"input"|"rmx:navigation"',
  'const markup:UnsafeHTML=unsafeHTML("<b>Price</b>")',
  'function Price(h:Handle<Props<"x-price">>){return ()=><x-price {...h.props}/>}',
  'function Plain(h:Pick<Handle,"update">){return ()=><span/>}',
  'function Name(h:Pick<Handle<{label:string}>,"props">){return ()=><strong>{h.props.label}</strong>}',
]
const valid=[
  '<x-price currency="AUD" amount={3} mix={ref(node=>node.amount.toFixed())}>3</x-price>',
  '<Price currency="NZD" amount={4} mix={[null,[false,amount]]}/>',
  'const item:Props<"x-price">={currency:"AUD",amount:4,mix:[amount]}',
  '<x-panel label="two"/>','<x-tick x={1}/>','<x-value n={9n}/>',
  '<Plain/>','<Name label="hello"/>',
  '<Name label="price" sourceId="catalogue"/>',
  '<Price currency="AUD" amount={12} sourceId="search"/>',
  '<button mix={on(activate,e=>{e.currentTarget.disabled=true;if("key" in e)e.key.toUpperCase();else e.clientX.toFixed()})}/>',
  '<svg mix={on(activate,e=>{e.currentTarget.createSVGPoint();if("clientX" in e)e.clientX.toFixed();else e.code.toLowerCase()})}/>',
  '<x-price currency="AUD" amount={3} mix={on(selectAction,e=>{if("finished" in e)e.finished.then(s=>s.throwIfAborted());e.currentTarget.amount++})}/>',
  '<div innerHTML={markup}/>', '<iframe srcDoc={markup}/>',
  'const opaque:keyof UnsafeHTML extends never?true:false=true',
  'const sheet:CSSMixinDescriptor=css({padding:4,color:null,"--accent":"orange","&:hover":{opacity:0.4},"@media print":{color:"navy"}})',
  'const foreground:string|number|null|undefined=sheet.args[0].color',
  'sheet.args[0].borderTopWidth;sheet.args[0].opacity;sheet.args[0]["--accent"]',
  'const custom:Props<"x-panel">={label:"a"}',
  'declare const inline:Exclude<Props<"div">["style"],string|undefined>',
  'inline.color;inline.borderTopWidth;inline["--theme"];inline.cssText',
  '<svg viewBox="0 0 8 8" preserveAspectRatio="none" xmlnsXlink="http://www.w3.org/1999/xlink"/>',
  '<g colorInterpolationFilters="linearRGB" strokeLinejoin="round" strokeDasharray="1,2" transformOrigin="center"/>',
  '<path d="M0 0L3 0" fillRule="evenodd" pathLength={3} vectorEffect="non-scaling-stroke" mix={ref(node=>node.getTotalLength())}/>',
  '<path stroke-linecap="round" fill-opacity={0.7} stroke-width={4} markerEnd="url(#arrow)"/>',
  '<circle r={3} cy="50%" mix={on("click",e=>{e.currentTarget.r.baseVal.value.toFixed()})}/>',
  '<linearGradient id="sun" gradientUnits="objectBoundingBox" x1={0} y2="100%"><stop offset="50%" stopColor="navy"/></linearGradient>',
  '<feGaussianBlur in="SourceGraphic" stdDeviation={2}/>',
  '<feColorMatrix type="saturate" values="1" result="more"/>',
  '<text x={1} textAnchor="middle" alignmentBaseline="middle" fontFamily="serif" fontSize={18}>Value</text>',
  '<use xlinkHref="#reference" href="#reference" externalResourcesRequired="true"/>',
  '<animateTransform attributeName="transform" dur="2s" repeatCount="indefinite" additive="sum"/>',
  'const aliases:Props<"path">={"stroke-linejoin":"bevel","xlink:href":"#a","xml:space":"preserve","vector-effect":"none"}',
  'const icon:SVG["symbol"]={viewBox:"0 0 4 4",fillOpacity:0.5}',
  '<math display="block"><mfrac linethickness="0"><mi mathvariant="bold">a</mi><mn>2</mn></mfrac></math>',
  '<mo stretchy={true} lspace="1em" movablelimits={false}>∫</mo>',
  '<mtable align="axis" columnlines="solid"><mtr><mtd columnspan={2}/></mtr></mtable>',
  'const formula:Props<"mfenced">={open:"(",close:")",separators:","}',
  '<form method="post" noValidate acceptCharset="UTF-8" data-rmx-history="replace" data-rmx-document=""/>',
  '<label htmlFor="name" form="entry">Name</label>',
  '<input form="entry" type="email" list="recent" role="combobox" autoComplete="email"/>',
  'const submit:Extract<Props<"input">,{type:"submit"}>={type:"submit",role:"button",value:"Save"}',
  'const tel:Extract<Props<"input">,{type:"tel"}>={type:"tel",role:"textbox",name:"phone"}',
  '<input type="checkbox" role="switch" checked indeterminate defaultChecked/>',
  '<input type="range" role="slider" min={0} max="10" step={0.1} defaultValue={4}/>',
  '<input type="file" capture="environment" accept="image/*" multiple/>',
  '<input type="text" readOnly enterKeyHint="search" minLength={2} maxlength={32}/>',
  '<input type="image" formNoValidate formTarget="results" formEncType="multipart/form-data"/>',
  '<textarea dirName="rtl" rows={5} cols={9} readOnly defaultValue={7}/>',
  '<select multiple role="listbox" value={prices} defaultValue={[3,"x"]}><option selected value={2}/></select>',
  '<select size={1} role="combobox"/>','<select role="menu"/>',
  '<button command="show-modal" commandFor="box" popoverTarget="pop" popoverTargetAction="toggle" type="button"/>',
  '<dialog open closedBy="closerequest" role="alertdialog"/>',
  '<a role="navigation"/>','<a href="/" data-rmx-prefetch="intent" data-rmx-reset-scroll="manual" role="button"/>',
  '<img alt="Decorative cover" role="doc-cover" srcSet="photo.webp" loading="lazy" fetchPriority="high"/>',
  '<img role="presentation" decoding="async"/>',
  '<iframe srcDoc={unsafeHTML("<p>hi</p>")} sandbox="allow-forms" referrerPolicy="strict-origin"/>',
  '<video playsInline autoPlay controlsList="nodownload" srcObject={new Blob()} muted/>',
  '<link crossOrigin="anonymous" rel="preload" as="image" imageSrcSet="one.png 2x"/>',
  '<script noModule crossOrigin="use-credentials" async src="/lib.js"/>',
  '<div aria-checked="mixed" aria-current="step" aria-valuenow={5} aria-relevant="text removals" />',
  '<section itemScope itemType="section" itemProp="name" exportparts="label" part="body" contenteditable="plaintext-only"/>',
  'const host:HTML["div"]={popover:"hint","aria-haspopup":"tree",inert:false,role:"doc-tip"}',
  '<menu role="toolbar"><menuitem/></menu>',
  '<marquee direction="up" scrollAmount={2}><big>Notice</big></marquee>',
  '<keygen challenge="challenge" keyType="rsa"/>','<object><param name="size" value={1}/></object>',
]
const invalid=[
  '<x-price amount={3}/>','<x-price currency="EUR" amount={3}/>','<x-price currency="AUD" amount={false}/>',
  '<x-price currency="NZD" amount={3} mix={ref(node=>node.checked)}/>',
  '<Price currency="AUD"/>','<x-registered-only/>','<x-panel/>','<x-tick x="bad"/>','<x-value n={1}/>',
  'const wrongCustom:Props<"x-price">={currency:"AUD",amount:3,mix:[[amount]]}',
  '<Name/>','<Name label={false}/>','<Plain invalid/>',
  '<Name label="price" sourceId="other"/>',
  '<Price currency="AUD" amount={3} sourceId={1}/>',
  '<button mix={on(activate,e=>{e.key.toUpperCase()})}/>',
  '<svg mix={on(activate,e=>{if("key" in e)e.clientX.toFixed()})}/>',
  '<x-price currency="AUD" amount={3} mix={on(selectAction,e=>{e.finished})}/>',
  '<div innerHTML={{...markup}}/>','<iframe srcdoc={{...markup}}/>',
  'const clone:UnsafeHTML={...markup}',
  'css({color:{opacity:1}})','css({"&:active":{padding:{color:"red"}}})',
  'sheet.args[0].marginLeft={opacity:1}','sheet.args[0].setProperty',
  '<svg viewBox={2}/>','<g strokeLinejoin="sharp"/>','<path stroke-linecap="angular"/>',
  '<path strokeWidth={true}/>','<path pathLength={{baseVal:1}}/>','<line fillRule="odd"/>',
  '<circle fillOpacity={false}/>','<svg currentScale={2}/>','<text alignmentBaseline="north"/>',
  '<circle mix={ref(node=>node.disabled)}/>','<g mix={ref<HTMLInputElement>(node=>node.select())}/>',
  '<feGaussianBlur stdDeviation={true}/>','<use xlinkHref={1}/>','<animate accumulate="invalid"/>',
  'const badPath:Props<"path">={"stroke-dasharray":true}',
  'const unknownSvg:Props<"svg">={"data-random":1}',
  '<math display="none"/>','<mi mathvariant="large"/>','<mo stretchy="true"/>','<mtable columnlines="dotted"/>',
  '<form data-rmx-history="back"/>','<button commandFor={false}/>','<button popoverTargetAction="other"/>',
  'const invalidTel:Extract<Props<"input">,{type:"tel"}>={type:"tel",role:"button"}',
  '<input type="money"/>','<input type="text" value={true}/>','<input type="date" role="textbox"/>',
  '<input type="checkbox" role="radio"/>','<input type="email" list="names" role="textbox"/>',
  '<input type="file" capture/>','<input valueAsNumber={2}/>','<input selectionStart={0}/>',
  '<select multiple role="combobox"/>','<select size={3} role="menu"/>','<select value={[true]}/>',
  '<textarea>Uncontrolled</textarea>','<textarea innerHTML={unsafeHTML("text")}/>','<textarea readonly/>',
  '<dialog closedby="all"/>','<a href="/" role="navigation"/>','<area href="/" role="button"/>',
  '<a data-rmx-prefetch="now"/>','<a data-rmx-reset-focus={false}/>','<a hostname="example.com"/>',
  '<img role="button"/>','<img alt="" role="presentation"/>','<img loading="now"/>',
  '<iframe srcdoc="<p>Unsafe</p>"/>','<iframe referrerPolicy="internal"/>',
  '<video preload="lazy"/>','<audio srcObject="track.mp3"/>','<script crossOrigin="all"/>',
  'inline.typoStyle','inline.setProperty',
  '<div dir="vertical"/>','<div role="made-up"/>','<div style={{cssText:5}}/>',
  '<div offsetWidth={1}/>','<div scrollTop={0}/>','<div aria-live="urgent"/>',
  '<div aria-checked="sometimes"/>','<div aria-valuenow="7"/>','<div aria-current="active"/>',
  'const typo:Props<"div">={"aria-unknown":"yes"}','<label role="button"/>','<menu/>',
]

// Test the discriminants in combination, including the no-type default.
const controls=[]
for(const type of [null,'button','checkbox','color','date','datetime-local','email','file','hidden',
  'image','month','number','password','radio','range','reset','search','submit','tel','text','time','url','week']){
  for(const role of ['button','combobox','menuitemradio','radio','searchbox','slider','spinbutton','switch','textbox']){
    const attrs=type?' type="'+type+'"':''
    controls.push('<input'+attrs+' role="'+role+'"/>')
    controls.push('<input'+attrs+' list="items" role="'+role+'"/>')
  }
}
for(const [tag,variants,roles] of [
  ['a',['',' href="/"'],['link','button','navigation','option','treeitem','doc-backlink','gridcell']],
  ['area',['',' href="/"'],['link','button','menuitem']],
  ['img',['',' alt=""',' title="Cover"',' aria-label="a"',' aria-labelledby="cover"'],
    ['img','doc-cover','none','presentation','button','scrollbar','checkbox','gridcell','combobox']],
  ['select',['',' multiple',' multiple={false}',' size={1}',' size={3}'],['listbox','combobox','menu','option']],
  ['button',['',' type="reset"'],['button','link','foo','slider','gridcell','tab','none']],
]){
  for(const attrs of variants)for(const role of roles)controls.push('<'+tag+attrs+' role="'+role+'"/>')
}

// Compare each declared property, including optionality and aliases. Only
// inspect opaque brands by category. Their public producers and assignment
// checks use the actual types in the consumer above.
function attributes(program,file){
  const tree=program.getSourceFile(file)
  const checker=program.getTypeChecker()
  const info=symbol=>checker.getTypeOfSymbolAtLocation(symbol,tree)
  const print=type=>checker.typeToString(type,tree,ts.TypeFormatFlags.NoTruncation)
  function value(key,t){
    if(t.isUnion())return t.types.map(part=>value(key,part)).sort().join('|')
    if(t.isStringLiteral())return JSON.stringify(t.value)
    if((t.flags&ts.TypeFlags.Object)||t.isIntersection()){
      if(key==='style'){
        const css=t.getProperty('cssText')
        return ['style',value('index',t.getStringIndexType()),css&&value('cssText',info(css))].join('/')
      }
      if(key==='srcDoc'||key==='srcdoc'||key==='innerHTML')return 'opaque HTML'
      if(key==='children'){
        if(t.getProperty('$rmx'))return 'element'
        if(checker.isArrayType(t))return 'nodes'
      }
    }
    return print(t)
  }
  function attribute(symbol){
    const type=info(symbol)
    const optional=!!(symbol.flags&ts.SymbolFlags.Optional)
    if(symbol.name==='mix'){
      const mixable=type.types.find(t=>t.getSymbol()?.name==='Mixable')
      assert.ok(mixable,'intrinsic mixin target')
      const [target]=checker.getTypeArguments(mixable)
      return [optional,print(target)]
    }
    return [optional,value(symbol.name,type)]
  }
  const categories={}
  for(const st of tree.statements.filter(ts.isTypeAliasDeclaration)){
    const category=st.name.text
    const tags=checker.getTypeAtLocation(st.type).getProperties()
    if(category==='All'){
      categories.All=tags.map(t=>t.name).sort()
      continue
    }
    categories[category]=Object.fromEntries(tags.map(tag=>[
      tag.name,Object.fromEntries(info(tag).getProperties().map(p=>[p.name,attribute(p)]))
    ]))
  }
  return categories
}
function compile(dir,mode){
  const lib=dir===pinned?'remix':'plasma'
  const file=join(dir,'host.tsx')
  const lines=[...setup,...valid,...invalid,...controls].map(line=>line.replaceAll('LIB/',lib+'/'))
  writeFileSync(file,lines.join(';\n'))
  const program=ts.createProgram([file],{
    module:ts.ModuleKind.NodeNext,jsx:mode,jsxImportSource:lib+'/component',
    target:ts.ScriptTarget.ESNext,types:[],strict:true,noEmit:true,skipLibCheck:dir===pinned,
    noPropertyAccessFromIndexSignature:true,
    exactOptionalPropertyTypes:mode===ts.JsxEmit.ReactJSXDev
  })
  const errors=new Map()
  for(const d of ts.getPreEmitDiagnostics(program)){
    const why=ts.flattenDiagnosticMessageText(d.messageText,' ')
    assert.equal(d.file?.fileName,file,why)
    const line=d.file.getLineAndCharacterOfPosition(d.start).line
    if(!errors.has(line))errors.set(line,[d.code,why])
  }
  const firstInvalid=setup.length+valid.length
  const start=firstInvalid+invalid.length
  for(let i=0;i<start;i++){
    const message=lib+' '+lines[i]+': '+(errors.get(i)?.[1]??'accepted')
    assert.equal(errors.has(i),i>=firstInvalid,message)
  }
  return {
    attrs:mode===ts.JsxEmit.ReactJSXDev?attributes(program,file):null,
    roles:controls.map((_,i)=>errors.has(start+i))
  }
}

for(const [name,mode] of [['production',ts.JsxEmit.ReactJSX],['development',ts.JsxEmit.ReactJSXDev]]){
  test(name+' JSX host attributes, conditional roles, namespaced props and custom elements',()=>{
    const expected=compile(pinned,mode),actual=compile(local,mode)
    assert.ok(expected.roles.some(Boolean)&&expected.roles.some(result=>!result))
    for(const [i,source] of controls.entries())assert.equal(actual.roles[i],expected.roles[i],source)
    if(expected.attrs){
      assert.deepEqual(actual.attrs.All,expected.attrs.All)
      for(const category of ['HTML','SVG','MathML']){
        const localAttrs=actual.attrs[category],reference=expected.attrs[category]
        const tags=Object.keys(reference).sort()
        assert.ok(tags.length>1)
        assert.deepEqual(Object.keys(localAttrs).sort(),tags)
        for(const tag of tags)assert.deepEqual(localAttrs[tag],reference[tag],category+' '+tag)
      }
    }
  })
}
