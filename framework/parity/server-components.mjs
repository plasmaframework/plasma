import * as component from '@remix-run/component'
import {jsx} from '@remix-run/component/jsx-runtime'
import {renderToString} from '@remix-run/component/server'

export function cases(api,h,trace=[]){
  function Theme(handle){
    handle.context.set({tone:handle.props.tone})
    return ()=>h('section',{'data-provider':handle.props.tone,children:handle.props.children})
  }
  function ReadTheme(handle){
    return ()=>h('p',{'data-tone':handle.context.get(Theme)?.tone,children:handle.props.children})
  }
  function SelfProvider(handle){
    const parent=handle.context.get(SelfProvider)
    handle.context.set(handle.props.value)
    return ()=>h('aside',{'data-parent':parent??'none',children:handle.props.children})
  }
  function Inspect(handle){
    const setupUpdate=handle.update()
    const signal=handle.signal
    handle.queueTask(()=>trace.push('queued'))
    return ()=>h('output',{
      'data-setup-update':String(setupUpdate instanceof Promise),
      'data-signal':String(signal===handle.signal&&!signal.aborted),
      'data-src':handle.frame.src,
      children:handle.props.children,
    })
  }
  function UpdateDuringRender(handle){
    return ()=>{
      let message
      try{handle.update()}catch(error){message=error.message}
      return h('output',{'data-error':message,children:'update'})
    }
  }
  function BadSetup(){throw new Error('component setup failed')}
  function BadRender(){return()=>{throw new Error('component render failed')}}
  function NoRender(){return 42}
  function Scope(handle){
    if('value' in handle.props)handle.context.set(handle.props.value)
    return ()=>handle.props.children
  }
  function Probe(handle){
    return ()=>String(handle.context.get(Scope))
  }
  function Label(){
    trace.push('label setup')
    return ()=>['  Blue\t', ' &  green ']
  }
  const option=(value,children,selected)=>h('option',{value,children,selected})
  const options=[option(1,'First'),option('1','Duplicate'),option(2,'Two',true)]
  const styled=api.css({color:'red',padding:4})
  function Icon(){return ()=>h('path',{strokeWidth:2,fillRule:'evenodd',d:'M0 0'})}
  return [
    ['svg descendants',h('svg',{viewBox:'0 0 20 20',children:[h(Icon,{}),h('use',{xlinkHref:'#id'})]})],
    ['svg namespace restoration',[h('svg',{children:[h('foreignObject',{children:h('label',{htmlFor:'field'})}),h(Icon,{})]}),h('input',{readOnly:true})]],
    ['unset provider masks outer',h(Scope,{value:'parent',children:h(Scope,{children:h(Probe,{})})})],
    ['field defaults',h('input',{defaultValue:'a&b',type:'checkbox',defaultChecked:true})],
    ['explicit false and empty',h('input',{defaultValue:'a',value:'',checked:false,defaultChecked:true})],
    ['null input',h('input',{defaultValue:'a',value:null,checked:null,defaultChecked:true})],
    ['textarea default',h('textarea',{defaultValue:'<&',children:'ignored'})],
    ['textarea value',h('textarea',{rows:2,value:0,defaultValue:'ignored'})],
    ['scalar selection',h('select',{value:1,defaultValue:2,children:h('optgroup',{label:'Group',children:options})})],
    ['multiple selection',h('select',{multiple:true,defaultValue:[1,2],children:options})],
    ['clear selection',h('select',{multiple:true,value:[],children:options})],
    ['computed label',h('select',{value:'Blue & green',children:option(undefined,h(Label,{}))})],
    ['selection isolation',[h('select',{value:2,children:options}),h('select',{children:options})]],
    ['host flags',h('label',{class:'one',htmlFor:'a',className:'two',readOnly:true,autoFocus:true,contentEditable:false,'data-x':false,'aria-checked':true,title:"it's"})],
    ['blocked URL',h('a',{href:'  java\nscript:bad()',onclick:'bad()',children:'safe'})],
    ['detached update',h(function Detached({update}){return ()=>update()},{})],
    ['nearest provider shadows',h(Theme,{tone:'outer',children:h(Theme,{tone:'inner',children:h(ReadTheme,{children:'read'})})})],
    ['sibling providers isolate',h('main',{children:[h(Theme,{tone:'a',children:h(ReadTheme,{children:'a'})}),h(Theme,{tone:'b',children:h(ReadTheme,{children:'b'})}),h(ReadTheme,{children:'none'})]})],
    ['provider reads parent not self',h(SelfProvider,{value:'outer',children:h(SelfProvider,{value:'inner',children:'self'})})],
    ['fragment and primitives',h('div',{children:[h(api.Fragment,{children:['a',0,false,null,'<&>']}),2n]})],
    ['component handle',h(Inspect,{children:'inspect'})],
    ['render update error',h(UpdateDuringRender,{})],
    ['nested generated style',h(Theme,{tone:'style',children:h('div',{className:'base',mix:[styled,styled],children:h(ReadTheme,{children:'styled'})})}),{nonce:'n&"'}],
    ['host attributes',h('form',{acceptCharset:'utf-8',hidden:true,disabled:false,style:{marginTop:4,opacity:.5},children:h('input',{required:true,value:'<&"'})})],
    ['setup error',h(BadSetup,{})],
    ['render error',h(BadRender,{})],
    ['missing render function',h(NoRender,{})],
  ]
}

const message=value=>value instanceof Error?value.message:String(value)

export async function serverComponents(){
  const trace=[]
  const output=[]
  for(const [name,node,options={}] of cases({...component,Fragment:component.Fragment},jsx,trace)){
    const warnings=[]
    const original=console.warn
    console.warn=value=>warnings.push(message(value))
    try{
      output.push({name,html:await renderToString(node,options),error:null,warnings})
    }catch(error){
      output.push({name,html:null,error:message(error),warnings})
    }finally{console.warn=original}
  }
  return {output,trace}
}
