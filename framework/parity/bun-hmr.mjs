// Run explicitly with a supported Bun. Each runner launches a real Bun child.
// The two sides share only the test input and never share a module cache.
import assert from 'node:assert/strict'
import {mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync, copyFileSync, mkdirSync, symlinkSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath, pathToFileURL} from 'node:url'
import * as reference from 'remix/bun-hmr'
import * as plasma from '../src/bun-hmr.mjs'

const [major, minor, patch] = Bun.version.split('.').map(Number)
assert.ok(major > 1 || (major === 1 && (minor > 4 || minor === 4 && patch >= 3)), 'Bun 1.4.3 or later required')
const modes=['mixed','remove','alias','disabled','embedded','listener','self','deps','restart','transform','component','component-restart','trace','shared',
  'readiness','decline','external-decline','handler-error','syntax','package','native']
const requested = new Set(process.argv.slice(2))
for (const name of requested) {
  assert.ok(modes.includes(name) || name === 'standalone', 'Unknown Bun comparison: '+name)
}
const selected = name => !requested.size || requested.has(name)
const here = fileURLToPath(new URL('.', import.meta.url))
const runtime = new URL('../src/bun-hmr-runtime.mjs', import.meta.url).href
const request = (path, method='GET') => new Request('http://app.invalid' + path, {method})

async function deadline(promise, description) {
  let timer
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('Timeout waiting for ' + description)), 8000)
    })])
  } finally {
    clearTimeout(timer)
  }
}

function failure(fn) {
  try { fn() } catch (error) { return [error.name, error.message] }
  assert.fail('invalid options accepted')
}
for (const options of [
  {bunArgs:['--hot']}, {bunArgs:['--watch']}, {browserHmrChannel:{pathname:'bad'}},
  {browserHmrChannel:{mode:'fetch', publicUrl:' '}}, {browserHmrChannel:{port:-1}},
  {browserHmrChannel:{port:65536}}, {browserHmrChannel:{port:0.5}}
]) {
  assert.deepEqual(failure(() => plasma.run('./never', options)), failure(() => reference.run('./never', options)))
}
const unavailable = spec => import(spec).then(() => null, error => [error.name, error.message])
const expectedError = await unavailable('remix/bun-hmr/runtime')
assert.match(expectedError[1], /only available/)
assert.deepEqual(await unavailable(runtime), expectedError)

async function retry(engine, method, status, changed, override) {
  const rows = []
  const runner = {generation:0, async ready() { rows.push(this.generation) }}
  const req = request('/', method)
  const proxy = engine.createHmrReadyFetch(runner, async input => {
    rows.push(input === req)
    if (runner.generation) return new Response('ok')
    if (changed) runner.generation++
    if (!status) throw Error('disconnect')
    return new Response(null, {status})
  }, override ? {async shouldRetry({error,response,generation}) {
    rows.push([error?.message, response?.status, generation])
    return true
  }} : {})
  try { rows.push((await proxy(req)).status) } catch (error) { rows.push(error.message) }
  return rows
}
let retries = 0
for (const method of ['GET','HEAD','POST','PUT']) for (const status of [0,200,500,502,503,504])
  for (const changed of [true,false]) for (const policy of [true,false]) {
    const args = [method,status,changed,policy]
    assert.deepEqual(await retry(plasma,...args), await retry(reference,...args))
    retries++
  }
console.log('Bun', Bun.version, 'configuration, runtime guard and', retries, 'retry decisions passed')

const output = `
import {appendFileSync} from 'node:fs'
const report = (data: unknown) => appendFileSync('events', JSON.stringify(data)+'\\n')
`
async function exercise(engine, mode) {
  const root = mkdtempSync(join(here,'.bun-'))
  const file = key => join(root, key)
  const put = (key, code) => writeFileSync(file(key), code)
  const rows = (complete=false) => {
    if (!existsSync(file('events'))) return []
    // The writer can be between opening the file and appending a record.
    const lines = readFileSync(file('events'),'utf8').split('\n')
    const pending = lines.pop()
    if (complete) assert.equal(pending,'','partial final event')
    return lines.map(row=>JSON.parse(row))
  }
  const local = engine === plasma
  const label = (local ? 'Plasma ' : 'pinned ') + mode
  const main = `
    import {emitServerReady,createBrowserHmrChannel} from '${local ? runtime : 'remix/bun-hmr/runtime'}'
    ${output}
    report(['boot',process.env.REMIX_BUN_HMR,process.argv.slice(2),process.env.FIXTURE,import.meta.main,
      import.meta.file,import.meta.url===import.meta.resolve('./main.ts')])
    ${mode.endsWith('decline') ? "console.warn=message=>report(['warn',message])" : ''}
  `
  const ready = "emitServerReady();setInterval(()=>{},10000)"
  const transforms = []
  let channel = 'fetch'
  const transcript = []
  let runner, reader, stream
  const until = async (check, message) => {
    for(let n = 0; n < 350; ++n) {
      if (check(rows())) return
      await Bun.sleep(25)
    }
    assert.fail(label+' '+message+' '+JSON.stringify(rows()))
  }
  const next = async () => {
    const {value, done} = await deadline(reader.read(), label+' SSE at generation '+runner.generation)
    assert.equal(done, false)
    return value
  }
  const cell = value => `
    ${output}
    export const value:number = ${value}
    report(['load',value,import.meta.hot.data.last ?? null,import.meta.main])
    import.meta.hot.dispose(async data => {await Bun.sleep(10);data.last=value;report(['dispose',value])})
    ${mode === 'alias' ? 'const hot=import.meta.hot;hot.accept(next=>report(["alias",next.value]))' : ''}
    ${mode === 'remove' && value===1 ? 'import.meta.hot.accept(next=>report(["accepted",next.value]))' : ''}
    ${mode === 'self' || mode === 'decline' ? `
      import.meta.hot.accept(async next => {await Bun.sleep(10);report(['self',value,next.value])})
      import.meta.hot.accept(next => {report(['also',next.value])})
      ${mode === 'decline' ? `
        import.meta.hot.accept(next=>{
          if (next.value===2) import.meta.hot.invalidate('decline')
          else import.meta.hot.invalidate()
        })
      ` : ''}
    ` : ''}
  `
  const view = n => 'export function View() {return () => '+n+'}'
  try {
    put('package.json','{"type":"module"}')
    put('cell.ts', cell(1))
    put('static.ts','export const other=99')
    if (mode==='package') {
      mkdirSync(file('node_modules/sample-data'),{recursive:true})
      put('node_modules/sample-data/package.json',JSON.stringify({
        name:'sample-data', type:'module', exports:{
          '.':{'bun-hmr':'./index.ts',default:'./production.ts'},
          './transform':'./transform.ts'
        }
      }))
      put('node_modules/sample-data/production.ts','export const value="wrong condition"')
      put('node_modules/sample-data/index.ts','export {value} from "./book.ts"')
      put('node_modules/sample-data/book.ts','export const value:number=1')
      put('node_modules/sample-data/transform.ts',`
        export default function(source:string,{moduleUrl}){
          if (moduleUrl.endsWith('/book.ts'))return {code:source+'+100'}
        }
      `)
      transforms.push('sample-data/transform')
      put('main.ts',main+`
        import {value} from 'sample-data'
        report(['initial',value])
        import.meta.hot.accept('sample-data',next=>report(['new',next.value]))
      `+ready)
    } else if (mode==='native') {
      put('settings.cjs','module.exports={value:1}')
      put('native.cjs',"module.exports=require('./settings.cjs')")
      put('main.ts',main+`
        import native from './native.cjs'
        report(['native',native.value])
      `+ready)
    } else if (mode==='readiness') {
      channel={port:occupied.port}
      put('main.ts',main+`
        report(['wait'])
        await Bun.sleep(350)
        report(['ready'])
      `+ready)
    } else if (mode==='syntax') {
      // A failed child leaves an external marker. Restoring source before
      // that marker would race startup and hide failed boot recovery.
      const marker = JSON.stringify(root+'-exit')
      put('sentinel.ts',`
        import {writeFileSync} from 'node:fs'
        process.on('exit',code=>{if(code!==0&&!globalThis.started)writeFileSync(${marker},String(code))})
        export default function(){}
      `)
      transforms.push('./sentinel.ts')
      put('main.ts',main+`
        import {value} from './cell.ts'
        globalThis.started=true
        report(['value',value])
        import.meta.hot.accept('./cell.ts',next=>report(['next',next.value]))
      `+ready)
    } else if (mode === 'trace') {
      put('prefix.ts',`
        import MagicString from 'magic-string'
        export default function(source,{moduleUrl}){
          if(!moduleUrl.endsWith('/cell.ts'))return
          const edit=new MagicString(source)
          edit.prepend('\\n// mapped changes\\n')
          return {code:edit.toString(),map:edit.generateMap({source:moduleUrl,hires:true}).toString()}
        }
      `)
      transforms.push('./prefix.ts','./prefix.ts')
      put('cell.ts',cell(1)+'\nexport function trace(){return new Error("trace").stack.split("\\n")[1]}')
      put('main.ts',main+`
        import {trace} from './cell.ts'
        const location = fn => fn().replace(import.meta.dir, '<app>')
        report(['stack',location(trace)])
        import.meta.hot.accept('./cell.ts',next=>report(['next',location(trace),location(next.trace)]))
      `+ready)
    } else if (mode === 'component' || mode === 'component-restart') {
      // Install only Plasma's optional compiler peers beside the test module.
      if (local) for (const name of ['bun-components.mjs','transform.mjs','hot-server.js','hot.js'])
        copyFileSync(new URL('../src/'+name, import.meta.url), file(name))
      transforms.push(local?'./bun-components.mjs':'remix/component-hmr/bun-hmr')
      put('view.ts',view(1)+(mode==='component-restart'?';export const revision=1':''))
      put('main.ts',main+`
        import {View} from './view.ts'
        report(['view', View()()])
        let previous=View()()
        if ('${mode}'==='component') setInterval(()=>{const next=View()(); if(next!==previous){report(['view',next]);previous=next}},20)
      `+ready)
    } else if (mode === 'transform') {
      const chains=['first','last','shape','segment','single','discarded','original','external']
      for (const name of chains) put('chain-'+name+'.ts',
        'globalThis.mapRan=true;export function where(){return new Error("mapped").stack.split("\\n")[1]}')
      put('maps.ts',`
        import {fileURLToPath} from 'node:url'
        import {basename,dirname,join} from 'node:path'
        export function layer(code,moduleUrl,stage) {
          const file=fileURLToPath(moduleUrl)
          const name=basename(file,'.ts').slice('chain-'.length)
          if (stage===2) {
            if (name==='single') return
            if (name==='discarded') return {code:code+';'}
            if (name==='last') return {code,map:'{'}
            if (name==='shape') return {code,map:'{}'}
          } else if (['first','single','discarded'].includes(name)) return {code,map:'{'}
          const source=stage===1 ? join(dirname(file),'original#1%20.ts') :
            name==='external' ? './other.ts' : moduleUrl
          const mappings=stage===2 && name==='segment' ? '!' : 'AAAA'
          return {code,map:JSON.stringify({version:3,names:[],sources:[source],mappings})}
        }
      `)
      put('one.ts',`import {layer} from './maps.ts'
      export default async function (source:string,context) {
        const {moduleUrl}=context
        if (moduleUrl.includes('/chain-')) return layer(source,moduleUrl,1)
        if (moduleUrl.endsWith('/cell.ts')) {
          globalThis.cellContext=context
          return {code:source.replace('TOKEN','MIDDLE')}
        }
        if (moduleUrl.endsWith('/native.cjs')) throw Error('transformed CommonJS')
      }`)
      put('two.ts',`
        import {layer} from './maps.ts'
        export default function (source,context) {
          if (context.moduleUrl.includes('/chain-')) return layer(source,context.moduleUrl,2)
          if (context.moduleUrl.endsWith('/bad-transform.ts')) return Object.assign(()=>{}, {code:source})
          if (context.moduleUrl.endsWith('/bad-map.ts')) return {code:source,map:{}}
          if (!source.includes('MIDDLE')) return
          return {code:source.replace('MIDDLE','11')+';export const same='+(context===globalThis.cellContext)}
        }
      `)
      transforms.push('./one.ts',pathToFileURL(file('two.ts')).href+'?mode=paint')
      put('native.cjs','module.exports={n:4}')
      put('cell.ts','export const value:number=TOKEN')
      put('bad-transform.ts','globalThis.badTransformRan=true; export {}')
      put('bad-map.ts','globalThis.badTransformRan=true; export {}')
      put('main.ts',main+`
        import native from './native.cjs'
        const dynamic=await import('./cell.ts')
        report(['transformed',dynamic.value,native.n,dynamic.same])
        import.meta.hot.accept('./cell.ts', next=>report(['transform',next.value,next.same]))
        for (const spec of [Symbol('test'),{toString(){throw RangeError('coercion')}},
            {[Symbol.toPrimitive](hint){return hint==='string'?'./cell.ts':null}}]) {
          // Conversion errors reject the promise without throwing from import().
          await import(spec).then(m=>report(['resolved',m===dynamic]),e=>report(['rejected',e.name]))
        }
        for (const spec of ['./bad-transform.ts','./bad-map.ts']) {
          await import(spec).then(()=>report(['unexpected success']),error=>
            report([spec,error.name,error.message.includes('two.ts?mode=paint must return'),!!globalThis.badTransformRan]))
        }
        for (const name of ${JSON.stringify(chains)}) {
          globalThis.mapRan=false
          try {
            const mod=await import('./chain-'+name+'.ts')
            const locate=()=>{
              try {return mod.where().replaceAll('\\\\','/').split('/').at(-1)}
              catch (error) {return error.name}
            }
            const location=name==='single' ? [locate(),locate()] : locate()
            report(['map',name,globalThis.mapRan,null,location])
          } catch (error) { report(['map',name,globalThis.mapRan,error.name,error.message]) }
        }
      `+ready)
    } else if (mode==='shared') {
      for(const side of ['left','right'])put(side+'.ts',output+`
        import {value} from './cell.ts'
        export const title=value+${side==='left'?1:2}
        import.meta.hot.accept('./cell.ts',next=>report(['${side}',next.value]))
      `)
      put('main.ts',main+`
        import {title} from './left.ts'
        import {title as alt} from './right.ts'
        report(['initial',title,alt])
      `+ready)
    } else if (mode==='external-decline') {
      put('message.txt','initial')
      put('main.ts',main+`
        import {readFileSync} from 'node:fs'
        const bridge=await createBrowserHmrChannel()
        const file=import.meta.dir+'/message.txt'
        bridge.updateWatchedFiles({add:[file],remove:[]})
        bridge.onFileEvents(async()=>{
          const reason=readFileSync(file,'utf8')
          if (reason) import.meta.hot.invalidate(reason)
          else import.meta.hot.invalidate()
          return []
        })
        report(['watching'])
      `+ready)
    } else if (['disabled','embedded','listener','handler-error'].includes(mode)) {
      channel = mode==='disabled' ? false : mode==='listener' ? {port:0} : {mode:'fetch',pathname:'/events',publicUrl:'/dev'}
      put('sheet.css','body{}')
      put('main.ts',main+`
        try {
          const [bridge,other]=await Promise.all([createBrowserHmrChannel(),createBrowserHmrChannel()])
          other.updateWatchedFiles({add:[import.meta.dir+'/sheet.css'],remove:[]})
          other.onFileEvents(async () => {report('closed');return []})
          other.close();other.close()
          const off=bridge.onFileEvents(async () => {report('removed');return []})
          off()
          bridge.updateWatchedFiles({add:[import.meta.dir+'/sheet.css',import.meta.dir+'/sheet.css'],remove:[]})
          let deliveries=0
          bridge.onFileEvents(async batch=>{
            const data=batch.map(({event,filePath})=>[event,filePath.endsWith('/sheet.css')])
            report(['files',data])
            deliveries++
            if ('${mode}'==='handler-error' && deliveries===1) throw Error('deliberate browser callback error')
            return deliveries===1 ? [{type:'update',data:{css:data}}] : [{type:'reload'}]
          })
          report(['bridge',bridge.url,Object.keys(bridge).sort()])
        } catch(e){report(['error',e.message])}
      `+ready)
    } else {
      put('main.ts',main+`
        import {value} from './cell.ts'
        import './static.ts'
        report(['value',value])
        ${mode==='mixed' ? `
          const channel = await createBrowserHmrChannel()
          const path = import.meta.dir+'/cell.ts'
          channel.updateWatchedFiles({add:[path],remove:[]})
          channel.onFileEvents(async batch=>{
            report(['mixed',batch.map(event=>event.event)])
            return [{type:'update', files:[path], data:{changed:true}}]
          })
        ` : ''}
        ${mode==='deps' ? `
         import.meta.hot.accept('./cell.ts',async next=>{await Bun.sleep(5);report(['single',next.value])})
         import.meta.hot.accept(['./static.ts','./cell.ts'], ([a,b])=>report(['array',a===undefined,b.value]))
        ` : ''}
      `+ready)
    }
    runner=engine.run('./main.ts',{cwd:root,watch:{poll:true,pollInterval:30,ignore:['events']},
      browserHmrChannel:channel,entryArgs:['test','two words'],transforms,env:{...process.env,FIXTURE:'isolated'}})
    await until(log=>log.length>=2,'startup')
    await deadline(runner.ready(),label+' ready')
    transcript.push([typeof runner.fetch,runner.generation])
    if (mode==='readiness') {
      assert.deepEqual(rows().at(-1),['ready'])
    } else if (mode==='disabled') {
      assert.match(rows()[1][1],/disabled/)
    } else {
      const listener=mode==='listener'
      const address=listener?rows()[1][1]:null
      const path=mode==='embedded'||mode==='handler-error'?'/events':'/__remix_hmr'
      if(listener) {
        assert.ok(address.startsWith('http://127.0.0.1:'))
        for (const method of ['POST','OPTIONS']) {
          const response=await fetch(address,{method})
          transcript.push([response.status,response.headers.get('access-control-allow-methods')])
        }
      } else {
        assert.equal(runner.fetch(request('/missing')),null)
        assert.equal(runner.fetch(request(path,'POST')),null)
      }
      stream=new AbortController()
      const response = listener ? await fetch(address,{signal:stream.signal}) : runner.fetch(request(path+'?dev'))
      transcript.push([response.status,...['content-type','cache-control','x-accel-buffering'].map(k=>response.headers.get(k))])
      reader=response.body.pipeThrough(new TextDecoderStream()).getReader()
      assert.equal(await next(),': connected\n\n')
      for (const n of [2,3]) {
        if(listener||mode==='embedded'||mode==='handler-error') {
          put('sheet.css','body{opacity:0.'+n+'}')
          if(mode==='handler-error' && n===2) {
            await until(log=>log.some(row=>row[0]==='files'),'browser failure')
            await deadline(runner.ready(),'callback rejection')
            continue
          }
        }
        else if(mode==='external-decline') put('message.txt',n===2?'external change':'')
        else if(mode==='package') put('node_modules/sample-data/book.ts','export const value:number='+n)
        else if(mode==='native') put('settings.cjs','module.exports={value:'+n+'}')
        else if(mode==='syntax'&&n===2) {
          put('cell.ts','export const value: number =')
          await until(()=>existsSync(root+'-exit') && readFileSync(root+'-exit','utf8') !== '','syntax error exit')
          assert.notEqual(readFileSync(root+'-exit','utf8'),'0')
          put('cell.ts',cell(n))
        }
        else if(mode==='component') put('view.ts',view(n))
        else if(mode==='component-restart') put('view.ts',view(n)+';export const revision='+n)
        else if(mode==='trace') put('cell.ts',cell(n)+'\n'.repeat(n)+'export function trace(){return new Error("trace").stack.split("\\n")[1]}')
        else if(mode==='transform') put('cell.ts','export const value:number=TOKEN+'+n)
        else put('cell.ts',cell(n))
        const update=await next()
        if(mode==='component') await until(log=>log.some(row=>row[0]==='view'&&row[1]===n),'live render '+n)
        await deadline(runner.ready(),label+' update')
        transcript.push([update,runner.generation])
      }
      stream.abort()
      await reader.cancel().catch(()=>{})
      await runner.close()
      if(!listener)assert.equal(runner.fetch(request(path)).status,204)
    }
    await runner.close()
    const log=rows(true)
    if (mode==='listener') log[1][1]=new URL(log[1][1]).pathname
    // Concurrent callbacks in independent parents can finish in either order.
    if (mode==='shared') for (let i=1; i<log.length; ++i) {
      if (log[i-1][0]==='right' && log[i][0]==='left') [log[i-1],log[i]]=[log[i],log[i-1]]
    }
    return {transcript,log}
  } finally {
    stream?.abort()
    await runner?.close()
    rmSync(root,{recursive:true,force:true})
    rmSync(root+'-exit',{force:true})
  }
}
// Only the readiness comparison needs a listener occupying a port.
const occupied=selected('readiness')&&Bun.serve({port:0,hostname:'127.0.0.1',fetch:()=>new Response('occupied')})
try {
for (const mode of modes.filter(selected)) {
  const expected=await exercise(reference,mode)
  if (mode==='component') assert.deepEqual(expected.log.filter(row=>row[0]==='view').map(row=>row[1]),[1,2,3])
  if (mode==='deps') assert.ok(expected.log.some(row=>row[0]==='array' && row[2]===3))
  if (mode==='restart') assert.equal(expected.log.filter(row=>row[0]==='boot').length,3)
  if (mode.endsWith('decline')) {
    assert.equal(expected.log.filter(row=>row[0]==='boot').length,3)
    assert.deepEqual(expected.log.filter(row=>row[0]==='warn'),[
      ['warn',mode==='decline'?'decline':'external change']
    ])
    assert.deepEqual(expected.transcript.slice(-2).map(([,generation])=>generation),[1,2])
  }
  if (mode==='component-restart') assert.equal(expected.log.filter(row=>row[0]==='boot').length,3)
  if (mode==='alias') assert.equal(expected.log.filter(row=>row[0]==='boot').length,3)
  if (mode==='remove') assert.equal(expected.log.filter(row=>row[0]==='boot').length,2)
  if (mode==='mixed') assert.ok(expected.transcript.at(-1)[0].includes('browser:reload'))
  if (mode==='trace') assert.match(expected.log.find(row=>row[0]==='stack')[1],/<app>\/cell.ts:\d+:\d+/)
  if (mode==='shared') assert.equal(expected.log.filter(row=>row[0]==='dispose').length,3)
  if (mode==='package') assert.deepEqual(expected.log.slice(1),[['initial',101],['new',102],['new',103]])
  if (mode==='native') assert.deepEqual(expected.log.filter(row=>row[0]==='native').map(row=>row[1]),[1,2,3])
  if (mode==='transform') {
    assert.deepEqual(expected.log.filter(row=>row[0]!=='map').slice(1),[
      ['transformed',11,4,true], ['rejected','TypeError'], ['rejected','RangeError'], ['resolved',true],
      ['./bad-transform.ts','TypeError',true,false], ['./bad-map.ts','TypeError',true,false],
      ['transform',13,true], ['transform',14,true]
    ])
    const maps=expected.log.filter(row=>row[0]==='map')
    assert.deepEqual(maps.map(row=>row.slice(1,4)),[
      ['first',false,'SyntaxError'],['last',false,'SyntaxError'],['shape',false,'Error'],['segment',false,'Error'],
      ['single',true,null],['discarded',true,null],['original',true,null],['external',true,null]
    ])
    assert.deepEqual(maps[4][4],['SyntaxError','SyntaxError'])
    assert.match(maps[5][4],/^chain-discarded\.ts:1:\d+/)
    assert.match(maps[6][4],/^original#1%20\.ts:1:1/)
    assert.match(maps[7][4],/^other\.ts:1:1/)
  }
  assert.deepEqual(await exercise(plasma,mode),expected)
  console.log(mode,'passed')
}
} finally {if(occupied)occupied.stop(true)}

// Run a native HTTP server outside the reference dependency tree, with
// just the three compiler peers available and automatic package downloads off.
async function standalone() {
  const root = mkdtempSync(join(tmpdir(),'plasma-bun-'))
  let runner
  try {
    mkdirSync(join(root,'node_modules'))
    for(const dep of ['typescript','magic-string','source-map-js']) {
      symlinkSync(join(here,'node_modules',dep),join(root,'node_modules',dep),'junction')
    }
    for (const name of ['bun-components.mjs','transform.mjs','hot-server.js','hot.js']) {
      copyFileSync(new URL('../src/'+name, import.meta.url), join(root,name))
    }
    const view = title => writeFileSync(join(root,'view.ts'),'export function View(){return () => '+JSON.stringify(title)+'}')
    view('Original')
    writeFileSync(join(root,'server.ts'),`
      import {View} from './view.ts'
      import {writeFileSync} from 'node:fs'
      import {emitServerReady} from '${runtime}'
      let found=false
      try {import.meta.resolve('remix');found=true} catch {}
      if(found)throw Error('Reference packages leaked into isolated app')
      const server = Bun.serve({hostname:'127.0.0.1',port:0,fetch:()=>new Response(View()())})
      writeFileSync('address',server.url.href)
      emitServerReady()
    `)
    runner = plasma.run('./server.ts',{cwd:root,transforms:['./bun-components.mjs'],browserHmrChannel:false})
    await deadline(runner.ready(),'standalone boot')
    const address=readFileSync(join(root,'address'),'utf8')
    const read=async()=>await (await fetch(address,{signal:AbortSignal.timeout(2000)})).text()
    assert.equal(await read(),'Original')
    view('Edited')
    for(let i=0;i<200 && runner.generation===0;i++)await Bun.sleep(25)
    await deadline(runner.ready(),'standalone update')
    assert.equal(runner.generation,1)
    assert.equal(await read(),'Edited')
  } finally {
    await runner?.close()
    rmSync(root,{recursive:true,force:true})
  }
}
if (selected('standalone')) {
  await standalone()
  console.log('isolated Bun.serve with a live component and no Remix runtime passed')
}
