// An application-owned model and a deterministic local replacement for the
// network. Resolve each request manually to exercise obsolete completions.
export async function compare({createRoot,on,ref,attrs,createMixin},{jsx:h}){
  const host=document.createElement('aside')
  document.body.append(host)
  const root=createRoot(host)
  const states={},pending=[],actions=[]
  const events=new EventTarget()
  let reads=0,owner,disabled=0
  class Favourites extends EventTarget{
    count=0
    add(){this.count++;this.dispatchEvent(new Event('change'))}
    async save(signal){
      const prior=this.count
      this.add()
      const ok=await new Promise(resolve=>pending.push({resolve,signal}))
      if(!ok&&!signal.aborted){
        this.count=prior
        this.dispatchEvent(new Event('change'))
      }
      return ok
    }
  }
  const model=new Favourites()
  const watch=createMixin(handle=>{
    let node
    handle.addEventListener('insert',e=>node=e.node)
    return ()=>[attrs({type:'button'}),on('keydown',e=>{
      if(e.key==='Enter'){
        e.preventDefault()
        node.dispatchEvent(new CustomEvent('library:add',{bubbles:true}))
      }
    })]
  })
  function App(handle){
    owner=handle
    let filter='',busy=false,status='Ready'
    model.addEventListener('change',()=>{reads++;handle.update()},{signal:handle.signal})
    const input=ref((node,signal)=>{
      events.addEventListener('focus',()=>node.focus(),{signal})
      signal.addEventListener('abort',()=>disabled++)
    })
    return ()=>h('form',{mix:[on('library:add',()=>model.add()),on('submit',async(e,signal)=>{
      e.preventDefault()
      busy=true
      status='Saving'
      const ok=await model.save(signal)
      if(signal.aborted)return
      status=ok?'Saved':'Rejected'
      busy=false
      await handle.update()
    })],children:[
      h('input',{name:'q',value:filter,mix:[input,on('input',e=>{
        filter=e.currentTarget.value.toUpperCase()
        handle.queueTask(()=>actions.push(host.querySelector('input').value))
        handle.update()
      })]}),
      h('button',{mix:watch(),children:'Add'}),
      h('button',{type:'submit',children:busy?'Retry':'Save'}),
      h('output',{children:status+' '+model.count})
    ]})
  }
  async function check(name){
    await new Promise(resolve=>setTimeout(resolve,0))
    root.flush()
    states[name]=[host.textContent,host.querySelector('input')?.value,host.querySelector('input')===document.activeElement,
      model.count,reads,disabled,pending.map(p=>p.signal.aborted),actions.slice(),owner.signal.aborted]
  }
  root.render(h(App,{}))
  root.flush()
  events.dispatchEvent(new Event('focus'))
  await check('focus')
  const input=host.querySelector('input')
  input.value='abc'
  input.dispatchEvent(new InputEvent('input',{bubbles:true}))
  await check('post-commit')
  host.querySelector('button').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}))
  await check('semantic event')
  for(let i=0;i<2;i++){
    host.querySelector('form').requestSubmit()
    await check('optimistic '+i)
  }
  pending[0].resolve(false)
  await check('obsolete')
  pending[1].resolve(false)
  await check('rollback')
  host.querySelector('form').requestSubmit()
  pending[2].resolve(true)
  await check('accepted')
  host.querySelector('form').requestSubmit()
  await check('final request')
  root.dispose()
  pending[3].resolve(false)
  events.dispatchEvent(new Event('focus'))
  model.add()
  await check('disposed')
  return states
}
