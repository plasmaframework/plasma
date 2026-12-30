import {createAssetServer} from 'plasma/assets'

export function serveCards(rootDir) {
  const assets = createAssetServer({
    rootDir, basePath:'/cards', watch:false, fingerprint:true,
    allowFiles:['app'], denyFiles:['app/private.txt'],
    files:{extensions:['.txt'],transforms:{
      title:{transform(bytes) {
        return new TextDecoder().decode(bytes).trim().toUpperCase() + '\n'
      }}
    }}
  })
  return {
    href:()=>assets.getHref('app/card.txt',{transform:['title']}),
    async fetch(request) {
      return await assets.fetch(request) ?? new Response('Not found',{status:404})
    },
    close:()=>assets.close()
  }
}
