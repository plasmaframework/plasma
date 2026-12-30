import {scenario,steps} from './ui-tooltip.mjs'
import {toasts} from './ui-toast.mjs'

const pinned=location.hostname==='reference.invalid'
const [component,jsx,server,toast,tooltip,popover]=await Promise.all(pinned?[
  import('remix/component'),import('remix/component/jsx-runtime'),import('remix/component/server'),
  import('@remix-run/ui/toast'),import('@remix-run/ui/tooltip'),import('@remix-run/ui/popover')
]:[
  import('/modules/component.js'),import('/modules/jsx-runtime.js'),import('/modules/component-server.js'),
  import('/modules/ui-toast.js'),import('/modules/ui-tooltip.js'),import('/modules/ui-popover.js')
])
export const names={toast:Object.keys(toast),tooltip:Object.keys(tooltip)}
export {steps}
export const app=scenario(component,tooltip)
export const create=()=>toasts(component,jsx.jsx,toast)
export const commands=()=>scenarios.commands(toast)
export const inside=()=>app.insidePopover(popover)

export async function markup(kind){
  const views=kind==='toast'?create().ssr():app.ssr()
  const rows={}
  for(const [key,view] of Object.entries(views)){
    const saved=console.error,errors=[]
    console.error=e=>errors.push(String(e))
    try{rows[key]=[await server.renderToString(view),errors]}
    catch(error){rows[key]=[String(error),errors]}
    finally{console.error=saved}
  }
  return rows
}

export async function setup(){
  const hydration=app.hydrate(await server.renderToString(app.ssr().open))
  window.demo=app.application()
  return hydration
}

export function target(){
  const manager=toast.createToastManager(),errors=[]
  for(const timeout of [NaN,Infinity,-1,'20',null]){
    try{manager.add({timeout})}catch(error){errors.push(String(error))}
  }
  const typed=component.TypedEventTarget
  return [manager instanceof EventTarget,manager instanceof typed,
    Object.getPrototypeOf(Object.getPrototypeOf(manager))===typed.prototype,errors]
}

export async function duplicate(){
  const failure=new Promise(resolve=>{
    window.addEventListener('error',e=>{
      if(e.error?.message==='Mount only one toast.root() per Context')e.preventDefault()
      resolve(e.error?.message)
    },{once:true})
  })
  create().duplicate()
  return Promise.race([failure,new Promise(resolve=>setTimeout(()=>resolve('no error'),1000))])
}

export const listeners=async()=>(await import('./ui-lifecycle.mjs')).subscriptions(true,'picker')

export async function escape(flags){
  const manager=toast.createToastManager(),{createElement:h,createRoot}=component
  const before=document.body.appendChild(document.createElement('button'))
  const main=document.body.appendChild(document.createElement('main'))
  const root=createRoot(main)
  try{
    root.render(jsx.jsx(toast.Context,{manager,children:items=>
      h('section',{mix:toast.root({label:'Updates'})},items.map(item=>
        h(toast.ItemContext,{key:item.id,value:item.id},
          h('article',{mix:toast.item()},h('h2',{mix:toast.title()},item.title))))) }))
    root.flush()
    before.focus()
    manager.add({id:'test',title:'News'})
    await Promise.resolve()
    root.flush()
    main.querySelector('article').focus()
    const e=new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true,...flags})
    if(flags.cancel)e.preventDefault()
    document.activeElement.dispatchEvent(e)
    await Promise.resolve()
    root.flush()
    return [e.defaultPrevented,manager.items.length,main.querySelectorAll('article').length,
      document.activeElement===before]
  }finally{root.dispose();before.remove();main.remove()}
}
