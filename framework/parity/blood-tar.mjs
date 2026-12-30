import {tar} from './tar.mjs'
import {readFileSync} from 'node:fs'
import {parseTar} from 'remix/tar-parser'

for(const [name, data, options] of JSON.parse(readFileSync(0,'utf8'))){
  const entries = []
  try {
    await parseTar(Buffer.from(data,'base64'),options,async entry=>{
      const row = [entry.header]
      entries.push(row)
      row.push(Buffer.from(await entry.bytes()).toString('base64'))
    })
    tar.archives.push([name,data,options,entries])
  } catch(error) {
    tar.archives.push([name,data,options,error.message])
  }
}
process.stdout.write(JSON.stringify(tar))
