const pinned=location.hostname==='reference.invalid'
const [component,server,listbox,select,combobox,autocomplete]=await Promise.all(pinned?[
  import('remix/component'), import('remix/component/server'), import('@remix-run/ui/listbox'),
  import('@remix-run/ui/select'), import('@remix-run/ui/combobox'), import('@remix-run/ui/autocomplete')
]:[
  import('/modules/component.js'), import('/modules/component-server.js'), import('/modules/ui-listbox.js'),
  import('/modules/ui-select.js'), import('/modules/ui-combobox.js'), import('/modules/ui-autocomplete.js')
])
const modules={listbox,select,combobox,autocomplete}
export const names=Object.fromEntries(Object.entries(modules).map(([name,api])=>[name,Object.keys(api)]))

export async function markup(name){
  const api=scenarios[name](component,modules[name])
  const views=name==='select'?api.cases():api.ssr()
  const results=[]
  for(const [key,tree] of Object.entries(views)){
    const seen=new Map(),errors=[],saved=console.error
    let html=null
    try{
      console.error=err=>errors.push(String(err))
      html=(await server.renderToString(tree)).replace(/\b[a-z][\da-f]{8}\b/g,id=>{
        if(!seen.has(id))seen.set(id,'id'+seen.size)
        return seen.get(id)
      })
    }catch(err){errors.push(String(err))}
    finally{console.error=saved}
    results.push({key,html,errors})
  }
  return results
}

export async function interact(name,portal){
  return scenarios[name](component,modules[name]).interact(portal)
}

export async function hydrate(name){
  const input=scenarios.hydration(component,modules[name]).server()
  const markup=await Promise.all(input.map(view=>server.renderToString(view)))
  return scenarios.hydration(component,modules[name]).hydrate(markup)
}

export function mount(portal){
  document.body.innerHTML='<main></main><aside></aside><footer></footer>'
  window.model=scenarios.select(component,select).mount(portal)
}

const settle=async()=>{for(let i=0;i<4;i++)await new Promise(requestAnimationFrame)}
export async function read(){await settle();return model.read()}

export async function closing(){
  const panel=document.querySelector('section')
  const report=[]
  document.querySelector('[role=option]').click()
  panel.dispatchEvent(new TransitionEvent('transitionrun'))
  report.push(await read())
  panel.firstElementChild.dispatchEvent(new TransitionEvent('transitionend',{bubbles:true}))
  report.push(await read())
  panel.dispatchEvent(new TransitionEvent('transitioncancel'))
  report.push(await read())
  return report
}

export async function finish(){
  const panel=document.querySelector('section')
  panel.querySelector('[role=option]').click()
  panel.dispatchEvent(new TransitionEvent('transitionrun'))
  await new Promise(requestAnimationFrame)
  const result=model.dispose()
  panel.dispatchEvent(new TransitionEvent('transitionend'))
  await new Promise(requestAnimationFrame)
  return [...result,document.querySelectorAll('[data-rmx-focus-guard]').length]
}
