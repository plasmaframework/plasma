import {createActions} from '/plasma-actions.js'
import {el,on,show,text,note} from './hud.js'

// QR generation stays in this browser, including on plain HTTP on a LAN.
async function renderQR(target) {
  const {QrCode}=await import('./qr.js')
  const qr=QrCode.encodeText(target,QrCode.Ecc.MEDIUM)
  const pixels=9, size=(qr.size+8)*pixels
  const canvas=el('code')
  canvas.width=canvas.height=size
  const ctx=canvas.getContext('2d')
  ctx.fillStyle='#fff'
  ctx.fillRect(0,0,size,size)
  ctx.fillStyle='#061222'
  for (let y=0;y<qr.size;y++) for (let x=0;x<qr.size;x++) {
    if (qr.getModule(x,y)) ctx.fillRect((x+4)*pixels,(y+4)*pixels,pixels,pixels)
  }
}

export function pairing(read,apply) {
  let store,stream,unsubscribe,joining=false,offset=0
  const dialog=el('shareDialog')
  const link=location.origin+'/#pair'
  el('link').value=link
  show('share',true)
  const local=['localhost','127.0.0.1','[::1]','0.0.0.0'].includes(location.hostname)
  function status(value) { text('pairStatus',value) }
  function panels(active) {
    show('joinPanel',!active)
    show('pairedPanel',active)
    show('pairStatus',active)
    el('share').classList.toggle('on',active)
    el('share').querySelector('span').textContent=active?'Paired':'Pair devices'
    if (active) {
      text('pairPrompt',local?'This address works in another tab on this computer. To use a phone, open the server’s LAN address on both devices.':'Scan on another device on the same Wi-Fi and join the shared view.')
      renderQR(link).catch(()=>{show('code',false);text('roomMessage','Use the link to join this view.')})
    }
  }
  async function snapshot() {
    const start=Date.now()
    const res=await fetch('/api/room',{cache:'no-store',signal:AbortSignal.timeout(6000)})
    if (!res.ok) throw Error('Room unavailable')
    const stamp=Number(res.headers.get('X-Airspace-Time'))
    if (stamp>0) offset=stamp-(start+Date.now())/2
    return res.json()
  }
  async function reconcile() {
    const owner=store
    try {
      const latest=await snapshot()
      if (owner && owner===store) {
        owner.apply(latest)
        status('Shared view · Connected')
      }
    } catch { if (owner===store) status('Shared view · Reconnecting') }
  }
  function optimistic(_,form) {
    const s=Object.fromEntries(form)
    for (const name of ['at','rate','lat','lon','zoom']) s[name]=Number(s[name])
    s.playing=s.playing==='true'
    s.follow=s.follow==='true'
    s.stamp=Date.now()+offset
    return s
  }
  async function start(host) {
    if (joining || store) return
    joining=true
    el('joinRoom').disabled=el('startRoom').disabled=true
    text('roomMessage','Connecting…')
    try {
      const initial=await snapshot()
      if (!dialog.open) return
      store=createActions({initial,action:'/api/room',headers:{'X-Airspace-Control':'1'},optimistic})
      let first=true
      unsubscribe=store.subscribe(({state,pending,error})=>{
        if (!first || !host) apply({...state,stamp:state.stamp-offset})
        first=false
        if (error) {
          status('Shared view · Restored')
          note('The view changed elsewhere or could not be saved. Restored the shared view.')
        } else status(pending?'Shared view · Saving…':'Shared view · Connected')
      })
      stream=new EventSource('/api/events')
      stream.onopen=reconcile
      stream.onerror=()=>status('Shared view · Reconnecting')
      stream.addEventListener('reset',reconcile)
      stream.addEventListener('playback',e=>{
        try { store?.apply(JSON.parse(e.data)) } catch { reconcile() }
      })
      text('roomMessage','')
      panels(true)
      if (host) {
        const result=await send()
        if (result && !result.ok) text('roomMessage','The shared view changed as you joined.')
      } else dialog.close()
    } catch {
      leave()
      text('roomMessage','Could not join. Check the local connection and try again.')
    } finally {
      joining=false
      el('joinRoom').disabled=el('startRoom').disabled=false
    }
  }
  function send() {
    if (store) return store.submit(read(),{key:'playback'})
  }
  function leave() {
    unsubscribe?.()
    unsubscribe=null
    stream?.close()
    store?.dispose()
    stream=store=null
    panels(false)
    if (location.hash==='#pair') history.replaceState(null,'',location.pathname+location.search)
  }
  function open() {
    if (!dialog.open) {
      text('roomMessage','')
      dialog.showModal()
    }
  }
  on('share',open)
  on('startRoom',()=>start(true))
  on('joinRoom',()=>start(false))
  on('copy',async()=>{
    try { await navigator.clipboard.writeText(link) }
    catch {
      el('link').select()
      if (!document.execCommand('copy')) {text('roomMessage','Select and copy the link above.');return}
    }
    text('roomMessage','Link copied')
  })
  on('leave',()=>{leave();dialog.close();note('This screen is now independent')})
  window.addEventListener('hashchange',()=>{if (location.hash==='#pair') open()})
  if (location.hash==='#pair') open()
  return {send,leave,active:()=>!!store}
}
