import * as pinned from 'remix/node-hmr'

// @remix-run/node-hmr 1.1.0 keeps both once handlers after manual close.
// Release only those added synchronously by this reference runner. Never
// remove a Plasma or test harness listener to suppress a leak.
export function start(engine,entry,options){
  if(engine!==pinned)return engine.run(entry,options)
  const signals=['SIGINT','SIGTERM']
  const before=new Set(signals.flatMap(signal=>process.rawListeners(signal)))
  const runner=engine.run(entry,options)
  const added=signals.flatMap(signal=>process.rawListeners(signal)
    .filter(fn=>!before.has(fn)).map(fn=>[signal,fn]))
  const close=runner.close
  runner.close=async()=>{
    try{await close()}finally{
      for(const [signal,fn] of added)process.off(signal,fn)
    }
  }
  return runner
}
