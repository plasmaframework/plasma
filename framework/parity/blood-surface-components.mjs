const pinned=location.hostname==='reference.invalid'
const [component,server,popover,dialog]=await Promise.all(pinned?[
  import('remix/component'), import('remix/component/server'),
  import('@remix-run/ui/popover'), import('@remix-run/ui/dialog')
]:[
  import('/modules/component.js'), import('/modules/component-server.js'),
  import('/modules/ui-popover.js'), import('/modules/ui-dialog.js')
])
export const names={popover:Object.keys(popover),dialog:Object.keys(dialog)}
export function setup(kind){
  document.body.innerHTML=['editor','slots'].includes(kind)?'<main></main>':''
  window.api=scenarios[kind](component,kind==='dialog'?dialog:popover,dialog)
  window.popup=popover
}

function trees(kind){return kind==='dialog'?api.examples():api.ssr()}

export async function markup(kind){
  const rows={}
  for(const [key,view] of Object.entries(trees(kind))){
    const errors=[],saved=console.error,ids=new Map()
    console.error=e=>errors.push(String(e))
    try {
      const html=await server.renderToString(view)
      rows[key]=[html.replace(/\bs[\da-f]{8}-/g,id=>{
        if(!ids.has(id))ids.set(id,'id'+ids.size+'-')
        return ids.get(id)
      }),errors]
    } catch(error){rows[key]=[null,[String(error),...errors]]}
    finally{console.error=saved}
  }
  return rows
}

export async function hydrate(kind){
  const input=trees(kind),html={}
  for(const name of kind==='dialog'?['closed','inline','portal']:['open','portal']){
    html[name]=await server.renderToString(input[name])
  }
  return api.hydrate(html)
}

export async function keyboard(kind,modal){
  window.demo=api.session(true,modal)
  await demo.render(kind==='dialog'?{defaultOpen:true}:{open:true})
  if(kind==='popover'){
    document.getElementById('trigger').focus()
    await api.settle()
  }
  demo.snap('start')
}
