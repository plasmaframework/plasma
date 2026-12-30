import {controls} from './ui-controls.mjs'
import {activation} from './button-activation.mjs'

const pinned = location.hostname === 'reference.invalid'
const [component,server,button,accordion,tabs,toggle] = await Promise.all(pinned ? [
  import('remix/component'), import('remix/component/server'), import('@remix-run/ui/button'),
  import('@remix-run/ui/accordion'), import('@remix-run/ui/tabs'), import('@remix-run/ui/toggle')
] : [
  import('/modules/component.js'), import('/modules/component-server.js'), import('/modules/ui-button.js'),
  import('/modules/ui-accordion.js'), import('/modules/ui-tabs.js'), import('/modules/ui-toggle.js')
])
const modules = {button,accordion,tabs,toggle}
export const names = Object.fromEntries(Object.entries(modules).map(([name,api])=>[name,Object.keys(api)]))
const views = controls({component,...modules})
export const exercise = views.interact
export const actions = () => activation(component,button,toggle)
export const events = async () => (await import('./ui-lifecycle.mjs')).subscriptions(true,'controls')

export async function markup(){
  const trace=[]
  const saved=console.error
  try{
    console.error=error=>trace.push(String(error))
    for(const view of views.ssr){
      trace.push((await server.renderToString(view)).replace(/\bs[a-f\d]{8}-/g,'id-'))
    }
  } finally {console.error=saved}
  return trace
}
