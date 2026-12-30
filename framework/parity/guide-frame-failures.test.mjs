// Guides 06 and 12. Start from a server-rendered named frame and use the
// default browser resolver, including its error events and retry behaviour.
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {buildSync} from 'esbuild'
import {chromium,firefox,webkit} from 'playwright'
import {local,pinned,host,requireAt} from './ui-fixture.mjs'

async function trace(browser,dir) {
  const {createElement:h,Frame}=requireAt(dir)(host(dir))
  const {renderToStream}=requireAt(dir)(host(dir)+'/server')
  const pageTree=h('html',{},h('body',{},
    h('input',{id:'notes'}),h('main',{},h(Frame,{src:'/album',name:'details'}))))
  const html=await new Response(renderToStream(pageTree,{
    resolveFrame:()=>'<p>Saved title</p>'
  })).text()
  const script=buildSync({
    absWorkingDir:dir,format:'esm',platform:'browser',target:'es2022',bundle:true,write:false,
    stdin:{contents:"export {run} from '"+host(dir)+"'",resolveDir:dir}
  }).outputFiles[0].text
  const page=await browser.newPage()
  const requests=[],errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  const responses={
    '/invalid':[400,'text/html; charset=utf-8','<p>Correct the year</p>'],
    '/failed':[500,'text/html','<p>Internal details</p>'],
    '/conflict':[409,'application/json','{"internal":"details"}'],
    '/retry':[200,'text/html','<p>Saved revision</p>']
  }
  try {
    await page.route('**/*',route=>{
      const req=route.request(), path=new URL(req.url()).pathname
      if(path==='/')return route.fulfill({contentType:'text/html',body:html})
      if(path==='/app.js')return route.fulfill({contentType:'text/javascript',body:script})
      if(!Object.hasOwn(responses,path))return route.abort()
      const headers=req.headers()
      requests.push([path,req.method(),headers['x-remix-frame'],headers['x-remix-target']])
      const [status,contentType,body]=responses[path]
      return route.fulfill({status,contentType,body})
    })
    await page.goto('https://guide.invalid/')
    const results=await page.evaluate(async paths=>{
      const {run}=await import('/app.js')
      const app=run({loadModule(){throw Error('Unexpected client entry')}})
      const reports=[],rows=[]
      app.addEventListener('error',event=>reports.push(event.error))
      try {
        await app.ready()
        const frame=app.frames.get('details')
        const field=document.querySelector('#notes')
        field.value='unsaved'
        function record(path,error) {
          rows.push({path,content:document.querySelector('main').textContent,
            notes:document.querySelector('#notes')===field&&field.value,
            failure:error?.message??null,events:reports.splice(0).map(value=>value===error)})
        }
        record('start')
        for(const src of paths){
          let failure
          try {await frame.reload({src})}catch(error){failure=error}
          record(src,failure)
        }
        return rows
      } finally {app.dispose()}
    },Object.keys(responses))
    assert.deepEqual(errors,[])
    assert.deepEqual(requests,Object.keys(responses).map(path=>[path,'GET','true','details']))
    return results
  } finally {await page.close()}
}

for(const engine of [chromium,firefox,webkit])test(engine.name()+' named frame renders HTML validation, reports failed Fetch responses and retries',async()=>{
  const browser=await engine.launch()
  try {
    const expected=await trace(browser,pinned)
    assert.deepEqual(expected.map(row=>row.content),[
      'Saved title','Correct the year','Correct the year','Correct the year','Saved revision'
    ])
    assert.ok(expected.every(row=>row.notes==='unsaved'))
    assert.deepEqual(expected.map(row=>row.events),[[],[],[true],[true],[]])
    assert.match(expected[2].failure,/500/)
    assert.match(expected[3].failure,/409/)
    assert.deepEqual(await trace(browser,local),expected)
  } finally {await browser.close()}
})
