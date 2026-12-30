// Compare both native and lazy sources, including precondition precedence,
// custom validator invocation and failures before a body is produced.
import assert from 'node:assert/strict'
import {createFileResponse} from 'remix/response/file'
import {LazyFile} from 'remix/lazy-file'
process.env.TZ='UTC'

const scenarios=[]
const bytes=[0,1,9,32,38,127,128,192,255,97]
const epoch=1445412480123
const d=new Date(epoch).toUTCString()
const headerCases=[
 {},{'if-match':'*'},{'if-match':'W/"10-'+epoch+'"'},{'if-match':'"bad"','if-none-match':'*'},
 {'if-none-match':'W/"10-'+epoch+'"'},{'if-none-match':'"x"','if-modified-since':d},
 {'if-none-match':'','if-modified-since':d},{'if-unmodified-since':'01 Jan 1970'},
 {'if-match':'*','if-unmodified-since':'01 Jan 1970'},{'if-modified-since':d},
 {range:'bytes=1-4','if-range':d},{range:'bytes=-2','if-range':'"sample"'},
 {range:'bytes=1-4','if-range':'W/"10-'+epoch+'"'},{range:'units=0-4'},
 {range:'bytes=0-1,99-'},{range:'bytes=-0'},{range:'bytes=1-2,3-4'},
 {range:'bytes=0004-'},{range:'bytes=0-'+('9'.repeat(400))},{range:'bad'},
]
for(const method of ['GET','HEAD','PUT','POST']){
 for(const headers of headerCases){
  for(const etag of ['weak',false,'strong']){
   for(const lastModified of [false,true]){
     scenarios.push({method,headers,options:{etag,lastModified,acceptRanges:true,digest:'custom',cacheControl:'private'}})
   }
  }
 }
}
for(const type of ['Text/Plain','text/PLAIN; Charset=UTF-8','TEXT/XML','APPLICATION/OCTET-STREAM',
  'application/vnd.fn+json','application/txt','image/jpeg','text/é','🪐',' text/plain ','']){
 for(const range of ['bytes=0-4','bytes=bad'])scenarios.push({type,headers:{range}})
}
for(const stamp of [0,1,-1,1.25,-1.25,-0.125,0.75,1e-7,8.64e15+1,-8.64e15-1,NaN,Infinity,-Infinity,-Number.MIN_VALUE]){
 for(const headers of [{},{'if-modified-since':'Thu, 01 Jan 1970 00:00:00 GMT'},{'if-range':'Thu, 01 Jan 1970 00:00:00 GMT',range:'bytes=-3'}]){
  for (const acceptRanges of [undefined, true]) scenarios.push({stamp,headers,options:{acceptRanges}})
 }
}
for(const range of ['bytes=0-','bytes=-0','bytes=0-0','bytes=bad','bytes=4-2','x=1-1']){
 for (const acceptRanges of [undefined, true]) scenarios.push({empty:true,headers:{range},options:{acceptRanges}})
}
for(const cacheControl of ['','  public  ','\tprivate\t','café','❄️','text\r\nX-More: bad']){
 scenarios.push({options:{cacheControl}})
}
for(const digest of ['SHA-1','sha-256','SHA-384','SHA-512','broken','throw','badheader','latin','zero']){
 for(const method of ['GET','HEAD'])for (const acceptRanges of [undefined,true]) scenarios.push({method,headers:{range:'bytes=2-5'},options:{etag:'strong',digest,acceptRanges}})
}
// Fetch normalises HTTP whitespace separately on each field when building
// the request. A blank If-Range permits the range. Keep other octets intact.
for(const pad of [' ', '\t', ' \t ', '\t  \t', '\u00a0']){
 const wrap=value=>pad+value+pad
 const range=wrap('bytes=1-2')
 for(const headers of [
   {range:'bytes=1-2','if-range':pad}, {range:'bytes=1-2','if-range':wrap('"sample"')},
   {range}, {range,'if-range':pad}, {range,'if-range':wrap(d)},
   {range,'if-range':wrap('"sample"')}, {range,'if-range':wrap('W/"sample"')},
   {range,'if-range':wrap('" sample "')}, {range,'if-match':wrap('"sample"')},
   {range,'if-none-match':wrap('"sample"')}, {range,'if-modified-since':wrap(d)},
   {range,'if-match':pad,'if-unmodified-since':'01 Jan 1970'},
   [['Range',range],['If-Range',pad],['If-Range',wrap('"sample"')]],
   [['Range',range],['If-Match',wrap('"bad"')],['If-Match',wrap('"sample"')]],
 ]){
   scenarios.push({headers,options:{etag:'strong',digest:'custom',acceptRanges:true}})
 }
}
const cases=[]
for(const kind of ['file','lazy']){
 for(const test of scenarios){
  const {type='application/octet-stream',method='GET',headers={},stamp=epoch,empty=false,options={}}=test
  const contents=Uint8Array.from(empty?[]:bytes)
  const C=kind==='file'?File:LazyFile
  const file=new C([contents],'data.bin',{type,lastModified:stamp})
  const args={...options}
  let calls=0
  if(['custom','throw','badheader','latin','zero'].includes(options.digest)){
   args.digest=async source=>{
     calls++
     assert.equal(source,file)
     if(options.digest==='throw')throw Error('digest failed')
     assert.deepEqual(new Uint8Array(await source.arrayBuffer()),contents)
     return {custom:'sample',badheader:'unsafe\r\nx-injected: true',latin:'café',zero:''}[options.digest]
   }
  }
  const row={kind,test,stamp:String(stamp),modified:String(file.lastModified)}
  try {
   const response=await createFileResponse(file,new Request('https://example.invalid',{method,headers}),args)
   row.response={status:response.status,headers:Object.fromEntries(response.headers),bytes:[...new Uint8Array(await response.arrayBuffer())]}
  }catch(error){
   assert.ok(error instanceof TypeError||error.name==='NotSupportedError'||error.message==='digest failed',String(error))
   row.error=error.name
  }
  row.calls=calls
  cases.push(row)
 }
}
if(process.argv.includes('--json'))process.stdout.write(JSON.stringify({bytes,cases}))
else console.log(cases.length,'file responses,',cases.filter(c=>c.error).length,'errors,',cases.filter(c=>c.calls>0).length,'callbacks')
