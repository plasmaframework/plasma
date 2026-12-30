import assert from 'node:assert/strict'
import {test} from 'node:test'
import {join} from 'node:path'
import {Readable} from 'node:stream'
import {readFileSync,writeFileSync} from 'node:fs'
import {buildSync} from 'esbuild'
import {chromium,firefox,webkit} from 'playwright'
import ts from 'typescript'
import {pinned,local,here,requireAt} from './ui-fixture.mjs'

const base = dir=>dir===local?'plasma':'remix'
const load = (dir,id)=>requireAt(dir)(base(dir)+'/'+id)
const paths = ['multipart-parser','multipart-parser/node','multipart-parser/future',
  'form-data-parser','form-data-parser/future','middleware/form-data','middleware/form-data/future',
  'auth','middleware/auth']
const example = dir=>readFileSync(join(here,'upload_example.mjs'),'utf8').replaceAll("'plasma/","'"+base(dir)+"/")

test('installed uploads expose the correct classes and Node stream adapter',async()=>{
  for(const path of paths) assert.deepEqual(Object.keys(load(local,path)).sort(),Object.keys(load(pinned,path)).sort(),path)
  const bytes = Buffer.from('--abc\r\nContent-Disposition: form-data; name="song"\r\n\r\nMoon\r\n--abc--\r\n')
  for (const dir of [local,pinned]) {
    const web = load(dir,'multipart-parser')
    const node = load(dir,'multipart-parser/node')
    assert.equal(node.MultipartPart,web.MultipartPart)
    assert.equal(node.MaxFileSizeExceededError,web.MaxFileSizeExceededError)
    for (const suffix of ['', '/future']) {
      const forms = load(dir,'form-data-parser'+suffix)
      assert.equal(forms.FormDataParseError,load(dir,'middleware/form-data'+suffix).FormDataParseError)
      assert.equal(forms.MaxPartsExceededError,load(dir,'multipart-parser'+suffix).MaxPartsExceededError)
    }
    const parts = await Array.fromAsync(node.parseMultipartStream(Readable.from([bytes.subarray(0,6),bytes.subarray(6)]),{boundary:'abc'}))
    assert.deepEqual(parts.map(part=>[part.name,part.text]),[['song','Moon']])
    assert.throws(()=>[...node.parseMultipart(bytes,{boundary:'abc',maxParts:0})],web.MaxPartsExceededError)
  }
})

test('installed credentials use the router session and revoke the old ID only after successful verification',async()=>{
  for (const dir of [pinned,local]) {
    const provider = load(dir,'auth')
    const {Session,createSession} = load(dir,'session')
    const context = new (load(dir,'router').RequestContext)(new Request('https://site.test/'))
    const current = createSession('old')
    const login = provider.createCredentialsAuthProvider({parse:ctx=>ctx.get(Session)?.get('name'),
      verify:name=>name ? {name} : null})
    assert.throws(()=>provider.completeAuth(context),/Session/)
    context.set(Session,current)
    assert.equal(await provider.verifyCredentials(login,context),null)
    assert.equal(current.id,'old')
    current.set('name','Ada')
    assert.deepEqual(await provider.verifyCredentials(login,context),{name:'Ada'})
    assert.equal(provider.completeAuth(context),current)
    assert.notEqual(current.id,'old')
    assert.equal(current.deleteId,'old')
  }
})

async function exercise({linerNotes,buffered,future}) {
  const app = linerNotes(token=>token==='fixture'?{name:'Ada'}:null)
  function request(token,file) {
    const body = new FormData()
    body.append('language','en')
    if (file != null) body.append('notes',new Blob([file],{type:'text/plain'}),'notes.txt')
    return new Request('https://site.test/notes',{method:'POST',headers:{authorization:'Bearer '+token},body})
  }
  const rows = []
  for (const [token,file] of [['other','bad'],['fixture',null],['fixture','Café 🌏']]) {
    const response = await app.fetch(request(token,file))
    rows.push([response.status,await response.text()])
  }
  for (const api of [buffered,future]) {
    const form = await api.parseFormData(request('fixture','雪'),async upload=>upload.text())
    rows.push([...form])
    try {
      await api.parseFormData(request('fixture','雪'),{maxFileSize:2})
      throw Error('Expected file limit')
    } catch (error) {
      if (!(error instanceof api.MaxFileSizeExceededError)) throw error
      rows.push(error.message)
    }
  }
  return rows
}

function check(trace) {
  assert.deepEqual(trace.slice(0,3).map(row=>row[0]),[401,400,200])
  assert.deepEqual(JSON.parse(trace[2][1]),{author:'Ada',notes:'Café 🌏'})
  assert.deepEqual(trace[3],[['language','en'],['notes','雪']])
  assert.deepEqual(trace[5],trace[3])
}

test('installed uploads authorise before reading forms and enforce byte limits in Node',async()=>{
  async function compare(dir) {
    writeFileSync(join(dir,'app.mjs'),example(dir))
    return exercise({...requireAt(dir)('./app.mjs'),buffered:load(dir,'form-data-parser'),
      future:load(dir,'form-data-parser/future')})
  }
  const expected = await compare(pinned)
  check(expected)
  assert.deepEqual(await compare(local),expected)
})

for (const engine of [chromium,firefox,webkit])test(engine.name()+' installed uploads across both form readers',async()=>{
  const browser = await engine.launch()
  try {
    async function compare(dir) {
      const page = await browser.newPage()
      const code = example(dir)+"\nimport * as buffered from '"+base(dir)+"/form-data-parser'\n"+
        "import * as future from '"+base(dir)+"/form-data-parser/future'\n"+
        "globalThis.app={linerNotes,buffered,future}"
      const built = buildSync({stdin:{resolveDir:dir,contents:code},platform:'browser',write:false,bundle:true})
      await page.addScriptTag({content:built.outputFiles[0].text})
      return page.evaluate(exercise,await page.evaluateHandle(()=>globalThis.app))
    }
    const expected = await compare(pinned)
    check(expected)
    assert.deepEqual(await compare(local),expected)
  } finally { await browser.close() }
})

test('installed upload declarations distinguish Node bytes and live part access and infer credentials',()=>{
  for (const dir of [local,pinned]) {
    const path = join(dir,'uploads.mts')
    writeFileSync(path,`import {parseMultipart} from 'pkg/multipart-parser'
import {parseMultipartStream as parseNode} from 'pkg/multipart-parser/node'
import {parseMultipartRequest} from 'pkg/multipart-parser/future'
import {parseFormData} from 'pkg/form-data-parser'
import {parseFormData as stream} from 'pkg/form-data-parser/future'
import {formData} from 'pkg/middleware/form-data'
import {formData as live} from 'pkg/middleware/form-data/future'
import {auth,createBearerTokenAuthScheme} from 'pkg/middleware/auth'
import {createCredentialsAuthProvider} from 'pkg/auth'
import {Readable} from 'node:stream'
declare const req: Request
const login = createCredentialsAuthProvider({parse:ctx=>'key',verify:value=>value.length})
const check = auth({schemes:[createBearerTokenAuthScheme({verify:key=>key.length})]})
for (const field of parseMultipart(new Uint8Array(),{boundary:'a'})) { const text:string=field.text }
for await (const field of parseNode(Readable.from([]),{boundary:'a'})) { const text:string=field.text }
for await (const field of parseMultipartRequest(req)) { const text:string=await field.text() }
await parseFormData(req,part=>part.slice(0,3))
await stream(req,async part=>part.text())
formData({maxFiles:2})
live({uploadHandler:part=>part})
// @ts-expect-error parser needs a boundary
parseMultipart(new Uint8Array(),{})
// @ts-expect-error a Web stream is not a Node stream
parseNode(req.body!,{boundary:'a'})
// @ts-expect-error invalid option
formData({maxFiles:true})
// @ts-expect-error cannot return a number
stream(req,part=>4)
// @ts-expect-error token verifier required
createBearerTokenAuthScheme({})
// @ts-expect-error missing parse callback
createCredentialsAuthProvider({verify:()=>null})
`.replaceAll("'pkg/","'"+base(dir)+"/"))
    const programme = ts.createProgram([path],{module:ts.ModuleKind.NodeNext,target:ts.ScriptTarget.ESNext,
      strict:true,noEmit:true,skipLibCheck:true,typeRoots:[join(here,'node_modules/@types')],types:['node']})
    assert.deepEqual(ts.getPreEmitDiagnostics(programme).map(e=>ts.flattenDiagnosticMessageText(e.messageText,' ')),[],base(dir))
  }
})
