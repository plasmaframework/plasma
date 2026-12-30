// Run with Node or Bun. Each child uses a private workspace and a fresh
// module registry. Observations come from application code inside that child.
import assert from 'node:assert/strict'
import {copyFileSync,existsSync,mkdtempSync,mkdirSync,readFileSync,renameSync,rmSync,unlinkSync,writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import {join,dirname} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {setTimeout as pause} from 'node:timers/promises'

const bun=!!process.versions.bun
const engine=bun?'bun':'node'
const reference=await import('remix/'+engine+'-hmr')
const plasma=await import('../src/'+engine+'-hmr.mjs')
const start=bun?((api,entry,options)=>api.run(entry,options)):(await import('./hmr-reference.mjs')).start
const root=fileURLToPath(new URL('.',import.meta.url))
async function deadline(task,label){
  let timer
  try{return await Promise.race([task,new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(Error('Timed out waiting for '+label)),7500)
  })])}finally{clearTimeout(timer)}
}
// The child opens the file before writing its first line. Wait only for
// complete records while polling, then require every byte at final read.
function eventRows(text,polling=false){
  const end=text.lastIndexOf('\n')+1
  if(!polling)assert.ok(end===text.length&&end>0,'Incomplete child event log')
  return end===0?[]:text.slice(0,end-1).split('\n').map(s=>JSON.parse(s))
}
assert.deepEqual(eventRows('',true),[])
assert.deepEqual(eventRows('["one"]\n["tw',true),[['one']])
assert.throws(()=>eventRows('{bad}\n',true),SyntaxError)
assert.throws(()=>eventRows('["one"]\n["tw'),/Incomplete child event log/)
async function supervise(api,scenario,poll=true,standalone=false){
  const work=mkdtempSync(join(standalone?tmpdir():root,'.hmr-edges-'))
  const cwd=join(work,'app')
  const put=(name,text)=>{
    const file=join(cwd,name)
    mkdirSync(dirname(file),{recursive:true})
    writeFileSync(file,text)
  }
  const path=join(cwd,'events')
  const events=(polling=false)=>existsSync(path)?eventRows(readFileSync(path,'utf8'),polling):[]
  async function waitFor(name){
    const until=performance.now()+7500
    while(!events(true).some(event=>event[0]===name)){
      if(performance.now()>until){
        const provider=api===reference?'pinned':standalone?'standalone':'Plasma'
        throw Error(provider+' '+scenario.name+': missing '+name+' after '+JSON.stringify(events()))
      }
      await pause(20)
    }
  }
  const lib=standalone?pathToFileURL(join(cwd,'lib')+'/'):new URL('../src/',import.meta.url)
  const runtime=api===reference?'remix/'+engine+'-hmr/runtime':new URL(engine+'-hmr-runtime.mjs',lib).href
  const setup=[
    "import {emitServerReady,createBrowserHmrChannel} from '"+runtime+"'",
    "import {appendFileSync} from 'node:fs'",
    "import {resolve} from 'node:path'",
    "const report=(...args)=>appendFileSync('events',JSON.stringify(args)+'\\n')"
  ].join('\n')+'\n'
  // Node 24 supplies module bytes by default. Use the same preceding text
  // loader for installed comparisons and the untouched Node loader for
  // the standalone copy.
  put('text.mjs',[
    "import {registerHooks} from 'node:module'",
    "registerHooks({load(url,context,next){const value=next(url,context)",
    "  if(value.format!=='module'||typeof value.source==='string'||!value.source)return value",
    "  return {...value,source:new TextDecoder().decode(value.source)}",
    "}})"
  ].join('\n'))
  put('package.json','{"type":"module"}')
  let runner
  async function launch(options={}){
    // Drain native notifications from fixture creation before installing
    // either supervisor. Only subsequent edits belong in the comparison.
    if(!poll)await pause(400)
    runner=start(api,'./entry.mjs',{cwd,nodeArgs:standalone?[]:['--import','./text.mjs'],browserHmrChannel:'fetch',
      watch:{poll,pollInterval:35,ignore:['events']},...options})
    await deadline(runner.ready(),'first boot')
    return runner
  }
  try{
    if(standalone){
      // Copy the distribution files out of the reference tree. Neither
      // the child's project nor the loader can see the oracle packages.
      mkdirSync(lib)
      for(const file of ['node-hmr.mjs','hmr-boot.mjs','node-hmr-runtime.mjs','hmr-channel.mjs','module-lexer.js','hmr-parser.wasm.gz']){
        copyFileSync(new URL('../src/'+file,import.meta.url),new URL(file,lib))
      }
      for(const base of [join(cwd,'entry.mjs'),new URL('hmr-boot.mjs',lib)]){
        const require=createRequire(base)
        for(const name of ['oxc-parser','source-map-js','typescript','remix/node-hmr']){
          assert.throws(()=>require.resolve(name),{code:'MODULE_NOT_FOUND'})
        }
      }
      api=await import(new URL('node-hmr.mjs',lib))
    }
    return await scenario({put,setup,events,waitFor,launch,cwd})
  }
  finally{
    await runner?.close()
    rmSync(work,{recursive:true,force:true})
  }
}

if(process.argv.includes('--watcher')){
  await compareWatchers()
  process.exit(0)
}

// Compare what an application sees, including the source map retained by
// Node. The inline input represents an earlier transform in the loader chain.
async function sourceMaps({put,setup,launch,events}){
  const record='globalThis.locationOfError=new Error("trace").stack.split("\\n")[1]'
  const hot='import.meta.hot.accept()'
  const entry=hot+';'+record
  const plain={version:3,sources:['./src/album.ts'],names:['show'],mappings:'AAEIA',sourcesContent:['\n\n    show()']}
  const inline=(map,block=false)=>{
    const encoded=Buffer.from(typeof map==='string'?map:JSON.stringify(map)).toString('base64')
    const data='# sourceMappingURL=data:application/json;base64,'+encoded
    return '\n'+(block?'/*'+data+' */':'//'+data)+'  \n'
  }
  const fixtures={
    first:entry+'   \n\n',
    second:hot+'\r\n  '+record,
    line:entry+inline(plain),
    block:entry+inline(plain,true),
    sparse:hot+'\n\n  '+record+'\nexport const more=true'+inline({
      version:3,sourceRoot:'./app',sources:['./ignored.ts','views/../page.ts','other.ts'],
      sourcesContent:[null,'original page','forgotten'],names:['unused','view'],
      mappings:'A,CACA;;ACMEC;ADAA'
    }),
    indexed:hot+'\n'+record+inline({version:3,sections:[
      {offset:{line:0,column:0},map:{...plain,mappings:'AAAA;AACA'}},
      {offset:{line:1,column:0},map:{...plain,sources:['./other.ts']}}
    ]}),
    midline:hot+'\n'+record+inline({version:3,sections:[
      {offset:{line:0,column:1},map:{...plain,mappings:'AAAA;AAKC'}},
      {offset:{line:1,column:7},map:plain}
    ]}),
    late:entry+inline({...plain,mappings:'GAAA'}),
    empty:entry+inline({...plain,mappings:'A'}),
    noContent:entry+inline({version:3,names:[],sources:['script.ts'],mappings:'AAAA'}),
    invalidJson:entry+inline('{'),
    missing:entry+inline({}),
    version:entry+inline({...plain,version:4}),
    invalidDigit:entry+inline({...plain,mappings:'!'}),
    partial:entry+inline({...plain,mappings:'g'}),
    sourceOnly:entry+inline({...plain,mappings:'AA'}),
    noColumn:entry+inline({...plain,mappings:'AAA'}),
    badName:entry+inline({...plain,mappings:'AAAAC'}),
    badSource:entry+inline({...plain,mappings:'ACAA'}),
    badDelta:hot+'\n'+record+inline({...plain,mappings:'AAAA;AEAA'}),
    external:entry+inline({version:3,sections:[{offset:{line:0,column:0},url:'../script.map'}]}),
    badOffset:entry+inline({version:3,sections:[{offset:{line:0,column:-1},map:plain}]}),
    badOrder:entry+inline({version:3,sections:[{offset:{line:1,column:0},map:plain},{offset:{line:0,column:0},map:plain}]}),
    badDeclaration:'import.meta.hot.accept(null);'+record+inline('{'),
    ignored:record+inline('{'),
    nonTrailing:entry+inline('{')+'\nexport const more=true',
    charset:entry+inline(plain).replace(';base64,',';charset=utf-8;base64,')
  }
  const names=Object.keys(fixtures)
  for(const name of names)put(name+'.mjs',fixtures[name])
  put('entry.mjs',setup+[
    "import {findSourceMap} from 'node:module'",
    "import {fileURLToPath} from 'node:url'",
    "const base=new URL('./',import.meta.url)",
    "const clean=value=>value?.replaceAll(base.href,'<url>/').replaceAll(fileURLToPath(base),'<path>/').replaceAll('\\\\','/')",
    'for(const name of '+JSON.stringify(names)+'){',
    '  globalThis.locationOfError=null',
    '  const file=new URL(name+".mjs",base)',
    '  try{',
    '    await import(file.href)',
    '    const payload=findSourceMap(file.href)?.payload',
    '    if(payload){payload.sources=payload.sources.map(clean);if(payload.file)payload.file=clean(payload.file)}',
    '    report(name,clean(globalThis.locationOfError),payload??null)',
    '  }catch(error){report(name,clean(globalThis.locationOfError),error.name,clean(error.message))}',
    '}',
    'emitServerReady();setInterval(()=>{},10000)'
  ].join('\n'))
  await launch({nodeArgs:['--enable-source-maps','--import','./text.mjs']})
  const rows=events()
  assert.deepEqual(rows.map(row=>row[0]),names)
  return rows
}
async function recoverSourceMap({put,setup,launch,waitFor,events}){
  put('exit.mjs',[
    "import {appendFileSync} from 'node:fs'",
    "let problem",
    "process.on('uncaughtExceptionMonitor',error=>{problem=error.message})",
    "process.on('exit',code=>{if(code&&problem)appendFileSync('events',JSON.stringify(['failed',problem])+'\\n')})"
  ].join('\n'))
  const save=mappings=>{
    const data=Buffer.from(JSON.stringify({version:3,sources:['edited.ts'],names:[],mappings})).toString('base64')
    put('edit.mjs','void import.meta.hot;export const trace=new Error("edit").stack.split("\\n")[1].match(/edited\\.ts:\\d+:\\d+/)?.[0]'+
      '\n//# sourceMappingURL=data:application/json;base64,'+data)
  }
  put('entry.mjs',setup+[
    'import {trace} from "./edit.mjs"',
    'import.meta.hot.accept("./edit.mjs",next=>report("accepted",next.trace,trace))',
    'report("ready",trace);emitServerReady();setInterval(()=>{},10000)'
  ].join('\n'))
  save('!')
  const first=launch({nodeArgs:['--enable-source-maps','--import','./text.mjs','--import','./exit.mjs']})
  await Promise.race([waitFor('failed'),first.then(()=>assert.fail('started with a bad inline map'))])
  save('AAEA')
  const runner=await first
  const initial=runner.generation
  // The reference installs its first polling sample after server readiness.
  await pause(180)
  save('AAKI')
  await waitFor('accepted')
  await deadline(runner.ready(),'mapped hot revision')
  return [initial,runner.generation,events()]
}
if(!bun&&(process.argv.length===2||process.argv.includes('--maps'))){
  const expected=await supervise(reference,sourceMaps)
  const rows=Object.fromEntries(expected.map(([name,...parts])=>[name,parts]))
  assert.match(rows.first[0],/first\.mjs:1:\d+/)
  assert.match(rows.second[0],/second\.mjs:2:\d+/)
  assert.match(rows.line[0],/src\/album\.ts:3:\d+/)
  assert.deepEqual(rows.block,rows.line)
  assert.deepEqual(rows.sparse[1].names,['view'])
  assert.deepEqual(rows.sparse[1].sourcesContent,['original page',null])
  assert.match(rows.indexed[0],/other\.ts:3:5/)
  assert.match(rows.midline[0],/album\.ts:6:2/)
  assert.deepEqual(rows.late[1].sources,[])
  for(const key of ['invalidJson','missing','version','invalidDigit','partial','sourceOnly','noColumn','badName','badSource','badDelta','external','badOffset','badOrder','badDeclaration']){
    assert.equal(rows[key][0],null,key+' ran despite a rejected input')
    assert.match(rows[key][1],/Error$/,key)
  }
  assert.match(rows.badDeclaration[2],/accept\(\)/)
  assert.match(rows.ignored[0],/ignored\.mjs:1:/)
  for(const standalone of [false,true]){
    const actual=await supervise(plasma,sourceMaps,true,standalone)
    for(const [i,row] of expected.entries())assert.deepEqual(actual[i],row,(standalone?'standalone ':'installed ')+row[0])
  }
  console.log(engine,expected.length,'hot source maps, stack positions and transform errors')
  const recovery=await supervise(reference,recoverSourceMap)
  assert.deepEqual(recovery,[0,1,[['failed','Invalid base64 digit: !'],['ready','edited.ts:3:1'],['accepted','edited.ts:6:5','edited.ts:3:1']]])
  for(const standalone of [false,true]){
    assert.deepEqual(await supervise(plasma,recoverSourceMap,true,standalone),recovery)
  }
  console.log(engine,'repaired first boot and mapped follow-up with the original stack intact')
}
if(process.argv.includes('--maps'))process.exit(0)

const valid=[
  'import.meta.hot.accept()',
  'import.meta.hot.accept(undefined)',
  'import.meta.hot.accept(async function updated(){})',
  'import.meta.hot?.accept(next=>next)',
  'import.meta.hot.accept("./value.mjs")',
  'import.meta.hot.accept(["./value.mjs","./value.mjs"],()=>{})',
  'import.meta.hot.accept([])',
  'const hot=import.meta.hot;hot.accept(name)',
  'const value="import.meta.hot.accept(false)"',
  '/* import.meta.hot.accept(name) */'
]
const invalid=[
  'import.meta.hot.accept(null)',
  'import.meta.hot.accept(false)',
  'import.meta.hot.accept(name)',
  'import.meta.hot.accept(cb)',
  'import.meta.hot.accept("./"+name)',
  'import.meta.hot.accept(`./value.mjs`)',
  'import.meta.hot.accept(["./value.mjs",name])',
  'import.meta.hot.accept([,"./value.mjs"])',
  'import.meta.hot.accept([...items])',
  'import.meta.hot?.accept({})',
  'import.meta.hot.accept?.(42)',
  'if(false)import.meta.hot.accept(name)'
]
valid.push(
  'import.meta.hot /* one */ ?. /* two */ accept?.( /* empty */ )',
  'import.meta.hot.accept( /* first */ undefined /* last */ )',
  'import.meta.hot.accept(async next=>next)',
  'import.meta.hot.accept(更新=>更新)',
  'import.meta.hot.accept(undef\\u0069ned)',
  'import.meta.hot.accept(async function update({a=/[)]/}={}){return "text ) }"})',
  'import.meta.hot.accept(async ({value = /[)]/.test(")")},a=()=>0)=>value)',
  'import.meta.hot.accept(function* callback(){yield /[}]/.test("}")})',
  'import.meta.hot.accept(async function change(next){if(next){return {ok:true}}})',
  'import.meta.hot.accept(["./val\\x75e.mjs", /* tail */ ], cb)',
  'import.meta.hot.accept("./val\\u{75}e.mjs",cb)',
  'if(false)import.meta.hot["accept"](name)',
  'if(false)(import.meta.hot.accept)(name)',
  'if(false)(import.meta.hot).accept(name)',
  'if(false)new import.meta.hot.accept(name)',
  'if(false)new /* example */ import.meta.hot.accept(name)',
  'const r=/import.meta.hot.accept(name)/',
  'const s=`import.meta.hot.accept(name)`',
  'const {accept}=import.meta.hot; accept.call(import.meta.hot,name)',
  'const hot=import.meta.hot; if(false)hot.accept(false)'
)
invalid.push(
  'import.meta.hot.accept((cb))',
  'import.meta.hot.accept((()=>{}))',
  'import.meta.hot.accept(("./value.mjs"))',
  'import.meta.hot.accept(undefined || cb)',
  'import.meta.hot.accept(function get(){return cb}())',
  'import.meta.hot.accept(function get(){return cb}.bind(null))',
  'import.meta.hot.accept(function a(){} || function b(){})',
  'import.meta.hot.accept([name].slice())',
  'import.meta.hot.accept(["./value.mjs"] || [])',
  'import.meta.hot.accept(["./value.mjs",,])',
  'import.meta.hot.accept(...items)',
  '// new\nimport.meta.hot.accept(name)',
  'import.meta.hot /* comment */ .accept?.(/* head */ name,cb)',
  'const s=`inside ${import.meta.hot.accept(name)}`',
  'import.meta.hot.accept(()=>{import.meta.hot.accept(name)})',
  'if(false)import.meta.hot.\\u0061ccept(name)'
)
if(bun){
  valid.push(
    'function Construct(){new.target.hot.accept(17)}',
    'if(false)new /* constructor */ import /* note */ .meta.hot.accept(name)',
    'import.meta.Factory=class { value=17 }; if(new import.meta.Factory().value!==17)throw Error("wrong constructor")',
    'import.meta .hot.accept(name)',
    'if(false)import.meta?.hot.accept(name)',
    'if(false)import.meta.\\u0068ot.accept(name)'
  )
  invalid.push(
    'const guard="import.meta.hot"; if(false)import.meta .hot.accept(name)',
    '/* import.meta.hot */ if(false)import.meta?.hot.accept(name)'
  )
}
else{
  valid.push(
    'const obj={"__pro\\x74o__":null,["__proto__"]:1,[`__proto__`]:2};'+
      'if(Object.getPrototypeOf(obj)!==null||obj.__proto__!==2)throw Error("changed keys");import.meta.hot.accept()',
    'const obj={__proto__:null, "__pr\\u006fto__"(){return 1}};'+
      'if(obj.__proto__()!==1)throw Error("changed method");import.meta.hot.accept()',
    // Alternate real division operands with inert text in regular expressions.
    // Each generated block has a different syntactic context for the slash.
    'if(false){ const ratio={} /import.meta.hot.data/g } {} /import.meta.hot.accept(name)/.test("text");'.repeat(16),
    '{} /import.meta.hot.accept(name)/.test("text")',
    'if(false){ const ratio={} /import.meta.url/g } {} /import.meta.hot.accept(name)/.test("text")',
    'if(false){ const ratio={} /import.meta.hot.accept()/g } {} /import.meta.hot.accept(name)/.test("text")',
    '{} /import.meta.hot.accept(42)/.test("text"); if(false){ const ratio={} /import.meta.hot.accept(cb=>cb)/g }',
    'if(false){ const ratio={} /import.meta.hot.data/g } {} /import.meta.hot.accept(name)/.test("text");'+
      'function check(){ {} /import.meta.hot.accept(false)/.test("text") } check()',
    'function check(){ {} /* note */ /import.meta.hot.accept(name)/g.test("text") } check()',
    '{ const value=1 } /[import.meta.hot.accept(name)]/.test("text"); import.meta.hot.accept()',
    'function check(){ {} /import.meta.hot.accept(name)/.test("text") } import.meta.hot.accept()',
    'if(false)import.meta.hot.accept("./line\u2028break.mjs")',
    'const title="one\u2029two";import.meta.hot.accept()',
    'const title="first\u2028import.meta.hot.accept(name)";import.meta.hot.accept()',
    'const title="one\u2028two"; // note\u2029import.meta.hot.accept()',
    "const title='first\u2029import.meta.hot.accept(name)'; // next\u2028import.meta.hot.accept()",
    'const title="one\u2029two";import.meta.hot.accept(// dependency\u2028"./value.mjs")',
    'const title="one\u2028two"; // trailing backslash\\\u2028import.meta.hot.accept()'
  )
  invalid.push(
    'if(false){ const ratio={} /import.meta.hot.accept(name)/g }',
    'if(false){ const ratio={} /* note */ / import.meta.hot.accept(42) / divisor }',
    '{} /import.meta.hot.accept()/.test("text"); if(false){ const ratio={} /import.meta.hot.accept(name)/g }',
    '{} /import.meta.hot.accept(name)/.test("text"); import.meta.hot.accept(42)',
    '// single line\u2028if(false)import.meta.hot.accept(name)',
    '// single line\u2029if(false)import.meta.hot.accept(name)',
    'import.meta.hot.accept(// reason\u2028name)',
    'const title="one\u2028two"; // note\u2029if(false)import.meta.hot.accept(name)',
    'if(false)import.meta.hot.accept("./line\u2029break.mjs"); // next\u2028import.meta.hot.accept(42)',
    'const title="one\u2029two"; // note\u2028export {missing};import.meta.hot.accept(name)'
  )
}
async function declarations({put,setup,launch,events}){
  const rows=[...valid,...invalid]
  if(bun)rows.push('new import("./value.mjs")')
  else rows.push('const {accept}=import.meta.hot;accept(name)','import.meta.hot.accept(["broken"')
  put('value.mjs','export const value=1')
  for(const [i,source] of rows.entries()){
    put('case-'+i+'.mjs',[
      'const name="./value.mjs",cb=()=>{},items=[name]',
      'globalThis.executed=true',source
    ].join('\n'))
  }
  put('entry.mjs',setup+[
    'for(let i=0;i<'+rows.length+';i++){',
    '  globalThis.executed=false',
    '  try { await import("./case-"+i+".mjs");report(i,"ok",globalThis.executed) }',
    '  catch(error){report(i,error.name,error.message,globalThis.executed)}',
    '}',
    'emitServerReady();setInterval(()=>{},10000)'
  ].join('\n'))
  await launch()
  return events()
}
const expected=await supervise(reference,declarations)
assert.equal(expected.length,valid.length+invalid.length+(bun?1:2))
for(const row of expected.slice(0,valid.length))assert.deepEqual(row.slice(1),['ok',true])
for(const row of expected.slice(valid.length,valid.length+invalid.length)){
  assert.match(row[2],/can only accept a callback/)
  assert.equal(row[3],false)
}
const actual=await supervise(plasma,declarations)
if(bun){
  // Dynamic import is not a constructor. The TypeScript and OXC diagnostics
  // include different temporary paths and parser-specific descriptions.
  for(const rows of [expected,actual]){
    const [index,kind,message,ran]=rows.at(-1)
    assert.equal(index,valid.length+invalid.length)
    assert.equal(kind,'SyntaxError')
    assert.match(message,/case-\d+\.mjs: .+/)
    assert.equal(ran,false)
  }
  assert.deepEqual(actual.slice(0,-1),expected.slice(0,-1))
}else{
  assert.equal(expected.at(-2)[1],'TypeError')
  assert.equal(expected.at(-2)[3],true)
  assert.equal(expected.at(-1)[1],'SyntaxError')
  assert.equal(expected.at(-1)[3],false)
  assert.deepEqual(actual,expected)
  assert.deepEqual(await supervise(plasma,declarations,true,true),expected)
}
console.log(engine,expected.length,'accept declarations and pre-evaluation diagnostics')
if(!bun){
  // Resolution hooks see every declared path in source order, even when
  // callbacks never run. Keep duplicates until after import.meta.resolve.
  async function specifiers({put,setup,launch,events}){
    put('child.mjs',[
      'if(false) import.meta.hot.accept("./dep-first")',
      'if(false) import.meta.hot.accept(["./dep-repeat","./dep-repeat","./dep-雪"])',
      'if(false) import.meta.hot?.accept?.("./dep-\\ud800\\ufffd")',
      'if(false) import.meta.hot.accept("./dep-last")'
    ].join('\n'))
    put('entry.mjs',setup+[
      'import {registerHooks} from "node:module"',
      'registerHooks({resolve(spec,ctx,next){',
      '  if(spec.startsWith("./dep-"))report(spec)',
      '  return next(spec,ctx)',
      '}})',
      'await import("./child.mjs");emitServerReady();setInterval(()=>{},10000)'
    ].join('\n'))
    await launch()
    return events().flat()
  }
  const declared=await supervise(reference,specifiers)
  assert.deepEqual(declared,['./dep-first','./dep-repeat','./dep-repeat','./dep-雪','./dep-\ud800\ufffd','./dep-last'])
  assert.deepEqual(await supervise(plasma,specifiers),declared)
  assert.deepEqual(await supervise(plasma,specifiers,true,true),declared)
  console.log(engine,'ordered dependency declarations, repeated paths and UTF-16 escapes')
}
if(process.argv.includes('--declarations'))process.exit(0)

// A bad hot declaration can appear in a file that Node cannot parse.
// Compare module errors, dependency resolution and evaluation separately.
if(!bun){
  const invalidCall='import.meta.hot.accept(42);'
  // Each distinct duplicate used to consume another native parse. Even
  // generated files with many errors must preserve a later grammar error.
  const repeat=(n,make)=>Array.from({length:n},(_,index)=>make(index)).join('\n')
  const list=make=>Array.from({length:12},(_,i)=>make('name'+i)).join(',')
  const patterns=repeat(32,i=>'const pattern'+i+' = /part'+i+'(/gi;')
  // OXC defers character ranges and unmatched groups. Keep the opening
  // slash, class escapes, literal slashes and flags distinct in V8's probe.
  const classes=repeat(16,i=>'const range'+i+' = /part'+i+'[z-a]/gi;')
  const escapedClasses=repeat(12,i=>'const paths'+i+' = [/a'+i+'[/](/, /b'+i+'[\\]](/u];')
  // These expression starts previously required one parse per literal.
  // Include a division operator, postfix updates and compact multiplication.
  const arithmetic=['n + ', 'n - ', 'n * ', 'n*', 'n / ', 'n % ', 'n ^ ', '~', 'n << ',
    'n > ', 'await ', 'k in ', 'n instanceof ', 'n++ / b / g + ', 'n-- / b / g - ',
    'n + /* comment */ ', '/* generated */ n*', '/*/ overlap */ n**'].map(prefix=>
      repeat(12,i=>'const item'+i+' = '+prefix+'/item'+i+'(/gi;'))
  const expressions=[
    repeat(12,i=>'function check'+i+'(){ return /* gap */ /r'+i+'[/](/gi; }'),
    repeat(12,i=>'function fail'+i+'(){ throw /x'+i+'(/; }'),
    repeat(12,i=>'const arrow'+i+' = ()=> /a'+i+'(/g;'),
    repeat(12,i=>'function *items'+i+'(){ yield /y'+i+'(/gi; }'),
    repeat(12,i=>'const enabled'+i+' = ok && /m'+i+'(/gi;'),
    repeat(12,i=>'const test'+i+' = flag ? /q'+i+'(/u : null;'),
    repeat(12,i=>'const check'+i+' = !/n'+i+'(/i;'),
    repeat(12,i=>'const value'+i+' = /* comment */ /v'+i+'(/i;'),
    repeat(12,i=>'switch (x) {case /c'+i+'(/: break;}'),
    repeat(12,i=>'/z'+i+'(/g;'),
    ...arithmetic,
  ]
  // These distinct V8 diagnostics previously took nine parses even with
  // grouped duplicate variables, statements and expression literals.
  const combined='continue;with({}){};delete foo;const eval=1;let x;let x;'+
    'class A {constructor(){} constructor(){}} class B{method(){this.#missing}};'+
    'const p={__proto__:null,__proto__:{}}; const rx=/(/; function f(i,i){};'+
    'function q(x=1){"use strict";}'
  const escaped=combined+'const digit="\\6";'
  const controls=escaped+'break missing; continue 雪; break static; class {} class /* gap */ extends Object {}'
  const mixed='continue; with({}){}; delete target; new.target; super(); const octal=077; '+
    'const digit="\\6"; class C {constructor(){} constructor(){}}; const obj={__proto__:null,__proto__:{}};'
  const privateDelete='class C { #p; method(){ delete this.#p; } }'
  const privateReads='class Read { method(item){return #secret in item && item. /* key */ #secret} }'
  const classArgs='class View { field=arguments; static {arguments} }'
  const labels='continue /* note */ label; break /* first */ /* second */ \\u0061 /* end */;'
  const branch='if (ok) function one(){} else function two(){}'
  const branches=repeat(12,i=>'if (flag'+i+') function left'+i+'(){} else function right'+i+'(){}')
  const target='const target=new /* meta */ . /* property */ target;'
  const proto='const obj={"__pro\\x74o__" /* key */:1, /* key */ "__pr\\u006fto__":2};'
  const protoGroup='const obj={'+Array.from({length:24},(_,i)=>'"__pr\\u006fto__":'+i).join(',')+'};'
  const defaults=[
    'function draw(a, a = make()){}',
    'const draw=(a, a = ()=>1)=>{};',
    'function draw(a = (b)=>1, /* again */ a){}',
    'class View { draw({item: a}, [a] = getItems()){} }',
  ]
  const repeated=repeat(8,i=>'let slot'+i+'; let slot'+i+';')
  // A generated file can exhaust the table even with real, distinct names.
  // Include a separated pair and more than two marker tables of false hits.
  const prefix=repeat(16384,i=>'let prefix'+i+';')
  const distant='let slot0;\n'+prefix+'\nlet slot0;\n'+repeat(8,i=>'let value'+i+';let value'+i+';')
  const duplicates=[
    repeated, prefix+'\n'+repeated, distant,
    '/*'+'let hidden;'.repeat(32768)+'*/'+repeated,
    // Comment text must not displace real bindings from the marker table.
    '/*'+'let hidden;'.repeat(16384)+'*/'+repeat(8,i=>'let id'+i+'; let id'+i+';'),
    repeat(64,i=>'const value'+i+'=1; var value'+i+';'),
    repeat(12,i=>'let 雪'+i+'; let \\u96ea'+i+';'),
    repeat(12,i=>'label'+i+':label'+i+':while(false){}'),
    'class Example {'+repeat(16,i=>'#field'+i+'; #field'+i+';')+'}',
    repeat(12,i=>'function task'+i+'(){} function task'+i+'(){}'),
    repeat(12,i=>'class Widget'+i+' {} class Widget'+i+' {}'),
    repeat(12,i=>'function *gen'+i+'(){} function *gen'+i+'(){}'),
    repeat(12,i=>'let 𐐀'+i+';let 𐐀'+i+';'),
    repeat(12,i=>'try{}catch(/* note */ problem'+i+'){let problem'+i+';}'),
    repeat(12,i=>'const [...rest'+i+']=[];let rest'+i+';'),
    'let '+list(n=>n+', '+n)+';',
    'let ['+list(n=>n+', '+n)+']=[];',
    'const {'+list(n=>n+', other:'+n)+'}=value;',
    'import {'+list(n=>'a as '+n+', b as '+n)+'} from "./side-effect.mjs";',
    'const s="class snow {}"; /* let snow */ const regex=/[{}]/; '+
      repeat(12,i=>'let /* declaration */ snow'+i+';let snow'+i+';'),
    'import "./side-effect.mjs";'+repeat(12,i=>'let item'+i+';let item'+i+';')+
      'continue;with({}){};class Box{#x;#x;}const octal=077;',
  ]
  const syntax=[
    // A duplicate prototype can precede a later grammar error. In
    // particular an export named __proto__ must not be renamed with it.
    'const x={__proto__:1,__proto__:2}; export {a as __proto__,b as __proto__};',
    proto+' export {a as "__proto__",b as "__proto__"} from "./side-effect.mjs";',
    proto+' const bad={"__pr\\xG0to__":3};', proto+' const bad={__pr\\x6fto__:3};',
    proto+' const bad={["__proto__"]:};', proto+' const bad={`__proto__`:3};',
    proto+' const bad={[`${}`]:3};', protoGroup+' const broken=;',
    'const obj={"__pro\\x74o__":1,"__pr\\u006fto__":};',
    // Replacing a function declaration with an expression can make
    // invalid calls, generators or an extra semicolon look well-formed.
    'if (ok) function one(){}; else function two(){}',
    'if (ok) function one(){} +1; else function two(){}',
    'if (ok) function (){}', 'if (ok) function *gen(){}', 'if (ok) function one(){} else',
    'if (ok) function one(){} else function two(,name){}',
    'if (ok) function one(){} else function two(){ const broken=; }',
    branch+'()', branch+'.method()', branch+' else function extra(){}',
    'outer: function task(){}\n()', 'outer: function task(){}\n.method()',
    branch+' function missing() function next(){}', branches+' const broken=;',
    '{} /import.meta.hot.accept(42)/.test("text"); const broken=;',
    'const ratio={} / import.meta.hot.accept(name) / ;',
    privateDelete+' const bad=;',
    privateReads+' const bad=;', privateReads+' let #missing=1;',
    classArgs+' const broken=;', classArgs+' class C { field=arguments + ; }',
    labels+' const broken=;', labels+' break /* note */ while;', labels+' continue /* note */ if;',
    labels+' break /* note */ 42;', labels+' continue /* note */ label + 1;',
    target+' const broken=;', target+' const invalid=new .other;',
    ...defaults.map(source=>source+' const broken=;'),
    defaults[0]+' function wrong(b,b=make(,)){}',
    distant+' const broken=;',
    duplicates[0]+mixed+' const broken=;', mixed+' with({}){} else {}',
    duplicates[0]+' class C{constructor;} class D{constructor;}',
    duplicates[0]+' super;', duplicates[0]+' super?.method();', 'class C extends super {}',
    'with({}){} else {}', 'continue; with({}){} else {}',
    patterns+' const bad=/x/gg;', patterns+' const bad=/x/q;',
    patterns+' const bad=/x/uv;', patterns+' const bad=/unfinished;',
    patterns+' const broken=;', patterns+' const text="=/x/"; const other=;',
    classes+' const broken=;', classes+' const flags=/[a]/gg;',
    escapedClasses+' const flags=/[a]/uv;', escapedClasses+' const broken=/[a/;',
    ...expressions.map(source=>source+'\nconst broken=;'),
    expressions[0]+' const invalid=/r0[/](/gig;',
    expressions[2]+' const division = a / ;',
    arithmetic[0]+' const invalid = n++ / 2 + / ;',
    arithmetic[1]+' const invalid = n-- / 2 + / ;',
    arithmetic[3]+' const invalid = n * /bad/gg;',
    arithmetic[4]+' const invalid = n / /bad/uv;',
    arithmetic[4]+' const invalid = n /* gap */ / ;',
    arithmetic[5]+' const invalid = obj. /* gap */ in / ;',
    combined+' const bad=;',
    escaped+' const bad=;',
    controls+' const bad=;',
    'continue; break while;', 'continue; continue class;', 'continue; obj. /* gap */ break identifier;',
    'continue; break await;', 'continue; class extends {}', 'continue; class { method(){ const bad=; } }',
    ...['constructor;', '\\u0063onstructor;', '#constructor;', 'get constructor(){}'].map(field=>
      combined+' class Invalid { '+field+' }'),
    'class Bad {constructor(){} constructor(){} #constructor;}',
    ...duplicates.map(source=>source+'\nconst broken=;'),
    duplicates[0]+'\nexport const twice=1;export const twice=2;',
    duplicates[0]+'\nclass C { #constructor; }',
    duplicates[0]+'\nlet await=1;',
    'const busted = ;','let = ;','type X = string;', 'const flag: boolean = true;',
    'export default 1; export default 2;','return;','await;','throw;','void;',
    'const a = 123abc;','const a = #bad;','const a = (1 ?? 2 || 3);',
    'if () {}','const {bad}=;','const enum Mode { Red }',
    'import {value} from "missing" with { type: 1 };','const a = 5 ** -;',
    'class A { static{ throw;} }','() => {} ();','export const missing;',
    'import.meta.hot.accept(42, => {})',
    'export {default};', 'export {class as alias};',
    'export {"name" as alias};','export {missing,missing};',
    'export {missing};export const missing=;', 'export {x} with {type:"json"}',
    'export {x} garbage;', 'export { x as y, z as y }',
    'export {missing};\nconst broken = ;',
    'export {let as alias};\nconst broken=;',
    'export {a, null as n};', 'export {await as alias};',
    'export {\\u0063lass as alias};', 'export {x}; export {x as default}; export default 1',
    'export const {x};', 'export {x}\nwith {type:"json"}',
    'const re=/x/gg;', 'const re=/x/q;', 'const re=/unfinished;',
    'const x = {', 'if(true)class {}', 'class { bad = ; }',
    'const static = ;', 'let = ;const other=1;', 'const i=1; let i; const other=;',
    'const value=/(/; const other=;', 'continue; const other=;',
    'export const twice=1;export const twice=2;',
    'export {let as valid, static as invalid}', 'export {let as valid};export {await};',
    'class implements {}', 'function await(){}', 'async function task(await){}',
    'var await=1;', 'class C { #constructor; }', 'const n=012; const foo=;',
    'function f(x,x){ return = }', 'with({}){let other=;}', 'class C { #a; #a = ; }',
    // A local export cannot use a reserved binding even if a strict-mode
    // error on its declaration reaches V8 first. Re-exports differ below.
    'const static=1; export {static as s};', 'const private=1; export {private};',
    'let public=1; export {let as ok, public as no};',
    'const static=1; export {\\u0073tatic};', 'const \\u0073tatic=1; export {static};',
    'import "./side-effect.mjs"; const static=1; export {static as default};',
    'class /* x */ implements {}', 'class \\u0069mplements {}',
    'var \\u0061wait=1;', 'const \\u0063lass=2;', 'const \\u0073tatic=1; const broken=;',
    'const static=1; const s="\\u{110000}";',
    'async /* ignored */ function task(await){}', 'function task(await){};let await=2;',
    'function task(){await other()}', 'function task(x=async function(await){}){}',
    'function task(aw\\u{61}it=run()){};const broken=;',
    'class C { async method(await){} }', 'const obj={async method(await){}}',
    'function f(await){async function inner(await){}}',
    'const obj={method(await){}}; const await=0;',
    'const obj={method(await){}}; const broken=;',
    'function f(await){}; import {x as await} from "./side-effect.mjs";',
    'const broken=(await)=>1;', 'const task=(x=await)=>x;',
    'function f(await){}; class C { static { const await=1 } }',
  ]
  const rows=syntax.map(code=>[invalidCall+'\n'+code])
  rows.push(['const broken = ;\n'+invalidCall],['const a: = 2; '+invalidCall,'ts'],
    ['let a: number=; '+invalidCall,'mts'])
  // An ordinary valid hot declaration keeps the native missing export error.
  rows.push(['import.meta.hot.accept(); export {missing}'])
  const syntaxCount=rows.length
  rows.push([invalidCall],['import "./missing.mjs"; '+invalidCall],
    ['import "./side-effect.mjs"; '+invalidCall],['export * from "./side-effect.mjs"; '+invalidCall])
  const localLists=[
    'export {missing};',
    'export {missing as alias}',
    'export {α as β, γ as "other value",}',
    'export\u2028{\u2029α as\u3000β,\uFEFFγ}',
    'export {a as "line\u2028break"}',
    'export // local list\u2028{a}',
    'export {foo as class,bar as null};',
    'export {alias as "other key"}\nexport {missing as default};',
    'export {\\u0061 as first, b as default};',
    'export {unresolved}\nexport {other as also}',
    'const present=1; export /* lead */ {present, absent/**/as/**/entry};',
    'export {first,/* separator */ second /* tail */ , /* end */ };',
    'export {aliased as x}; export {a as y} from "./side-effect.mjs"',
    'export * from "./side-effect.mjs"; export {z}',
    'import "./side-effect.mjs"; export {z}',
    'export const {a,b}=source; export {z};',
    'export const {a,b}\n=source; export {z};',
    'export const {p:{a,b}}=source; export {a as q,z};',
    'const text="export //"; export {x};',
    'const text="export /*"; export {x};',
    'export default function f(){} export {f, z}',
    'export class C {} export {z as unresolved};',
    'const msg="export {stillThere}"; /* export {hidden} */ export {actual}',
    'export {} ; export const answer=42; export {answer as known};',
  ]
  for(const source of localLists)rows.push([source+'\n'+invalidCall])
  // The reference reports the malformed hot declaration before V8 checks
  // early errors. Exercise both orderings and retain those native errors
  // when the hot declaration is valid.
  const early=[
    proto, protoGroup, 'import "./side-effect.mjs";'+proto,
    'const obj={__pro\\u{74}o__:null,__pr\\u006fto__:{}};',
    "const obj={'\\_\\_proto__':1,'__pro\\x74o__':2};",
    'const obj={"__p\\\nroto__":null,[`__proto__`]:1,"__pr\\u006fto__":2};',
    'const text=`{"__proto__":1,"__proto__":2}`; /* {"__proto__":0} */'+proto,
    'const text=`${JSON.stringify({"__pro\\x74o__":1,"__pr\\u006fto__":2})}`;',
    branch, branches, 'if (ok) function yes(){} else retry();',
    'if (ok) function first(x=/[{}()]/){return `x${{a:2}.a}`} else function second(){}',
    'if (ready()) /* block */ function /* name */ first({a}=read()){'+
      branch+'} else if (b) function second(){} else { retry() }',
    'import {link} from "./side-effect.mjs"; export function main(){'+branch+'}',
    branch+' export {missing};', branch+' const callbacks={fn:function next(){}};',
    branch+' const callbacks={fn:function next(){}\n,order:1}; const other=ok?a:function fallback(){}\n.bind({});',
    'do function first(){} while (ok);', 'for await (const v of list) function perform(){}',
    'outer: function first(){}; const callbacks={fn:function next(){}};',
    'outer: function task(){}', 'outer: function task(){}\nconst x=1;',
    branch+' outer: function task(){}; const callbacks={fn:function next(){}\n()};',
    privateDelete,
    privateReads, 'function check(item){ return #secret in item }',
    classArgs, 'class View { static {arguments} }', 'class View { field=argu\\u006dents }',
    labels, 'break /* gap */ label', 'function check(){ continue /* gap */ label }',
    'continue /* line\n */ label;',
    'class Read { method(item){return item. /* key */ #secret} }',
    target, 'const target=new .target;', 'const target=new. target;',
    ...defaults,
    'class D { #雪; method(){ delete /* gap */ this.#雪; } }',
    combined, escaped, controls, ...expressions,
    'continue; class extends$good {} class extends雪 {} class extends\\u0061 {}',
    'continue; break missing; continue static; break yield; break 雪;',
    'class A{/*before*/ constructor(){} /*again*/ constructor(){}}',
    'class B{"constructor"(){} constructor(){}}',
    'class C{field=1\nconstructor(){} constructor(){}}',
    'class D{\\u0063onstructor(){} constructor(){}}',
    'import "./side-effect.mjs"; const ratio = obj. /* gap */ return / n / g;\n'+expressions[2],
    duplicates[0]+mixed+' const brokenPattern=/(/; function f(await){}',
    'super();new.target;continue;with({}){};delete unbound;',
    duplicates[0]+mixed, mixed,
    duplicates[0]+' export {missing as default};',
    duplicates[0]+' super.name; super[0]; super /* gap */ ();',
    patterns,patterns+'\nconst s="=/x/"; // =/y/gi',
    classes, escapedClasses,
    'import "./side-effect.mjs"; const text="=/[z-a]/"; /* =/a[/](/ */\n'+classes,
    patterns+'\n'+duplicates[0],
    ...duplicates,
    'class {}','class /* ignored */ extends Object {}','let i=1;let i=2;',
    'continue;','break;', 'const a=/(/;', 'class A { #field; #field; }',
    'const label=1; let label=2;', 'const 雪=1;const 雪=2;',
    'export {let};','export {let as alias};', 'export {let, absent as other};',
    'let static=42;', 'const private=1;', 'const let=2;', 'function f(arguments){}',
    'const eval=3;', 'function f(name,name){}', 'function f(){continue;}',
    'for(;;){break missing;}', 'continue unknown;', 'outer:{continue outer;}',
    'label:label:while(false){}', 'with({}){}', 'class C {method(x,x){}}',
    'class C{constructor(){} constructor(){}}', 'class C {foo(){return this.#missing}}',
    'const f=(x,x)=>x', 'const octal=077;', 'const decimal=08;', 'const digit="\\6";',
    'let v={__proto__:null,__proto__:{}};', 'let x=1; delete x;', 'if(true) function demo(){}',
    'new.target', 'super()', 'function f(x=1){"use strict";}', 'function fn(await){}',
    'let z;let z; let x;let x; let y;let y; let w;let w;','class let{}',
    'class /* ignored */ let extends Object{}', 'class l\\u0065t {}',
    'const \\u0073tatic=1;', 'let \\u{73}tatic=1;', 'const \\u0065val=1;',
    'const static=1; // class\nlet x=2;', 'const static=1; /* let \\u{110000} */',
    'let \\u006cet=1;', 'function f(\\u0069nterface){}',
    'const static=1; export {static as s} from "./side-effect.mjs";',
    'const eval=1; export {eval as default}; export * from "./side-effect.mjs";',
    'function /* x */ f(aw\\u0061it){}', 'function f(x=run(),await=other()){}',
    'function f(await){return await}', 'function f(){const await=1;return await;}',
    'function f(await){} function g(await){}', 'async\nfunction f(await){}',
    'const obj={method(await){return await}}', 'class C {#method(await){return await}}',
    'class C {set label(await){this.labelValue=await}}',
    'const obj={["complex"](/* key */ aw\\u0061it){return await}}',
    'function f(x=()=>await,await){}', 'function f(await,x=()=>{}){}',
    'function f(inner=function(await){}){}',
    'function f(await){function inner(){return await}}',
    'function f(await){if (ok) {return await}}',
    'function f(){const await=1;if(ok){use(await)}}',
    'function f(await){return () => await}',
    'const obj={method(await){return "}" + await + "/*"}}',
    'import "./side-effect.mjs"; export class C {method(await){return await}}',
    'export function task(await){};await run();',
  ]
  for(const source of early){
    rows.push([invalidCall+'\n'+source], [source+'\n'+invalidCall])
  }
  rows.push(['import "./side-effect.mjs"; const label=1; const label=2;\n'+invalidCall])
  const earlyEnd=rows.length
  for(const source of early)rows.push(['import.meta.hot.accept();\n'+source])

  async function diagnostics({put,setup,launch,events}){
    const files=rows.map(([code,ext='mjs'],index)=>{
      const name='case-'+index+'.'+ext
      put(name,'globalThis.executed=true;\n'+code)
      return './'+name
    })
    put('side-effect.mjs','globalThis.executed=true')
    put('entry.mjs',setup+[
      "import {registerHooks} from 'node:module'",
      "registerHooks({resolve(spec,context,next){",
      "  if(spec==='./side-effect.mjs')report('unexpected dependency resolution')",
      "  return next(spec,context)",
      "}})",
      'for(const file of '+JSON.stringify(files)+'){',
      '  globalThis.executed=false',
      '  try{await import(file);report(file,"ok")}',
      '  catch(error){report(file,error.name,error.code,error.message,globalThis.executed)}',
      '}',
      'emitServerReady();setInterval(()=>{},10000)'
    ].join('\n'))
    await launch()
    return events()
  }
  const pinned=await supervise(reference,diagnostics)
  assert.equal(pinned.length,rows.length)
  for(const [index,[file,name,code,message,ran]] of pinned.entries()){
    assert.equal(ran,false,file)
    if(index<syntaxCount||index>=earlyEnd){
      assert.equal(name,'SyntaxError',file)
      if(!file.endsWith('.mjs'))assert.equal(code,'ERR_INVALID_TYPESCRIPT_SYNTAX',file)
    }else{
      assert.equal(name,'TypeError',file)
      assert.match(message,/can only accept a callback/)
    }
  }
  assert.deepEqual(await supervise(plasma,diagnostics),pinned)
  const bare=await supervise(plasma,diagnostics,true,true)
  assert.deepEqual(bare,pinned)
  console.log(engine,rows.length,'diagnostics matched including early errors')

  // The error listener belongs to the preload. An invalid entry cannot
  // report readiness or errors itself. Read the runtime only after boot.
  for(const [broken,kind] of [['const broken = ;','SyntaxError'],['class {}','TypeError'],['','TypeError']]){
    async function entryDiagnostic({put,setup,launch,events}){
      put('record.mjs',setup+'export {emitServerReady,report}')
      put('catch.mjs',[
        'process.once("uncaughtException",async error=>{',
        '  const {emitServerReady,report}=await import("./record.mjs")',
        '  report("entry",error.name,error.message);emitServerReady();setInterval(()=>{},10000)',
        '})'
      ].join('\n'))
      put('side-effect.mjs',setup+'report("dependency evaluated")')
      put('entry.mjs','#!/usr/bin/env node'+(broken==='class {}'?' class {}':'')+'\r'+setup+[
        'import "./side-effect.mjs"',
        'report("entry evaluated")',
        'import.meta.hot.accept(42)',
        broken
      ].join('\n'))
      await launch({nodeArgs:['--import','./text.mjs','--import','./catch.mjs']})
      return events()
    }
    const result=await supervise(reference,entryDiagnostic)
    assert.equal(result.length,1)
    assert.deepEqual(result[0].slice(0,2),['entry',kind])
    assert.deepEqual(await supervise(plasma,entryDiagnostic),result)
    assert.deepEqual(await supervise(plasma,entryDiagnostic,true,true),result)
  }
  console.log(engine,'syntax and declaration failures prevented entry and dependency execution')
}

if(process.argv.includes('--diagnostics'))process.exit(0)

async function alias({put,setup,launch,events,waitFor}){
  const entry=n=>setup+[
    'export const version='+n,
    'const hot=import.meta.hot',
    'hot.accept(next=>report("alias "+next.version))',
    'report("boot "+version);emitServerReady();setInterval(()=>{},10000)'
  ].join('\n')
  put('entry.mjs',entry(1))
  const runner=await launch()
  put('entry.mjs',entry(20))
  await waitFor('boot 20')
  await deadline(runner.ready(),'restart after an aliased accept')
  return {events:events(),generation:runner.generation}
}
const aliased=await supervise(reference,alias)
assert.deepEqual(aliased.events,[['boot 1'],['boot 20']])
assert.deepEqual(await supervise(plasma,alias),aliased)
if(!bun)assert.deepEqual(await supervise(plasma,alias,true,true),aliased)
console.log(engine,'aliased API calls do not establish a boundary')

async function liveDeclarations({put,setup,launch,events,waitFor}){
  const entry=level=>setup+[
    "import {value} from './value.mjs'",
    'export const level='+level,
    'import.meta.hot /* edge */ ?.accept?.(["./val\\x75e.mjs", "./value.mjs",],',
    '  ([first,second]) => report("dependency "+first.value,second.value))',
    'import.meta.hot.accept(async function changed(next) { report("self "+next.level) })',
    'if(!import.meta.hot.data.running){',
    '  import.meta.hot.data.running=true',
    '  report("boot",level,value);setInterval(()=>{},10000)',
    '}',
    'emitServerReady()'
  ].join('\n')
  put('value.mjs','export const value=1')
  put('entry.mjs',entry(1))
  const runner=await launch(),generations=[runner.generation]
  for(const [file,text,name] of [
    ['value.mjs','export const value=2','dependency 2'],
    ['entry.mjs',entry(3),'self 3']
  ]){
    put(file,text)
    await waitFor(name)
    await deadline(runner.ready(),name)
    generations.push(runner.generation)
  }
  return {events:events(),generations}
}
const live=await supervise(reference,liveDeclarations)
assert.deepEqual(live.events,[['boot',1,1],['dependency 2',2],['self 3']])
assert.deepEqual(await supervise(plasma,liveDeclarations),live)
if(!bun)assert.deepEqual(await supervise(plasma,liveDeclarations,true,true),live)
console.log(engine,'dependency arrays, self updates and persistent data')

// Use the same local JSX factory for managed and native modules. Loading a
// React runtime here would add a second dependency graph to the comparison.
const jsxConfig=JSON.stringify({compilerOptions:{jsx:'react',jsxFactory:'Array.of'}})
async function formats({put,setup,launch,events}){
  put('tsconfig.json',jsxConfig)
  const files={
    'neutral/late.js':'void 1; "use strict";',
    'neutral/escaped.js':'"use\\x20strict";',
    'neutral/directive.js':'"application"; "use strict";',
    'modern/destructure.js':'const {module:local}=Object.create(null); void local',
    'modern/deep.js':'const {api:{exports:local}}= {api:{}}; void local',
    'modern/label.js':'module: {break module}',
    'modern/jump.js':'exports:while(false){continue exports}',
    'modern/hoist.js':'if(false){var module}; void module',
    'modern/live-binding.js':'if(false){let module}; void module',
    'modern/computed.js':'class Card { [this](){} }',
    'modern/object-method.js':'const methods={ [this](){} }; void methods',
    'modern/self-method.js':'class Card { title(){return this} }',
    'modern/zero-bigint.js':'if(0n){module.exports=1}',
    'modern/nonzero.js':'1n || (module.exports=1)',
    'modern/regexp.js':'if(/x/){}else module.exports=1',
    'modern/regex-or.js':'/x/ || (module.exports=1)',
    'modern/zero.js':'0n ?? module.exports',
    'modern/live.js':'0n || void module.exports',
    'modern/typequery.ts':'type T = typeof module',
    'modern/interface.ts':'interface T{factory:typeof module.exports}',
    'modern/typename.ts':'type T = module.Name',
    'neutral/directory.ts':'declare const x: typeof __dirname',
    'legacy/import-equals.ts':'import type Foo=require("./unknown")',
    'legacy/dead-await.js':'if(false) await 1;',
    'legacy/dead-meta.js':'if(false) void import.meta.url',
    'modern/escaped-binding.js':'void m\\u006fdule',
    'modern/namespaced.ts':'namespace module {type Q=number}; void module',
    'modern/ambient.ts':'declare namespace module {type Q=number}; void module',
    'modern/declared.ts':'declare const module:any;void module',
    'modern/type-context.ts':'type T = typeof this',
    'modern/type-field.ts':'class Card { body!:typeof module }',
    'modern/heritage.ts':'function define(){ return class Derived extends module.Card<string> {} }',
    'modern/heritage.js':'function define(){ return class Derived extends exports.Card {} }',
    'modern/heritage-this.js':'class Derived extends (this?.Card || Object) {}',
    'modern/implements.ts':'class Derived implements module.Card {}',
    'modern/extends-interface.ts':'interface Derived extends module.Card {}',
    'modern/shadowed-base.ts':'function define(module:any){return class Derived extends module.Card<string> {}}',
    'modern/value-instantiation.ts':'function make(){return module.get<number>}',
    'modern/type-property.ts':'type T = { [module.key]: string }',
    'modern/type-method.ts':'type T = { [exports.name](): string }',
    'modern/type-nested.ts':'type T = { inner:{ [module.name]:number } }',
    'modern/type-shadowed.ts':'const module={key:"x"}; type T = { [module.key]: string }',
    'modern/ambient-exports.ts':'declare module "theme" { export = Object }',
    'modern/ambient-value.ts':'declare module "theme" { export = module }',
    'modern/ambient-import.ts':'declare module "theme" { import Style = require("theme2") }',
    'modern/jsx-tag.tsx':'function card(){return <module/>}',
    'legacy/async-loop.ts':'if (false) for await(const row of []) void row',
    'legacy/active-loop.ts':'for await(const row of []) void row',
    'neutral/typed-key.ts':'type Query = { [__filename]: string }',
    'neutral/jsx-attribute.tsx':'function card(){return <span __dirname/>}',
    'modern/parameter.ts':'class Card { method(context:typeof this){ return context } }',
    'modern/local.ts':'const module=1; type T=typeof module; void module',
    'modern/hex-zero.js':'if(0x000n){void module}',
    'legacy/nested/plain.js':'void 1',
    'legacy/esm.js':'export const n=1',
    'legacy/esm-event.ts':'void import.meta.url',
    'legacy/override.mjs':'void 1',
    'modern/nested/plain.js':'void 1',
    'modern/common.js':'module.exports={title:"Tea"}',
    'modern/access.js':'void module.exports',
    'modern/shadowed.js':'function x(module){return module.exports} x({exports:1})',
    'modern/dead.js':'if(false)module.exports=1',
    'modern/context.js':'void this',
    'modern/arrow.js':'const x=()=>this; x()',
    'modern/class.js':'class Card { title=this } new Card()',
    'modern/async.mjs':'await Promise.resolve(); void typeof module',
    'neutral/local.js':'const __filename="here";void __filename',
    'neutral/global.js':'void __filename',
    'neutral/require.js':'void typeof require',
    'neutral/strict.js':'"use strict"',
    'neutral/object.ts':'const row={module:1};void row.module',
    'neutral/override.cjs':'module.exports=1',
  }
  for(const [dir,type] of [['legacy','commonjs'],['modern','module'],['neutral',undefined]]){
    put('formats/'+dir+'/package.json',JSON.stringify({type}))
  }
  for(const [name,body] of Object.entries(files))put('formats/'+name,body+';globalThis.loaded=true')
  put('identify.mjs',[
    'export default function(source,{moduleUrl}){',
    '  if(moduleUrl.includes("/formats/"))return {code:source+";globalThis.instrumented=true"}',
    '}'
  ].join('\n'))
  put('entry.mjs',setup+[
    'for(const name of '+JSON.stringify(Object.keys(files))+'){',
    '  globalThis.loaded=globalThis.instrumented=false',
    '  await import("./formats/"+name)',
    '  report(name,globalThis.loaded,globalThis.instrumented)',
    '}',
    'emitServerReady();setInterval(()=>{},10000)'
  ].join('\n'))
  await launch({transforms:['./identify.mjs']})
  return events()
}
if(bun){
  const layouts=await supervise(reference,formats)
  assert.ok(layouts.every(([,loaded])=>loaded))
  assert.ok(layouts.some(([, ,managed])=>managed)&&layouts.some(([, ,managed])=>!managed))
  assert.deepEqual(await supervise(plasma,formats),layouts)
  console.log(engine,layouts.length,'package type and mixed module layouts')
  // Failure of an ES transform must prevent application evaluation.
  // Native files in the same package bypass that transform.
  async function rejectedFormats({put,setup,launch,events}){
    put('tsconfig.json',jsxConfig)
    put('guarded/neutral/package.json','{}')
    put('guarded/neutral/chain.tsx','function card(){return <require.Nested.Item/>};globalThis.loaded=true')
    put('guarded/component.tsx','function card(){return <exports.Card/>};globalThis.loaded=true')
    put('guarded/content.tsx','const card=<div>{module}</div>;globalThis.loaded=Boolean(card[2])')
    put('guarded/key.ts','type Member = { [module.id]: string };globalThis.loaded=true')
    put('guarded/class.ts','function build(){return class Derived extends module.Card<string> {}};globalThis.loaded=true')
    put('guarded/label.js','module: {break module};globalThis.loaded=true')
    put('guarded/native.js','module.exports=1;globalThis.loaded=true')
    put('guarded/query.ts','type T=typeof module;globalThis.loaded=true')
    put('guard.mjs',[
      'export default function(source,{moduleUrl}){',
      '  if(moduleUrl.includes("/guarded/"))throw Error("rejected format transform")',
      '}'
    ].join('\n'))
    put('entry.mjs',setup+[
      'for(const name of ["label.js","native.js","query.ts","component.tsx","content.tsx","neutral/chain.tsx","key.ts","class.ts"]){',
      '  globalThis.loaded=false',
      '  try {await import("./guarded/"+name);report(name,globalThis.loaded,null)}',
      '  catch(error){report(name,globalThis.loaded,error.message)}',
      '}',
      'emitServerReady();setInterval(()=>{},10000)'
    ].join('\n'))
    await launch({transforms:['./guard.mjs']})
    return events()
  }
  const guarded=await supervise(reference,rejectedFormats)
  assert.deepEqual(guarded,[['label.js',false,'rejected format transform'],['native.js',true,null],['query.ts',true,null],
    ['component.tsx',false,'rejected format transform'],['content.tsx',true,null],
    ['neutral/chain.tsx',false,'rejected format transform'],['key.ts',true,null],['class.ts',true,null]])
  assert.deepEqual(await supervise(plasma,rejectedFormats),guarded)
  console.log(engine,'rejected mixed-package transform and native bypass')
}

async function metadata({put,setup,launch,events,waitFor}){
  const pkg='../node_modules/edge-colours/'
  const manifest=target=>JSON.stringify({name:'edge-colours',type:'module',
    exports:{[engine+'-hmr']:'./'+target+'.mjs',default:'./production.mjs'}})
  const entry=version=>setup+[
    "import {colour} from 'edge-colours'",
    "import.meta.hot.accept('edge-colours',next=>report('accept '+next.colour))",
    "const channel=await createBrowserHmrChannel()",
    "channel.onFileEvents(rows=>{report('metadata',rows.map(row=>row.event));return []})",
    "channel.updateWatchedFiles({add:[resolve('"+pkg+"package.json')],remove:[]})",
    "report('boot "+version+"',colour)",
    "emitServerReady();setInterval(()=>{},10000)"
  ].join('\n')
  put(pkg+'package.json',manifest('first'))
  put(pkg+'first.mjs','export const colour="red"')
  put(pkg+'second.mjs','export const colour="orange"')
  put(pkg+'production.mjs','export const colour="production"')
  put('entry.mjs',entry(1))
  const runner=await launch(),generations=[runner.generation]
  const checkpoint=async name=>{
    await waitFor(name)
    await deadline(runner.ready(),name)
    generations.push(runner.generation)
  }
  put(pkg+'first.mjs','export const colour="green"')
  await checkpoint('accept green')
  put(pkg+'package.json',manifest('second'))
  await checkpoint('metadata')
  put('entry.mjs',entry(2))
  await checkpoint('boot 2')
  put(pkg+'first.mjs','export const colour="detached"')
  put(pkg+'second.mjs','export const colour="blue"')
  await checkpoint('accept blue')
  return {events:events(),generations}
}
const resolution=await supervise(reference,metadata)
assert.deepEqual(resolution.events,[['boot 1','red'],['accept green'],['metadata',['change']],['boot 2','orange'],['accept blue']])
assert.deepEqual(await supervise(plasma,metadata),resolution)
console.log(engine,'external workspace package, metadata, conditional exports and detachment')

async function watcher({put,setup,launch,events,waitFor,cwd}){
  const file='browser/palette.css',path=join(cwd,file)
  put('browser/initial.css','')
  put('entry.mjs',setup+[
    "const channel=await createBrowserHmrChannel()",
    "const filePath=resolve('"+file+"')",
    "let index=0",
    "channel.onFileEvents(rows=>{",
    "  report('event '+(++index),rows.map(row=>[row.event,row.filePath===filePath]))",
    "  if(index===3)channel.updateWatchedFiles({add:[],remove:[filePath]})",
    "  return []",
    "})",
    "channel.updateWatchedFiles({add:[filePath],remove:[]})",
    "emitServerReady();setInterval(()=>{},10000)"
  ].join('\n'))
  const runner=await launch()
  await pause(100)
  put(file,'i{color:red}')
  await waitFor('event 1')
  put('browser/.swap','i{color:green}')
  renameSync(join(cwd,'browser/.swap'),path)
  await waitFor('event 2')
  unlinkSync(path)
  await waitFor('event 3')
  await deadline(runner.ready(),'watch unsubscribe')
  put(file,'i{color:blue}')
  await pause(240)
  return {events:events(),generation:runner.generation}
}
async function compareWatchers(){
  for(const poll of [true,false]){
    const watched=await supervise(reference,watcher,poll)
    assert.deepEqual(watched.events,['add','change','unlink'].map((event,i)=>['event '+(i+1),[[event,true]]]))
    assert.deepEqual(await supervise(plasma,watcher,poll),watched)
    console.log(engine,poll?'polling':'native','create, atomic save, unlink and unsubscribe')
  }
}
await compareWatchers()
