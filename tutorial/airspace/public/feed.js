// The server, not each tab, owns the upstream request budget. Rendering a
// snapshot never advances its reported positions between refreshes.
export function feed(incoming,unavailable) {
  let timer, socket, request, frame, running=false
  function schedule(when) {
    clearTimeout(timer)
    if (!running || !when) return
    const delay = Math.min(2147000000,Math.max(15000,when-Date.now()+1000))
    timer=setTimeout(()=>{ if (!document.hidden) refresh() },delay)
  }
  async function refresh() {
    if (!running || request) return
    const current=request=new AbortController()
    const timeout=setTimeout(()=>current.abort(),20000)
    try {
      const response=await fetch('/api/live',{cache:'no-store',signal:current.signal})
      const result=await response.json()
      if (current!==request) return
      if (!response.ok || !Number.isFinite(result.asOf) || !Array.isArray(result.aircraft)) {
        unavailable(result.error || 'Live reports unavailable')
      } else {
        frame=result
        incoming(result)
      }
      schedule(result.nextRefresh)
    } catch {
      if (current===request) {
        unavailable('Could not reach the Airspace server')
        schedule(Date.now()+30000)
      }
    } finally {
      clearTimeout(timeout)
      if (current===request) request=null
    }
  }
  function start() {
    if (!running) {
      running=true
      socket=new EventSource('/api/events')
      socket.addEventListener('fleet',event=>{
        if (Number(event.data)>Number(frame?.asOf||0)) refresh()
      })
      socket.addEventListener('reset',refresh)
    }
    refresh()
  }
  function stop() {
    running=false
    clearTimeout(timer)
    request?.abort()
    request=null
    socket?.close()
    socket=null
  }
  document.addEventListener('visibilitychange',()=>{
    if (running && !document.hidden && (!frame || Date.now()>=frame.nextRefresh)) refresh()
  })
  return {start,stop,refresh}
}
