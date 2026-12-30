import assert from 'node:assert/strict'
import {test} from 'node:test'
import * as pinned from 'remix/headers'
import {local,requireAt} from './ui-fixture.mjs'

test('extended filenames use the available text decoders and aliases',()=>{
  const client=requireAt(local)('plasma/headers')
  const labels=['cp1252','latin1','ISO-8859-7','utf8','windows-1251','windows-1253','ibm866',
    'utf-16le','utf-16be','shift_jis','euc-jp','gbk','big5','gb18030','euc-kr','koi8-r','macintosh']
  const sequences=['%C3%A9','%00A','%8E%90','%EF%BB%BF','%FF%FEA%00','a%2Bb%26c','%81%30%81%30']
  const decoded=new Set()
  for(const label of labels){
    for(const value of sequences){
      const header="attachment; filename=fallback; filename*="+label+"'en'"+value
      const expected=pinned.ContentDisposition.from(header).preferredFilename
      assert.equal(client.ContentDisposition.from(header).preferredFilename,expected,header)
      decoded.add(expected)
    }
  }
  assert(decoded.size>25)
})

test('host time zones and numeric limits remain observable on the Fetch surface',()=>{
  const client=requireAt(local)('plasma/headers')
  const was=process.env.TZ
  const times=new Set()
  try{
    for(const zone of ['Australia/Sydney','UTC','America/Los_Angeles','Asia/Kathmandu']){
      process.env.TZ=zone
      for(const date of ['Sun Nov  6 08:49:37 1994','Wed, 21 Oct 2015 07:28:00 GMT',
                         '9999-12-31','0001-01-01','+275760-09-13','0000-99-98','invalid']){
        for(const age of ['-1','0','+.5',String(2**80),'9'.repeat(360)]){
          const raw='a=b; Expires='+date+'; Max-Age='+age
          const a=client.SetCookie.from(raw),b=pinned.SetCookie.from(raw)
          assert.deepEqual([String(a),a.expires?.getTime(),a.maxAge],[String(b),b.expires?.getTime(),b.maxAge])
          if(date.startsWith('Sun'))times.add(b.expires.getTime())
        }
      }
    }
  }finally{
    if(was===undefined)delete process.env.TZ
    else process.env.TZ=was
  }
  assert.equal(times.size,4)
  for(const bound of [1.5,-1,NaN,Infinity,Number.MAX_SAFE_INTEGER+8,1e20]){
    for(const input of [{unit:'bytes',start:0,end:bound,size:'*'},'bytes 0-'+String(bound)+'/*']){
      const a=client.ContentRange.from(input),b=pinned.ContentRange.from(input)
      assert.deepEqual([{...a},String(a)],[{...b},String(b)])
    }
  }
})
