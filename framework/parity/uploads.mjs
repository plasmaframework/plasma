import * as stable from 'remix/multipart-parser'
import * as native from 'remix/multipart-parser/node'
import * as future from 'remix/multipart-parser/future'
import {parseFormData as parse} from 'remix/form-data-parser'
import {parseFormData as live} from 'remix/form-data-parser/future'
import {formData as layer} from 'remix/middleware/form-data'
import {formData as liveLayer} from 'remix/middleware/form-data/future'
import {Readable} from 'node:stream'
import assert from 'node:assert/strict'

const mime='multipart/form-data; boundary="xY"'
const field='Content-Disposition: form-data; name="key"'
const file=field+'; filename="local.txt"'
const named=file+"; filename*=UTF-8''caf%C3%A9.txt\r\nContent-Type: TEXT/PLAIN; charset=utf-8"
const binary=field+'\r\nContent-Type: application/octet-stream'
const part=(h,b)=>h+'\r\n\r\n'+b
const body=(...items)=>'--xY\r\n'+items.join('\r\n--xY\r\n')+'\r\n--xY--'
const mixed=body(part(field,'first'),part(named,'abc'),part('X: 1','skip'),part(binary,'\0ÿ'),part(field,'last'))
const cases=[]
function add(raw,options={},type=mime,method='POST'){
  cases.push({raw:raw==null?null:Buffer.from(raw).toString('base64'),type,method,options})
}
for(const raw of [mixed,body(part(field,'1'),part(field,'2')),body(part(file,'')),
  body(part(file,'a\r\n--xZ\r\n--\r\n--xz')),
  body(part('content-disposition: form-data; name=""; filename=""','ignored')),
  body(part(field+'; filename=""','')),body(part(field+'\r\nX-A: one\r\nx-a: two\r\nnocolon','🍋')),
  'preamble--xY\r\n--xY \t\r\n'+part(field,'foo')+'\r\n--xY--\t \r\nepilogue',
  '--xY--','--xY--\r','--xY--extra', '--xY\r\n', '--xYx!', '--xY\r\nabc','',null,
  body(part(field,'a'))+'\r',body(part(field,'hi'))+'!',mixed.slice(0,-2),mixed.slice(0,-9),
  body(part(field,'abc\r\n--xY?x')),body(part('X-A: \ufeffmusic','\ufeffY')),
  body(part(field,'12345')).slice(0,-8)])add(raw)
for(const h of [field,file]){
  const prefix=Buffer.from('--xY\r\n'+part(h,''))
  add(Buffer.concat([prefix,Buffer.from([0xff,0x80,0]),Buffer.from('\r\n--xY--')]))
}
for(const options of [{maxFiles:0},{maxFiles:1},{maxFiles:2},{maxParts:0},{maxParts:2},{maxParts:5},
  {maxFileSize:0},{maxFileSize:4},{maxFileSize:5},{maxTotalSize:7},{maxTotalSize:8},{maxTotalSize:19},
  {maxHeaderSize:0},{maxHeaderSize:field.length-1},{maxHeaderSize:field.length},{maxHeaderSize:named.length}])add(mixed,options)
for(const n of [0,1,2,3,4,5,6,7])add(body(part(field,'abc')).slice(0,-8),{maxFileSize:n})
for(const type of ['text/plain','Multipart/Mixed; Boundary=xY','multipart/form-data','multipart/form-data; boundary=','multipart/form-data; boundary='+'z'.repeat(71),'multipart/form-data;boundary=xY; boundary=wrong'])add(mixed,{},type)
for(const raw of ['?a=a+b&a=%F0%9F%8D%8B&&=x&y','&&a&b&','a=%ff+b&file.size=3','\ufeffk=x','',null]){
  for(const opt of [{},{maxParts:1},{maxTotalSize:3}])add(raw,opt,'Application/X-WWW-Form-Urlencoded; charset=UTF-8')
}
for(const method of ['GET','HEAD','PATCH','DELETE'])add(['GET','HEAD'].includes(method)?null:mixed,{},mime,method)

const chunks=(raw,width)=>{
  const b=Buffer.from(raw??'','base64')
  const out=[]
  for(let i=0;i<b.length;i+=width)out.push(b.subarray(i,i+width))
  return out
}
function request(row,width){
  const body=row.raw==null?null:Readable.toWeb(Readable.from(chunks(row.raw,width)))
  return new Request('https://example.test/',{method:row.method,headers:{'Content-Type':row.type},body,duplex:'half'})
}
const error=e=>[e.name,e.message,e.cause?.name??null]
async function parts(row,width,mode){
  let result=[]
  const items=chunks(row.raw,width)
  const boundary=stable.getMultipartBoundary(row.type)
  try{
    let stream
    if(mode==='nativeSync')stream=native.parseMultipart(items,{boundary,...row.options})
    else if(mode==='nativeStream')stream=native.parseMultipartStream(Readable.from(items),{boundary,...row.options})
    else if(mode==='node'){
      let req=Readable.from(items)
      req.headers={'content-type':row.type}
      assert.equal(native.isMultipartRequest(req),stable.isMultipartRequest(request(row,width)))
      stream=native.parseMultipartRequest(req,row.options)
    }else if(mode==='bytes'){
      stream=stable.parseMultipart(Buffer.from(row.raw,'base64'),{boundary,...row.options})
    }else if(mode==='sync'){
      stream=stable.parseMultipart(items,{boundary,...row.options})
    }else stream=(mode==='future'?future:stable).parseMultipartRequest(request(row,width),row.options)
    for await(const p of stream){
      const meta={headers:p.headers,name:p.name??null,filename:p.filename??null,mediaType:p.mediaType??null}
      const bytes=mode==='future'?await p.bytes():p.bytes
      if(mode==='future'){
        assert(p.bodyUsed)
        await assert.rejects(p.bytes(),/already been used/)
      }else{
        assert.equal(p.size,bytes.length)
        assert.deepEqual(new Uint8Array(p.arrayBuffer),bytes)
      }
      result.push([meta,p.isFile,mode==="future"?!p.isFile:p.isText,Array.from(bytes)])
    }
    return {result}
  }catch(e){return {result,error:error(e)}}
}
async function entries(data){
  const values=[]
  for(const [k,v] of data)values.push([k,typeof v==='string'?v:[v.name,v.type,Array.from(await v.bytes())]])
  return values
}
async function form(row,streaming,action,middleware){
  const trace=[]
  const req=request(row,3)
  const handler=async file=>{
    let size=null
    try{size=file.size}catch(e){assert(streaming&&e.name==='TypeError')}
    trace.push([file.fieldName,file.name,file.type,size])
    if(action==='skip')return null
    if(action==='reject')throw Error('storage failed')
    if(action==='keep')return file
    const bytes=new Uint8Array(await new Response(file.stream()).arrayBuffer())
    assert.equal(file.size,bytes.length)
    if(streaming)await assert.rejects(file.bytes(),/only be read once/)
    else assert.deepEqual(await file.bytes(),bytes)
    if(action==='readKeep')return file
    if(action==='replace')return new File([bytes],'saved',{type:'image/png'})
    return 'stored-'+bytes.length
  }
  try{
    let data
    if(middleware){
      if(middleware==='seed'){data=new FormData();data.append('existing','yes')}
      const ctx={request:req,method:req.method,headers:req.headers,has:k=>data!=null&&k===FormData,get:()=>data,
        set(k,v,o){assert.equal(k,FormData);assert.equal(o.property,'formData');data=v}}
      let calls=0
      await (streaming?liveLayer:layer)({...row.options,uploadHandler:handler,suppressErrors:middleware==='quiet'})(ctx,()=>calls++)
      assert.equal(calls,1)
    }else data=await (streaming?live:parse)(req,row.options,handler)
    return {trace,result:await entries(data)}
  }catch(e){if(e.name==='AssertionError')throw e;return {trace,error:error(e)}}
}
const multipart=[],forms=[]
for(const [i,row] of cases.entries()){
  row.boundary=stable.getMultipartBoundary(row.type)
  row.multipart=stable.isMultipartRequest(request(row,3))
  if(!row.type.toLowerCase().startsWith('application/')){
    for(const width of [1,3,7,1024]){
      const expected=await parts(row,width,'web')
      const next=await parts(row,width,'future')
      const node=await parts(row,width,'node')
      const sync=row.multipart&&row.boundary?await parts(row,width,'sync'):null
      if(sync){
        assert.deepEqual(await parts(row,width,'nativeSync'),sync)
        assert.deepEqual(await parts(row,width,'nativeStream'),node)
      }
      const bytes=width===1024&&row.multipart&&row.boundary&&row.raw!==null?await parts(row,width,'bytes'):null
      multipart.push({i,width,expected,next,node,sync,bytes})
    }
  }
  for(const streaming of [false,true]){
    for(const middleware of [null,'strict','quiet','seed']){
      const actions=i===0?['keep','skip','reject','readKeep','replace','store']:['keep']
      for(const action of actions)forms.push({i,streaming,action,middleware,expected:await form(row,streaming,action,middleware)})
    }
  }
}
export const uploads={cases,multipart,forms}
