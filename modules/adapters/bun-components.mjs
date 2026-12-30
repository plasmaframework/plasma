// Trusted development transform. Keep the component runtime local even
// when the project also has reference packages installed for testing.
import { transformComponentsForServer } from './transform.mjs'

const runtime = new URL('./hot-server.js', import.meta.url).href
export default function components(source, {moduleUrl}) {
  if (!moduleUrl.startsWith('file:') || moduleUrl.includes('/node_modules/')) return
  const output = transformComponentsForServer(source, {moduleUrl, runtime, sourceMap:true})
  if (output.transformed) return {code:output.code, map:output.map}
}
