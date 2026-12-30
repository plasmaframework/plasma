export function loaderChain(loaders,{url,context,source}) {
  const invalid = message => compilationError('LOADER_FAILED','Module loader for '+url+' '+message)
  function visit(index,settings) {
    if (index<0) return {format:settings.format,source}
    let delegated = false
    const load = loaders[index]
    const result = load(url,settings,(next,overrides)=>{
      if (next!==url) throw invalid('attempted to change the module URL to '+next+'. Loaders cannot change module URLs.')
      delegated = true
      const options = {}
      for (const key of Object.keys(context)) options[key] = overrides?.[key] ?? context[key]
      return visit(index-1,options)
    })
    // Loader hooks are synchronous. Observe rejected promises without
    // extending delegation past the lifetime of the current compilation.
    if (result instanceof Promise) result.catch(()=>{})
    if (!delegated && result.shortCircuit!==true) throw invalid('returned without calling nextLoad or setting shortCircuit: true.')
    return result
  }
  try {
    const output = visit(loaders.length-1,{...context})
    if (output.format!=='module') throw invalid('returned unsupported format '+JSON.stringify(output.format)+'. Only "module" is supported.')
    if (output.source==null) throw invalid('did not return source.')
    return typeof output.source==='string' ? output.source : new TextDecoder().decode(output.source)
  } catch (error) {
    if (error instanceof AssetServerCompilationError) throw error
    const reason = error instanceof Error ? error.message : String(error)
    throw compilationError('LOADER_FAILED','Module loader failed for '+url+'. '+reason,error)
  }
}

class AssetServerCompilationError extends Error {}
export function compilationError(code,message,cause) {
  const ErrorType = code?AssetServerCompilationError:Error
  // Native path errors include their code in Display. The public diagnostic
  // exposes it separately and keeps the resolved filename verbatim.
  if (code === 'FILE_NOT_FOUND') message = message.replace(/^FILE_NOT_FOUND: /,'File not found: ')
  const error = new ErrorType(message,cause===undefined?undefined:{cause})
  if (code) {
    error.code=code
    error.name='AssetServerCompilationError'
  }
  return error
}
