import {fixture,steps} from './ui-menu.mjs'
const pinned=location.hostname==='reference.invalid'
const [component,server,menu]=await Promise.all(pinned?[
  import('remix/component'), import('remix/component/server'), import('@remix-run/ui/menu')
]:[
  import('/modules/component.js'),import('/modules/component-server.js'),import('/modules/ui-menu.js')
])
export const names={menu:Object.keys(menu)}
export {steps}
export const model=fixture(component,menu)
export async function setup(portal){
  document.body.innerHTML=''
  const markup=await server.renderToString(model.ssr().inline)
  const hydration=await model.hydrate(markup)
  window.demo=model.app(portal)
  return hydration
}

export async function markup(){
  const rows={}
  for(const [key,view] of Object.entries(model.ssr())){
    const saved=console.error,errors=[],ids=new Map()
    console.error=e=>errors.push(String(e))
    try{
      const html=await server.renderToString(view)
      rows[key]=[html.replace(/\bs[\da-f]{8}-/g,id=>{
        if(!ids.has(id))ids.set(id,'id'+ids.size+'-')
        return ids.get(id)
      }),errors]
    }catch(error){rows[key]=[null,[String(error),...errors]]}
    finally{console.error=saved}
  }
  return rows
}
