import {TarParser,parseTar,parseTarHeader} from 'remix/tar-parser'
import assert from 'node:assert/strict'
const zero=Buffer.alloc(512)
const concat=parts=>Buffer.concat(parts)
function block(name='note',type='0',size=0,link='',fields={}) {
  const b=Buffer.alloc(512)
  const write=(offset,value)=>Buffer.from(value).copy(b,Number(offset))
  const oct=(n,width=8)=>n.toString(8).padStart(width-1,'0')+'\0'
  for(const [off,val] of Object.entries({0:name,100:oct(420),108:oct(17),116:oct(44),
      124:oct(size,12),136:oct(1710000000,12),148:'        ',156:type,157:link,
      257:'ustar\x0000',265:'alice',297:'staff',329:oct(4),337:oct(6),...fields}))write(off,val)
  write(148,oct(b.reduce((sum,v)=>sum+v,0),7)+' ')
  return b
}
function record(name,content,type='0',link='',fields={}){
  const bytes=Buffer.from(content)
  return concat([block(name,type,bytes.length,link,fields),bytes,Buffer.alloc((512-bytes.length%512)%512)])
}
function pax(type,pairs){
  let text=''
  for(const pair of pairs){
    let n=0
    while(n!==Buffer.byteLength(n+' '+pair+'\n'))n=Buffer.byteLength(n+' '+pair+'\n')
    text+=n+' '+pair+'\n'
  }
  return record('Pax',text,type)
}
const bad=block()
bad[4]^=12
const raw=Buffer.from([239,187,191,65,255,0,66])
const file=record('x',raw)
const long='sub/'.repeat(38)+'🦀'
const old={257:'        ',345:'prefix'}
const binary=Buffer.alloc(12)
binary[0]=128
binary[11]=7
const tar={headers:[],archives:[]}
function header(b,options={}){
  let result
  try{result=parseTarHeader(b,options)}catch(e){result=e.message}
  tar.headers.push([b.toString('base64'),options,result])
}
for(const type of ['\0',...'01234567KLNgx?'])header(block('entry',type,0,'dir/file'))
for(const name of ['', '/', '/a','..','./a/../x','..file','C:stuff','././/z:/file','a\\file','./.','data/猫']){
  for(const pathPolicy of ['relative','preserve'])header(block(name),{pathPolicy})
}
for(const kind of ['1','2'])for(const target of ['','../peer','./../x','../../escape','a/../b','/abs','C:','a\\b','././q:','./safe'])header(block('a/b',kind,0,target))
for(const b of [bad,zero,zero.subarray(1),block('x','0',0,'',old),block('x','0',0,'',{257:'ustar  \0',345:'ignored'}),block('x','0',0,'',{345:'prefix'})])for(const allowUnknownFormat of [true,false])header(b,{allowUnknownFormat})
for(const v of [binary,Buffer.alloc(12,255),Buffer.alloc(12,129),Buffer.from([128,...Array(11).fill(255)]),'  17 \0      ','07x','008','+12','-9','1 2'])header(block('x','0',0,'',{124:v}))
header(block('x','2',0,'a',{0:[233],157:[128],108:[255,255,255,255,255,255,255,253],116:'bad'}),{filenameEncoding:'windows-1252'})

async function archive(label,bytes,options={}){
  let result
  const parser=new TarParser(options)
  for(const width of [65536,1,511,513]){
    const chunks=[]
    for(let i=0;i<bytes.length;i+=width)chunks.push(bytes.subarray(i,i+width))
    const entries=[]
    function onEntry(e){
      const row=[e.header]
      entries.push(row)
      return (async()=>{
        assert(!e.bodyUsed)
        row.push(Buffer.from(await e.arrayBuffer()).toString('base64'))
        assert(e.bodyUsed)
        await assert.rejects(e.text(),/already consumed/)
      })()
    }
    let outcome
    try{
      if(width===65536)await parseTar(bytes,options,onEntry)
      else if(width===511)await parser.parse(new ReadableStream({start(c){chunks.forEach(b=>c.enqueue(b));c.close()}}),onEntry)
      else if(width===513)await parser.parse((async function*(){yield* chunks})(),onEntry)
      else await parser.parse(chunks,onEntry)
      outcome=entries
    }catch(e){outcome=e.message}
    if(result===undefined)result=outcome
    else assert.deepEqual(outcome,result,label)
  }
  tar.archives.push([label,bytes.toString('base64'),options,result])
}
await archive('empty',Buffer.alloc(0))
await archive('ordinary',concat([block('d','5'),file,block('empty'),block('d/link','2',0,'../x'),zero,zero,bad]))
await archive('one zero block',concat([zero,file,zero,block('last')]))
await archive('trailing fragment',concat([file,zero.subarray(0,19)]))
await archive('multiple blocks',record('f',Buffer.alloc(1025,128)))
await archive('base256',record('a',raw,'0','',{124:binary}))
for(const type of ['L','N'])await archive('long '+type,concat([record('p',long+'\0',type),file,file]))
await archive('long target',concat([record('p','../peer\0','K'),block('x/y','2'),file]))
await archive('overrides',concat([pax('g',['vendor.name=🦀','uid=100']),pax('g',['comment=first']),record('p','temporary','L'),pax('x',['comment=second','path=日本/茶','size=7','n=a=b']),block('n'),file.subarray(512),file]))
await archive('override link',concat([pax('x',['linkpath=../file']),block('x/y','2')]))
await archive('broken pax',concat([record('p','invalid','x'),file]))
await archive('bad size',concat([pax('x',['size=1.5']),file]))
await archive('bad checksum',bad)
await archive('unknown format',block('a','0',0,'',old),{allowUnknownFormat:false})
for(const pathPolicy of ['relative','preserve']){
  await archive('unsafe',block('../x'),{pathPolicy})
  await archive('unsafe pax',concat([pax('x',['path=/absolute']),file]),{pathPolicy})
  await archive('unsafe gnu',concat([record('p','../bad','L'),file]),{pathPolicy})
  await archive('unsafe link',concat([record('p','../../bad','K'),block('x/y','2')]),{pathPolicy})
}
for(const n of [511,512,515,519,1023,1024])await archive('cut '+n,file.subarray(0,n))
for(const opts of [{maxEntrySize:6},{maxEntrySize:7},{maxEntries:0},{maxEntries:1},{maxTotalSize:1023},{maxTotalSize:1024}])await archive('boundary',file,opts)
await archive('extension count',concat([pax('x',['n=1']),file]),{maxEntries:1})
await archive('extension size',concat([record('p',long,'L'),file]),{maxEntrySize:9})
await archive('after eof',concat([zero,zero,zero]),{maxTotalSize:1024})
tar.invalidLimits=['maxEntries','maxEntrySize','maxTotalSize'].map(key=>{
  const options={[key]:Number.MAX_SAFE_INTEGER+1}
  try{new TarParser(options)}catch(error){return [options,error.message]}
  throw Error('expected invalid limit')
})
export {tar}
