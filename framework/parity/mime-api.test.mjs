import {test} from 'node:test'
import assert from 'node:assert/strict'
import * as plasma from '../src/mime.js'
import * as pinned from 'remix/mime'
import catalogue from '../src/mime.json' with {type:'json'}

const lookup=(api,path)=>[api.detectMimeType(path),api.detectContentType(path)]
const metadata=(api,type)=>[api.mimeTypeToContentType(type),api.isCompressibleMimeType(type)]

test('every default extension and compression hint matches the installed pin',()=>{
  const names=Object.keys(catalogue.extensions)
  assert.equal(names.length,1239)
  assert.equal(catalogue.compressible.length,41)
  for(const name of [...names,'', 'constructor', '__proto__', 'toString', 'a.b.unknown']){
    for(const path of [name,'  /demo/x.'+name.toUpperCase()+'  ']){
      assert.deepEqual(lookup(plasma,path),lookup(pinned,path),path)
    }
  }
  const types=new Set([...Object.values(catalogue.extensions),...catalogue.compressible,
    'text/xml','', ' text/html ', 'text/not-real', 'X/Y+JSON','application/x+xml',
    'application/x+text','application/json; charset=UTF-16','constructor','__proto__'])
  for(const type of types)for(const value of [type,type+' ; q=1',type.toUpperCase()]){
    assert.deepEqual(metadata(plasma,value),metadata(pinned,value),value)
  }
})

test('extension overrides, compound paths and metadata stay in the installed instance',()=>{
  const names=['gz','tar.gz','demo.tar.gz','folder/demo.tar.gz','x/demo.tar.gz','./demo.index',
    '.demo.index', 'a.index', 'folder/index', 'C:\\test\\FILE.TAR.GZ', 'x..tar.gz', 'constructor']
  const types=['text/xml','text/demo','text/demo; q=1','application/arc+json','x/short','x/long']
  for(const definition of [
    {extensions:' .GZ  ', mimeType:'x/short',compressible:true},
    {extensions:['TAR.gz','.demo.index'],mimeType:'x/long',charset:'windows-1252'},
    {extensions:'folder/demo.tar.gz',mimeType:'text/demo',compressible:false},
    {extensions:'demo.tar.gz',mimeType:'text/xml',charset:'UTF-16'},
    {extensions:['constructor','.index'],mimeType:'application/arc+json',charset:'',compressible:false},
    {extensions:'tar.gz',mimeType:'x/short'},
    {extensions:'gz',mimeType:'x/short',compressible:false},
  ]){
    for(const api of [pinned,plasma]) assert.equal(api.defineMimeType(definition),undefined)
    for(const file of names) assert.deepEqual(lookup(plasma,file),lookup(pinned,file),file)
    for(const type of types) assert.deepEqual(metadata(plasma,type),metadata(pinned,type),type)
  }
  assert.equal(plasma.detectMimeType('folder/demo.tar.gz'),'text/demo')
  assert.equal(plasma.detectMimeType('folder/index'),undefined)
  for(const api of [pinned,plasma]){
    assert.throws(()=>api.detectMimeType(null),TypeError)
    assert.throws(()=>api.defineMimeType({extensions:[null],mimeType:'x/no'}),TypeError)
  }
})
