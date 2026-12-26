import {el,on,format,choice,date,time,note} from './hud.js'

export function recordings(view) {
  const dialog=el('savedDialog'), list=el('recordings')
  let loading=false
  async function open(id) {
    if (loading) return
    loading=true
    try {
      const res=await fetch('/api/recordings/'+encodeURIComponent(id))
      if (!res.ok) throw Error()
      const frame=await res.json()
      if (!Number.isFinite(frame.asOf) || !Array.isArray(frame.aircraft)) throw Error()
      dialog.close()
      view(frame)
    } catch {
      list.textContent='This recording is no longer available. Reopen the list for an updated view.'
    } finally { loading=false }
  }
  on('saved',async()=>{
    dialog.showModal()
    list.textContent='Reading snapshots…'
    try {
      const res=await fetch('/api/recordings',{cache:'no-store'})
      if (!res.ok) throw Error()
      const {recordings}=await res.json()
      list.replaceChildren(...recordings.map(row=>choice(
        date(row.asOf)+' · '+time(row.asOf)+' UTC',format(row.count)+' flights',()=>open(row.id)
      )))
      if (!recordings.length) list.textContent='No snapshots yet. A successful live refresh saves one automatically.'
    } catch {
      dialog.close()
      note('The recordings are unavailable')
    }
  })
}
