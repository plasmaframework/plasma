// Only a trusted project selected through the optional Node CLI can
// load a TypeScript route map. Exit the worker after sending plain data.
import {parentPort,workerData} from 'node:worker_threads'
import {fileURLToPath} from 'node:url'
import {inspectModule} from './cli-project.js'

try{
  const routes=await import(workerData)
  parentPort.postMessage({tree:inspectModule(fileURLToPath(workerData),routes)})
}catch(error){
  parentPort.postMessage({error:error instanceof Error ? error.message : String(error)})
}
