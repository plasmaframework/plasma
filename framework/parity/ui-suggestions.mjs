import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {buildSync} from 'esbuild'
import ts from 'typescript'
import {chromium,firefox,webkit} from 'playwright'
import {here,local,uiOnly,pinned,pkg,host,requireAt} from './ui-fixture.mjs'

export {chromium,firefox,webkit}

export async function compareServer(name,scenario){
  async function render(cwd){
    const req=requireAt(cwd),component=host(cwd)
    const {renderToString}=req(component+'/server')
    const ui=req(pkg(cwd)+'/'+name)
    const {ssr}=scenario(req(component),ui)
    const result=[]
    for(const tree of ssr()){
      const errors=[],original=console.error
      try{
        console.error=error=>errors.push(String(error))
        const html=await renderToString(tree)
        result.push([html.replace(/\bs[a-f\d]{8}-/g,'scope-'),errors])
      }catch(error){result.push([String(error),errors])}
      finally{console.error=original}
    }
    return result
  }
  const expected=await render(pinned)
  const actual=await render(local)
  assert.equal(actual.length,expected.length)
  for(const [index,row] of expected.entries())assert.deepEqual(actual[index],row,name+' view '+index)
  return expected
}

export function declarations(name,program){
  const contract=JSON.parse(readFileSync(join(here,'export-contracts.json'),'utf8'))['@remix-run/ui/'+name]
  for(const cwd of [pinned,local,uiOnly]){
    const full=cwd!==uiOnly
    const {positive,negative}=program(full,cwd===pinned)
    const valid=[
      `import * as ui from '${pkg(cwd)}/${name}'`,
      ...(full?[`import type {Handle,MixInput} from '${host(cwd)}'`,'declare const h:Handle<{}>']:[]),
      ...positive
    ]
    const file=join(cwd,name+'.mts')
    writeFileSync(file,[...valid,...negative].join('\n'))
    const p=ts.createProgram([file],{strict:true,noEmit:true,types:[],target:ts.ScriptTarget.ESNext,
      module:ts.ModuleKind.NodeNext,skipLibCheck:cwd===pinned})
    const checker=p.getTypeChecker()
    const symbol=checker.getSymbolAtLocation(p.getSourceFile(file).statements[0].moduleSpecifier)
    const names=new Map(checker.getExportsOfModule(symbol).map(item=>[item.name,item]))
    for(const [key,[role]] of Object.entries(contract)){
      let member=names.get(key)
      assert.ok(member,key)
      if(member.flags&ts.SymbolFlags.Alias)member=checker.getAliasedSymbol(member)
      assert.equal(!!(member.flags&ts.SymbolFlags.Value),role!=='type',key)
      assert.equal(!!(member.flags&ts.SymbolFlags.Type),role!=='value',key)
    }
    const diagnostics=ts.getPreEmitDiagnostics(p).map(d=>{
      const reason=ts.flattenDiagnosticMessageText(d.messageText,' ')
      assert.equal(d.file?.fileName,file,reason)
      const line=d.file.getLineAndCharacterOfPosition(d.start).line
      assert.ok(line>=valid.length,valid[line]+' '+reason)
      return line-valid.length
    })
    assert.deepEqual(diagnostics,negative.map((_,i)=>i))
  }
}

function bundle(cwd,contents){
  return buildSync({absWorkingDir:cwd,bundle:true,write:false,format:'iife',platform:'browser',
    stdin:{resolveDir:cwd,contents}}).outputFiles[0].text
}

// Keep the UI-only install independent of the renderer and its module graph.
export async function installPage(page,cwd,name,source){
  const module=`import * as ui from '${pkg(cwd)}/${name}'`
  if(cwd===uiOnly)await page.addScriptTag({content:bundle(cwd,module+';globalThis.ui=ui')})
  const renderer=cwd===uiOnly?local:cwd
  await page.addScriptTag({content:bundle(renderer,`
    ${cwd===uiOnly?'const ui=globalThis.ui':module}
    import * as component from '${host(renderer)}'
    ${source}
  `)})
}
export async function compareBrowser(engine,name,scenario,standalone,check,example){
  const browser=await engine.launch()
  try{
    async function run(cwd){
      const page=await browser.newPage()
      const errors=[]
      page.on('pageerror',e=>errors.push(e.message))
      const direct=cwd===pinned?'':`globalThis.direct=()=> (${standalone})(ui)`
      await installPage(page,cwd,name,`
        globalThis.exercise=portalled=> (${scenario})(component,ui).interact(portalled)
        ${direct}
      `)
      const trace=[]
      for(const portalled of [false,true]){
        const result=await page.evaluate(portalled=>globalThis.exercise(portalled),portalled)
        trace.push(...result)
      }
      if(cwd!==pinned)check(await page.evaluate(()=>globalThis.direct()))
      await page.close()
      assert.deepEqual(errors,[])
      return trace
    }
    const reference=await run(pinned)
    for(const cwd of [local,uiOnly]){
      const actual=await run(cwd)
      assert.equal(actual.length,reference.length,engine.name()+' trace length')
      for(const [i,row] of reference.entries())assert.deepEqual(actual[i],row,engine.name()+' row '+i)
    }
    if(example){
      const page=await browser.newPage()
      await page.setContent('<main></main>')
      const code=readFileSync(join(here,name+'_example.mjs'),'utf8')
      await page.addScriptTag({content:bundle(local,code)})
      await example(page)
      await page.close()
    }
    return reference
  }finally{await browser.close()}
}
