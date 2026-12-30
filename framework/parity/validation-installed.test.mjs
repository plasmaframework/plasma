import assert from 'node:assert/strict'
import {before,test} from 'node:test'
import {join} from 'node:path'
import {readFileSync,writeFileSync} from 'node:fs'
import {buildSync} from 'esbuild'
import {chromium,firefox,webkit} from 'playwright'
import ts from 'typescript'
import {pinned,local,here,requireAt} from './ui-fixture.mjs'
import tar from './tar.json' with {type:'json'}

const source = Buffer.from(tar.archives.find(([name])=>name==='cut 1024')[1],'base64')
const base = dir=>dir===local?'plasma':'remix'
before(()=>{
  for (const dir of [pinned,local]) {
    for (const module of ['archive','s3','schema']) {
      const file = module+'_example.mjs'
      writeFileSync(join(dir,file),readFileSync(join(here,file),'utf8').replaceAll("'plasma/","'"+base(dir)+"/"))
    }
  }
})

test('installed validation modules read a signed object, keep signature headers private and reject corrupt archives',async()=>{
  const paths = ['data-schema','data-schema/checks','data-schema/lazy','data-schema/experimental','data-schema/coerce',
    'data-schema/form-data','data-schema/experimental/form','tar-parser','file-storage/s3']
  for(const name of paths) assert.deepEqual(Object.keys(requireAt(local)('plasma/'+name)).sort(),
    Object.keys(requireAt(pinned)('remix/'+name)).sort(),name)
  async function run(dir) {
    const load = requireAt(dir)
    const {catalogue} = load('./s3_example.mjs')
    const {TarParseError} = load(base(dir)+'/tar-parser')
    const calls = []
    const get = catalogue({endpoint:'https://objects.test',bucket:'albums',region:'us-east-1',
      accessKeyId:'test-id',secretAccessKey:'private',fetch(request) {
        calls.push([request.method,request.url])
        assert.match(request.headers.get('authorization'),/^AWS4-HMAC-SHA256 Credential=test-id\//)
        assert.doesNotMatch(request.url,/test-id|private/)
        return new Response([source,null,source.subarray(0,17),source.subarray(0,513)][calls.length-1],{status:calls.length===2?404:200})
      }})
    const list = await get('café/archive.tar')
    assert.equal(await get('absent'),null)
    // A partial first header is ignored. An incomplete declared body is an error.
    assert.deepEqual(await get('short-header'),[])
    await assert.rejects(get('truncated'),TarParseError)
    return {calls,list}
  }
  const expected = await run(pinned)
  assert.equal(expected.list[0].name,'x')
  assert.deepEqual(await run(local),expected)
})

function trace(readEdition) {
  const data = new FormData()
  const result = [readEdition(data)]
  for(const [name,value] of [['title','Été'],['year','2026'],['genre','Pop'],['genre','Soul'],['published','on']]){
    data.append(name,value)
  }
  result.push(readEdition(data))
  data.set('year','1899')
  data.append('genre','X')
  result.push(readEdition(data))
  return result
}

function check(rows) {
  assert.equal(rows[0].success,false)
  assert.deepEqual(rows[1],{success:true,value:{title:'Été',year:2026,genres:['Pop','Soul'],published:true}})
  assert.deepEqual(rows[2].issues.map(issue=>issue.path),[['year'],['genres',2]])
}

test('installed validation maps repeated controls to indexed fields in Node',()=>{
  const expected = trace(requireAt(pinned)('./schema_example.mjs').readEdition)
  check(expected)
  assert.deepEqual(trace(requireAt(local)('./schema_example.mjs').readEdition),expected)
})

for(const engine of [chromium,firefox,webkit])test(engine.name()+' installed validation reads native FormData and streamed archives',async()=>{
  const browser = await engine.launch()
  try {
    async function run(dir) {
      const page = await browser.newPage()
      const contents = "import {readEdition} from './schema_example.mjs'\n"+
        "import {inspectArchive} from './archive_example.mjs'\n"+
        "globalThis.exercise=async bytes=>[("+trace.toString()+")(readEdition),await inspectArchive(new Blob([new Uint8Array(bytes)]).stream())]"
      const built = buildSync({stdin:{contents,resolveDir:dir},platform:'browser',write:false,bundle:true})
      await page.addScriptTag({content:built.outputFiles[0].text})
      return page.evaluate(bytes=>globalThis.exercise(bytes),Array.from(source))
    }
    const expected = await run(pinned)
    check(expected[0])
    assert.equal(expected[1][0].name,'x')
    assert.deepEqual(await run(local),expected)
  } finally { await browser.close() }
})

test('installed validation infers numeric fields and checks overloads and invalid options',()=>{
  for (const dir of [local,pinned]) {
    const file = join(dir,'validation.mts')
    writeFileSync(file,`import {parse,string,number} from 'pkg/data-schema'
import {min} from 'pkg/data-schema/checks'
import * as convert from 'pkg/data-schema/coerce'
import {getSchemaMetadata} from 'pkg/data-schema/experimental'
import {lazy} from 'pkg/data-schema/lazy'
import {field} from 'pkg/data-schema/form-data'
import * as form from 'pkg/data-schema/experimental/form'
import {parseTar} from 'pkg/tar-parser'
import {createS3FileStorage} from 'pkg/file-storage/s3'
const year = lazy(()=>convert.number().pipe(min(1000)))
const value:number = parse(year,'2026')
getSchemaMetadata(year)
const parsed = form.parseSafe(form.object({year:form.number(number()),name:field(string())}),new FormData())
if (parsed.success) parsed.value.year.toFixed()
await parseTar(new Uint8Array(),async entry=>{await entry.bytes()})
await parseTar([], {maxEntries:4}, entry=>{})
const store = createS3FileStorage({bucket:'demo',accessKeyId:'test',secretAccessKey:'test',region:'test'})
const files = await store.list({includeMetadata:true})
files.files.map(file=>file.size)
// @ts-expect-error mismatched check
string().pipe(min(1))
// @ts-expect-error missing handler
await parseTar(new Uint8Array(),{})
// @ts-expect-error invalid path policy
await parseTar([], {pathPolicy:'invalid'},entry=>{})
// @ts-expect-error incomplete signing config
createS3FileStorage({bucket:'demo'})
`.replaceAll("'pkg/","'"+base(dir)+"/"))
    const programme = ts.createProgram([file],{module:ts.ModuleKind.NodeNext,target:ts.ScriptTarget.ESNext,
      strict:true,noEmit:true,skipLibCheck:true,typeRoots:[join(here,'node_modules/@types')],types:['node']})
    assert.deepEqual(ts.getPreEmitDiagnostics(programme).map(e=>ts.flattenDiagnosticMessageText(e.messageText,' ')),[],base(dir))
  }
})
