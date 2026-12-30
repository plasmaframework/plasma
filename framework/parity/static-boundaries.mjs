// Build and remove the entire comparison tree locally, including all symlink targets.
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,writeFile,symlink,utimes,rm,chmod} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,dirname} from 'node:path'
import {staticFiles} from 'remix/middleware/static'

const files={
  'public/text.txt':'plain text',
  'public/private.txt':'not served',
  'public/dir/index.html':'preferred',
  'public/dir/index.htm':'second',
  'public/dir/page.txt':'page',
  'public/dir/sub/nested.txt':'nested',
  'public/other/child/index.htm':'child',
  'public/other/text.txt':'beside child',
  'public/%20.txt':'literal percent',
  'public/ .txt':'literal space',
  'public/%C3%A9.txt':'literal unicode escape',
  'public/é.txt':'actual unicode',
  'public/%2F.txt':'literal slash escape',
  'public/%5C.txt':'literal backslash escape',
  'public/%2e%2e.txt':'not a dot segment',
  'public/gallery/folder2/intro.txt':'intro',
  'public/gallery/folder10/empty':'',
  'public/gallery/01.js':'hello',
  'public/gallery/note.txt':'note',
  'public/gallery/<svg>&.txt':'safely escaped',
  'public/gallery/image.png':'png',
  'public/gallery/sp ace.txt':'space',
  'public/gallery/noext':'other',
  'public/gallery/a#b?.css':'test',
  'public/gallery/travel.tar.gz':'fake',
  'public/gallery/data.bin':'x'.repeat(1280),
  'public/gallery/äö.txt':'unicode',
  'public/gallery/secret.txt':'visible to listing',
  'public/empty/.unused':'hidden',
  'publicish/secret.txt':'must remain outside',
}
const links={
  'public/ok.css':'text.txt',
  'public/broken.css':'absent',
  'public/blocked.css':'../publicish/secret.txt',
  'public/blocked-dir':'../publicish',
  'public/self':'self',
  'public/dir/link.css':'../text.txt',
  'public/alias':'other/child',
  'public/folder':'gallery',
  'public/gallery/alias.css':'note.txt',
  'public/gallery/broken':'missing',
}
const tree=await mkdtemp(join(tmpdir(),'plasma-static-boundary-'))
const root=join(tree,'public')
const cases=[]
const stamp=1700000000125

async function run(input) {
  const {raw,method='GET',mode='weak',headers={},index,listFiles=false}=input
  const url=new URL('http://site.test'+raw)
  const request=new Request(url,{method,headers})
  const trace=[]
  const options={
    filter:path=>{
      trace.push(['filter',path])
      return !['private.txt','gallery/secret.txt'].includes(path)
    },
    acceptRanges:file=>{
      trace.push(['ranges',file.name,file.size,file.type,file.lastModified])
      return !file.name.endsWith('.html')
    },
    index,listFiles,
    cacheControl:'private',
    etag:mode==='off'?false:mode==='weak'?'weak':'strong',
  }
  if(mode==='strong')options.digest='SHA-384'
  if(['custom','failure','invalid','off'].includes(mode)){
    options.digest=async file=>{
      const data=Buffer.from(await file.arrayBuffer())
      trace.push(['digest',file.name,data.length])
      if(mode==='failure') throw Error('callback failed')
      return mode==='invalid'?'value\r\nbad':data.toString('hex')
    }
  }
  const next=()=>{trace.push(['next']);return null}
  try {
    const res=await staticFiles(root,options)({url,request,method},next)
    if(!res)return {trace}
    const text=await res.text()
    const result={trace,status:res.status,headers:Object.fromEntries(res.headers)}
    if(text.startsWith('<!doctype html>')||text.startsWith('<!DOCTYPE html>')){
      const rows=Array.from(text.matchAll(/<a href="([^"]*)">[\s\S]*?<\/svg> (.*?)<\/a>[\s\S]*?<td class="size-cell">(.*?)<\/td>\s*<td class="type-cell">(.*?)<\/td>/g),m=>m.slice(1))
      result.listing={title:text.match(/<title>(.*?)<\/title>/)[1],rows}
      if(raw==='/gallery'&&method==='GET')result.html=text
    }else result.text=text
    return result
  }catch(error){
    assert.ok(error.message==='callback failed'||error instanceof TypeError,String(error))
    return {trace,error:error.message==='callback failed'?'callback':'invalid'}
  }
}

try{
  for(const [key,body] of Object.entries(files)){
    const file=join(tree,key)
    await mkdir(dirname(file),{recursive:true})
    await writeFile(file,body)
    await utimes(file,stamp/1000,stamp/1000)
  }
  for(const [name,target] of Object.entries(links))await symlink(target,join(tree,name))
  await mkdir(join(root,'unreadable'),{mode:0o111})
  const paths=[
    '/text.txt','/text.txt/','/private.txt','/./text.txt','/../text.txt','/%2e/text.txt',
    '/missing/../text.txt','/dir/%2e%2E/text.txt','/dir/../private.txt','/dir/.%2e/private.txt',
    '/dir/.','/dir/./page.txt','/dir//page.txt','/dir///sub/nested.txt','////dir///sub//nested.txt',
    '/dir\\page.txt','/dir\\..\\text.txt','/dir/%5cpage.txt','/%2F.txt','/%5C.txt','/%2e%2e.txt',
    '/ok.css','/ok.css/','/broken.css','/blocked.css','/blocked-dir/secret.txt','/self',
    '/alias','/alias/','/alias/../text.txt','/dir/link.css','/dir/sub/../../text.txt',
    '/%20.txt','/ .txt','/%C3%A9.txt','/é.txt','/dir/?view=all','/text.txt?download=1',
    '/unknown','/../../publicish/secret.txt','/gallery/secret.txt',
  ]
  for(const method of ['GET','HEAD','POST'])for(const raw of paths)cases.push({method,raw})
  for(const method of ['GET','HEAD'])for(const index of [
    false,true,[],['index.htm'],['./index.htm'],['missing/../index.htm'],['sub/../index.htm'],
    ['../text.txt'],['/index.html'],['sub//nested.txt'],['../../publicish/secret.txt','index.htm'],
  ])for(const raw of ['/dir','/dir/','/alias','/alias/'])cases.push({method,raw,index})
  for(const method of ['GET','HEAD'])for(const mode of ['strong','custom','invalid','failure','off']){
    for(const headers of [{},{range:'bytes=1-4'},{'if-none-match':'*'},{'if-match':'"denied"'}]){
      cases.push({method,mode,headers,raw:'/text.txt'})
    }
  }
  for(const method of ['GET','HEAD'])for(const raw of [
    '/gallery','/gallery/','/gallery//','/gallery/folder2/','/gallery//folder10',
    '/folder','/folder/','/folder/folder2','/dir','/dir/sub/','/empty/','/blocked-dir/','/unknown/','/unreadable',
  ])cases.push({method,raw,listFiles:true})
  for(const raw of ['/dir','/dir/','/dir//']) cases.push({raw,listFiles:true,index:false})
  for(const item of cases)item.result=await run(item)
  assert.ok(cases.some(c=>c.result.html),'missing rendered listing')
  if(process.argv.includes('--json'))process.stdout.write(JSON.stringify({files,links,cases,stamp}))
  else console.log(cases.length,'requests,',cases.filter(c=>c.result.listing).length,'listings,',
    cases.filter(c=>c.result.error).length,'errors,',cases.filter(c=>!c.result.status&&!c.result.error).length,'misses')
}finally{
  await chmod(join(root,'unreadable'),0o700).catch(error=>{if(error.code!=='ENOENT')throw error})
  await rm(tree,{recursive:true,force:true})
}
