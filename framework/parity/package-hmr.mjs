// The child resolves everything through the public package in a fresh project.
// Repeat the same conversation with each installed runner and the locked oracle.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync,existsSync,rmSync,cpSync,realpathSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {stagePackages} from '../src/package.mjs'
import {browserFileKey} from '../src/hmr-channel.mjs'

const platform=process.versions.bun?'bun':'node'
const flags=platform==='bun'?['--no-install']:[]
// Drive and UNC spelling can be compared on any host. Actual Windows
// notifications still need a Windows process and a real filesystem.
const runnerUrl=new URL('./node_modules/@remix-run/'+platform+'-hmr/dist/lib/runner.js',import.meta.url)
const {normalizeBrowserHmrFilePath}=await import(runnerUrl.href)
for(const path of [
  'c:\\Dev\\styles/Sheet.css','C:/Dev/styles/Sheet.css','z:/Mixed/CaSe',
  '\\\\server\\share\\file.js','\\\\?\\d:\\dir\\module.mjs','c:relative\\file.js',
  '/workspace/c:/module.ts','assets\\nested\\theme.css','/tmp/☁️/site.css',
]){
  assert.equal(browserFileKey(path),normalizeBrowserHmrFilePath(path),path)
}
function replay(pkg){
  const root=realpathSync(mkdtempSync(join(pkg==='remix'?import.meta.dirname:tmpdir(),'.hmr-installed-')))
  try{
    const write=(file,text)=>writeFileSync(join(root,file),text)
    write('package.json','{"private":true,"type":"module"}')
    if(pkg==='plasma'){
      stagePackages(join(root,'node_modules'))
      if(platform==='bun')for(const dep of ['typescript','magic-string','source-map-js','@jridgewell/sourcemap-codec']){
        cpSync(join(import.meta.dirname,'node_modules',dep),join(root,'node_modules',dep),{recursive:true})
      }
      assert.equal(existsSync(join(root,'node_modules/remix')),false)
    }
    const id=pkg+'/'+platform+'-hmr'
    write('theme.css','body{}')
    mkdirSync(join(root,'themes'))
    write('themes/accent.css','p{}')
    write('child.mjs',`
      import * as api from '${id}/runtime'
      import {resolve} from 'node:path'
      import {writeFileSync} from 'node:fs'
      const wrong=await import('${pkg}/${platform==='bun'?'node':'bun'}-hmr/runtime').then(()=>null,error=>[error.name,error.message])
      const style=resolve('theme.css'), unused=resolve('unused.css')
      const [a,b]=await Promise.all([api.createBrowserHmrChannel(),api.createBrowserHmrChannel()])
      writeFileSync('status',JSON.stringify([Object.keys(api).sort(),Object.keys(a).sort(),a.url,b.url,wrong]))
      a.updateWatchedFiles({add:[style,style,unused],remove:[unused]})
      const mixed=['themes','accent.css'].join(String.fromCharCode(92))
      const accent=resolve('themes/accent.css')
      b.updateWatchedFiles({add:[style,mixed,accent],remove:[]})
      b.updateWatchedFiles({add:[],remove:[accent]})
      const remove=a.onFileEvents(async()=>[{type:'reload'}])
      remove();remove()
      const send=async events=>{
        await new Promise(done=>setTimeout(done,15))
        a.close();a.close()
        a.updateWatchedFiles({add:[style],remove:[]})
        a.onFileEvents(async()=>[{type:'reload'}])()
        return [{type:'update',data:{from:'first',change:events.map(e=>[e.event,e.filePath===style])}}]
      }
      a.onFileEvents(send)
      a.onFileEvents(send)
      let count=0
      b.onFileEvents(async events=>{
        const data={from:'second',count:++count}
        if(count>=3)data.change=events.map(e=>[e.event,e.filePath===accent,e.filePath===style])
        if(count===3)b.updateWatchedFiles({add:[],remove:[mixed]})
        return [{type:'update',data}]
      })
      api.emitServerReady()
      setInterval(()=>{},60000)
    `)
    write('parent.mjs',`
      import {run} from '${id}'
      import {readFileSync,writeFileSync} from 'node:fs'
      const timeout=setTimeout(()=>{console.error('Missing ready or update');process.exit(1)},12000)
      const runner=run('./child.mjs',{watch:{poll:true,pollInterval:25},browserHmrChannel:{mode:'fetch',pathname:'/edits',publicUrl:'/outside'}})
      try{
        const stream=runner.fetch(new Request('http://app.invalid/edits')).body.getReader()
        const read=async()=>new TextDecoder().decode((await stream.read()).value)
        const update=async()=>JSON.parse((await read()).slice(6))
        await runner.ready()
        const rows=[JSON.parse(readFileSync('status','utf8')),(await read()).trim()]
        await new Promise(done=>setTimeout(done,220))
        writeFileSync('theme.css','a{color:red}')
        rows.push(await update(),await update())
        await new Promise(done=>setTimeout(done,150))
        writeFileSync('theme.css','a{color:blue}')
        rows.push(await update())
        writeFileSync('themes/accent.css','p{opacity:.5}')
        rows.push(await update())
        // The removed alias must not trigger an update or leak into the
        // next batch. The live stylesheet acts as a completion barrier.
        writeFileSync('themes/accent.css','p{opacity:1}')
        writeFileSync('theme.css','a{color:orange}')
        rows.push(await update(),runner.generation)
        await stream.cancel()
        writeFileSync('rows',JSON.stringify(rows))
      }finally{await runner.close();clearTimeout(timeout)}
    `)
    execFileSync(process.execPath,[...flags,'parent.mjs'],{cwd:root,timeout:16000,stdio:'inherit'})
    return JSON.parse(readFileSync(join(root,'rows'),'utf8'))
  }finally{rmSync(root,{recursive:true,force:true})}
}
const expected=replay('remix')
const other=platform==='bun'?'node-hmr':'bun-hmr'
assert.deepEqual(expected,[
  [['createBrowserHmrChannel','emitServerReady'],['close','onFileEvents','updateWatchedFiles','url'],'/outside','/outside',['Error',`The ${other}/runtime API is only available when running inside ${other}`]],
  ': connected',
  {type:'browser:update',data:{from:'first',change:[['change',true]]}},
  {type:'browser:update',data:{from:'second',count:1}},
  {type:'browser:update',data:{from:'second',count:2}},
  {type:'browser:update',data:{from:'second',count:3,change:[['change',true,false]]}},
  {type:'browser:update',data:{from:'second',count:4,change:[['change',false,true]]}},0
])
assert.deepEqual(replay('plasma'),expected)
console.log(platform,'installed child exports, public URLs, shared paths, disposal and ordered updates matched')
