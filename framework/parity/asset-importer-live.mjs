// Real browser import maps, native dynamic imports and SSE. The two hosts
// serve each toolchain's separately compiled importer, helper and HMR client.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {once} from 'node:events'
import * as playwright from 'playwright'

const [pinned,plasma]=JSON.parse(await readFile(process.argv[2]))
const client='/assets/__remix_hmr/client.js'
const path='/assets/app/self.ts',owner='/assets/app/group.ts',dep='/assets/app/child.ts'

async function replay(browser,{map,files}){
  const errors=[],requests=[]
  const html=`<!doctype html><script type="importmap" data-rmx-import-map>${JSON.stringify(map)}</script>
    <script type="module">
      import {createHotContext} from '${client}'
      window.calls=[]
      window.rejectImport=true
      window.values=[]
      const self=createHotContext('${path}')
      self.accept(next=>window.values.push(next.revision))
      self.on('server:update',event=>window.values.push('recovered'))
      createHotContext('${owner}').accept('${dep}',next=>window.values.push(next.revision))
    </script>`
  const stream=Promise.withResolvers()
  const host=createServer((req,res)=>{
    const url=new URL(req.url,'http://127.0.0.1')
    if(req.url==='/'){
      res.setHeader('Content-Type','text/html')
      return res.end(html)
    }
    if(url.pathname==='/stream'){
      res.writeHead(200,{'Content-Type':'text/event-stream'})
      res.write(': open\n\n')
      stream.resolve(res)
      return
    }
    res.setHeader('Content-Type','text/javascript')
    if(Object.hasOwn(files,req.url))return res.end(files[req.url])
    if([path,dep].includes(url.pathname)){
      requests.push(req.url)
      return res.end('export const revision='+Number(url.searchParams.get('t')))
    }
    res.writeHead(404)
    res.end()
  })
  const page=await browser.newPage()
  page.setDefaultTimeout(6000)
  page.on('pageerror',e=>errors.push(e.message))
  try{
    host.listen(0,'127.0.0.1')
    await once(host,'listening')
    await page.goto('http://127.0.0.1:'+host.address().port)
    await page.waitForFunction(()=>window.values?.length===0)
    const channel=await Promise.race([stream.promise,new Promise((_,reject)=>{
      setTimeout(()=>reject(Error('No event stream')),6000).unref()
    })])
    const send=msg=>channel.write('data: '+JSON.stringify(msg)+'\n\n')
    const update=(timestamp,change)=>send({type:'browser:update',data:{
      'remix/assets@1:/assets':{timestamp,updates:[{type:'js',...change}]}
    }})
    update(1,{path})
    await page.waitForFunction(()=>window.calls.length===1)
    assert.deepEqual(await page.evaluate(()=>window.values),[])
    send({type:'server:update',timestamp:2})
    await page.waitForFunction(()=>window.values.length===2)
    update(3,{path:owner,acceptedPath:dep})
    await page.waitForFunction(()=>window.values.length===3)
    assert.deepEqual(errors,[])
    return {...await page.evaluate(()=>({calls:window.calls,values:window.values})),requests}
  }finally{
    await page.close()
    host.closeAllConnections()
    host.close()
  }
}

for(const name of process.env.BROWSERS.split(',').filter(Boolean)){
  const browser=await playwright[name].launch()
  try{
    const expected=await replay(browser,pinned)
    assert.deepEqual(expected,{
      calls:[[path+'?t=1',client],[path+'?t=2',client],[dep+'?t=3',client]],
      values:[2,'recovered',3],requests:[path+'?t=2',dep+'?t=3']
    })
    assert.deepEqual(await replay(browser,plasma),expected)
    console.log(name,'importer rejection, retry and accepted dependency matched')
  }finally{await browser.close()}
}
