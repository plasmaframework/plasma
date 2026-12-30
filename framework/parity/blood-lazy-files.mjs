import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {LazyBlob,LazyFile,getByteLength,getIndexes} from 'remix/lazy-file'
import {createMemoryFileStorage} from 'remix/file-storage/memory'
import {openLazyFile,writeFile} from 'remix/fs'

const {rows,dir}=JSON.parse(readFileSync(0,'utf8'))
const hex=value=>Buffer.from(value).toString('hex')
function source(){
  return new LazyFile(['\ufeffa',new Uint8Array([0,255,13,10]),new LazyBlob(['Mu','sic🎵']),'z'],
    'set.bin',{type:'Text/PLAIN',lastModified:42})
}
async function clip(row){
  const file=source()
  const {start,end,inner,stop}=row
  const whole=file.slice(start,end,'Audio/ogg')
  const part=whole.slice(inner,stop)
  const bytes=await part.bytes()
  return {range:getIndexes({start,end},file.size),size:getByteLength({start,end},file.size),
    type:whole.type,bytes:hex(bytes),text:await part.text(),short:hex(bytes.slice(row.offset,row.offset+row.limit))}
}
const metadata=({key,lastModified,name,size,type})=>({key,last_modified:lastModified,name,size,media_type:type})
async function memory(row){
  const store=createMemoryFileStorage()
  const keys=['k/one','','k/two','a','日本','k/three','K/one','z']
  for(const key of keys)await store.set(key,new LazyFile([key],key,{type:'text/PLAIN',lastModified:24}))
  await store.put('k/two',source())
  await store.remove(row.deleted)
  if(row.restore)await store.set(row.deleted,new LazyFile(['new'],'new',{lastModified:-1,type:'👋'}))
  const lookup=await store.get(row.key)
  const options={prefix:row.prefix,limit:row.limit,cursor:row.cursor??undefined}
  const {files,cursor}=await store.list({...options,includeMetadata:true})
  const simple=await store.list(options)
  return {keys:simple.files.map(f=>f.key),files:files.map(metadata),cursor:cursor??null,
    simple_cursor:simple.cursor??null,has:await store.has(row.key),bytes:lookup?hex(await lookup.bytes()):null}
}
async function disk(row){
  const path=join(dir,row.path)
  let file
  try{file=openLazyFile(path,{lastModified:29,name:row.key})}catch{return null}
  const part=file.slice(row.start,row.end)
  await writeFile(join(dir,'expected.bin'),part)
  return {name:file.name,type:file.type,modified:file.lastModified,size:file.size,
    bytes:hex(readFileSync(join(dir,'expected.bin')))}
}
const observations=[]
for(const row of rows){
  observations.push(await (row.kind==='clip'?clip:row.kind==='memory'?memory:disk)(row))
}
console.log(JSON.stringify(observations))
