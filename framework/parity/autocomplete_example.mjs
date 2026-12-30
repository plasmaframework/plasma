import {createElement as h,createRoot} from 'plasma/component'
import * as fruit from 'plasma-ui/autocomplete'

const names=['Apple','Pear','Peach']
const root=createRoot(document.querySelector('main'))
function show(query=''){
  const results=names.filter(name=>name.toLowerCase().startsWith(query.toLowerCase()))
  root.render(h(fruit.Context,{inlinePreview:true,announcement:results.length+' results',
    onQueryChange(text,signal){
      queueMicrotask(()=>{if(!signal.aborted)show(text)})
    }},
    h('input',{mix:fruit.input(),name:'fruit','aria-label':'Fruit'}),
    h('button',{mix:fruit.clear()},'Clear'),
    h(fruit.Portal,{},h(fruit.PopoverContext,{},h('div',{mix:fruit.popover({offset:4})},
      h('ul',{mix:fruit.list()},results.map(value=>h('li',{key:value,mix:fruit.option({value})},value))))))))
}
show()
