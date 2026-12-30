import {serve} from './node-fetch-server.mjs'

export async function createTestServer(fetch){
  const server=await serve({fetch,hostname:'127.0.0.1',port:0})
  return {baseUrl:server.url.origin,close:()=>server.stop(true)}
}
